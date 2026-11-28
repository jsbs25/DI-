import { useEffect, useState } from 'react';
import { apiUrl } from '../../apiBase.ts';
import type { CompanionFaceRig } from './companionEditions.ts';

export type LiveAvatarMode = 'companion' | 'custom-photo';

export interface LiveAvatarConfig {
  mode: LiveAvatarMode;
  imageUrl?: string;
  label?: string;
  faceRig?: CompanionFaceRig;
  frameScale?: number;
  frameOriginY?: string;
}

const STORAGE_KEY = 'eo-live-avatar-config:v2';
const LEGACY_STORAGE_KEY = 'eo-live-avatar-config:v1';
const CHANGE_EVENT = 'eo-live-avatar-change';

export const DEFAULT_CUSTOM_PHOTO_FACE_RIG: CompanionFaceRig = {
  headCx: 0.5,
  headCy: 0.43,
  headRx: 0.255,
  headRy: 0.335,
  neckY: 0.70,
  leftEye: { cx: 0.404, cy: 0.386, rx: 0.046, ry: 0.024 },
  rightEye: { cx: 0.596, cy: 0.386, rx: 0.046, ry: 0.024 },
  browY: 0.324,
  leftCheek: { cx: 0.376, cy: 0.48, r: 0.082 },
  rightCheek: { cx: 0.624, cy: 0.48, r: 0.082 },
  mouth: { cx: 0.5, cy: 0.534, rx: 0.078, ry: 0.024 },
  chinY: 0.638,
  mouthStyle: 'photo',
  lipLineColor: '#8d4c4c',
  upperLipColor: '#cf7d7a',
  cavityColor: '#5c232b',
  tongueColor: '#cc6e78',
  blushColor: 'rgba(236, 114, 126, 0.26)',
};

const DEFAULT_CONFIG: LiveAvatarConfig = {
  mode: 'companion',
};

export function readLiveAvatarConfig(): LiveAvatarConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<LiveAvatarConfig> & { mode?: string };
    // Preserve any user-uploaded custom image seamlessly; drop old preset/override menu states
    if (parsed.mode === 'custom-photo' && typeof parsed.imageUrl === 'string' && parsed.imageUrl.length > 16) {
      return {
        mode: 'custom-photo',
        imageUrl: parsed.imageUrl,
        label: parsed.label || 'AI 伴侣',
        faceRig: parsed.faceRig || DEFAULT_CUSTOM_PHOTO_FACE_RIG,
        frameScale: parsed.frameScale ?? 1.18,
        frameOriginY: parsed.frameOriginY ?? '44%',
      };
    }
    return DEFAULT_CONFIG;
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function writeLiveAvatarConfig(next: LiveAvatarConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // localStorage quota fallback
  }
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  } catch {}
}

export function clearCustomAvatar(): void {
  writeLiveAvatarConfig(DEFAULT_CONFIG);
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
 * Center-portrait-crops any uploaded image into a crisp 512x512 JPEG data URL,
 * immediately replaces the default companion everywhere, and automatically calibrates
 * exact facial landmarks via server vision API so 3D blinking, micro-expressions, and lip-sync lock seamlessly.
 */
export async function uploadAndCalibratePortrait(
  file: File,
  onStatus?: (status: 'processing' | 'calibrating' | 'ready' | 'error', message?: string) => void,
): Promise<LiveAvatarConfig | null> {
  if (!file || !file.type.startsWith('image/')) {
    onStatus?.('error', '请选择图片文件');
    return null;
  }

  onStatus?.('processing', '处理中…');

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
        // Portrait bias: keep top ~20% offset so full head & face sit naturally centered
        const sy = ih > iw ? Math.max(0, (ih - side) * 0.2) : Math.max(0, (ih - side) / 2);

        const targetSize = 512;
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#f8f6f2';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = dataUrl;
    });

    const initialConfig: LiveAvatarConfig = {
      mode: 'custom-photo',
      imageUrl: croppedDataUrl,
      label: file.name.replace(/\.[^.]+$/, '').slice(0, 10) || 'AI 伴侣',
      faceRig: DEFAULT_CUSTOM_PHOTO_FACE_RIG,
      frameScale: 1.18,
      frameOriginY: '44%',
    };
    writeLiveAvatarConfig(initialConfig);

    onStatus?.('calibrating', '校准五官…');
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
            frameScale: typeof json.frameScale === 'number' ? Math.max(1.12, json.frameScale) : 1.18,
            frameOriginY: typeof json.frameOriginY === 'string' ? json.frameOriginY : '44%',
          };
          writeLiveAvatarConfig(calibrated);
          onStatus?.('ready');
          return calibrated;
        }
      }
    } catch {
      // Non-fatal: instant default portrait rig already active
    }

    onStatus?.('ready');
    return initialConfig;
  } catch (err: any) {
    onStatus?.('error', err?.message || '照片处理失败');
    return null;
  }
}
