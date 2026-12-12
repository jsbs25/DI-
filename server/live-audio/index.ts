/**
 * ONE LIVE INTELLIGENCE — Milestone 2/3: 服务端音频层入口。
 *
 * - `audioEngine.ts`：One Audio Engine（PCM16@16kHz 统一、缓冲、丢音检测、
 *   网络中断恢复、设备切换、输入状态监控、回声门）。
 * - `asr/`：ASR Provider 架构（Sherpa 流式中英主路 + faster-whisper
 *   阿语整句路 + 路由器 + 定稿账本）。
 *
 * 本目录只新增模块，不改现有链路：`/ws/interpreter` 的 Gemini Live
 * 主路与兜底路保持原样；M4–M6 再决定切流方式。
 */

export * from './audioEngine.ts';
export * as asr from './asr/index.ts';
