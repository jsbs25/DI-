import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

export type HubImageAspectRatio = '1:1' | '16:9' | '4:3' | '3:4';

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
  mediaAttachments?: Array<{
    kind: 'image' | 'video' | 'document';
    name: string;
    mimeType: string;
    dataBase64: string;
  }>;
}

export const GENERATED_IMAGES_DIR = path.resolve(process.cwd(), 'data', 'ai-generated');

export function resolveSafeGeneratedImagePath(fileName: string): string | null {
  const raw = String(fileName || '').trim();
  if (!raw || !/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(raw)) return null;
  const full = path.resolve(GENERATED_IMAGES_DIR, raw);
  if (!full.startsWith(GENERATED_IMAGES_DIR + path.sep)) return null;
  return full;
}

function getUsableGeminiKey(): string {
  const k = String(process.env.GEMINI_API_KEY || '').trim();
  if (k.length < 12) return '';
  if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) return '';
  return k;
}

function inferAspectRatioFromPrompt(prompt: string): HubImageAspectRatio {
  if (/16:9|横屏|宽屏|壁纸|电脑桌面|海报横版|landscape|widescreen|banner|wallpaper/i.test(prompt)) return '16:9';
  if (/3:4|竖屏|手机壁纸|海报|封面|portrait|vertical|poster/i.test(prompt)) return '3:4';
  if (/4:3|摄影|照片|明信片|photo/i.test(prompt)) return '4:3';
  return '1:1';
}

function dimensionsForAspect(ratio: HubImageAspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720 };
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
  // Never steal code / SVG / diagram / webpage build tasks away from ArtifactCanvas
  if (/(mermaid|flowchart|uml|svg|echarts|chart\.js|html|css|react|tsx|代码|流程图|思维导图|架构图|网页|前端)/i.test(clean)) {
    return false;
  }
  return /(画一只|画一幅|画一张|画个|帮我画|给我画|绘制一张|画出来|生成图片|生成一张图|生成海报|生成壁纸|画一幅画|ai\s*绘画|ai\s*画图|文生图|图生图|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?illustration|make\s+(?:an?\s+)?(?:image|poster|wallpaper|artwork)|illustrate\s+)/i.test(
    clean
  );
}

async function directVisualPromptWithFreeGemini(
  input: GenerateHubImageInput
): Promise<{ enhancedPrompt: string; aspectRatio: HubImageAspectRatio; caption: string }> {
  const fallbackRatio = inferAspectRatioFromPrompt(input.prompt);
  const fallbackCaption = input.prompt.slice(0, 60);
  const key = getUsableGeminiKey();
  if (!key) {
    return { enhancedPrompt: input.prompt, aspectRatio: fallbackRatio, caption: fallbackCaption };
  }

  try {
    const isVertex = key.startsWith('AQ.');
    const ai = new GoogleGenAI(
      isVertex
        ? { vertexai: true, apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
        : { apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
    );

    const refImages = (input.mediaAttachments || []).filter((m) => m.kind === 'image').slice(0, 2);
    const directorText = `User drawing request: "${input.prompt}"
Task:
1. Convert the user's request${refImages.length > 0 ? ' (incorporating visual details from the attached reference photo)' : ''} into a vivid, rich, concrete English image generation prompt (under 90 words, specifying subject, composition, lighting, colors, texture, style).
2. Choose the best aspect ratio from "1:1", "16:9", "4:3", "3:4".
3. Write a brief 1-sentence ${input.isZh ? 'Chinese' : 'English'} caption describing the artwork.`;

    const contentBlocks: Array<Record<string, unknown>> = [
      ...refImages.map((img) => ({ type: 'image', mime_type: img.mimeType, data: img.dataBase64 })),
      { type: 'text', text: directorText },
    ];

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: refImages.length > 0 ? [{ type: 'user_input' as const, content: contentBlocks }] as any : directorText,
      store: false,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            enhancedPrompt: { type: 'string' },
            aspectRatio: { type: 'string', enum: ['1:1', '16:9', '4:3', '3:4'] },
            caption: { type: 'string' },
          },
          required: ['enhancedPrompt', 'aspectRatio', 'caption'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text || '{}');
    const ratio: HubImageAspectRatio =
      parsed.aspectRatio === '16:9' || parsed.aspectRatio === '4:3' || parsed.aspectRatio === '3:4'
        ? parsed.aspectRatio
        : fallbackRatio;
    return {
      enhancedPrompt: String(parsed.enhancedPrompt || input.prompt).trim().slice(0, 600),
      aspectRatio: ratio,
      caption: String(parsed.caption || fallbackCaption).trim().slice(0, 120),
    };
  } catch {
    return { enhancedPrompt: input.prompt, aspectRatio: fallbackRatio, caption: fallbackCaption };
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function tryCloudflareFlux(
  prompt: string,
  ratio: HubImageAspectRatio
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const account = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  if (!token || !account) return null;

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
    30_000
  );
  if (!res.ok) return null;

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const json = (await res.json()) as { result?: { image?: string } };
    const b64 = json?.result?.image;
    if (!b64) return null;
    const buf = Buffer.from(b64, 'base64');
    return buf.length > 2000 ? { buffer: buf, mimeType: 'image/jpeg', engineLabel: 'Cloudflare FLUX' } : null;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'Cloudflare FLUX' }
    : null;
}

async function tryZhipuCogView(prompt: string): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const key = String(process.env.ZHIPU_API_KEY || '').trim();
  if (!key) return null;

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
    30_000
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { data?: Array<{ url?: string }> };
  const imgUrl = data?.data?.[0]?.url;
  if (!imgUrl) return null;
  const imgRes = await fetchWithTimeout(imgUrl, { method: 'GET' }, 20_000);
  if (!imgRes.ok) return null;
  const ct = (imgRes.headers.get('content-type') || 'image/png').toLowerCase();
  const buf = Buffer.from(await imgRes.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'CogView Flash' }
    : null;
}

async function tryHuggingFaceFlux(prompt: string): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null> {
  const token = String(process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
  if (!token) return null;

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
    35_000
  );
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  return ct.startsWith('image/') && buf.length > 2000
    ? { buffer: buf, mimeType: ct.split(';')[0].trim(), engineLabel: 'Hugging Face FLUX' }
    : null;
}

async function generateViaPollinations(
  prompt: string,
  ratio: HubImageAspectRatio,
  timeoutMs = 45_000
): Promise<{ buffer: Buffer; mimeType: string; engineLabel: string }> {
  const { width, height } = dimensionsForAspect(ratio);
  const seed = Math.floor(Math.random() * 1_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${seed}&model=flux&nologo=true`;
  const res = await fetchWithTimeout(url, { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0' } }, timeoutMs);
  if (!res.ok) {
    throw new Error(`Pollinations returned HTTP ${res.status}`);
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
    engineLabel: 'FLUX Free Render',
  };
}

export async function generateHubImage(input: GenerateHubImageInput): Promise<GeneratedHubImage> {
  const started = Date.now();
  const directed = await directVisualPromptWithFreeGemini(input);

  const providers: Array<() => Promise<{ buffer: Buffer; mimeType: string; engineLabel: string } | null>> = [
    () => tryCloudflareFlux(directed.enhancedPrompt, directed.aspectRatio),
    () => tryZhipuCogView(directed.enhancedPrompt),
    () => tryHuggingFaceFlux(directed.enhancedPrompt),
  ];

  let rendered: { buffer: Buffer; mimeType: string; engineLabel: string } | null = null;
  for (const attempt of providers) {
    try {
      rendered = await attempt();
      if (rendered) break;
    } catch {
      // Fall through to next configured free node
    }
  }

  if (!rendered) {
    rendered = await generateViaPollinations(directed.enhancedPrompt, directed.aspectRatio);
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
    prompt: input.prompt,
    enhancedPrompt: directed.enhancedPrompt,
    caption: directed.caption,
    aspectRatio: directed.aspectRatio,
    engineLabel: rendered.engineLabel,
    latencyMs: Date.now() - started,
  };
}
