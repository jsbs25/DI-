import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Modality } from '@google/genai';
import { getGeminiApiKey } from '../geminiClient.ts';
import { oneAiDb } from '../oneAi/db.ts';
import { store } from '../store.ts';

export type HubImageAspectRatio = '1:1' | '16:9' | '4:3' | '3:4' | '9:16';
export type HubImageStylePreset = 'natural' | 'sumi' | 'editorial' | 'photography' | 'architecture' | 'poster';

export interface GeneratedHubImage {
  id: string;
  fileName: string;
  url: string;
  mimeType: string;
  prompt: string;
  enhancedPrompt: string;
  caption: string;
  aspectRatio: HubImageAspectRatio;
  engineLabel: string;
  googleModel?: string;
  providerId?: string;
  latencyMs: number;
}

export interface GenerateHubImageInput {
  prompt: string;
  isZh: boolean;
  aspectRatio?: HubImageAspectRatio;
  stylePreset?: HubImageStylePreset | string;
  signal?: AbortSignal;
  mediaAttachments?: Array<{
    kind: 'image' | 'video' | 'document';
    name: string;
    mimeType: string;
    dataBase64: string;
  }>;
}

export const GENERATED_IMAGES_DIR = path.resolve(process.cwd(), 'data', 'ai-generated');

const STYLE_DIRECTIVES: Record<HubImageStylePreset, string> = {
  natural: '',
  sumi: 'Authentic museum-grade traditional Chinese Sumi-e ink wash painting on warm archival Xuan cotton paper (#F4F3EE), layered five-tone ink gradation (焦浓重淡清), expressive brushwork, generous breathing negative space, subtle vermilion seal accent, zero digital neon.',
  editorial: 'Refined magazine editorial illustration, crisp linework, muted archival museum palette, tactile cotton paper grain, timeless printmaking aesthetic.',
  photography: 'Natural-light medium-format editorial photography, 50mm lens, authentic film grain, subtle window lighting, crisp focus, rich material texture, zero oversaturation.',
  architecture: 'Architectural monograph photography, clean Swiss modernist lines, quiet daylight shadows, tactile limestone, linen and warm oak materials, balanced composition.',
  poster: 'Minimalist Swiss typographic museum exhibition poster aesthetic, strong visual focal subject, refined negative space, archival print ink texture.',
};

// Google Gemini / Nano Banana native image models (tried first if billing/quota is active)
const CURATED_GEMINI_IMAGE_MODELS: readonly string[] = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
];

interface CooldownEntry {
  until: number;
  reason: string;
}

const providerCooldowns = new Map<string, CooldownEntry>();
let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';
let lastWorkingEngine = '';
let lastWorkingModel = '';
let lastEngineError = '';
let lastAttemptDiagnostics: Array<{ provider: string; model: string; error: string }> = [];

export function resolveSafeGeneratedImagePath(fileName: string): string | null {
  const raw = String(fileName || '').trim();
  if (!raw || !/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(raw)) return null;
  const full = path.resolve(GENERATED_IMAGES_DIR, raw);
  if (!full.startsWith(GENERATED_IMAGES_DIR + path.sep)) return null;
  return full;
}

function getUsableGeminiKey(preferImageKey = false): string {
  const candidates = preferImageKey
    ? [process.env.GEMINI_IMAGE_API_KEY, getGeminiApiKey(), process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY]
    : [getGeminiApiKey(), process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY];
  for (const raw of candidates) {
    const k = String(raw || '').trim();
    if (k.length < 12) continue;
    if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) continue;
    return k;
  }
  return '';
}

function getGoogleDeveloperClient(apiKey: string): GoogleGenAI {
  if (cachedGeminiClient && cachedGeminiKey === apiKey) {
    return cachedGeminiClient;
  }
  cachedGeminiKey = apiKey;
  cachedGeminiClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedGeminiClient;
}

function readOptionalFreeKeyCreds() {
  let cfToken = '';
  let cfAccount = '';
  try {
    const cfForm = store.cloudflareImageCreds();
    cfToken = String(cfForm?.apiToken || '').trim();
    cfAccount = String(cfForm?.accountId || '').trim();
  } catch {
    cfToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
    cfAccount = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  }
  let hfToken = String(process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
  let zhipuKey = String(process.env.ZHIPU_API_KEY || '').trim();
  const siliconflowKey = String(process.env.SILICONFLOW_API_KEY || '').trim();
  const modelscopeKey = String(process.env.MODELSCOPE_API_KEY || '').trim();

  try {
    const cf = oneAiDb.getProviderWithCreds('workers_ai');
    if (cf?.hasApiKey && cf.apiKey) cfToken = cf.apiKey;
    if (cf?.accountId) cfAccount = cf.accountId;

    const hf = oneAiDb.getProviderWithCreds('huggingface');
    if (hf?.hasApiKey && hf.apiKey) hfToken = hf.apiKey;

    const zp = oneAiDb.getProviderWithCreds('zhipu');
    if (zp?.hasApiKey && zp.apiKey) zhipuKey = zp.apiKey;
  } catch {
    // ignore before db ready
  }

  return { cfToken, cfAccount, hfToken, zhipuKey, siliconflowKey, modelscopeKey };
}

function normalizeAspectRatio(ratio?: string): HubImageAspectRatio | null {
  if (ratio === '1:1' || ratio === '16:9' || ratio === '4:3' || ratio === '3:4' || ratio === '9:16') {
    return ratio;
  }
  return null;
}

function inferAspectRatioFromPrompt(prompt: string): HubImageAspectRatio {
  if (/9:16|手机竖屏|竖版壁纸|story|reels/i.test(prompt)) return '9:16';
  if (/16:9|横屏|宽屏|壁纸|电脑桌面|海报横版|landscape|widescreen|banner|wallpaper/i.test(prompt)) return '16:9';
  if (/3:4|竖屏|手机壁纸|海报|封面|portrait|vertical|poster/i.test(prompt)) return '3:4';
  if (/4:3|摄影|照片|明信片|photo/i.test(prompt)) return '4:3';
  return '1:1';
}

function dimensionsForAspect(ratio: HubImageAspectRatio): { width: number; height: number; zImageEnum: string; sizeStr: string } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720, zImageEnum: '1280x720 ( 16:9 )', sizeStr: '1344x768' };
    case '9:16':
      return { width: 720, height: 1280, zImageEnum: '720x1280 ( 9:16 )', sizeStr: '768x1344' };
    case '4:3':
      return { width: 1152, height: 864, zImageEnum: '1152x864 ( 4:3 )', sizeStr: '1152x864' };
    case '3:4':
      return { width: 864, height: 1152, zImageEnum: '864x1152 ( 3:4 )', sizeStr: '864x1152' };
    default:
      return { width: 1024, height: 1024, zImageEnum: '1024x1024 ( 1:1 )', sizeStr: '1024x1024' };
  }
}

export function isImageGenerationIntent(prompt: string): boolean {
  const clean = String(prompt || '').trim();
  if (!clean) return false;
  if (/^\/(draw|image|paint|画图|绘图)\b/i.test(clean)) return true;
  // Never steal code / SVG / diagram / webpage build tasks away from ArtifactCanvas
  if (/(mermaid|flowchart|uml|svg|echarts|chart\.js|html|css|react|tsx|jsx|代码|流程图|思维导图|架构图|网页|前端)/i.test(clean)) {
    return false;
  }
  return /(画一只|画一幅|画一张|画幅|画张|画个|画一个|帮我画|给我画|请画|画一下|画一段|绘制|画出来|生成图片|生成一张图|生成一幅|生成海报|生成壁纸|生成封面|画一幅画|ai\s*绘画|ai\s*画图|文生图|图生图|设计一张海报|做一张海报|做张壁纸|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?(?:image|illustration|artwork|painting)|make\s+(?:an?\s+)?(?:image|poster|wallpaper|artwork)|illustrate\s+)/i.test(
    clean,
  );
}

function stripDrawSlashPrefix(prompt: string): string {
  return String(prompt || '')
    .replace(/^\/(draw|image|paint|画图|绘图)\s*/i, '')
    .trim();
}

function isProviderInCooldown(id: string): boolean {
  const entry = providerCooldowns.get(id);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    providerCooldowns.delete(id);
    return false;
  }
  return true;
}

function setProviderCooldown(id: string, ms: number, reason: string): void {
  providerCooldowns.set(id, { until: Date.now() + ms, reason: reason.slice(0, 180) });
}

function withBoundedTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Image generation aborted'));
      return;
    }
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Image generation aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * Stage 1: Free Google Gemini Visual Prompt Art Director (uses free text tier!)
 * Converts any Chinese/English/Arabic drawing prompt (+ reference image) into a rich English visual prompt
 * so ALL downstream free open-weight image engines (Z-Image-Turbo, FLUX, Kolors, Pollinations) render accurately.
 */
async function directVisualPromptWithGoogle(
  input: GenerateHubImageInput,
  cleanPrompt: string,
): Promise<{ enhancedPrompt: string; aspectRatio: HubImageAspectRatio; caption: string }> {
  const explicitRatio = normalizeAspectRatio(input.aspectRatio);
  const fallbackRatio = explicitRatio || inferAspectRatioFromPrompt(cleanPrompt);
  const styleKey = (input.stylePreset && input.stylePreset in STYLE_DIRECTIVES
    ? input.stylePreset
    : 'natural') as HubImageStylePreset;
  const styleNote = STYLE_DIRECTIVES[styleKey];
  const fallbackEnhanced = styleNote ? `${cleanPrompt}. ${styleNote}` : cleanPrompt;
  const fallbackCaption = cleanPrompt.slice(0, 64);

  const apiKey = getUsableGeminiKey(false);
  if (!apiKey) {
    return { enhancedPrompt: fallbackEnhanced, aspectRatio: fallbackRatio, caption: fallbackCaption };
  }

  const ai = getGoogleDeveloperClient(apiKey);
  const refImages = (input.mediaAttachments || []).filter((m) => m.kind === 'image').slice(0, 2);
  const directorText = `User drawing request: "${cleanPrompt}"
${styleNote ? `Requested visual style direction: ${styleNote}` : ''}
${explicitRatio ? `User locked aspect ratio: ${explicitRatio}` : ''}
Task:
1. Convert the user's request${refImages.length > 0 ? ' (accurately incorporating visual details or requested edits from the attached reference image)' : ''} into a vivid, rich, concrete English image generation prompt (under 90 words, clearly stating the exact main subject first, followed by composition, lighting, colors, material texture, and style; no watermarks or text artifacts).
2. Choose the best aspect ratio from "1:1", "16:9", "4:3", "3:4", "9:16"${explicitRatio ? ` (must return "${explicitRatio}")` : ''}.
3. Write a brief 1-sentence ${input.isZh ? 'Chinese' : 'English'} gallery caption describing the artwork.
Return raw JSON only: {"enhancedPrompt":"...","aspectRatio":"...","caption":"..."}`;

  const parts: any[] = [
    ...refImages.map((img) => ({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 } })),
    { text: directorText },
  ];

  const directorModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-2.5-flash'] as const;

  for (const model of directorModels) {
    if (input.signal?.aborted) break;
    try {
      const resp = await withBoundedTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: { responseMimeType: 'application/json' },
        }),
        6000,
        input.signal,
      );
      const raw = String(resp.text || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) continue;
      const parsed = JSON.parse(jsonMatch[0]);
      const ratio = explicitRatio || normalizeAspectRatio(parsed.aspectRatio) || fallbackRatio;
      const enhancedPrompt = String(parsed.enhancedPrompt || '').trim();
      const caption = String(parsed.caption || '').trim();
      if (enhancedPrompt) {
        return {
          enhancedPrompt: enhancedPrompt.slice(0, 750),
          aspectRatio: ratio,
          caption: (caption || fallbackCaption).slice(0, 120),
        };
      }
    } catch {
      // try next fast Google text model
    }
  }

  return { enhancedPrompt: fallbackEnhanced, aspectRatio: fallbackRatio, caption: fallbackCaption };
}

interface RenderedImagePayload {
  buffer: Buffer;
  mimeType: string;
  engineLabel: string;
  providerId: string;
  modelName: string;
}

/**
 * Optional Tier 1A: Google Gemini / Nano Banana Native Image Generation
 * Automatically bypassed in 0ms for 15 minutes when free-tier returns 429 quota=0;
 * lights up automatically if user ever adds billing or GEMINI_IMAGE_API_KEY.
 */
async function tryGoogleGeminiNativeImage(opts: {
  prompt: string;
  aspectRatio: HubImageAspectRatio;
  refImages: Array<{ mimeType: string; dataBase64: string }>;
  diagnostics: Array<{ provider: string; model: string; error: string }>;
  signal?: AbortSignal;
}): Promise<RenderedImagePayload | null> {
  if (isProviderInCooldown('google_gemini_image')) return null;
  const apiKey = getUsableGeminiKey(true);
  if (!apiKey || opts.signal?.aborted) return null;

  const ai = getGoogleDeveloperClient(apiKey);
  const envModel = String(process.env.GEMINI_IMAGE_MODEL || process.env.IMAGE_MODEL || '').trim();
  const candidates = Array.from(new Set([envModel, ...CURATED_GEMINI_IMAGE_MODELS].filter(Boolean)));

  const promptText =
    opts.refImages.length > 0
      ? `Edit or reimagine the attached reference image according to this instruction: ${opts.prompt}. Aspect ratio: ${opts.aspectRatio}.`
      : `${opts.prompt}. Aspect ratio: ${opts.aspectRatio}. High-resolution, zero watermarks.`;

  const parts: any[] = [
    ...opts.refImages.map((img) => ({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 } })),
    { text: promptText },
  ];

  let quotaHits = 0;
  for (const model of candidates) {
    if (opts.signal?.aborted) return null;
    try {
      const resp = await withBoundedTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseModalities: [Modality.IMAGE, Modality.TEXT],
            imageConfig: { aspectRatio: opts.aspectRatio },
          } as any,
        }),
        28_000,
        opts.signal,
      );
      const candParts = resp?.candidates?.[0]?.content?.parts || [];
      for (const part of candParts as any[]) {
        const inline = part?.inlineData;
        if (inline?.data && typeof inline.data === 'string') {
          const buf = Buffer.from(inline.data, 'base64');
          if (buf.length > 2000) {
            return {
              buffer: buf,
              mimeType: String(inline.mimeType || 'image/png').split(';')[0].trim(),
              engineLabel: 'ONE 视觉画室',
              providerId: 'google_gemini',
              modelName: model,
            };
          }
        }
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      opts.diagnostics.push({ provider: 'google_gemini', model, error: msg.slice(0, 140) });
      if (/429|resource_exhausted|quota/i.test(msg)) {
        quotaHits += 1;
        // Free-tier Google accounts return 429 limit=0 across all image models; bail fast after 2 hits
        if (quotaHits >= 2) {
          setProviderCooldown('google_gemini_image', 15 * 60_000, 'Google free-tier image quota=0 (429)');
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Tier 1B: Free-Tier Cloud Keys (100% Free Daily Quotas when configured, zero watermark, ~2–5s)
 */
async function tryCloudflareFlux(
  prompt: string,
  _ratio: HubImageAspectRatio,
  creds: ReturnType<typeof readOptionalFreeKeyCreds>,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (!creds.cfToken || !creds.cfAccount || isProviderInCooldown('cloudflare_flux') || signal?.aborted) return null;
  // Cloudflare @cf/black-forest-labs/flux-1-schnell accepts { prompt, steps } (1-8); reject-safe fallback to { prompt }
  const payloads: Array<Record<string, unknown>> = [{ prompt, steps: 6 }, { prompt }];
  for (const body of payloads) {
    if (signal?.aborted) return null;
    try {
      const res = await fetchWithTimeout(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(creds.cfAccount)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${creds.cfToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        25_000,
        signal,
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        diagnostics.push({ provider: 'cloudflare', model: 'flux-1-schnell', error: `HTTP ${res.status}: ${txt.slice(0, 100)}` });
        if (res.status === 400) continue; // retry minimal { prompt } payload
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          setProviderCooldown('cloudflare_flux', 5 * 60_000, `HTTP ${res.status}`);
        }
        return null;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const json = (await res.json()) as { result?: { image?: string } };
        const b64 = json?.result?.image;
        if (b64) {
          const buf = Buffer.from(b64, 'base64');
          if (buf.length > 2000) {
            return { buffer: buf, mimeType: 'image/jpeg', engineLabel: 'ONE 视觉画室', providerId: 'cloudflare', modelName: 'flux-1-schnell' };
          }
        }
      } else if (ct.startsWith('image/')) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 2000) {
          return { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'ONE 视觉画室', providerId: 'cloudflare', modelName: 'flux-1-schnell' };
        }
      }
    } catch (err: any) {
      diagnostics.push({ provider: 'cloudflare', model: 'flux-1-schnell', error: String(err?.message || err).slice(0, 120) });
      return null;
    }
  }
  return null;
}

async function tryModelScopeImage(
  prompt: string,
  ratio: HubImageAspectRatio,
  creds: ReturnType<typeof readOptionalFreeKeyCreds>,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (!creds.modelscopeKey || isProviderInCooldown('modelscope') || signal?.aborted) return null;
  const { sizeStr } = dimensionsForAspect(ratio);
  for (const model of ['Tongyi-MAI/Z-Image-Turbo', 'MusePublic/489_ckpt_FLUX_1']) {
    if (signal?.aborted) return null;
    try {
      const res = await fetchWithTimeout(
        'https://api-inference.modelscope.cn/v1/images/generations',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.modelscopeKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model, prompt, size: sizeStr }),
        },
        35_000,
        signal,
      );
      if (!res.ok) {
        diagnostics.push({ provider: 'modelscope', model, error: `HTTP ${res.status}` });
        continue;
      }
      const data = (await res.json()) as { images?: Array<{ url?: string }>; data?: Array<{ url?: string; b64_json?: string }> };
      const b64 = data?.data?.[0]?.b64_json;
      if (b64) {
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > 2000) {
          return { buffer: buf, mimeType: 'image/png', engineLabel: 'ONE 视觉画室', providerId: 'modelscope', modelName: model };
        }
      }
      const imgUrl = data?.images?.[0]?.url || data?.data?.[0]?.url;
      if (imgUrl) {
        const imgRes = await fetchWithTimeout(imgUrl, { method: 'GET' }, 18_000, signal);
        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const ct = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
          if (buf.length > 2000) {
            return { buffer: buf, mimeType: ct, engineLabel: 'ONE 视觉画室', providerId: 'modelscope', modelName: model };
          }
        }
      }
    } catch (err: any) {
      diagnostics.push({ provider: 'modelscope', model, error: String(err?.message || err).slice(0, 120) });
    }
  }
  return null;
}

async function trySiliconFlowImage(
  prompt: string,
  ratio: HubImageAspectRatio,
  creds: ReturnType<typeof readOptionalFreeKeyCreds>,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (!creds.siliconflowKey || isProviderInCooldown('siliconflow') || signal?.aborted) return null;
  const { sizeStr } = dimensionsForAspect(ratio);
  for (const model of ['Kwai-Kolors/Kolors', 'black-forest-labs/FLUX.1-schnell']) {
    if (signal?.aborted) return null;
    try {
      const res = await fetchWithTimeout(
        'https://api.siliconflow.cn/v1/images/generations',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.siliconflowKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model, prompt, image_size: sizeStr }),
        },
        30_000,
        signal,
      );
      if (!res.ok) {
        diagnostics.push({ provider: 'siliconflow', model, error: `HTTP ${res.status}` });
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          setProviderCooldown('siliconflow', 10 * 60_000, `HTTP ${res.status}`);
          return null;
        }
        continue;
      }
      const data = (await res.json()) as { images?: Array<{ url?: string }>; data?: Array<{ url?: string }> };
      const imgUrl = data?.images?.[0]?.url || data?.data?.[0]?.url;
      if (imgUrl) {
        const imgRes = await fetchWithTimeout(imgUrl, { method: 'GET' }, 18_000, signal);
        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const ct = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
          if (buf.length > 2000) {
            return { buffer: buf, mimeType: ct, engineLabel: 'ONE 视觉画室', providerId: 'siliconflow', modelName: model };
          }
        }
      }
    } catch (err: any) {
      diagnostics.push({ provider: 'siliconflow', model, error: String(err?.message || err).slice(0, 120) });
    }
  }
  return null;
}

async function tryZhipuCogView(
  prompt: string,
  ratio: HubImageAspectRatio,
  creds: ReturnType<typeof readOptionalFreeKeyCreds>,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (!creds.zhipuKey || isProviderInCooldown('zhipu') || signal?.aborted) return null;
  const { sizeStr } = dimensionsForAspect(ratio);
  try {
    const res = await fetchWithTimeout(
      'https://open.bigmodel.cn/api/paas/v4/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${creds.zhipuKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'cogview-3-flash', prompt, size: sizeStr }),
      },
      28_000,
      signal,
    );
    if (!res.ok) {
      diagnostics.push({ provider: 'zhipu', model: 'cogview-3-flash', error: `HTTP ${res.status}` });
      return null;
    }
    const data = (await res.json()) as { data?: Array<{ url?: string }> };
    const imgUrl = data?.data?.[0]?.url;
    if (!imgUrl) return null;
    const imgRes = await fetchWithTimeout(imgUrl, { method: 'GET' }, 18_000, signal);
    if (!imgRes.ok) return null;
    const ct = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
    const buf = Buffer.from(await imgRes.arrayBuffer());
    return ct.startsWith('image/') && buf.length > 2000
      ? { buffer: buf, mimeType: ct, engineLabel: 'ONE 视觉画室', providerId: 'zhipu', modelName: 'cogview-3-flash' }
      : null;
  } catch (err: any) {
    diagnostics.push({ provider: 'zhipu', model: 'cogview-3-flash', error: String(err?.message || err).slice(0, 120) });
    return null;
  }
}

async function tryHuggingFaceRouterFlux(
  prompt: string,
  creds: ReturnType<typeof readOptionalFreeKeyCreds>,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (!creds.hfToken || isProviderInCooldown('hf_router') || signal?.aborted) return null;
  try {
    const res = await fetchWithTimeout(
      'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${creds.hfToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: prompt }),
      },
      30_000,
      signal,
    );
    if (!res.ok) {
      diagnostics.push({ provider: 'hf_router', model: 'FLUX.1-schnell', error: `HTTP ${res.status}` });
      if (res.status === 401 || res.status === 402 || res.status === 429) {
        setProviderCooldown('hf_router', 10 * 60_000, `HTTP ${res.status}`);
      }
      return null;
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    return ct.startsWith('image/') && buf.length > 2000
      ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'ONE 视觉画室', providerId: 'hf_router', modelName: 'FLUX.1-schnell' }
      : null;
  } catch (err: any) {
    diagnostics.push({ provider: 'hf_router', model: 'FLUX.1-schnell', error: String(err?.message || err).slice(0, 120) });
    return null;
  }
}

/**
 * Tier 2: 100% FREE Zero-Key Public GPU Gradio Spaces (Museum-Grade 1024px PNG/WebP, ZERO Watermark!)
 * Verified live:
 *  - Tongyi-MAI/Z-Image-Turbo (~6s, 1024px PNG, stunning Chinese Sumi-e & photography)
 *  - evalstate/flux1_schnell (~8s, FLUX.1-schnell)
 *  - multimodalart/flux-1-merged (~13s, 8-step FLUX.1-merged)
 *  - mrfakename/Z-Image-Turbo & laruss5/Z-Image-Turbo (Z-Image-Turbo mirrors)
 *  - black-forest-labs/FLUX.1-schnell (Official FLUX.1-schnell)
 *  - Efficient-Large-Model/SanaSprint (2-step ultra-fast Sana)
 */
interface FreeGradioSpaceSpec {
  id: string;
  baseUrl: string;
  endpoint: string;
  modelName: string;
  buildData: (prompt: string, ratio: HubImageAspectRatio) => unknown[];
}

const FREE_GRADIO_SPACES: readonly FreeGradioSpaceSpec[] = [
  {
    id: 'hf_space_tongyi_z_image_turbo',
    baseUrl: 'https://tongyi-mai-z-image-turbo.hf.space',
    endpoint: '/generate',
    modelName: 'Tongyi-MAI/Z-Image-Turbo',
    buildData: (prompt, ratio) => {
      const { zImageEnum } = dimensionsForAspect(ratio);
      const seed = Math.floor(Math.random() * 999_999);
      return [prompt, zImageEnum, seed, 8, 3, true, []];
    },
  },
  {
    id: 'hf_space_evalstate_flux',
    baseUrl: 'https://evalstate-flux1-schnell.hf.space',
    endpoint: '/infer',
    modelName: 'FLUX.1-schnell (evalstate)',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, 0, true, width, height, 4];
    },
  },
  {
    id: 'hf_space_merged_flux',
    baseUrl: 'https://multimodalart-flux-1-merged.hf.space',
    endpoint: '/infer',
    modelName: 'FLUX.1-merged',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, 0, true, width, height, 3.5, 8];
    },
  },
  {
    id: 'hf_space_mrfakename_z_image',
    baseUrl: 'https://mrfakename-z-image-turbo.hf.space',
    endpoint: '/generate_image',
    modelName: 'Z-Image-Turbo (mirror)',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, height, width, 9, 42, true];
    },
  },
  {
    id: 'hf_space_laruss_z_image',
    baseUrl: 'https://laruss5-z-image-turbo.hf.space',
    endpoint: '/generate_image',
    modelName: 'Z-Image-Turbo (mirror-2)',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, height, width, 9, 42, true];
    },
  },
  {
    id: 'hf_space_bfl_flux_schnell',
    baseUrl: 'https://black-forest-labs-flux-1-schnell.hf.space',
    endpoint: '/infer',
    modelName: 'black-forest-labs/FLUX.1-schnell',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, 0, true, width, height, 4];
    },
  },
  {
    id: 'hf_space_sanasprint',
    baseUrl: 'https://efficient-large-model-sanasprint.hf.space',
    endpoint: '/infer',
    modelName: 'SanaSprint-1.6B',
    buildData: (prompt, ratio) => {
      const { width, height } = dimensionsForAspect(ratio);
      return [prompt, '1.6B', 0, true, width, height, 4.5, 2];
    },
  },
];

async function trySingleFreeGradioSpace(
  spec: FreeGradioSpaceSpec,
  prompt: string,
  ratio: HubImageAspectRatio,
  hfToken: string,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<{ result: RenderedImagePayload | null; zeroGpuQuotaExhausted: boolean }> {
  if (isProviderInCooldown(spec.id) || signal?.aborted) {
    return { result: null, zeroGpuQuotaExhausted: false };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0',
  };
  if (hfToken) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  try {
    const postRes = await fetchWithTimeout(
      `${spec.baseUrl}/gradio_api/call${spec.endpoint}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ data: spec.buildData(prompt, ratio) }),
      },
      10_000,
      signal,
    );
    if (!postRes.ok) {
      const txt = await postRes.text().catch(() => '');
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: `POST ${postRes.status}: ${txt.slice(0, 90)}` });
      setProviderCooldown(spec.id, 3 * 60_000, `POST ${postRes.status}`);
      return { result: null, zeroGpuQuotaExhausted: false };
    }
    const postJson = (await postRes.json()) as { event_id?: string };
    const eventId = postJson?.event_id;
    if (!eventId) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: 'Missing event_id' });
      return { result: null, zeroGpuQuotaExhausted: false };
    }

    const sseRes = await fetchWithTimeout(
      `${spec.baseUrl}/gradio_api/call${spec.endpoint}/${encodeURIComponent(eventId)}`,
      { method: 'GET', headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined },
      28_000,
      signal,
    );
    const sseText = await sseRes.text();

    if (/ZeroGPU quota exceeded|exceeded your ZeroGPU|exceeded your GPU quota/i.test(sseText)) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: 'ZeroGPU IP quota exceeded' });
      return { result: null, zeroGpuQuotaExhausted: true };
    }

    if (/event:\s*error/i.test(sseText) && !/"url"\s*:\s*"https?:\/\//i.test(sseText)) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: `SSE error: ${sseText.slice(0, 120)}` });
      setProviderCooldown(spec.id, 2 * 60_000, 'SSE error');
      return { result: null, zeroGpuQuotaExhausted: false };
    }

    // Extract image URL from Gradio complete payload
    const urlMatch = sseText.match(/"url"\s*:\s*"(https?:\/\/[^"]+)"/);
    const imgUrl = urlMatch?.[1];
    if (!imgUrl) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: `No image URL in SSE (${sseText.slice(0, 100)})` });
      return { result: null, zeroGpuQuotaExhausted: false };
    }

    const imgRes = await fetchWithTimeout(
      imgUrl,
      { method: 'GET', headers: hfToken ? { Authorization: `Bearer ${hfToken}` } : undefined },
      18_000,
      signal,
    );
    if (!imgRes.ok) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: `Image download HTTP ${imgRes.status}` });
      return { result: null, zeroGpuQuotaExhausted: false };
    }
    const ct = (imgRes.headers.get('content-type') || 'image/png').toLowerCase();
    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (!ct.startsWith('image/') || buf.length < 2000) {
      diagnostics.push({ provider: spec.id, model: spec.modelName, error: `Invalid image payload (${ct}, ${buf.length}B)` });
      return { result: null, zeroGpuQuotaExhausted: false };
    }

    return {
      result: {
        buffer: buf,
        mimeType: ct.split(';')[0].trim(),
        engineLabel: 'ONE 视觉画室',
        providerId: spec.id,
        modelName: spec.modelName,
      },
      zeroGpuQuotaExhausted: false,
    };
  } catch (err: any) {
    diagnostics.push({ provider: spec.id, model: spec.modelName, error: String(err?.message || err).slice(0, 120) });
    return { result: null, zeroGpuQuotaExhausted: false };
  }
}

async function tryFreeGradioSpacesCluster(
  prompt: string,
  ratio: HubImageAspectRatio,
  hfToken: string,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload | null> {
  if (isProviderInCooldown('hf_zerogpu_cluster') || signal?.aborted) return null;

  // Put last working Gradio Space first so draws stay fast
  const ordered = [...FREE_GRADIO_SPACES].sort((a, b) => {
    if (a.id === lastWorkingEngine) return -1;
    if (b.id === lastWorkingEngine) return 1;
    return 0;
  });

  let consecutiveErrors = 0;
  for (const spec of ordered) {
    if (signal?.aborted) return null;
    const { result, zeroGpuQuotaExhausted } = await trySingleFreeGradioSpace(
      spec,
      prompt,
      ratio,
      hfToken,
      diagnostics,
      signal,
    );
    if (result) return result;
    if (zeroGpuQuotaExhausted) {
      setProviderCooldown('hf_zerogpu_cluster', 10 * 60_000, 'ZeroGPU shared IP quota exceeded');
      return null;
    }
    consecutiveErrors += 1;
    // Cap retries per turn so total latency stays crisp
    if (consecutiveErrors >= 4) break;
  }
  return null;
}

/**
 * Tier 3: Always-On Zero-Key Fallback (Pollinations.ai FLUX — works 24/7 with zero key)
 * Powered by Google Gemini English prompt direction so output faithfully matches the user's Chinese/English request.
 */
async function generateViaPollinationsFallback(
  prompt: string,
  ratio: HubImageAspectRatio,
  diagnostics: Array<{ provider: string; model: string; error: string }>,
  signal?: AbortSignal,
): Promise<RenderedImagePayload> {
  const { width, height } = dimensionsForAspect(ratio);
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 650))}?width=${width}&height=${height}&seed=${seed}&model=flux&nologo=true&enhance=false`;
  const res = await fetchWithTimeout(
    url,
    { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0' } },
    38_000,
    signal,
  );
  if (!res.ok) {
    diagnostics.push({ provider: 'pollinations', model: 'flux', error: `HTTP ${res.status}` });
    throw new Error(`Visual renderer returned HTTP ${res.status}`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('image/')) {
    diagnostics.push({ provider: 'pollinations', model: 'flux', error: `Non-image content-type: ${ct}` });
    throw new Error('Upstream did not return image content');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) {
    diagnostics.push({ provider: 'pollinations', model: 'flux', error: `Image too small (${buf.length}B)` });
    throw new Error('Generated image payload was unexpectedly small');
  }
  return {
    buffer: buf,
    mimeType: ct.split(';')[0].trim() || 'image/jpeg',
    engineLabel: 'ONE 视觉画室',
    providerId: 'pollinations',
    modelName: 'flux',
  };
}

/**
 * All-Free Multi-Engine Visual Studio Pipeline:
 *  1. Google Gemini Free Prompt Art Director (turns Chinese/Arabic/English + reference image into vivid English prompt)
 *  2. Tier 1: Configured Free-Tier Cloud Keys (Google Gemini if quota active -> Cloudflare Workers AI -> ModelScope -> SiliconFlow -> Zhipu -> HF Router)
 *  3. Tier 2: Zero-Key Free Public GPU Spaces (Tongyi Z-Image-Turbo, FLUX.1-schnell, FLUX.1-merged, SanaSprint — 1024px, ZERO watermark!)
 *  4. Tier 3: Always-On Zero-Key Emergency Fallback (Pollinations FLUX)
 */
export async function generateHubImage(input: GenerateHubImageInput): Promise<GeneratedHubImage> {
  const started = Date.now();
  const cleanPrompt = stripDrawSlashPrefix(input.prompt) || input.prompt;
  const refImages = (input.mediaAttachments || [])
    .filter((m) => m.kind === 'image' && m.dataBase64)
    .slice(0, 2)
    .map((m) => ({ mimeType: m.mimeType || 'image/png', dataBase64: m.dataBase64 }));

  const directed = await directVisualPromptWithGoogle(input, cleanPrompt);
  const creds = readOptionalFreeKeyCreds();
  const diagnostics: Array<{ provider: string; model: string; error: string }> = [];

  let rendered: RenderedImagePayload | null = null;

  // Tier 1A: Optional Google Gemini native image (auto-skipped in 0ms during cooldown on free-tier 429)
  if (!rendered && !input.signal?.aborted) {
    try {
      rendered = await tryGoogleGeminiNativeImage({
        prompt: directed.enhancedPrompt,
        aspectRatio: directed.aspectRatio,
        refImages,
        diagnostics,
        signal: input.signal,
      });
    } catch {}
  }

  // Tier 1B: Zero-Key Museum-Grade Public GPU Spaces (Tongyi Z-Image-Turbo / FLUX.1-schnell / FLUX.1-merged — all 5 ratios, ZERO watermark!)
  if (!rendered && !input.signal?.aborted) {
    rendered = await tryFreeGradioSpacesCluster(
      directed.enhancedPrompt,
      directed.aspectRatio,
      creds.hfToken,
      diagnostics,
      input.signal,
    );
  }

  // Tier 2: Configured Free-Tier Cloud Keys (Cloudflare Workers AI 10k free neurons/day, ModelScope 2000/day, SiliconFlow, Zhipu, HF Router — ZERO watermark!)
  if (!rendered && !input.signal?.aborted) {
    const tier2Providers: Array<() => Promise<RenderedImagePayload | null>> = [
      () => tryCloudflareFlux(directed.enhancedPrompt, directed.aspectRatio, creds, diagnostics, input.signal),
      () => tryModelScopeImage(directed.enhancedPrompt, directed.aspectRatio, creds, diagnostics, input.signal),
      () => trySiliconFlowImage(directed.enhancedPrompt, directed.aspectRatio, creds, diagnostics, input.signal),
      () => tryZhipuCogView(directed.enhancedPrompt, directed.aspectRatio, creds, diagnostics, input.signal),
      () => tryHuggingFaceRouterFlux(directed.enhancedPrompt, creds, diagnostics, input.signal),
    ];
    for (const runProvider of tier2Providers) {
      if (input.signal?.aborted) throw new Error('Image generation aborted');
      try {
        rendered = await runProvider();
        if (rendered) break;
      } catch {
        // clean failover to next free engine
      }
    }
  }

  // Tier 3: Always-On Zero-Key Emergency Fallback (Pollinations FLUX)
  if (!rendered && !input.signal?.aborted) {
    rendered = await generateViaPollinationsFallback(directed.enhancedPrompt, directed.aspectRatio, diagnostics, input.signal);
  }

  lastAttemptDiagnostics = diagnostics.slice(0, 16);

  if (!rendered) {
    lastEngineError = diagnostics.map((d) => `${d.provider}:${d.error}`).slice(0, 3).join(' | ') || 'All free engines busy';
    throw new Error(
      input.isZh
        ? '免费画图节点暂时繁忙，请稍后再试一次。'
        : 'All free image generation nodes are busy right now. Please try again shortly.',
    );
  }

  lastWorkingEngine = rendered.providerId;
  lastWorkingModel = rendered.modelName;
  lastEngineError = '';
  console.log(
    `[ai/imageEngine] Generated image via ${rendered.providerId} (${rendered.modelName}) in ${Date.now() - started}ms`,
  );

  const ext = rendered.mimeType.includes('png') ? 'png' : rendered.mimeType.includes('webp') ? 'webp' : 'jpg';
  const id = `img_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const fileName = `${id}.${ext}`;
  fs.mkdirSync(GENERATED_IMAGES_DIR, { recursive: true });
  fs.writeFileSync(path.join(GENERATED_IMAGES_DIR, fileName), rendered.buffer);

  return {
    id,
    fileName,
    url: `/api/ai/generated-images/${fileName}`,
    mimeType: rendered.mimeType,
    prompt: cleanPrompt,
    enhancedPrompt: directed.enhancedPrompt,
    caption: directed.caption,
    aspectRatio: directed.aspectRatio,
    engineLabel: rendered.engineLabel,
    googleModel: rendered.modelName,
    providerId: rendered.providerId,
    latencyMs: Date.now() - started,
  };
}

/**
 * Diagnostic health check for the multi-tier free image studio.
 * Exposes zero credentials — only available free engine tiers and runtime status.
 */
export async function getGoogleImageEngineHealth(): Promise<{
  ok: boolean;
  mode: 'all_free_multi_engine';
  promptDirectorReady: boolean;
  zeroKeyFreeSpaces: string[];
  configuredFreeKeyEngines: string[];
  lastWorkingEngine: string | null;
  lastWorkingModel: string | null;
  lastError: string | null;
  recentDiagnostics: Array<{ provider: string; model: string; error: string }>;
}> {
  const creds = readOptionalFreeKeyCreds();
  const configuredFreeKeyEngines: string[] = [];
  if (getUsableGeminiKey(true)) configuredFreeKeyEngines.push('google_gemini');
  if (creds.cfToken && creds.cfAccount) configuredFreeKeyEngines.push('cloudflare_workers_ai');
  if (creds.modelscopeKey) configuredFreeKeyEngines.push('modelscope');
  if (creds.siliconflowKey) configuredFreeKeyEngines.push('siliconflow');
  if (creds.zhipuKey) configuredFreeKeyEngines.push('zhipu_cogview');
  if (creds.hfToken) configuredFreeKeyEngines.push('huggingface_router');

  return {
    ok: true,
    mode: 'all_free_multi_engine',
    promptDirectorReady: Boolean(getUsableGeminiKey(false)),
    zeroKeyFreeSpaces: FREE_GRADIO_SPACES.map((s) => `${s.id} (${s.modelName})`),
    configuredFreeKeyEngines,
    lastWorkingEngine: lastWorkingEngine || null,
    lastWorkingModel: lastWorkingModel || null,
    lastError: lastEngineError || null,
    recentDiagnostics: lastAttemptDiagnostics,
  };
}
