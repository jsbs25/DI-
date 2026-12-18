/**
 * 独一图书馆 PDF 双阶段极速识字引擎（Stage 1 零空等流式首出 + Stage 2 静默后台精校）。
 *
 * - Stage 1（0ms 起跑）：
 *   1) 主路直连低延迟视觉流式接口（Gemini Interactions API `thinking_level: minimal`），
 *      遇到 429 立刻触发熔断冷却（绝不傻等 SDK 32 秒重试！）；
 *   2) 极速视觉并行/接管通道（`nvidia/nemotron-3.5-super-vl:free` 流式多模态视觉，0ms 接管），
 *      实测亚秒级开始流式出字，首段文字立即可读可点词；
 * - Stage 2（后台静默精校）：
 *   纯文本级高速校勘（`nvidia/nemotron-3.5-lightning:free` / Gemini minimal），
 *   修复古典阿语形近字误识、断行粘连与段落层次，严格防幻觉长度比例守卫。
 */

import { GoogleGenAI } from '@google/genai';

const FAST_OCR_MODEL = 'gemini-3.5-flash-lite';
const FAST_GATEWAY_URL = 'https://api.kilo.ai/api/gateway/v1/chat/completions';
const FAST_GATEWAY_VISION_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const FAST_GATEWAY_TEXT_MODEL = 'nvidia/nemotron-3.5-lightning:free';
const MAX_IMAGE_BASE64_CHARS = 7_500_000; // ~5.5MB raw JPEG/PNG hard safety limit

let geminiOcrCooldownUntil = 0;
let ocrGenAiClient: GoogleGenAI | null = null;

function getOcrGenAi(): GoogleGenAI | null {
  if (Date.now() < geminiOcrCooldownUntil) return null;
  if (ocrGenAiClient) return ocrGenAiClient;
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) return null;
  ocrGenAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return ocrGenAiClient;
}

function recordOcrGeminiQuotaError(err: any): void {
  const msg = String(err?.message || '');
  if (err?.status === 429 || /429|rate limit|quota/i.test(msg)) {
    const isDaily = /per day|daily|rpd/i.test(msg);
    geminiOcrCooldownUntil = Date.now() + (isDaily ? 15 * 60_000 : 60_000);
  }
}

export function parseOcrImagePayload(raw: string): { mimeType: string; data: string; dataUrl: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_BASE64_CHARS) return null;
  const match = trimmed.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (match) {
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const data = match[2].replace(/\s+/g, '');
    return data.length >= 120 ? { mimeType, data, dataUrl: `data:${mimeType};base64,${data}` } : null;
  }
  const stripped = trimmed.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]+$/.test(stripped) && stripped.length >= 120) {
    return { mimeType: 'image/jpeg', data: stripped, dataUrl: `data:image/jpeg;base64,${stripped}` };
  }
  return null;
}

async function streamVisionViaFastGateway(args: {
  dataUrl: string;
  systemInstruction: string;
  prompt: string;
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; text: string }> {
  try {
    const sig = args.signal
      ? AbortSignal.any([args.signal, AbortSignal.timeout(22_000)])
      : AbortSignal.timeout(22_000);
    const res = await fetch(FAST_GATEWAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: sig,
      body: JSON.stringify({
        model: FAST_GATEWAY_VISION_MODEL,
        max_tokens: 1800,
        temperature: 0,
        reasoning: { effort: 'none' },
        include_reasoning: false,
        stream: true,
        messages: [
          { role: 'system', content: args.systemInstruction },
          {
            role: 'user',
            content: [
              { type: 'text', text: args.prompt },
              { type: 'image_url', image_url: { url: args.dataUrl } },
            ],
          },
        ],
      }),
    });
    if (!res.ok || !res.body) return { ok: false, text: '' };
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let full = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (args.signal?.aborted) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const s = line.trim();
        if (!s.startsWith('data:') || s === 'data: [DONE]') continue;
        try {
          const j = JSON.parse(s.slice(5).trim());
          const delta = j?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            full += delta;
            args.onDelta(delta);
          }
        } catch {}
      }
    }
    return full.trim() ? { ok: true, text: full.trim() } : { ok: false, text: '' };
  } catch {
    return { ok: false, text: '' };
  }
}

/**
 * Stage 1: 零空等流式视觉 OCR（0ms 起跑，遇 429 瞬切极速视觉流，首段亚秒级上屏）。
 */
export async function streamFastVisionOcrStage1(args: {
  imageBase64: string;
  systemInstruction: string;
  prompt: string;
  onDelta: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; text: string }> {
  const parsedImg = parseOcrImagePayload(args.imageBase64);
  if (!parsedImg) return { ok: false, text: '' };

  const ai = getOcrGenAi();
  if (ai) {
    try {
      const streamPromise = ai.interactions.create({
        model: FAST_OCR_MODEL,
        input: [
          { type: 'text', text: args.prompt },
          { type: 'image', data: parsedImg.data, mime_type: parsedImg.mimeType },
        ],
        system_instruction: args.systemInstruction,
        generation_config: {
          thinking_level: 'minimal',
          temperature: 0,
          max_output_tokens: 1800,
        },
        stream: true,
        store: false,
      } as any);
      streamPromise.catch((err) => recordOcrGeminiQuotaError(err));

      // Hard 1.2s guard to prevent hidden SDK 32s 429 retry stalls
      const stream = await Promise.race([
        streamPromise,
        new Promise<null>((resolve) => {
          const t = setTimeout(() => resolve(null), 1200);
          args.signal?.addEventListener('abort', () => { clearTimeout(t); resolve(null); }, { once: true });
        }),
      ]);
      if (stream) {
        let full = '';
        for await (const chunk of stream as unknown as AsyncIterable<any>) {
          if (args.signal?.aborted) break;
          if (
            chunk?.event_type === 'content.delta' &&
            chunk?.delta?.type === 'text' &&
            typeof chunk.delta.text === 'string' &&
            chunk.delta.text
          ) {
            full += chunk.delta.text;
            args.onDelta(chunk.delta.text);
          }
        }
        if (full.trim()) return { ok: true, text: full.trim() };
      }
    } catch (err: any) {
      recordOcrGeminiQuotaError(err);
    }
  }

  if (args.signal?.aborted) return { ok: false, text: '' };

  // Ultra-fast multimodal streaming gateway takeover (zero 32s stall!)
  return await streamVisionViaFastGateway({
    dataUrl: parsedImg.dataUrl,
    systemInstruction: args.systemInstruction,
    prompt: args.prompt,
    onDelta: args.onDelta,
    signal: args.signal,
  });
}

/**
 * Stage 1 (Non-streaming): 用于预读与普通 JSON OCR 接口。
 */
export async function runFastVisionOcrStage1(args: {
  imageBase64: string;
  systemInstruction: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; text: string }> {
  let acc = '';
  const res = await streamFastVisionOcrStage1({
    ...args,
    onDelta: (d) => {
      acc += d;
    },
  });
  return { ok: res.ok, text: res.text || acc.trim() };
}

/**
 * Stage 2: 后台静默精校（阿拉伯语经典形近字修正、标音保留与干净段落重组）。
 * 严格保持原文忠实度：不翻译、不总结、不加任何说明；若字数漂移过大自动弃用并返回草稿。
 */
export async function refineOcrTextStage2(args: {
  draftText: string;
  language: string;
  bookTitle?: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  const draft = String(args.draftText || '').trim();
  if (draft.length < 40 || draft.length > 10_000) return null;

  const lang = String(args.language || '').toLowerCase();
  const isArabic = lang.startsWith('ar') || /[\u0600-\u06FF]{8,}/.test(draft);

  const systemInstruction = isArabic
    ? 'You are a Classical Arabic OCR proofreader. Fix ONLY obvious OCR character/dot confusions (e.g., ن/ت/ث, ب/ي, ح/خ/ج, ف/ق), broken word joins, and awkward line breaks inside paragraphs. Keep headings prefixed with "## " or "### " and blank lines between paragraphs. Preserve exact Arabic wording and any tashkeel. NEVER translate, summarize, add commentary, or omit sentences. Output ONLY the proofread text.'
    : 'You are a book OCR proofreader. Fix ONLY obvious OCR typos, broken line wraps inside paragraphs, and stray scan artifacts while preserving "## "/"### " headings and blank lines between paragraphs. NEVER translate, summarize, or add commentary. Output ONLY the proofread text.';

  const prompt = [
    args.bookTitle ? `Book: ${String(args.bookTitle).slice(0, 80)}` : '',
    draft,
  ]
    .filter(Boolean)
    .join('\n\n');

  const maxTokens = Math.min(2400, Math.ceil(draft.length * 1.4) + 200);
  let refined = '';

  const ai = getOcrGenAi();
  if (ai) {
    try {
      const p = ai.interactions.create({
        model: FAST_OCR_MODEL,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: 'minimal',
          temperature: 0,
          max_output_tokens: maxTokens,
        },
        store: false,
      } as any);
      p.catch((err) => recordOcrGeminiQuotaError(err));
      const interaction = await Promise.race([
        p,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
      ]);
      const outputs = Array.isArray((interaction as any)?.outputs) ? (interaction as any).outputs : [];
      for (let i = outputs.length - 1; i >= 0; i--) {
        if (outputs[i]?.type === 'text' && typeof outputs[i]?.text === 'string') {
          refined = outputs[i].text.trim();
          break;
        }
      }
    } catch (err: any) {
      recordOcrGeminiQuotaError(err);
    }
  }

  if (!refined && !args.signal?.aborted) {
    try {
      const sig = args.signal
        ? AbortSignal.any([args.signal, AbortSignal.timeout(7000)])
        : AbortSignal.timeout(7000);
      const res = await fetch(FAST_GATEWAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: sig,
        body: JSON.stringify({
          model: FAST_GATEWAY_TEXT_MODEL,
          max_tokens: maxTokens,
          temperature: 0,
          reasoning: { effort: 'none' },
          include_reasoning: false,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (res.ok) {
        const json: any = await res.json().catch(() => null);
        refined = String(json?.choices?.[0]?.message?.content || '').trim();
      }
    } catch {}
  }

  if (!refined) return null;
  const ratio = refined.length / Math.max(1, draft.length);
  if (ratio < 0.65 || ratio > 1.35) return null;
  return refined;
}
