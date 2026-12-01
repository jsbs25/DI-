#!/usr/bin/env python3
"""ONE markitdown 转换小服务（2026-12-01 Boss 拍板接入 markitdown）。

职责：把网站传来的文件字节（PPTX/XLSX/CSV/JSON/XML 等现有解析器覆盖不到的格式）
用微软 markitdown（MIT）转成 Markdown 文本返回。每次转换走独立子进程，
转完即退出，内存不常驻——保护同机真浏览器暖机槽（秒回铁律）。

鉴权：与 VPS agent / Piper 服务相同的 HMAC-SHA256
（X-One-Timestamp + X-One-Signature，签名内容 `${timestamp}.${原始请求体}`），
同时兼容 X-ONE-SECRET 头。密钥来自 /root/one-vps-agent.env 的 ONE_VPS_AGENT_SECRET。

接口：
  GET  /health            -> {"ok": true, "service": "one-markitdown"}
  POST /convert           -> 请求体为文件原始字节，头 X-One-Filename 为 URL 编码文件名
                             成功 {"ok": true, "markdown": "...", "chars": N}
                             失败 {"ok": false, "error": "..."}（HTTP 状态码同步表达）

守卫：MemAvailable < 150MB 返回 503；并发 1（忙则 429）；单文件上限 64MB；
子进程超时 90s；Nice 10（systemd 层）+ 子进程 nice。
"""
import hashlib
import hmac
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

SECRET = os.environ.get("ONE_VPS_AGENT_SECRET", "").strip()
PORT = int(os.environ.get("ONE_MARKITDOWN_PORT", "8793"))
MAX_BODY = 64 * 1024 * 1024
MIN_AVAILABLE_MB = 150
CONVERT_TIMEOUT = 90
HERE = os.path.dirname(os.path.abspath(__file__))
CONVERTER = os.path.join(HERE, "md_convert.py")

_gate = threading.Semaphore(1)


def mem_available_mb() -> int:
    try:
        with open("/proc/meminfo", "r", encoding="ascii") as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) // 1024
    except Exception:
        pass
    return 9999


def check_auth(headers, body: bytes) -> bool:
    if not SECRET:
        return False
    if headers.get("X-ONE-SECRET", "") == SECRET:
        return True
    ts = headers.get("X-One-Timestamp", "")
    sig = headers.get("X-One-Signature", "")
    if not ts or not sig:
        return False
    try:
        if abs(int(time.time()) - int(ts)) > 600:
            return False
    except Exception:
        return False
    expect = hmac.new(SECRET.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expect, sig)


def safe_suffix(filename: str) -> str:
    name = os.path.basename(filename or "")
    if "." not in name:
        return ""
    ext = name.rsplit(".", 1)[-1].lower()
    ext = "".join(c for c in ext if c.isalnum())[:10]
    return "." + ext if ext else ""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 静默常规访问日志，只留错误
        pass

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/") == "/health":
            self._send_json(200, {"ok": True, "service": "one-markitdown", "memAvailableMb": mem_available_mb()})
        else:
            self._send_json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/convert":
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except Exception:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._send_json(413, {"ok": False, "error": "文件为空或超过 64MB 上限"})
            return
        body = self.rfile.read(length)
        if not check_auth(self.headers, body):
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if mem_available_mb() < MIN_AVAILABLE_MB:
            self._send_json(503, {"ok": False, "error": "busy: low memory"})
            return
        if not _gate.acquire(blocking=False):
            self._send_json(429, {"ok": False, "error": "busy: converting"})
            return
        tmp_path = ""
        try:
            filename = unquote(self.headers.get("X-One-Filename", "upload"))
            suffix = safe_suffix(filename)
            fd, tmp_path = tempfile.mkstemp(suffix=suffix, dir="/tmp")
            with os.fdopen(fd, "wb") as f:
                f.write(body)
            proc = subprocess.run(
                [sys.executable, CONVERTER, tmp_path],
                capture_output=True,
                timeout=CONVERT_TIMEOUT,
                preexec_fn=lambda: os.nice(10),
            )
            if proc.returncode != 0:
                err = (proc.stderr or b"").decode("utf-8", "replace").strip()[-300:]
                self._send_json(422, {"ok": False, "error": err or "convert failed"})
                return
            markdown = (proc.stdout or b"").decode("utf-8", "replace")
            if not markdown.strip():
                self._send_json(422, {"ok": False, "error": "未抽出文字内容"})
                return
            self._send_json(200, {"ok": True, "markdown": markdown, "chars": len(markdown)})
        except subprocess.TimeoutExpired:
            self._send_json(504, {"ok": False, "error": "convert timeout"})
        except Exception as e:  # noqa: BLE001
            self._send_json(500, {"ok": False, "error": str(e)[:300]})
        finally:
            _gate.release()
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass


def main():
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"one-markitdown listening on :{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
