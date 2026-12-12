# ONE LIVE INTELLIGENCE — ASR 模型文件（不随仓库走）

本目录只放说明，不放权重。部署时下载到这里（或任意目录，
把路径传给 `SherpaStreamingProvider` / `FasterWhisperProvider`）。

## 需要的文件

| 文件 | 来源 | 体积 | 许可证 |
|---|---|---|---|
| `streaming-zipformer-small-bilingual-zh-en/`（int8 三件套 + `tokens.txt`） | Sherpa-ONNX 官方模型包 `sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16.tar.bz2`（内含 fp32 + int8 两套，部署只取 int8 三件套约 50MB） | 约 50MB | Apache-2.0 |
| `silero_vad.onnx` | Silero VAD v6（sherpa-onnx 模型包内自带） | 约 1.2MB | MIT |
| faster-whisper `tiny` | 首次运行由 faster-whisper 自动从 Hugging Face 缓存（`Systran/faster-whisper-tiny`，76MB） | 76MB | MIT |

## Python 运行时

`python3 -m pip install sherpa-onnx==2.0.3 faster-whisper==1.2.1 soundfile numpy`
（M2/M3 实测用的版本；`soundfile`/`numpy` 只在 bench 脚本里用，
sidecar 本身只需要 `sherpa_onnx` / `faster_whisper` + `numpy`。）

## 校验

`SherpaStreamingProvider.available()` / `FasterWhisperProvider.available()`
会在启动时检查模型文件与 Python 运行时是否齐全；缺失时明确报错，
绝不建立“假连接”（审计 F2 的教训）。

## 明确不接的

- 阿语真流式大模型（多语言 Zipformer 341MB / Nemotron 684MB /
  Qwen3-ASR 878MB）：1G VPS 装不下，等 2G 机器再议。
- Whisper small/medium/large：同上，1G VPS 不可行。
- 任何要注册拿钥匙、按量付费的云端 ASR。
