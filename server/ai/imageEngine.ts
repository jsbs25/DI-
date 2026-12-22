import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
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

function createGoogleGenAiClient(apiKey: string): GoogleGenAI {
  const isVertex = apiKey.startsWith('AQ.');
  return new GoogleGenAI(
    isVertex
      ? { vertexai: true, apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
      : { apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } },
  );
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

function dimensionsForAspect(ratio: HubImageAspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    default:
      return { width: 1024, height: 1024 };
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
  return /(画一只|画一幅|画一张|画个|画一个|帮我画|给我画|绘制一张|画出来|生成图片|生成一张图|生成海报|生成壁纸|画一幅画|ai\s*绘画|ai\s*画图|文生图|图生图|设计一张海报|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?(?:image|illustration|artwork|painting)|make\s+(?:an?\s+)?(?:image|poster|wallpaper|artwork)|illustrate\s+)/i.test(
    clean,
  );
}

function stripDrawSlashPrefix(prompt: string): string {
  return String(prompt || '')
    .replace(/^\/(draw|image|paint|画图|绘图)\s*/i, '')
    .trim();
}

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

  const key = getUsableGeminiKey();
  if (!key) {
    return { enhancedPrompt: fallbackEnhanced, aspectRatio: fallbackRatio, caption: fallbackCaption };
  }

  try {
    const ai = createGoogleGenAiClient(key);
    const refImages = (input.mediaAttachments || []).filter((m) => m.kind === 'image').slice(0, 2);
    const directorText = `User drawing request: "${cleanPrompt}"
${styleNote ? `Requested visual style direction: ${styleNote}` : ''}
${explicitRatio ? `User locked aspect ratio: ${explicitRatio}` : ''}
Task:
1. Convert the user's request${refImages.length > 0 ? ' (accurately incorporating visual details or requested edits to the attached reference image)' : ''} into a vivid, rich, concrete English image generation prompt (under 100 words, specifying subject, composition, lighting, colors, texture, style).
2. Choose the best aspect ratio from "1:1", "16:9", "4:3", "3:4", "9:16"${explicitRatio ? ` (must return "${explicitRatio}")` : ''}.
3. Write a brief 1-sentence ${input.isZh ? 'Chinese' : 'English'} caption describing the artwork.
Return JSON only: {"enhancedPrompt":"...","aspectRatio":"...","caption":"..."}`;

    const parts: any[] = [
      ...refImages.map((img) => ({ inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 } })),
      { text: directorText },
    ];

    for (const model of ['gemini-4-hydrogen', 'gemini-2.5-flash'] as const) {
      if (input.signal?.aborted) break;
      try {
        const resp = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
          },
        });
        const raw = String(resp.text || '').trim();
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (!jsonMatch) continue;
        const parsed = JSON.parse(jsonMatch[0]);
        const ratio = explicitRatio || normalizeAspectRatio(parsed.aspectRatio) || fallbackRatio;
        return {
          enhancedPrompt: String(parsed.enhancedPrompt || fallbackEnhanced).trim().slice(0, 720),
          aspectRatio: ratio,
          caption: String(parsed.caption || fallbackCaption).trim().slice(0, 120),
        };
      } catch {
        // try next director model
      }
    }
  } catch {
    // fallback below
  }
  return { enhancedPrompt: fallbackEnhanced, aspectRatio: fallbackRatio, caption: fallbackCaption };
}

/**
 * Primary Provider #1: Google Gemini Native Multimodal Image Generation & Editing
 * Supports both Text-to-Image and true pixel-level Reference-Image Editing via @google/genai.
 */
async function tryGoogleGeminiNativeImage(opts: {
  prompt: string;
  aspectRatio: HubImageAspectRatio;
  refImages: Array<{ mimeType: string; dataBase64: string }>;
  signal?: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string; modelCaption?: string } | null> {
  const key = getUsableGeminiKey();
  if (!key || opts.signal?.aborted) return null;

  const ai = createGoogleGenAiClient(key);
  const envModel = String(process.env.GEMINI_IMAGE_MODEL || process.env.IMAGE_MODEL || '').trim();
  const candidates = Array.from(
    new Set(
      [
        envModel,
        'gemini-2.5-flash-image',
        'gemini-3-pro-image-preview',
        'gemini-2.0-flash-preview-image-generation',
      ].filter(Boolean),
    ),
  );

  const ratioInstruction = `Aspect ratio: ${opts.aspectRatio}. Generate a crisp, high-resolution, publication-grade image.`;
  const promptText =
    opts.refImages.length > 0
      ? `Edit or reimagine the attached reference image according to this instruction: ${opts.prompt}. ${ratioInstruction}`
      : `${opts.prompt}. ${ratioInstruction}`;

  const parts: any[] = [
    ...opts.refImages.map((img) => ({
      inlineData: { mimeType: img.mimeType || 'image/png', data: img.dataBase64 },
    })),
    { text: promptText },
  ];

  for (const model of candidates) {
    if (opts.signal?.aborted) return null;
    // Try with explicit imageConfig.aspectRatio first, then fallback without imageConfig for older preview schemas
    const configs: Array<Record<string, unknown>> = [
      {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: opts.aspectRatio },
      },
      {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    ];

    for (const config of configs) {
      if (opts.signal?.aborted) return null;
      try {
        const resp = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: config as any,
        });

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
                modelCaption: captionText || undefined,
              };
            }
          }
        }
        break; // model responded without schema error; move to next model if no image returned
      } catch (err: any) {
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('imageconfig') || msg.includes('unknown name') || msg.includes('invalid argument')) {
          continue; // retry without imageConfig
        }
        break; // move to next candidate model
      }
    }
  }
  return null;
}

/**
 * Primary Provider #2: Google Imagen 4 / Imagen 3 via @google/genai `generateImages`
 */
async function tryGoogleImagen(opts: {
  prompt: string;
  aspectRatio: HubImageAspectRatio;
  signal?: AbortSignal;
}): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const key = getUsableGeminiKey();
  if (!key || opts.signal?.aborted) return null;

  const ai = createGoogleGenAiClient(key);
  const envImagen = String(process.env.IMAGEN_MODEL || '').trim();
  const candidates = Array.from(
    new Set([envImagen, 'imagen-4.0-generate-001', 'imagen-3.0-generate-002'].filter(Boolean)),
  );

  for (const model of candidates) {
    if (opts.signal?.aborted) return null;
    try {
      const resp = await ai.models.generateImages({
        model,
        prompt: opts.prompt,
        config: {
          numberOfImages: 1,
          aspectRatio: opts.aspectRatio,
          outputMimeType: 'image/png',
        },
      });
      const imgBytes = resp?.generatedImages?.[0]?.image?.imageBytes;
      if (imgBytes && typeof imgBytes === 'string') {
        const buf = Buffer.from(imgBytes, 'base64');
        if (buf.length > 2000) {
          return {
            buffer: buf,
            mimeType: 'image/png',
            engineLabel: 'ONE 视觉画室',
          };
        }
      }
    } catch {
      // try next Imagen model
    }
  }
  return null;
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

async function tryCloudflareFlux(
  prompt: string,
  ratio: HubImageAspectRatio,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const account = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  if (!token || !account || signal?.aborted) return null;

  const { width, height } = dimensionsForAspect(ratio);
  const res = await fetchWithTimeout(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt, num_steps: 6, width, height }),
    },
    30_000,
    signal,
  );
  if (!res.ok) return null;

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const json = (await res.json()) as { result?: { image?: string } };
    const b64 = json?.result?.image;
    if (!b64) return null;
    const buf = Buffer.from(b64, 'base64');
    return buf.length > 2000 ? { buffer: buf, mimeType: 'image/jpeg', engineLabel: 'ONE 视觉画室' } : null;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'ONE 视觉画室' }
    : null;
}

async function tryZhipuCogView(
  prompt: string,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const key = String(process.env.ZHIPU_API_KEY || '').trim();
  if (!key || signal?.aborted) return null;

  const res = await fetchWithTimeout(
    'https://open.bigmodel.cn/api/paas/v4/images/generations',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'cogview-3-flash', prompt }),
    },
    30_000,
    signal,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { data?: Array<{ url?: string }> };
  const imgUrl = data?.data?.[0]?.url;
  if (!imgUrl) return null;
  const imgRes = await fetchWithTimeout(imgUrl, { method: 'GET' }, 20_000, signal);
  if (!imgRes.ok) return null;
  const ct = (imgRes.headers.get('content-type') || 'image/png').toLowerCase();
  const buf = Buffer.from(await imgRes.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'ONE 视觉画室' }
    : null;
}

async function tryHuggingFaceFlux(
  prompt: string,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const token = String(process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
  if (!token || signal?.aborted) return null;

  const res = await fetchWithTimeout(
    'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ inputs: prompt }),
    },
    35_000,
    signal,
  );
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'ONE 视觉画室' }
    : null;
}

async function generateViaPollinations(
  prompt: string,
  ratio: HubImageAspectRatio,
  timeoutMs = 45_000,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string }> {
  const { width, height } = dimensionsForAspect(ratio);
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${seed}&model=flux&nologo=true`;
  const res = await fetchWithTimeout(url, { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0' } }, timeoutMs, signal);
  if (!res.ok) {
    throw new Error(`Visual renderer returned HTTP ${res.status}`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('image/')) {
    throw new Error('Upstream did not return image content');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) {
    throw new Error('Generated image payload was unexpectedly small');
  }
  return {
    buffer: buf,
    mimeType: ct.split(';')[0].trim() || 'image/jpeg',
    engineLabel: 'ONE 视觉画室',
  };
}

export async function generateHubImage(input: GenerateHubImageInput): Promise<GeneratedHubImage> {
  const started = Date.now();
  const cleanPrompt = stripDrawSlashPrefix(input.prompt) || input.prompt;
  const refImages = (input.mediaAttachments || [])
    .filter((m) => m.kind === 'image' && m.dataBase64)
    .slice(0, 2)
    .map((m) => ({ mimeType: m.mimeType || 'image/png', dataBase64: m.dataBase64 }));

  const directed = await directVisualPromptWithGoogle(input, cleanPrompt);

  // Google Native Gemini Image Generation (supports reference-image editing) & Google Imagen FIRST,
  // followed by resilient secondary image renderers.
  const providers: Array<
    () => Promise<{ buffer: Buffer; mimeType: string; engineLabel: string; modelCaption?: string } | null>
  > = [
    () =>
      tryGoogleGeminiNativeImage({
        prompt: directed.enhancedPrompt,
        aspectRatio: directed.aspectRatio,
        refImages,
        signal: input.signal,
      }),
    () =>
      tryGoogleImagen({
        prompt: directed.enhancedPrompt,
        aspectRatio: directed.aspectRatio,
        signal: input.signal,
      }),
    () => tryCloudflareFlux(directed.enhancedPrompt, directed.aspectRatio, input.signal),
    () => tryZhipuCogView(directed.enhancedPrompt, input.signal),
    () => tryHuggingFaceFlux(directed.enhancedPrompt, input.signal),
  ];

  let rendered: { buffer: Buffer; mimeType: string; engineLabel: string; modelCaption?: string } | null = null;
  for (const attempt of providers) {
    if (input.signal?.aborted) {
      throw new Error('Image generation aborted');
    }
    try {
      rendered = await attempt();
      if (rendered) break;
    } catch {
      // Fall through cleanly to next provider
    }
  }

  if (!rendered) {
    rendered = await generateViaPollinations(directed.enhancedPrompt, directed.aspectRatio, 45_000, input.signal);
  }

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
    latencyMs: Date.now() - started,
  };
}
