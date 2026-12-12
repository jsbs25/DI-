#!/usr/bin/env python3
"""Sherpa-ONNX OfflineTts bridge for ONE LIVE INTELLIGENCE (Milestone 9).

JSON-lines protocol over stdin/stdout (one object per line):

  request:  {"id": "...", "text": "...", "language": "zh|en|ar",
             "voice": "matcha-zh-baker|piper-en_US-lessac-medium|piper-ar_JO-kareem-medium",
             "rate": 1.0}
  response: {"id": "...", "ok": true, "sampleRate": 22050,
             "wavBase64": "<base64 WAV PCM16 mono>", "genMs": 123}
  error:    {"id": "...", "ok": false, "error": "..."}

First line on stdout after startup: {"ready": true}

Model layout under <modelDir> (defaults match the OSS researcher's test rig):
  matcha-icefall-zh-baker/model-steps-3.onnx + lexicon.txt + tokens.txt + dict/
  vocos-22khz-univ.onnx
  vits-piper-en_US-lessac-medium/en_US-lessac-medium.onnx (+ .onnx.json, tokens.txt)
  lexicon-en-us.txt
  vits-piper-ar_JO-kareem-medium/ar_JO-kareem-medium.onnx (+ .onnx.json)

Notes (from OSS research 2026-12-12):
- zh: Sherpa Matcha + Vocos vocoder (zh-baker training data is non-commercial;
  re-check the licence before any commercial use).
- en: Sherpa VITS (Piper voice) + lexicon-en-us.txt (sherpa 2.x requires a lexicon).
- ar: Piper native (piper_tts) because sherpa 2.x ships no Arabic lexicon.
- All models are lazy-loaded per language on first use, then kept resident.
- 1 CPU measured RTF 0.12-0.20; load ~0.5-2.7s per voice (first request only).

Usage: python3 sherpaTtsBridge.py <modelDir>
Requires: sherpa-onnx, piper_tts, numpy (soundfile NOT required).
"""
import base64
import io
import json
import os
import sys
import time
import wave

MODEL_DIR = sys.argv[1] if len(sys.argv) > 1 else ""


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def wav_bytes_pcm16(samples_f32, sample_rate):
    """float32 [-1, 1] -> WAV bytes (PCM16 mono)."""
    import numpy as np

    pcm = (np.asarray(samples_f32, dtype=np.float32) * 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class TtsEngines:
    def __init__(self, model_dir):
        self.model_dir = model_dir
        self._sherpa = None
        self._zh = None
        self._en = None
        self._ar = None

    def _import_sherpa(self):
        if self._sherpa is None:
            import sherpa_onnx

            self._sherpa = sherpa_onnx
        return self._sherpa

    def _zh_engine(self):
        if self._zh is None:
            sherpa_onnx = self._import_sherpa()
            d = os.path.join(self.model_dir, "matcha-icefall-zh-baker")
            cfg = sherpa_onnx.OfflineTtsConfig(
                model=sherpa_onnx.OfflineTtsModelConfig(
                    matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(
                        acoustic_model=os.path.join(d, "model-steps-3.onnx"),
                        vocoder=os.path.join(self.model_dir, "vocos-22khz-univ.onnx"),
                        lexicon=os.path.join(d, "lexicon.txt"),
                        tokens=os.path.join(d, "tokens.txt"),
                        data_dir=os.path.join(d, "dict"),
                    ),
                    num_threads=1,
                    debug=False,
                ),
                max_num_sentences=1,
            )
            self._zh = sherpa_onnx.OfflineTts(cfg)
        return self._zh

    def _en_engine(self):
        if self._en is None:
            sherpa_onnx = self._import_sherpa()
            d = os.path.join(self.model_dir, "vits-piper-en_US-lessac-medium")
            cfg = sherpa_onnx.OfflineTtsConfig(
                model=sherpa_onnx.OfflineTtsModelConfig(
                    vits=sherpa_onnx.OfflineTtsVitsModelConfig(
                        model=os.path.join(d, "en_US-lessac-medium.onnx"),
                        lexicon=os.path.join(self.model_dir, "lexicon-en-us.txt"),
                        tokens=os.path.join(d, "tokens.txt"),
                        data_dir="",
                    ),
                    num_threads=1,
                    debug=False,
                ),
                max_num_sentences=1,
            )
            self._en = sherpa_onnx.OfflineTts(cfg)
        return self._en

    def _ar_engine(self):
        if self._ar is None:
            try:
                from piper_tts import PiperVoice
            except ImportError:
                from piper import PiperVoice  # piper_tts < 2.0 name
            d = os.path.join(self.model_dir, "vits-piper-ar_JO-kareem-medium")
            self._ar = PiperVoice.load(
                os.path.join(d, "ar_JO-kareem-medium.onnx"),
                config_path=os.path.join(d, "ar_JO-kareem-medium.onnx.json"),
            )
        return self._ar

    def synthesize(self, text, language, voice, rate):
        """Returns (wav_bytes, sample_rate, gen_ms, load_ms).
        load_ms = lazy model load on first use of a language (0 when warm)."""
        lang = (language or "en").lower().split("-")[0]
        if lang not in ("zh", "en", "ar"):
            lang = "en"
        speed = 1.0 / max(0.5, min(2.0, float(rate or 1.0)))
        t_load0 = time.time()
        if lang == "zh":
            engine = self._zh_engine()
        elif lang == "en":
            engine = self._en_engine()
        else:
            engine = self._ar_engine()
        load_ms = (time.time() - t_load0) * 1000.0
        t0 = time.time()
        if lang == "zh":
            audio = engine.generate(text, sid=0, speed=float(rate or 1.0))
            wav = wav_bytes_pcm16(audio.samples, audio.sample_rate)
            return wav, int(audio.sample_rate), (time.time() - t0) * 1000.0, load_ms
        if lang == "en":
            audio = engine.generate(text, sid=0, speed=float(rate or 1.0))
            wav = wav_bytes_pcm16(audio.samples, audio.sample_rate)
            return wav, int(audio.sample_rate), (time.time() - t0) * 1000.0, load_ms
        # ar: piper native (piper_tts 2.x: rate via SynthesisConfig.length_scale = 1/rate)
        try:
            from piper_tts.config import SynthesisConfig

            syn_config = SynthesisConfig(length_scale=speed)
        except Exception:
            syn_config = None
        chunks = []
        for chunk in engine.synthesize(text, syn_config=syn_config):
            chunks.append(chunk.audio_int16_bytes)
        pcm = b"".join(chunks)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(int(engine.config.sample_rate))
            wf.writeframes(pcm)
        return buf.getvalue(), int(engine.config.sample_rate), (time.time() - t0) * 1000.0, load_ms


def main():
    if not MODEL_DIR or not os.path.isdir(MODEL_DIR):
        log(f"sherpaTtsBridge: model dir missing: {MODEL_DIR!r}")
        print(json.dumps({"ready": False, "error": f"model dir missing: {MODEL_DIR}"}), flush=True)
        sys.exit(2)
    engines = TtsEngines(MODEL_DIR)
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as e:
            print(json.dumps({"id": "", "ok": False, "error": f"bad json: {e}"}), flush=True)
            continue
        rid = str(req.get("id", ""))
        try:
            text = str(req.get("text", "")).strip()
            if not text:
                raise ValueError("empty text")
            wav, sr, gen_ms, load_ms = engines.synthesize(
                text,
                str(req.get("language", "en")),
                str(req.get("voice", "")),
                float(req.get("rate", 1.0) or 1.0),
            )
            print(
                json.dumps(
                    {
                        "id": rid,
                        "ok": True,
                        "sampleRate": sr,
                        "wavBase64": base64.b64encode(wav).decode("ascii"),
                        "genMs": round(gen_ms, 1),
                        "loadMs": round(load_ms, 1),
                    }
                ),
                flush=True,
            )
        except Exception as e:
            log(f"sherpaTtsBridge error id={rid}: {e}")
            print(json.dumps({"id": rid, "ok": False, "error": str(e)}), flush=True)


if __name__ == "__main__":
    main()
