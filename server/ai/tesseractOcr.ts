/**
 * 开源 Tesseract OCR 客户端（2026-12-01 Boss 拍板「现在就接上」）。
 *
 * 架构：VPS（与真浏览器同机）常驻 Tesseract 小服务 one-tesseract-ocr（:8795，
 * 原生 tesseract 5.3.4 + ara/eng，OMP_THREAD_LIMIT=1、串行、Nice 低优先级），
 * 本模块只做签名调用 + 置信度闸门判定；任何失败/超时/不达标都返回 null，
 * 由书库 OCR 接口调用方自动回落现有视觉模型链，用户无感。
 * 付费调用恒 0（开源本地识别，无外部计费接口、无额度消耗）。
 *
 * 实测依据（~/workspace/one-oss-eval/tesseract-realpage-report-2026-12-01.md）：
 * 856 页《تقريرات الرافعي》第 8 页（1100px 渲染图）：CER 1.6%、平均词置信 90.3、
 * 低置信(<60)词占比 1.8%、原生 2.3s CPU/页、峰值内存 37MB。
 * 闸门（报告定版）：平均词置信 ≥85 且低置信词占比 ≤10% 才采用 Tesseract 结果；
 * 不达标（斜拍照片、重污损页等）走视觉模型老路。
 *
 * 开关：env ONE_TESSERACT_OCR=0 关闭（回滚）；默认开。
 */
import { signVpsRequest } from '../agentWorkspace/remoteContainerRunner.ts';

export type TesseractLanguage = 'ara' | 'eng' | 'ara+eng' | 'chi_sim';

export function resolveTesseractLanguage(language: unknown): TesseractLanguage | null {
  const value = String(language || '').toLowerCase().trim();
  if (value.startsWith('ar')) return 'ara';
  if (value.startsWith('en')) return 'eng';
  if (value.startsWith('zh') || value.startsWith('chi')) return 'chi_sim';
  if (!value || value === 'auto') return 'ara+eng';
  return null;
}

export interface TesseractOcrResult {
  text: string;
  avgConf: number; // 0..100 平均词置信
  lowConfRatio: number; // 0..1 置信 <60 的词占比
  wordCount: number;
  ms: number; // VPS 侧识别耗时
}

export const TESSERACT_GATE_MIN_AVG_CONF = 85;
export const TESSERACT_GATE_MAX_LOW_CONF_RATIO = 0.1;
export const TESSERACT_GATE_MIN_WORDS = 10;

export function tesseractOcrEnabled(): boolean {
  return String(process.env.ONE_TESSERACT_OCR || '').trim() !== '0';
}

/** 置信度闸门：达标才采用 Tesseract 结果，不达标由调用方回落视觉模型。 */
export function tesseractGatePasses(r: TesseractOcrResult | null): boolean {
  if (!r) return false;
  if (!r.text || r.text.trim().length < 20) return false;
  if (r.wordCount < TESSERACT_GATE_MIN_WORDS) return false;
  if (r.avgConf < TESSERACT_GATE_MIN_AVG_CONF) return false;
  if (r.lowConfRatio > TESSERACT_GATE_MAX_LOW_CONF_RATIO) return false;
  return true;
}

/** 由 VPS agent 地址推导 OCR 服务地址（同主机 :8795）；env 可整体覆盖。 */
export function tesseractOcrUrl(vpsAgentUrl: string): string {
  const override = String(process.env.ONE_TESSERACT_OCR_URL || '').trim().replace(/\/+$/, '');
  if (override) return override;
  const raw = String(vpsAgentUrl || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.port = '8795';
    u.pathname = '';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * 调 VPS Tesseract 服务识别一张页图。超时默认 25s（原生识别实测 2.3s CPU，
 * VPS 忙时 Nice 低优先级 + 串行排队可达 20s+，另加跨洋传输；2026-12-03
 * 转文字修复由 15s 抬到 25s，避免排队中的请求被客户端先掐死）。
 * 任何失败返回 null（调用方回落视觉模型），绝不抛错、绝不假成功。
 */
export async function ocrPageViaTesseract(opts: {
  imageBase64: string;
  lang: TesseractLanguage;
  vpsAgentUrl: string;
  secret: string;
  timeoutMs?: number;
}): Promise<TesseractOcrResult | null> {
  if (!tesseractOcrEnabled()) return null;
  const base = tesseractOcrUrl(opts.vpsAgentUrl);
  const secret = String(opts.secret || '').trim();
  const imageBase64 = String(opts.imageBase64 || '').trim();
  if (!base || !secret || imageBase64.length < 200) return null;

  const body = JSON.stringify({ imageBase64, lang: opts.lang });
  const { timestamp, signature } = signVpsRequest(secret, body);
  try {
    const res = await fetch(`${base}/ocr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-One-Timestamp': timestamp,
        'X-One-Signature': signature,
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    if (!data?.ok || typeof data.text !== 'string') return null;
    const avgConf = Number(data.avgConf);
    const lowConfRatio = Number(data.lowConfRatio);
    const wordCount = Number(data.wordCount);
    if (!Number.isFinite(avgConf) || !Number.isFinite(lowConfRatio) || !Number.isFinite(wordCount)) {
      return null;
    }
    return {
      text: data.text,
      avgConf,
      lowConfRatio,
      wordCount,
      ms: Number(data.ms) || 0,
    };
  } catch {
    return null;
  }
}
