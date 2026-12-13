#!/usr/bin/env python3
"""ONE Tesseract OCR 小服务 — 跑在 VPS，与真浏览器共存。

2026-12-01 用户拍板「现在就接上」：开源 Tesseract 阿语 OCR 接入网站扫书识别链。
实测依据 ~/workspace/one-oss-eval/tesseract-realpage-report-2026-12-01.md：
856 页《تقريرات الرافعي》第 8 页原生 tesseract 5.3.4 ara：2.3s CPU/页、CER 1.6%、
平均词置信 90.3、低置信(<60)词占比 1.8%、峰值内存 37MB。

鉴权与 VPS agent / Piper 服务同口径：HMAC-SHA256（X-One-Timestamp +
X-One-Signature，签名内容 `${timestamp}.${原始请求体}`），同时兼容 X-ONE-SECRET 头。
接口：POST /ocr {imageBase64, lang} → {ok, text, avgConf, lowConfRatio, wordCount, ms}
     GET /health 健康检查。

设计底线（1GB VPS + 真浏览器暖机槽共存）：
- OMP_THREAD_LIMIT=1（多线程在抢核环境会自旋烧 CPU，实测教训）。
- 串行识别（1 核），排队等待超 25 秒回 503，网站侧自动回落视觉模型。
- 单次识别超时 30 秒；图片上限 8MB。
- 不驻留模型：每次调用起 tesseract 进程，跑完即退，内存峰值 ~40MB。
"""
import base64
import csv
import hashlib
import hmac
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("ONE_OCR_PORT", "8795"))
SECRET = os.environ.get("ONE_VPS_AGENT_SECRET", "").strip()
MAX_IMAGE_BYTES = 8 * 1024 * 1024
RECOGNIZE_TIMEOUT_SEC = 30
QUEUE_WAIT_SEC = 25
ALLOWED_LANGS = {"ara", "eng", "ara+eng", "chi_sim"}


def _installed_languages():
    """Read installed traineddata once; never assume a package exists."""
    binary = shutil.which("tesseract")
    if not binary:
        return set()
    try:
        proc = subprocess.run(
            [binary, "--list-langs"], capture_output=True, text=True,
            timeout=3, env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        )
        if proc.returncode != 0:
            return set()
        return {
            line.strip() for line in (proc.stdout or "").splitlines()
            if line.strip() and not line.lower().startswith("list of")
        }
    except Exception:
        return set()


_INSTALLED_LANGUAGES = _installed_languages()


def language_is_available(lang, installed=None):
    """Return false quickly when a requested traineddata pack is not installed."""
    available = _INSTALLED_LANGUAGES if installed is None else set(installed)
    requested = lang.split("+")
    return all(part in available for part in requested)


_lock = threading.Lock()
_state = {"requests": 0, "errors": 0, "busy": 0, "last_ms": 0}


def _check_auth(handler, raw_body: bytes) -> bool:
    if not SECRET:
        return False
    direct = handler.headers.get("X-ONE-SECRET", "")
    if direct and hmac.compare_digest(direct.strip(), SECRET):
        return True
    ts = handler.headers.get("X-One-Timestamp", "").strip()
    sig = handler.headers.get("X-One-Signature", "").strip()
    if not ts or not sig:
        return False
    try:
        ts_int = int(ts)
    except ValueError:
        return False
    if abs(int(time.time()) - ts_int) > 300:
        return False
    expected = hmac.new(
        SECRET.encode(), f"{ts}.".encode() + raw_body, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, sig)


def _parse_tsv(tsv_text: str):
    words = []
    reader = csv.DictReader(io.StringIO(tsv_text), delimiter="\t", quoting=csv.QUOTE_NONE)
    for row in reader:
        try:
            if row.get("level") != "5":
                continue
            conf = float(row.get("conf") or -1)
            text = (row.get("text") or "").strip()
            if conf < 0 or not text:
                continue
            words.append(conf)
        except (ValueError, TypeError):
            continue
    if not words:
        return 0, 0.0, 1.0
    avg = sum(words) / len(words)
    low = sum(1 for c in words if c < 60) / len(words)
    return len(words), round(avg, 1), round(low, 3)


def _run_tesseract(image_bytes: bytes, lang: str):
    with tempfile.TemporaryDirectory(prefix="one-ocr-") as td:
        img_path = os.path.join(td, "page.img")
        out_base = os.path.join(td, "out")
        with open(img_path, "wb") as f:
            f.write(image_bytes)
        env = dict(os.environ)
        env["OMP_THREAD_LIMIT"] = "1"
        proc = subprocess.run(
            ["tesseract", img_path, out_base, "-l", lang, "--psm", "3", "txt", "tsv"],
            capture_output=True,
            timeout=RECOGNIZE_TIMEOUT_SEC,
            env=env,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"tesseract exit {proc.returncode}: {proc.stderr[:200]!r}")
        with open(out_base + ".txt", encoding="utf-8", errors="replace") as f:
            text = f.read()
        with open(out_base + ".tsv", encoding="utf-8", errors="replace") as f:
            tsv = f.read()
    return text, tsv


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 静默访问日志，避免刷屏
        pass

    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/health", "/"):
            self._send_json(200, {
                "ok": True,
                "service": "one-tesseract-ocr",
                "requests": _state["requests"],
                "errors": _state["errors"],
                "busy": _state["busy"],
                "lastMs": _state["last_ms"],
                "installedLanguages": sorted(_INSTALLED_LANGUAGES),
            })
        else:
            self._send_json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if self.path != "/ocr":
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_IMAGE_BYTES * 2:
            self._send_json(413, {"ok": False, "error": "payload too large"})
            return
        raw = self.rfile.read(length)
        if not _check_auth(self, raw):
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "bad json"})
            return
        lang = str(payload.get("lang") or "ara").strip()
        if lang not in ALLOWED_LANGS:
            self._send_json(400, {"ok": False, "error": "unsupported lang"})
            return
        if not language_is_available(lang):
            self._send_json(422, {
                "ok": False,
                "error": "language pack not installed",
                "requestedLanguage": lang,
                "installedLanguages": sorted(_INSTALLED_LANGUAGES),
            })
            return
        b64 = str(payload.get("imageBase64") or "")
        if "," in b64[:64]:  # data URL 前缀
            b64 = b64.split(",", 1)[1]
        try:
            image_bytes = base64.b64decode(b64, validate=False)
        except Exception:
            self._send_json(400, {"ok": False, "error": "bad base64"})
            return
        if len(image_bytes) < 100 or len(image_bytes) > MAX_IMAGE_BYTES:
            self._send_json(400, {"ok": False, "error": "bad image size"})
            return

        _state["requests"] += 1
        acquired = _lock.acquire(timeout=QUEUE_WAIT_SEC)
        if not acquired:
            _state["busy"] += 1
            self._send_json(503, {"ok": False, "error": "busy"})
            return
        started = time.time()
        try:
            text, tsv = _run_tesseract(image_bytes, lang)
            word_count, avg_conf, low_ratio = _parse_tsv(tsv)
            ms = int((time.time() - started) * 1000)
            _state["last_ms"] = ms
            self._send_json(200, {
                "ok": True,
                "text": text,
                "avgConf": avg_conf,
                "lowConfRatio": low_ratio,
                "wordCount": word_count,
                "ms": ms,
            })
        except subprocess.TimeoutExpired:
            _state["errors"] += 1
            self._send_json(503, {"ok": False, "error": "ocr timeout"})
        except Exception as err:  # 如实失败，网站侧回落视觉模型
            _state["errors"] += 1
            self._send_json(500, {"ok": False, "error": f"ocr failed: {err}"[:200]})
        finally:
            _lock.release()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"one-tesseract-ocr listening on :{PORT}", flush=True)
    server.serve_forever()
