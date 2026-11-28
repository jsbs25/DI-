import { useEffect, useState } from 'react';
import { apiUrl } from '../../apiBase.ts';
import type { CompanionFaceRig } from './companionEditions.ts';

export type LiveAvatarMode = 'human-preset' | 'custom-photo' | 'companion';

export type ExpressionPreviewMode =
  | 'auto'
  | 'happy'
  | 'coquettish'
  | 'playful'
  | 'curious'
  | 'empathetic';

export interface LiveAvatarConfig {
  mode: LiveAvatarMode;
  imageUrl?: string;
  label?: string;
  faceRig?: CompanionFaceRig;
  frameScale?: number;
  frameOriginY?: string;
  expressionOverride?: ExpressionPreviewMode;
}

const STORAGE_KEY = 'eo-live-avatar-config:v1';
const CHANGE_EVENT = 'eo-live-avatar-change';

export const HUMAN_PRESET_IMAGE = '/human-live-preset.jpg?v=2';

export const HUMAN_PRESET_FACE_RIG: CompanionFaceRig = {
  headCx: 0.503,
  headCy: 0.425,
  headRx: 0.258,
  headRy: 0.34,
  neckY: 0.695,
  leftEye: { cx: 0.404, cy: 0.384, rx: 0.046, ry: 0.024 },
  rightEye: { cx: 0.598, cy: 0.384, rx: 0.046, ry: 0.024 },
  browY: 0.323,
  leftCheek: { cx: 0.376, cy: 0.478, r: 0.082 },
  rightCheek: { cx: 0.628, cy: 0.478, r: 0.082 },
  mouth: { cx: 0.501, cy: 0.532, rx: 0.078, ry: 0.024 },
  chinY: 0.635,
  mouthStyle: 'photo',
  lipLineColor: '#8d4c4c',
  upperLipColor: '#cf7d7a',
  cavityColor: '#5c232b',
  tongueColor: '#cc6e78',
  blushColor: 'rgba(236, 114, 126, 0.26)',
};

export const DEFAULT_CUSTOM_PHOTO_FACE_RIG: CompanionFaceRig = {
  ...HUMAN_PRESET_FACE_RIG,
};

const DEFAULT_CONFIG: LiveAvatarConfig = {
  mode: 'human-preset',
  imageUrl: HUMAN_PRESET_IMAGE,
  label: '真人伴侣',
  faceRig: HUMAN_PRESET_FACE_RIG,
  frameScale: 1.24,
  frameOriginY: '42%',
  expressionOverride: 'auto',
};

export function readLiveAvatarConfig(): LiveAvatarConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LiveAvatarConfig>;
    if (parsed.mode === 'companion') {
      return {
        mode: 'companion',
        expressionOverride: parsed.expressionOverride || 'auto',
      };
    }
    if (parsed.mode === 'custom-photo' && typeof parsed.imageUrl === 'string' && parsed.imageUrl.length > 16) {
      return {
        mode: 'custom-photo',
        imageUrl: parsed.imageUrl,
        label: parsed.label || '我的照片',
        faceRig: parsed.faceRig || DEFAULT_CUSTOM_PHOTO_FACE_RIG,
        frameScale: parsed.frameScale ?? 1.08,
        frameOriginY: parsed.frameOriginY ?? '46%',
        expressionOverride: parsed.expressionOverride || 'auto',
      };
    }
    return {
      ...DEFAULT_CONFIG,
      expressionOverride: parsed.expressionOverride || 'auto',
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function writeLiveAvatarConfig(next: LiveAvatarConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // localStorage quota fallback: store without oversized image if needed
  }
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  } catch {}
}

export function setLiveAvatarMode(mode: LiveAvatarMode): void {
  const cur = readLiveAvatarConfig();
  if (mode === 'human-preset') {
    writeLiveAvatarConfig({
      ...DEFAULT_CONFIG,
      expressionOverride: cur.expressionOverride || 'auto',
    });
  } else if (mode === 'companion') {
    writeLiveAvatarConfig({
      mode: 'companion',
      expressionOverride: cur.expressionOverride || 'auto',
    });
  } else if (cur.imageUrl) {
    writeLiveAvatarConfig({ ...cur, mode: 'custom-photo' });
  }
}

export function setLiveExpressionOverride(override: ExpressionPreviewMode): void {
  const cur = readLiveAvatarConfig();
  writeLiveAvatarConfig({ ...cur, expressionOverride: override });
}

export function useLiveAvatarConfig(): LiveAvatarConfig {
  const [config, setConfig] = useState<LiveAvatarConfig>(() => readLiveAvatarConfig());

  useEffect(() => {
    const sync = () => setConfig(readLiveAvatarConfig());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return config;
}

/**
 * Center-portrait-crops any uploaded image into a crisp 512x512 JPEG data URL
 * (favoring upper-center where heads sit in portrait photos), immediately activates it,
 * and calibrates exact facial landmarks via server vision API in the background.
 */
export async function uploadAndCalibratePortrait(
  file: File,
  onStatus?: (status: 'processing' | 'calibrating' | 'ready' | 'error', message?: string) => void,
): Promise<LiveAvatarConfig | null> {
  if (!file || !file.type.startsWith('image/')) {
    onStatus?.('error', '请选择图片文件');
    return null;
  }

  onStatus?.('processing', '正在处理照片…');

  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });

    const croppedDataUrl = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        const side = Math.min(iw, ih);
        const sx = Math.max(0, (iw - side) / 2);
        // Portrait bias: keep top ~22% offset instead of 50% so full heads aren't clipped
        const sy = ih > iw ? Math.max(0, (ih - side) * 0.22) : Math.max(0, (ih - side) / 2);

        const targetSize = 512;
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = dataUrl;
    });

    const cur = readLiveAvatarConfig();
    const initialConfig: LiveAvatarConfig = {
      mode: 'custom-photo',
      imageUrl: croppedDataUrl,
      label: file.name.replace(/\.[^.]+$/, '').slice(0, 12) || '自定义形象',
      faceRig: DEFAULT_CUSTOM_PHOTO_FACE_RIG,
      frameScale: 1.07,
      frameOriginY: '48%',
      expressionOverride: cur.expressionOverride || 'auto',
    };
    writeLiveAvatarConfig(initialConfig);

    // Calibrate exact facial landmarks asynchronously using Gemini Vision so eyes, brows, cheeks & lips align perfectly
    onStatus?.('calibrating', '正在自动校准五官位置…');
    try {
      const base64 = croppedDataUrl.split(',')[1] || '';
      const res = await fetch(apiUrl('/api/ai/avatar-landmarks'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: 'image/jpeg',
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.faceRig) {
          const calibrated: LiveAvatarConfig = {
            ...initialConfig,
            faceRig: json.faceRig as CompanionFaceRig,
            frameScale: typeof json.frameScale === 'number' ? json.frameScale : 1.07,
            frameOriginY: typeof json.frameOriginY === 'string' ? json.frameOriginY : '48%',
          };
          writeLiveAvatarConfig(calibrated);
          onStatus?.('ready', '五官校准完成');
          return calibrated;
        }
      }
    } catch {
      // Non-fatal: instant default portrait rig already active
    }

    onStatus?.('ready', '照片已生效');
    return initialConfig;
  } catch (err: any) {
    onStatus?.('error', err?.message || '照片处理失败');
    return null;
  }
}
