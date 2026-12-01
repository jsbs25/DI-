/**
 * 开源像真人声音（Piper）客户端 — 2026-12-01 Boss 拍板「接入吧，要像真人」，
 * 阿语用他点名的第一个样本（Piper ar_JO-kareem-medium）。
 *
 * 架构：VPS（与真浏览器同机）常驻 Piper 小服务 one-piper-tts（:8792），
 * 本模块只做签名调用 + 校验；任何失败/超时/不支持都返回 null，
 * 由 /api/ai/tts 调用方自动回落现有谷歌（Gemini）链，用户无感。
 * 付费调用恒 0（开源本地合成，无外部计费接口）。
 *
 * 声音与许可证（评估报告 ~/workspace/one-oss-eval/opensource-tts-report-2026-12-01.md）：
 * - 阿 ar_JO-kareem-medium：数据集许可证未声明（风险已向 Boss 说明，他仍点名接入）
 * - 中 zh_CN-chaowen-medium：CC0
 * - 英 en_US-joe-medium：CC0；英式 en_GB-cori-medium：公共领域
 * 引擎 Piper 本身 GPL-3.0（独立进程调用，不链接进本站代码）。
 */
import { signVpsRequest } from '../agentWorkspace/remoteContainerRunner.ts';

export type OpensourceTtsLang = 'ar' | 'zh' | 'en';

export interface OpensourceTtsResult {
  wav: Buffer;
  voice: string;
  latencyMs: number;
}

/** 文本脚本判语种：阿拉伯字母 > 汉字 > 拉丁字母；判不出用传入 lang 兜底。 */
export function detectOpensourceTtsLang(text: string, langParam: unknown): OpensourceTtsLang | null {
  const t = String(text || '');
  if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(t)) return 'ar';
  if (/[\u4E00-\u9FFF\u3400-\u4DBF]/.test(t)) return 'zh';
  const p = String(langParam || '').trim().toLowerCase();
  if (p === 'ar' || p === 'zh' || p === 'en') return p;
  if (/[A-Za-z]/.test(t)) return 'en';
  return null;
}

/** Piper 只有阿/中/英(+英式)声音；其他发音变体 locale 不走开源，回落谷歌。 */
export function opensourceTtsLocaleOk(locale: string): boolean {
  return ['', 'ar-SA', 'en-US', 'en-GB', 'zh-CN', 'zh-TW'].includes(locale);
}

/** 由 VPS agent 地址推导 TTS 服务地址（同主机 :8792）；env 可整体覆盖。 */
export function opensourceTtsUrl(vpsAgentUrl: string): string {
  const override = String(process.env.ONE_OPENSOURCE_TTS_URL || '').trim().replace(/\/+$/, '');
  if (override) return override;
  const raw = String(vpsAgentUrl || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.port = '8792';
    u.pathname = '';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * 调 VPS Piper 服务合成一段 WAV（24kHz 单声道 PCM16）。
 * 超时按语种/长度给：阿英暖机实测 0.2–0.7s、冷载 ~2s；中文冷载（含 G2P）约 4–7s，
 * 故中文超时给 10s（2026-12-01 排查：7s 在 VPS 忙时冷载超时回落谷歌，用户听不到
 * 开源声音；暖机后 1.4s 内出声），其余 4–10s。
 */
/** Piper 服务健康探针（实时语音会话建立时用）：不可达/签名不对返回 false，调用方回落谷歌原声。 */
export async function checkOpensourceTtsHealth(opts: {
  vpsAgentUrl: string;
  secret: string;
}): Promise<boolean> {
  const base = opensourceTtsUrl(opts.vpsAgentUrl);
  const secret = String(opts.secret || '').trim();
  if (!base || !secret) return false;
  try {
    const { timestamp, signature } = signVpsRequest(secret, '');
    const res = await fetch(`${base}/health`, {
      headers: { 'X-One-Timestamp': timestamp, 'X-One-Signature': signature },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return false;
    const data: any = await res.json().catch(() => null);
    return data?.ok === true;
  } catch {
    return false;
  }
}

export interface OpensourceTtsStreamResult {
  chunksSent: number;
  voice: string;
  firstChunkMs: number;
}

/**
 * 流式合成一段 24kHz L16 PCM（实时语音用）：VPS /synthesize-stream 逐 chunk 返回，
 * 本函数边收边以 base64 回调 onChunk（与 streamTtsPcmChunks 同口径，可直接下发 WS）。
 * 首字节超时按语种给（中文冷载含 G2P 约 7–11s，给 12s；其余 6s）；失败/无数据返回
 * chunksSent=0，由调用方回落谷歌流式 TTS。signal 中止（用户打断）立即断开上游。
 */
export async function streamOpensourceTtsPcm(opts: {
  text: string;
  lang: OpensourceTtsLang;
  locale?: string;
  vpsAgentUrl: string;
  secret: string;
  signal?: AbortSignal;
  onChunk: (base64Pcm24k: string) => void;
}): Promise<OpensourceTtsStreamResult> {
  const base = opensourceTtsUrl(opts.vpsAgentUrl);
  const secret = String(opts.secret || '').trim();
  const text = String(opts.text || '').trim();
  if (!base || !secret || !text || opts.signal?.aborted) {
    return { chunksSent: 0, voice: 'none', firstChunkMs: -1 };
  }
  const body = JSON.stringify({ text, lang: opts.lang, locale: opts.locale || '' });
  const { timestamp, signature } = signVpsRequest(secret, body);
  const firstByteTimeoutMs = opts.lang === 'zh' ? 12000 : 6000;
  const startedAt = Date.now();
  const ac = new AbortController();
  const onOuterAbort = () => ac.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  const firstByteTimer = setTimeout(() => ac.abort(), firstByteTimeoutMs);
  let chunksSent = 0;
  let firstChunkMs = -1;
  let voice = `piper-${opts.lang}`;
  try {
    const res = await fetch(`${base}/synthesize-stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
      },
      body,
      signal: ac.signal,
    });
    if (!res.ok || !res.body) return { chunksSent: 0, voice: 'none', firstChunkMs: -1 };
    voice = String(res.headers.get('x-one-tts-voice') || voice);
    const reader = res.body.getReader();
    let pending = Buffer.alloc(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;
      if (firstChunkMs < 0) {
        firstChunkMs = Date.now() - startedAt;
        clearTimeout(firstByteTimer);
      }
      pending = Buffer.concat([pending, Buffer.from(value)]);
      // PCM16 必须偶数字节对齐；攒够约 8KB 再下发，尾巴留到下一轮
      while (pending.length >= 8192) {
        const cut = pending.length - (pending.length % 2);
        const piece = pending.subarray(0, Math.min(cut, 16384));
        pending = pending.subarray(piece.length);
        chunksSent += 1;
        opts.onChunk(piece.toString('base64'));
        if (opts.signal?.aborted) {
          try { await reader.cancel(); } catch {}
          return { chunksSent, voice, firstChunkMs };
        }
      }
    }
    const tailLen = pending.length - (pending.length % 2);
    if (tailLen > 0) {
      chunksSent += 1;
      opts.onChunk(pending.subarray(0, tailLen).toString('base64'));
    }
    return { chunksSent, voice, firstChunkMs };
  } catch {
    return { chunksSent, voice: chunksSent > 0 ? voice : 'none', firstChunkMs };
  } finally {
    clearTimeout(firstByteTimer);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export async function synthesizeOpensourceTts(opts: {
  text: string;
  lang: OpensourceTtsLang;
  locale?: string;
  vpsAgentUrl: string;
  secret: string;
}): Promise<OpensourceTtsResult | null> {
  const base = opensourceTtsUrl(opts.vpsAgentUrl);
  const secret = String(opts.secret || '').trim();
  const text = String(opts.text || '').trim();
  if (!base || !secret || !text) return null;

  const body = JSON.stringify({ text, lang: opts.lang, locale: opts.locale || '' });
  const { timestamp, signature } = signVpsRequest(secret, body);
  const timeoutMs =
    opts.lang === 'zh'
      ? 10000
      : Math.max(4000, Math.min(10000, 3000 + text.length * 25));
  const startedAt = Date.now();
  try {
    const res = await fetch(`${base}/synthesize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const wav = Buffer.from(await res.arrayBuffer());
    if (wav.length < 1000 || wav.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
    return {
      wav,
      voice: String(res.headers.get('x-one-tts-voice') || `piper-${opts.lang}`),
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return null;
  }
}
