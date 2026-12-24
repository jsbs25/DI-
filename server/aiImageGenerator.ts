import fs from 'node:fs';
import {
  generateHubImage,
  getGoogleImageEngineHealth,
  resolveSafeGeneratedImagePath,
} from './ai/imageEngine.ts';

export type ImageAspectRatio = '1:1' | '16:9' | '4:3' | '3:4';
export type ImageGenMode = 'standalone' | 'dialogue_scene';

export interface GeneratedImageResult {
  imageUrl: string;
  mimeType: string;
  prompt: string;
  enhancedPrompt: string;
  captionZh: string;
  aspectRatio: ImageAspectRatio;
  mode: ImageGenMode;
  engine: string;
  providerLabelZh: string;
  promptDirectorLabelZh: string;
  freePoolChain: string[];
  failoverCount: number;
  createdAt: string;
}

export interface DirectImageResult {
  buffer: Buffer;
  mimeType: string;
  engine: 'google';
  engineLabelZh: string;
  latencyMs: number;
}

export function getFreeImagePoolStatus() {
  return [
    {
      id: 'google_gemini_image',
      labelZh: 'ONE 视觉画室',
      kind: 'google_gemini',
      configured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      quotaNote: 'Google 原生图像生成与编辑引擎',
      status: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) ? 'ready' : 'unconfigured',
      cooldownRemainingSec: 0,
      successCount: 0,
      failCount: 0,
      lastLatencyMs: null,
      lastError: null,
    },
  ];
}

export async function generateAiImage(params: {
  prompt: string;
  mode?: ImageGenMode;
  dialogueContext?: string;
  style?: string;
  aspectRatio?: ImageAspectRatio;
}): Promise<GeneratedImageResult> {
  const cleanPrompt = String(params.prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('请描述你想要生成的图片内容。');
  }

  const mode: ImageGenMode = params.mode === 'dialogue_scene' ? 'dialogue_scene' : 'standalone';
  const aspectRatio: ImageAspectRatio =
    params.aspectRatio === '16:9' || params.aspectRatio === '4:3' || params.aspectRatio === '3:4' || params.aspectRatio === '1:1'
      ? params.aspectRatio
      : '4:3';

  const combinedPrompt =
    mode === 'dialogue_scene' && params.dialogueContext
      ? `${cleanPrompt}\nScene context: ${params.dialogueContext.slice(0, 320)}`
      : cleanPrompt;

  const generated = await generateHubImage({
    prompt: combinedPrompt,
    isZh: true,
    aspectRatio,
    stylePreset: params.style,
  });

  const filePath = resolveSafeGeneratedImagePath(generated.fileName);
  let imageUrl = generated.url;
  if (filePath && fs.existsSync(filePath)) {
    const buf = fs.readFileSync(filePath);
    imageUrl = `data:${generated.mimeType};base64,${buf.toString('base64')}`;
  }

  return {
    imageUrl,
    mimeType: generated.mimeType,
    prompt: cleanPrompt,
    enhancedPrompt: generated.enhancedPrompt,
    captionZh: generated.caption,
    aspectRatio,
    mode,
    engine: generated.googleModel || 'google_gemini_image',
    providerLabelZh: 'ONE 视觉画室',
    promptDirectorLabelZh: 'ONE 视觉引擎',
    freePoolChain: [],
    failoverCount: 0,
    createdAt: new Date().toISOString(),
  };
}

export async function generateImageDirect(params: {
  prompt: string;
  aspectRatio?: ImageAspectRatio;
  timeoutMs?: number;
}): Promise<DirectImageResult> {
  const clean = String(params.prompt || '').trim().slice(0, 600);
  if (!clean) throw new Error('请描述想生成的画面内容。');
  const aspectRatio: ImageAspectRatio =
    params.aspectRatio === '16:9' || params.aspectRatio === '4:3' || params.aspectRatio === '3:4'
      ? params.aspectRatio
      : '1:1';

  const generated = await generateHubImage({
    prompt: clean,
    isZh: /[\u4E00-\u9FFF]/.test(clean),
    aspectRatio,
  });

  const filePath = resolveSafeGeneratedImagePath(generated.fileName);
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Google 图像引擎未能保存生成结果，请稍后再试。');
  }
  const buffer = fs.readFileSync(filePath);

  return {
    buffer,
    mimeType: generated.mimeType,
    engine: 'google',
    engineLabelZh: 'ONE 视觉画室',
    latencyMs: generated.latencyMs,
  };
}

export { getGoogleImageEngineHealth };
