/**
 * ONE LIVE INTELLIGENCE — A4 接线开关（livePipelineConfig）
 *
 * 切流方式（a4-wiring-plan-2026-12-12.md §4）：先加新层、再切流量，
 * 旧路保留可回退。本文件只做开关解析，不建任何实例、不碰旧链路。
 *
 * - `ONE_LIVE_PIPELINE`：`legacy`（默认）| `shadow` | `new`。
 *   - `legacy`：旧路原样，新链路代码不执行（不建实例）。
 *   - `shadow`：旧路照常出结果；新链路并行跑全程，结果只记
 *     metrics/日志，不下发、不落库、不进 TTS、不影响用户输出。
 *   - `new`：新链路出结果；旧路保留，任一环节异常当场切回旧路。
 * - 每会话覆盖：`session.init` 可选字段 `preferPipeline`，有则优先于
 *   环境变量（单会话灰度验证，不影响其他用户）。
 * - 未识别的取值一律按 `legacy` 处理（安全默认，绝不因配错开关切流）。
 *
 * 回滚：环境变量改回 `legacy` 并重启即恢复旧路（旧路一行未删）。
 *
 * ASR 模型路径（免费免钥匙，模型文件不随仓库走，见 asr/models/README.md）：
 * - `ONE_LIVE_ASR_MODEL_DIR`：Sherpa 流式模型目录。
 * - `ONE_LIVE_VAD_MODEL`：Silero VAD 模型文件。
 * - `ONE_LIVE_PYTHON_BIN`：sidecar Python（默认 python3）。
 * - `ONE_LIVE_WHISPER_MODEL`：faster-whisper 模型名（默认 tiny）。
 */

export type LivePipelineMode = 'legacy' | 'shadow' | 'new';

export function parseLivePipelineMode(raw: unknown): LivePipelineMode {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'new' || v === 'live-new') return 'new';
  if (v === 'shadow' || v === 'live-shadow') return 'shadow';
  return 'legacy';
}

/** 环境变量开关（默认 legacy）。每次调用现读，方便测试与运维核对。 */
export function envLivePipelineMode(env: NodeJS.ProcessEnv = process.env): LivePipelineMode {
  return parseLivePipelineMode(env.ONE_LIVE_PIPELINE);
}

/**
 * 解析某次 session.init 的实际模式：preferPipeline 显式给出合法值时
 * 优先于环境变量；没给或给的是无法识别的值则用环境变量。
 * 注意：preferPipeline='legacy' 也是显式选择，必须能盖住 env 的 new/shadow。
 */
export function resolveLivePipelineMode(
  preferPipeline: unknown,
  env: NodeJS.ProcessEnv = process.env,
): LivePipelineMode {
  const v = String(preferPipeline ?? '').trim().toLowerCase();
  if (v === 'legacy' || v === 'new' || v === 'shadow' || v === 'live-new' || v === 'live-shadow') {
    return parseLivePipelineMode(v);
  }
  return envLivePipelineMode(env);
}

export interface LiveAsrPaths {
  pythonBin: string;
  sherpaModelDir: string;
  vadModel: string;
  fasterWhisperModel: string;
  /** CORRECTION 第二遍复核（默认开；ONE_LIVE_CORRECTION=0 关闭）。 */
  correction: boolean;
}

export function liveAsrPaths(env: NodeJS.ProcessEnv = process.env): LiveAsrPaths {
  return {
    pythonBin: String(env.ONE_LIVE_PYTHON_BIN || 'python3'),
    sherpaModelDir: String(
      env.ONE_LIVE_ASR_MODEL_DIR ||
        'server/live-audio/asr/models/streaming-zipformer-small-bilingual-zh-en',
    ),
    vadModel: String(env.ONE_LIVE_VAD_MODEL || 'server/live-audio/asr/models/silero_vad.onnx'),
    fasterWhisperModel: String(env.ONE_LIVE_WHISPER_MODEL || 'tiny'),
    correction: String(env.ONE_LIVE_CORRECTION ?? '1') !== '0',
  };
}
