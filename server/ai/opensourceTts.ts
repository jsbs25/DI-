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
