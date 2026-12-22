import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Modality } from '@google/genai';
import { getGeminiApiKey } from '../geminiClient.ts';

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

// Curated priority order of Google's native Gemini / Nano Banana image models (SDK @google/genai ^3.3.0)
const CURATED_GEMINI_IMAGE_MODELS: readonly string[] = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
  'nano-banana-pro-preview',
  'gemini-3.1-flash-image-preview',
  'gemini-3-pro-image-preview',
  'gemini-2.5-flash-image-preview',
];

// Curated priority order of Google's standalone Imagen models
const CURATED_IMAGEN_MODELS: readonly string[] = [
  'imagen-4.0-generate-001',
  'imagen-4.0-fast-generate-001',
  'imagen-4.0-ultra-generate-001',
  'imagen-3.0-generate-002',
];

interface ModelCooldown {
  until: number;
  reason: string;
}

const googleModelCooldowns = new Map<string, ModelCooldown>();
let cachedBetaClient: GoogleGenAI | null = null;
let cachedClientKey = '';
let lastWorkingModel = '';
let lastWorkingApi: 'interactions' | 'generateContent' | 'generateImages' | '' = '';
let lastGoogleError = '';
let lastAttemptDiagnostics: Array<{ model: string; api: string; error: string }> = [];

interface DiscoveredGoogleModelsCache {
  fetchedAt: number;
  keyHash: string;
  geminiImageModels: string[];
  imagenModels: string[];
}
let discoveredCache: DiscoveredGoogleModelsCache | null = null;

export function resolveSafeGeneratedImagePath(fileName: string): string | null {
  const raw = String(fileName || '').trim();
  if (!raw || !/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(raw)) return null;
  const full = path.resolve(GENERATED_IMAGES_DIR, raw);
  if (!full.startsWith(GENERATED_IMAGES_DIR + path.sep)) return null;
  return full;
}

function getUsableGeminiKey(): string {
  const k = String(getGeminiApiKey() || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (k.length < 12) return '';
  if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) return '';
  return k;
}

function getGoogleImageClient(apiKey: string): GoogleGenAI {
  if (cachedBetaClient && cachedClientKey === apiKey) {
    return cachedBetaClient;
  }
  cachedClientKey = apiKey;
  // Always use the Google Gemini Developer API endpoint (v1beta) matching server/geminiClient.ts.
  // Do NOT set vertexai: true on AQ.* keys — those keys target generativelanguage.googleapis.com,
  // whereas vertexai: true routes to aiplatform.googleapis.com and fails with 403 if Vertex AI is disabled.
  cachedBetaClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedBetaClient;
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

export function isImageGenerationIntent(prompt: string): boolean {
  const clean = String(prompt || '').trim();
  if (!clean) return false;
  if (/^\/(draw|image|paint|画图|绘图)\b/i.test(clean)) return true;
  // Never steal code / SVG / diagram / webpage build tasks away from ArtifactCanvas
  if (/(mermaid|flowchart|uml|svg|echarts|chart\.js|html|css|react|tsx|jsx|代码|流程图|思维导图|架构图|网页|前端)/i.test(clean)) {
    return false;
  }
  return /(画一只|画一幅|画一张|画个|画一个|帮我画|给我画|绘制一张|画出来|生成图片|生成一张图|生成海报|生成壁纸|画一幅画|ai\s*绘画|ai\s*画图|文生图|图生图|设计一张海报|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?(?:image|illustration|artwork|painting)|make\s+(?:an?\s+)?(?:image|poster|wallpaper|artwork)|illustrate\s+)/i.test(
    clean,
  );
}

function stripDrawSlashPrefix(prompt: string): string {
  return String(prompt || '')
    .replace(/^\/(draw|image|paint|画图|绘图)\s*/i, '')
    .trim();
}

function isModelInCooldown(model: string): boolean {
  const entry = googleModelCooldowns.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    googleModelCooldowns.delete(model);
    return false;
  }
  return true;
}

function recordModelFailure(model: string, err: unknown): string {
  const msg = String((err as any)?.message || err || 'unknown_error');
  const status = Number((err as any)?.status || (err as any)?.code || 0);
  const lower = msg.toLowerCase();
  let cooldownMs = 0;

  if (status === 404 || lower.includes('not_found') || lower.includes('is not found') || lower.includes('no longer available')) {
    cooldownMs = 15 * 60_000;
  } else if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    cooldownMs = 2 * 60_000;
  } else if (status === 403 || lower.includes('permission_denied')) {
    cooldownMs = 10 * 60_000;
  }

  if (cooldownMs > 0) {
    googleModelCooldowns.set(model, { until: Date.now() + cooldownMs, reason: msg.slice(0, 140) });
  }
  lastGoogleError = `[${model}] ${msg.slice(0, 220)}`;
  return msg;
}

function withBoundedTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Image generation aborted'));
      return;
    }
    const timer = setTimeout(() => reject(new Error(`Google image request timed out after ${ms}ms`)), ms);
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

/**
 * Dynamically discovers live Google image generation models available on the configured GEMINI_API_KEY.
 * Cached for 10 minutes so every draw hits the active Google models first without 404 churn.
 */
async function discoverGoogleImageModels(
  ai: GoogleGenAI,
  apiKey: string,
  signal?: AbortSignal,
): Promise<{ geminiImageModels: string[]; imagenModels: string[] }> {
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
  if (discoveredCache && discoveredCache.keyHash === keyHash && Date.now() - discoveredCache.fetchedAt < 10 * 60_000) {
    return {
      geminiImageModels: discoveredCache.geminiImageModels,
      imagenModels: discoveredCache.imagenModels,
    };
  }

  const geminiImageModels: string[] = [];
  const imagenModels: string[] = [];

  try {
    await withBoundedTimeout(
      (async () => {
        const pager = await ai.models.list();
        for await (const m of pager) {
          if (signal?.aborted) break;
          const rawName = String(m?.name || '').replace(/^models\//, '').trim();
          if (!rawName) continue;
          const lower = rawName.toLowerCase();
          if (lower.includes('imagen')) {
            if (!imagenModels.includes(rawName)) imagenModels.push(rawName);
          } else if (
            (lower.includes('banana') || lower.includes('-image') || lower.includes('image-generation')) &&
            !lower.includes('embedding') &&
            !lower.includes('robotics')
          ) {
            if (!geminiImageModels.includes(rawName)) geminiImageModels.push(rawName);
          }
        }
      })(),
      4500,
      signal,
    );

    if (geminiImageModels.length > 0 || imagenModels.length > 0) {
      discoveredCache = {
        fetchedAt: Date.now(),
        keyHash,
        geminiImageModels,
        imagenModels,
      };
    }
  } catch (err: any) {
    console.warn('[ai/imageEngine] Google models.list() discovery skipped:', String(err?.message || err).slice(0, 160));
  }

  return { geminiImageModels, imagenModels };
}

function buildOrderedCandidateList(
  envModel: string,
  preferredLastWorking: string,
  discovered: string[],
  curated: readonly string[],
): string[] {
  // Prioritize: explicit env override -> last proven working model -> curated models confirmed in discovery
  // -> remaining discovered models -> remaining curated models.
  const discoveredSet = new Set(discovered);
  const confirmedCurated = curated.filter((m) => discoveredSet.has(m));
  const extraDiscovered = discovered.filter((m) => !curated.includes(m));
  const unconfirmedCurated = curated.filter((m) => !discoveredSet.has(m));

  return Array.from(
    new Set(
      [
        envModel,
        preferredLastWorking,
        ...confirmedCurated,
        ...extraDiscovered,
        ...unconfirmedCurated,
      ].filter(Boolean),
    ),
  );
}

async function directVisualPromptWithGoogle(
  ai: GoogleGenAI,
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

  const refImages = (input.mediaAttachments || []).filter((m) => m.kind === 'image').slice(0, 2);
  const directorText = `User drawing request: "${cleanPrompt}"
${styleNote ? `Requested visual style direction: ${styleNote}` : ''}
${explicitRatio ? `User locked aspect ratio: ${explicitRatio}` : ''}
Task:
1. Convert the user's request${refImages.length > 0 ? ' (accurately incorporating visual details or requested edits to the attached reference image)' : ''} into a vivid, rich, concrete English image generation prompt (under 100 words, preserving the exact subject, composition, lighting, colors, material texture, and style).
2. Choose the best aspect ratio from "1:1", "16:9", "4:3", "3:4", "9:16"${explicitRatio ? ` (must return "${explicitRatio}")` : ''}.
3. Write a brief 1-sentence ${input.isZh ? 'Chinese' : 'English'} gallery caption describing the artwork.
Return raw JSON only: {"enhancedPrompt":"...","aspectRatio":"...","caption":"..."}`;

  const parts: any[] = [
    ...refImages.map((img) => ({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 } })),
    { text: directorText },
  ];

  // Use the server's proven Google Gemini text models
  const directorModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-2.5-flash'] as const;

  for (const model of directorModels) {
    if (input.signal?.aborted) break;
    try {
      const resp = await withBoundedTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
          },
        }),
        6500,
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
          enhancedPrompt: enhancedPrompt.slice(0, 800),
          aspectRatio: ratio,
          caption: (caption || fallbackCaption).slice(0, 120),
        };
      }
    } catch (err: any) {
      console.warn(`[ai/imageEngine] Prompt director (${model}) skipped:`, String(err?.message || err).slice(0, 140));
    }
  }

  return { enhancedPrompt: fallbackEnhanced, aspectRatio: fallbackRatio, caption: fallbackCaption };
}

interface GoogleRenderedImage {
  buffer: Buffer;
  mimeType: string;
  engineLabel: string;
  googleModel: string;
  apiUsed: 'interactions' | 'generateContent' | 'generateImages';
  modelCaption?: string;
}

/**
 * Extract base64 image data from a @google/genai v3.3.0 Interaction response.
 */
function extractImageFromInteraction(interaction: any): { buffer: Buffer; mimeType: string; text?: string } | null {
  const captionText = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';

  // 1. Direct top-level output_image block (SDK convenience accessor)
  const topImg = interaction?.output_image;
  if (topImg?.data && typeof topImg.data === 'string') {
    const buf = Buffer.from(topImg.data, 'base64');
    if (buf.length > 2000) {
      return {
        buffer: buf,
        mimeType: String(topImg.mime_type || 'image/png').split(';')[0].trim(),
        text: captionText || undefined,
      };
    }
  }

  // 2. Model output steps -> content blocks with type === 'image'
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    const contentBlocks = Array.isArray(step?.content) ? step.content : [];
    for (const block of contentBlocks) {
      if (block?.type === 'image' && typeof block?.data === 'string' && block.data.length > 200) {
        const buf = Buffer.from(block.data, 'base64');
        if (buf.length > 2000) {
          return {
            buffer: buf,
            mimeType: String(block.mime_type || 'image/png').split(';')[0].trim(),
            text: captionText || undefined,
          };
        }
      }
    }
  }

  // 3. Legacy / alternate outputs array
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  for (const block of outputs) {
    if (block?.type === 'image' && typeof block?.data === 'string' && block.data.length > 200) {
      const buf = Buffer.from(block.data, 'base64');
      if (buf.length > 2000) {
        return {
          buffer: buf,
          mimeType: String(block.mime_type || 'image/png').split(';')[0].trim(),
          text: captionText || undefined,
        };
      }
    }
  }

  return null;
}

/**
 * Google Native Path A: Gemini / Nano Banana Image Generation via `ai.interactions.create` (@google/genai ^3.3.0)
 * Supports both text-to-image and reference-image editing with `response_format: { type: 'image', ... }`.
 */
async function tryGoogleInteractionsImage(
  ai: GoogleGenAI,
  model: string,
  promptText: string,
  aspectRatio: HubImageAspectRatio,
  refImages: Array<{ mimeType: string; dataBase64: string }>,
  signal?: AbortSignal,
): Promise<GoogleRenderedImage | null> {
  if (!ai.interactions || typeof ai.interactions.create !== 'function') return null;

  const inputPayload =
    refImages.length > 0
      ? [
          ...refImages.map((img) => ({
            type: 'image' as const,
            mime_type: img.mimeType || 'image/png',
            data: img.dataBase64,
          })),
          { type: 'text' as const, text: promptText },
        ]
      : promptText;

  const responseFormats: Array<Record<string, unknown>> = [
    { response_format: { type: 'image', aspect_ratio: aspectRatio, delivery: 'inline' } },
    { response_format: { type: 'image', aspect_ratio: aspectRatio } },
    { response_modalities: ['image'] },
    {},
  ];

  let lastSchemaErr: unknown = null;
  for (const extraParams of responseFormats) {
    if (signal?.aborted) return null;
    try {
      const interaction: any = await withBoundedTimeout(
        (ai.interactions.create as any)({
          model,
          input: inputPayload,
          ...extraParams,
          store: false,
        }),
        45_000,
        signal,
      );
      const extracted = extractImageFromInteraction(interaction);
      if (extracted) {
        return {
          buffer: extracted.buffer,
          mimeType: extracted.mimeType,
          engineLabel: 'ONE 视觉画室',
          googleModel: model,
          apiUsed: 'interactions',
          modelCaption: extracted.text,
        };
      }
      // Model responded without schema error but returned no image -> try next format
      continue;
    } catch (err: any) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (
        msg.includes('invalid') ||
        msg.includes('unknown name') ||
        msg.includes('image_size') ||
        msg.includes('delivery') ||
        msg.includes('response_format') ||
        msg.includes('response_modalities') ||
        msg.includes('aspect_ratio')
      ) {
        lastSchemaErr = err;
        continue; // retry simpler request shape
      }
      throw err;
    }
  }
  if (lastSchemaErr) throw lastSchemaErr;
  return null;
}

/**
 * Google Native Path B: Gemini / Nano Banana Image Generation via `ai.models.generateContent`
 * Supports both text-to-image and reference-image editing with `responseModalities: [Modality.IMAGE, ...]`.
 */
async function tryGoogleGenerateContentImage(
  ai: GoogleGenAI,
  model: string,
  promptText: string,
  aspectRatio: HubImageAspectRatio,
  refImages: Array<{ mimeType: string; dataBase64: string }>,
  signal?: AbortSignal,
): Promise<GoogleRenderedImage | null> {
  const parts: any[] = [
    ...refImages.map((img) => ({
      inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 },
    })),
    { text: promptText },
  ];

  const configs: Array<Record<string, unknown>> = [
    {
      responseModalities: [Modality.IMAGE, Modality.TEXT],
      imageConfig: { aspectRatio },
    },
    {
      responseModalities: [Modality.IMAGE],
      imageConfig: { aspectRatio },
    },
    {
      responseModalities: [Modality.IMAGE],
    },
    {
      responseModalities: [Modality.TEXT, Modality.IMAGE],
    },
    {},
  ];

  let lastSchemaErr: unknown = null;
  for (const config of configs) {
    if (signal?.aborted) return null;
    try {
      const resp = await withBoundedTimeout(
        ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          ...(Object.keys(config).length > 0 ? { config: config as any } : {}),
        }),
        45_000,
        signal,
      );

      const candParts = resp?.candidates?.[0]?.content?.parts || [];
      let captionText = '';
      for (const part of candParts as any[]) {
        if (typeof part?.text === 'string' && part.text.trim()) {
          captionText = part.text.trim();
        }
        const inline = part?.inlineData;
        if (inline?.data && typeof inline.data === 'string') {
          const buf = Buffer.from(inline.data, 'base64');
          if (buf.length > 2000) {
            return {
              buffer: buf,
              mimeType: String(inline.mimeType || 'image/png').split(';')[0].trim(),
              engineLabel: 'ONE 视觉画室',
              googleModel: model,
              apiUsed: 'generateContent',
              modelCaption: captionText || undefined,
            };
          }
        }
      }
      // No image bytes returned for this config; try next config variant
      continue;
    } catch (err: any) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (
        msg.includes('imageconfig') ||
        msg.includes('unknown name') ||
        msg.includes('invalid argument') ||
        msg.includes('modality') ||
        msg.includes('response_modalities') ||
        msg.includes('aspectratio')
      ) {
        lastSchemaErr = err;
        continue; // try next config variant
      }
      throw err;
    }
  }
  if (lastSchemaErr) throw lastSchemaErr;
  return null;
}

/**
 * Google Native Path C: Google Imagen 4 / Imagen 3 via `ai.models.generateImages`
 */
async function tryGoogleImagen(
  ai: GoogleGenAI,
  models: string[],
  prompt: string,
  aspectRatio: HubImageAspectRatio,
  errors: string[],
  signal?: AbortSignal,
): Promise<GoogleRenderedImage | null> {
  for (const model of models) {
    if (signal?.aborted) return null;
    if (isModelInCooldown(model)) continue;

    const configs: Array<Record<string, unknown>> = [
      { numberOfImages: 1, aspectRatio, outputMimeType: 'image/png' },
      { numberOfImages: 1, aspectRatio },
    ];

    for (const config of configs) {
      if (signal?.aborted) return null;
      try {
        const resp = await withBoundedTimeout(
          ai.models.generateImages({
            model,
            prompt,
            config: config as any,
          }),
          45_000,
          signal,
        );
        const imgBytes = resp?.generatedImages?.[0]?.image?.imageBytes;
        const mime = resp?.generatedImages?.[0]?.image?.mimeType || 'image/png';
        if (imgBytes && typeof imgBytes === 'string') {
          const buf = Buffer.from(imgBytes, 'base64');
          if (buf.length > 2000) {
            return {
              buffer: buf,
              mimeType: String(mime).split(';')[0].trim() || 'image/png',
              engineLabel: 'ONE 视觉画室',
              googleModel: model,
              apiUsed: 'generateImages',
            };
          }
        }
        break;
      } catch (err: any) {
        const msg = String(err?.message || err || '').toLowerCase();
        if (msg.includes('outputmimetype') || msg.includes('output_mime_type') || msg.includes('invalid argument')) {
          continue;
        }
        const recorded = recordModelFailure(model, err);
        errors.push(`${model}: ${recorded.slice(0, 120)}`);
        console.warn(`[ai/imageEngine] Google Imagen (${model}) failed:`, recorded.slice(0, 180));
        break;
      }
    }
  }
  return null;
}

/**
 * 100% Pure Google Gemini / Nano Banana / Imagen Image Generation Engine.
 * Zero third-party image providers (no Pollinations, no Cloudflare Flux, no Zhipu, no HuggingFace).
 */
export async function generateHubImage(input: GenerateHubImageInput): Promise<GeneratedHubImage> {
  const started = Date.now();
  const apiKey = getUsableGeminiKey();
  if (!apiKey) {
    throw new Error(
      input.isZh
        ? '服务端尚未配置 Google Gemini API Key，无法启用原生图像创作引擎。'
        : 'Google Gemini API key is not configured on the server.',
    );
  }

  const ai = getGoogleImageClient(apiKey);
  const cleanPrompt = stripDrawSlashPrefix(input.prompt) || input.prompt;
  const refImages = (input.mediaAttachments || [])
    .filter((m) => m.kind === 'image' && m.dataBase64)
    .slice(0, 2)
    .map((m) => ({ mimeType: m.mimeType || 'image/png', dataBase64: m.dataBase64 }));

  // Run dynamic Google model discovery and Google prompt direction in parallel
  const [discovered, directed] = await Promise.all([
    discoverGoogleImageModels(ai, apiKey, input.signal),
    directVisualPromptWithGoogle(ai, input, cleanPrompt),
  ]);

  const envGeminiModel = String(process.env.GEMINI_IMAGE_MODEL || process.env.IMAGE_MODEL || '').trim();
  const envImagenModel = String(process.env.IMAGEN_MODEL || '').trim();

  const geminiImageCandidates = buildOrderedCandidateList(
    envGeminiModel,
    lastWorkingApi !== 'generateImages' ? lastWorkingModel : '',
    discovered.geminiImageModels,
    CURATED_GEMINI_IMAGE_MODELS,
  );
  const imagenCandidates = buildOrderedCandidateList(
    envImagenModel,
    lastWorkingApi === 'generateImages' ? lastWorkingModel : '',
    discovered.imagenModels,
    CURATED_IMAGEN_MODELS,
  );

  const ratioInstruction = `Aspect ratio: ${directed.aspectRatio}. Generate a crisp, high-resolution, publication-grade image with zero watermarks.`;
  const promptText =
    refImages.length > 0
      ? `Edit or reimagine the attached reference image according to this instruction: ${directed.enhancedPrompt}. ${ratioInstruction}`
      : `${directed.enhancedPrompt}. ${ratioInstruction}`;

  const errors: string[] = [];
  const attemptDiagnostics: Array<{ model: string; api: string; error: string }> = [];
  let rendered: GoogleRenderedImage | null = null;

  // Step 1: Google Gemini / Nano Banana Native Multimodal Image Generation & Editing
  for (const model of geminiImageCandidates) {
    if (input.signal?.aborted) {
      throw new Error('Image generation aborted');
    }
    if (isModelInCooldown(model)) continue;

    // Prefer whichever Google API path previously succeeded on this model
    const tryOrder: Array<'generateContent' | 'interactions'> =
      lastWorkingModel === model && lastWorkingApi === 'interactions'
        ? ['interactions', 'generateContent']
        : ['generateContent', 'interactions'];

    for (const apiPath of tryOrder) {
      if (input.signal?.aborted) {
        throw new Error('Image generation aborted');
      }
      try {
        rendered =
          apiPath === 'interactions'
            ? await tryGoogleInteractionsImage(ai, model, promptText, directed.aspectRatio, refImages, input.signal)
            : await tryGoogleGenerateContentImage(ai, model, promptText, directed.aspectRatio, refImages, input.signal);

        if (rendered) break;
        attemptDiagnostics.push({ model, api: apiPath, error: 'no_image_bytes_returned' });
      } catch (err: any) {
        const msg = recordModelFailure(model, err);
        errors.push(`${model}(${apiPath}): ${msg.slice(0, 140)}`);
        attemptDiagnostics.push({ model, api: apiPath, error: msg.slice(0, 220) });
        console.warn(`[ai/imageEngine] Google ${model} via ${apiPath} failed:`, msg.slice(0, 220));
        // If 404 NOT_FOUND or 429 quota or 403 permission, skip the other path for this same model
        const lower = msg.toLowerCase();
        if (
          lower.includes('not_found') ||
          lower.includes('404') ||
          lower.includes('resource_exhausted') ||
          lower.includes('quota') ||
          lower.includes('permission_denied')
        ) {
          break;
        }
      }
    }
    if (rendered) break;
  }

  // Step 2: Only try Google Imagen when Imagen models were actually discovered on this key
  if (!rendered && !input.signal?.aborted && discovered.imagenModels.length > 0) {
    rendered = await tryGoogleImagen(ai, imagenCandidates, directed.enhancedPrompt, directed.aspectRatio, errors, input.signal);
  }

  lastAttemptDiagnostics = attemptDiagnostics.slice(0, 20);

  if (!rendered) {
    const detail = errors.slice(0, 4).join(' | ') || lastGoogleError || 'No Google image model returned image bytes';
    console.error('[ai/imageEngine] All Google image generation models failed:', detail);
    throw new Error(
      input.isZh
        ? 'Google 原生画图引擎暂时不可用或额度受限，请稍后再试。'
        : 'Google native image generation is temporarily unavailable. Please try again shortly.',
    );
  }

  lastWorkingModel = rendered.googleModel;
  lastWorkingApi = rendered.apiUsed;
  console.log(
    `[ai/imageEngine] Generated image via Google ${rendered.googleModel} (${rendered.apiUsed}) in ${Date.now() - started}ms`,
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
    googleModel: rendered.googleModel,
    latencyMs: Date.now() - started,
  };
}

/**
 * Diagnostic health check for the pure Google Gemini/Imagen image generation engine.
 * Exposes zero credentials — only discovered Google model IDs and runtime status.
 */
export async function getGoogleImageEngineHealth(): Promise<{
  ok: boolean;
  provider: 'google';
  hasKey: boolean;
  discoveredGeminiImageModels: string[];
  discoveredImagenModels: string[];
  lastWorkingModel: string | null;
  lastWorkingApi: string | null;
  lastError: string | null;
  recentDiagnostics: Array<{ model: string; api: string; error: string }>;
}> {
  const apiKey = getUsableGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      provider: 'google',
      hasKey: false,
      discoveredGeminiImageModels: [],
      discoveredImagenModels: [],
      lastWorkingModel: null,
      lastWorkingApi: null,
      lastError: 'GEMINI_API_KEY missing',
      recentDiagnostics: [],
    };
  }
  const ai = getGoogleImageClient(apiKey);
  const discovered = await discoverGoogleImageModels(ai, apiKey);
  return {
    ok: discovered.geminiImageModels.length > 0 || discovered.imagenModels.length > 0 || Boolean(lastWorkingModel),
    provider: 'google',
    hasKey: true,
    discoveredGeminiImageModels: discovered.geminiImageModels,
    discoveredImagenModels: discovered.imagenModels,
    lastWorkingModel: lastWorkingModel || null,
    lastWorkingApi: lastWorkingApi || null,
    lastError: lastGoogleError || null,
    recentDiagnostics: lastAttemptDiagnostics,
  };
}
