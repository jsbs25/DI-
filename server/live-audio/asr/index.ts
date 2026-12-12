/**
 * ONE LIVE INTELLIGENCE — Milestone 3: ASR Provider 架构入口。
 *
 * 免费免钥匙基底：Sherpa-ONNX 流式 Zipformer（中英主路）+
 * faster-whisper tiny（阿语整句路）+ Silero VAD。付费/要钥匙的
 * 云端 ASR 一律不接。
 *
 * 模型文件不随仓库走（体积原因）：部署时按 `models/README.md`
 * 下载到配置目录，`available()` 会在启动时如实报告缺失。
 */

export * from './types.ts';
export * from './segmentLedger.ts';
export * from './sidecarProcess.ts';
export * from './sherpaStreamingProvider.ts';
export * from './fasterWhisperProvider.ts';
export * from './router.ts';

import { FasterWhisperProvider } from './fasterWhisperProvider.ts';
import { SherpaStreamingProvider } from './sherpaStreamingProvider.ts';
import { AsrRouter } from './router.ts';

export interface DefaultRouterOptions {
  pythonBin?: string;
  sherpaModelDir: string;
  vadModel: string;
  fasterWhisperModel?: string;
}

/** 用同一组模型路径建一个标准路由器（中英流式 + 阿语整句）。 */
export function createDefaultRouter(options: DefaultRouterOptions): AsrRouter {
  return new AsrRouter({
    streaming: new SherpaStreamingProvider({
      pythonBin: options.pythonBin,
      modelDir: options.sherpaModelDir,
      vadModel: options.vadModel,
    }),
    segment: new FasterWhisperProvider({
      pythonBin: options.pythonBin,
      model: options.fasterWhisperModel ?? 'tiny',
      vadModel: options.vadModel,
    }),
  });
}
