/**
 * ONE LIVE INTELLIGENCE — 服务端音频层入口。
 *
 * - `audioEngine.ts`：One Audio Engine（PCM16@16kHz 统一、缓冲、丢音检测、
 *   网络中断恢复、设备切换、输入状态监控、回声门）。
 * - `asr/`：ASR Provider 架构（Sherpa 流式中英主路 + faster-whisper
 *   阿语整句路 + 路由器 + 定稿账本）。
 * - `segmentManager.ts` / `translationEngine.ts` / `subtitleManager.ts` /
 *   `ttsProvider.ts` / `languageIntelligence.ts` / `perfMonitor.ts`：
 *   断句、翻译、字幕、TTS 队列、学习卡片、性能健康。
 * - `livePipeline.ts` + `livePipelineConfig.ts`（A4 接线）：集成层与
 *   切流开关 `ONE_LIVE_PIPELINE=legacy|shadow|new`（默认 legacy，
 *   旧路 `/ws/interpreter` Gemini Live 主路与兜底路保留可回退）。
 */

export * from './audioEngine.ts';
export * as asr from './asr/index.ts';
export * from './segmentManager.ts';
export * from './translationEngine.ts';
export * from './subtitleManager.ts';
export * from './ttsProvider.ts';
export * from './languageIntelligence.ts';
export * from './perfMonitor.ts';
export * from './livePipelineConfig.ts';
export * from './livePipeline.ts';
