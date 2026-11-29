import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_TEETH_MESH_RIG,
  type CompanionEdition,
  type CompanionFaceRig,
  type TeethMeshRig,
} from './companionEditions.ts';
import { createSyntheticLevelSource, levelToOpenness, smoothOpenness } from './mouthMotion.ts';
import { levelMouthParams, visemeMouthParams, type MouthParams, type VisemeState } from './visemeMotion.ts';
import { CLOSED_MORPH_TARGETS, type LipMorphTargets, type LiveLipSyncFrame } from './webAudioLipSyncAnalyzer.ts';

export type PortraitEmotion =
  | 'calm'
  | 'happy'
  | 'cheerful'
  | 'excited'
  | 'playful'
  | 'coquettish'
  | 'affectionate'
  | 'curious'
  | 'empathetic'
  | 'concerned'
  | 'focused'
  | 'thinking';

interface LivePortraitCanvasProps {
  edition: CompanionEdition;
  faceRig: CompanionFaceRig;
  size: number;
  phase: string;
  speaking: boolean;
  deskMode: boolean;
  /** 打字形态：侧身看电脑图 + 手在键盘上自然打字（干活时用，整脸贴片关闭） */
  typing?: boolean;
  emotion?: string;
  emotionIntensity?: number;
  mouthLevel?: number;
  mouthLevelSource?: () => number;
  visemeSource?: () => VisemeState | null;
  lipSyncSource?: () => LiveLipSyncFrame | null;
  inputLevelSource?: () => number;
  prosodyEmotionSource?: () => { emotion: string; intensity: number } | null;
  imageSrcOverride?: string;
  blinkSrcOverride?: string | null;
  frameScaleOverride?: number;
  frameOriginYOverride?: string;
  /** Custom 3D teeth mesh & rig configuration anchored inside the mouth structure */
  teethRig?: TeethMeshRig;
  onError?: () => void;
}

interface EmotionTargets {
  smile: number;       // -0.45 .. 1.0
  pout: number;        // 0 .. 1.0 (cute 撒娇 lip pout)
  browLiftL: number;   // -0.6 .. 1.15
  browLiftR: number;   // -0.6 .. 1.15
  browFurrow: number;  // 0 .. 1.0 (empathetic / sad inner brow arch up & inward)
  browAnger: number;   // 0 .. 1.0 (serious / angry inner brow knit down & inward)
  cheekSquint: number; // 0 .. 1.0 (Duchenne happy smiling eyes)
  blush: number;       // 0 .. 1.0
  sparkle: number;     // 0 .. 1.0
  energy: number;      // 0.6 .. 1.45 (head movement liveliness)
  tiltBias: number;    // degrees
  pitchBias: number;   // -1..1 (+ = shy chin tuck, - = bright chin lift)
  gazeBiasY: number;   // -1..1 (- = playful upward gaze through lashes)
  allowWink: boolean;  // occasional cute gentle wink for 撒娇/俏皮
}

function resolveEmotionTargets(
  rawEmotion: string | undefined,
  intensity: number,
  phase: string,
): EmotionTargets {
  const emo = (rawEmotion || 'calm').toLowerCase();
  const k = Math.max(0.38, Math.min(1, intensity));

  switch (emo) {
    case 'coquettish':
    case 'sajiao':
    case 'shy':
      // 撒娇/害羞全脸微表情：柔美歪头 + 轻低颌 + 眼波上挑 + 软萌微嘟嘴 + 明显双颊红晕 + 偶尔俏皮单眼眨
      return {
        smile: 0.46 * k,
        pout: 0.88 * k,
        browLiftL: 0.72 * k,
        browLiftR: 0.36 * k,
        browFurrow: 0.56 * k,
        browAnger: 0,
        cheekSquint: 0.56 * k,
        blush: 0.94 * k,
        sparkle: 0.88 * k,
        energy: 1.24,
        tiltBias: 6.0 * k,
        pitchBias: 0.36 * k,
        gazeBiasY: -0.45 * k,
        allowWink: true,
      };
    case 'excited':
    case 'surprised':
      return {
        smile: (emo === 'surprised' ? 0.38 : 1.0) * k,
        pout: emo === 'surprised' ? 0.34 * k : 0,
        browLiftL: 1.0 * k,
        browLiftR: 1.0 * k,
        browFurrow: 0,
        browAnger: 0,
        cheekSquint: (emo === 'surprised' ? 0.22 : 0.96) * k,
        blush: (emo === 'surprised' ? 0.42 : 0.88) * k,
        sparkle: 1.0 * k,
        energy: 1.38,
        tiltBias: 1.8 * k,
        pitchBias: -0.26 * k,
        gazeBiasY: -0.1 * k,
        allowWink: false,
      };
    case 'happy':
    case 'cheerful':
    case 'joy':
    case 'warm':
    case 'amused':
    case 'proud':
      return {
        smile: 0.94 * k,
        pout: 0,
        browLiftL: 0.72 * k,
        browLiftR: 0.72 * k,
        browFurrow: 0,
        browAnger: 0,
        cheekSquint: 0.88 * k,
        blush: 0.78 * k,
        sparkle: 0.86 * k,
        energy: 1.26,
        tiltBias: 1.6 * k,
        pitchBias: -0.16 * k,
        gazeBiasY: 0,
        allowWink: false,
      };
    case 'playful':
    case 'teasing':
      return {
        smile: 0.88 * k,
        pout: 0.24 * k,
        browLiftL: 0.96 * k,
        browLiftR: 0.14 * k,
        browFurrow: 0,
        browAnger: 0,
        cheekSquint: 0.74 * k,
        blush: 0.72 * k,
        sparkle: 0.9 * k,
        energy: 1.32,
        tiltBias: 4.4 * k,
        pitchBias: 0.08 * k,
        gazeBiasY: -0.16 * k,
        allowWink: true,
      };
    case 'affectionate':
    case 'loving':
      return {
        smile: 0.84 * k,
        pout: 0.16 * k,
        browLiftL: 0.44 * k,
        browLiftR: 0.44 * k,
        browFurrow: 0.22 * k,
        browAnger: 0,
        cheekSquint: 0.82 * k,
        blush: 0.90 * k,
        sparkle: 0.72 * k,
        energy: 1.06,
        tiltBias: 3.4 * k,
        pitchBias: 0.14 * k,
        gazeBiasY: -0.12 * k,
        allowWink: false,
      };
    case 'curious':
      return {
        smile: 0.28 * k,
        pout: 0.12 * k,
        browLiftL: 0.98 * k,
        browLiftR: 0.12 * k,
        browFurrow: 0,
        browAnger: 0,
        cheekSquint: 0.16 * k,
        blush: 0.22 * k,
        sparkle: 0.56 * k,
        energy: 1.12,
        tiltBias: 5.0 * k,
        pitchBias: -0.12 * k,
        gazeBiasY: -0.14 * k,
        allowWink: false,
      };
    case 'empathetic':
    case 'gentle':
      return {
        smile: 0.28 * k,
        pout: 0.1 * k,
        browLiftL: 0.26 * k,
        browLiftR: 0.26 * k,
        browFurrow: 0.78 * k,
        browAnger: 0,
        cheekSquint: 0.28 * k,
        blush: 0.34 * k,
        sparkle: 0.26 * k,
        energy: 0.88,
        tiltBias: -3.6 * k,
        pitchBias: 0.2 * k,
        gazeBiasY: -0.06 * k,
        allowWink: false,
      };
    case 'concerned':
    case 'sad':
    case 'worried':
      return {
        smile: -0.34 * k,
        pout: 0.28 * k,
        browLiftL: -0.14 * k,
        browLiftR: -0.14 * k,
        browFurrow: 0.96 * k,
        browAnger: 0.12 * k,
        cheekSquint: 0,
        blush: 0.08,
        sparkle: 0.06,
        energy: 0.76,
        tiltBias: -3.2 * k,
        pitchBias: 0.24 * k,
        gazeBiasY: 0.12 * k,
        allowWink: false,
      };
    case 'angry':
    case 'annoyed':
    case 'serious':
      return {
        smile: -0.36 * k,
        pout: 0.24 * k,
        browLiftL: -0.42 * k,
        browLiftR: -0.42 * k,
        browFurrow: 0,
        browAnger: 0.95 * k,
        cheekSquint: 0.24 * k,
        blush: emo === 'angry' ? 0.32 * k : 0.06,
        sparkle: 0.08,
        energy: 1.08,
        tiltBias: -1.4 * k,
        pitchBias: 0.18 * k,
        gazeBiasY: -0.16 * k,
        allowWink: false,
      };
    case 'thinking':
    case 'focused':
      return {
        smile: 0.06,
        pout: 0.16 * k,
        browLiftL: 0.44 * k,
        browLiftR: -0.16 * k,
        browFurrow: 0,
        browAnger: 0.42 * k,
        cheekSquint: 0.06,
        blush: 0.08,
        sparkle: 0.22,
        energy: 0.86,
        tiltBias: 2.8 * k,
        pitchBias: -0.08 * k,
        gazeBiasY: -0.26 * k,
        allowWink: false,
      };
    default: {
      if (phase === 'listening') {
        return {
          smile: 0.38,
          pout: 0,
          browLiftL: 0.28,
          browLiftR: 0.28,
          browFurrow: 0,
          browAnger: 0,
          cheekSquint: 0.28,
          blush: 0.24,
          sparkle: 0.34,
          energy: 1.08,
          tiltBias: 2.4,
          pitchBias: 0.05,
          gazeBiasY: 0,
          allowWink: false,
        };
      }
      if (phase === 'thinking') {
        return {
          smile: 0.06,
          pout: 0.12,
          browLiftL: 0.38,
          browLiftR: -0.12,
          browFurrow: 0,
          browAnger: 0.32,
          cheekSquint: 0.05,
          blush: 0.08,
          sparkle: 0.18,
          energy: 0.86,
          tiltBias: 2.4,
          pitchBias: -0.06,
          gazeBiasY: -0.22,
          allowWink: false,
        };
      }
      return {
        smile: 0.26,
        pout: 0,
        browLiftL: 0.12,
        browLiftR: 0.12,
        browFurrow: 0,
        browAnger: 0,
        cheekSquint: 0.18,
        blush: 0.16,
        sparkle: 0.22,
        energy: 1.0,
        tiltBias: 0,
        pitchBias: 0,
        gazeBiasY: 0,
        allowWink: false,
      };
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function expLerp(cur: number, target: number, dtMs: number, tauMs: number): number {
  const k = 1 - Math.exp(-clamp(dtMs, 1, 100) / Math.max(8, tauMs));
  return cur + (target - cur) * k;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

interface SampledColors {
  skin: { r: number; g: number; b: number };
  lip: { r: number; g: number; b: number };
  lash: { r: number; g: number; b: number };
  lidL: { r: number; g: number; b: number };
  lidR: { r: number; g: number; b: number };
}

function samplePortraitColors(img: HTMLImageElement, rig: CompanionFaceRig): SampledColors {
  const baseSkin = rig.mouthStyle === 'mascot'
    ? { r: 252, g: 247, b: 238 }
    : rig.mouthStyle === 'photo'
      ? { r: 236, g: 204, b: 186 }
      : { r: 251, g: 224, b: 211 };
  const fallback: SampledColors = {
    skin: baseSkin,
    lip: rig.mouthStyle === 'mascot'
      ? { r: 105, g: 58, b: 56 }
      : rig.mouthStyle === 'photo'
        ? { r: 196, g: 112, b: 106 }
        : { r: 216, g: 126, b: 122 },
    lash: rig.mouthStyle === 'mascot'
      ? { r: 48, g: 38, b: 36 }
      : { r: 46, g: 32, b: 28 },
    lidL: baseSkin,
    lidR: baseSkin,
  };

  try {
    const dim = 256;
    const off = document.createElement('canvas');
    off.width = dim;
    off.height = dim;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, dim, dim);

    const avgPoints = (
      pts: Array<[number, number]>,
      filter: (r: number, g: number, b: number, a: number) => boolean,
      fb: { r: number; g: number; b: number },
    ) => {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      for (const [ux, uy] of pts) {
        const px = clamp(Math.round(ux * dim), 0, dim - 1);
        const py = clamp(Math.round(uy * dim), 0, dim - 1);
        const d = ctx.getImageData(px, py, 1, 1).data;
        if (filter(d[0], d[1], d[2], d[3])) {
          sr += d[0];
          sg += d[1];
          sb += d[2];
          cnt += 1;
        }
      }
      if (!cnt) return fb;
      return { r: Math.round(sr / cnt), g: Math.round(sg / cnt), b: Math.round(sb / cnt) };
    };

    const skin = avgPoints(
      [
        [rig.mouth.cx - rig.mouth.rx * 1.45, rig.mouth.cy],
        [rig.mouth.cx + rig.mouth.rx * 1.45, rig.mouth.cy],
        [rig.mouth.cx - rig.mouth.rx * 0.85, rig.mouth.cy + rig.mouth.ry * 1.35],
        [rig.mouth.cx + rig.mouth.rx * 0.85, rig.mouth.cy + rig.mouth.ry * 1.35],
        [rig.mouth.cx, Math.min(rig.chinY - 0.015, rig.mouth.cy + rig.mouth.ry * 1.4)],
      ],
      (r, g, b, a) => a > 200 && r > 110 && g > 85 && b > 70,
      fallback.skin,
    );

    const lip = avgPoints(
      [
        [rig.mouth.cx, rig.mouth.cy - rig.mouth.ry * 0.25],
        [rig.mouth.cx, rig.mouth.cy + rig.mouth.ry * 0.3],
        [rig.mouth.cx - rig.mouth.rx * 0.35, rig.mouth.cy],
        [rig.mouth.cx + rig.mouth.rx * 0.35, rig.mouth.cy],
      ],
      (r, g, b, a) => a > 200 && r > 80,
      fallback.lip,
    );

    // Sample clean eyelid skin without ever hitting dark eyebrows or glasses frames
    const sampleLid = (eye: { cx: number; cy: number; rx: number; ry: number }) => {
      if (rig.mouthStyle !== 'photo') {
        const bridgeX = (rig.leftEye.cx + rig.rightEye.cx) * 0.5;
        const bridgeY = (rig.leftEye.cy + rig.rightEye.cy) * 0.5;
        const foreheadY = Math.max(0.18, rig.browY - 0.04);
        const sampled = avgPoints(
          [
            [bridgeX, bridgeY - eye.ry * 0.35],
            [bridgeX, bridgeY + eye.ry * 0.15],
            [bridgeX, foreheadY],
            [eye.cx, foreheadY],
          ],
          (r, g, b, a) => a > 200 && r > 185 && g > 142 && b > 118,
          skin,
        );
        // Blend cleanly with verified cheek skin so eyelids match the face tone seamlessly
        return {
          r: Math.round(sampled.r * 0.55 + skin.r * 0.45),
          g: Math.round(sampled.g * 0.55 + skin.g * 0.45),
          b: Math.round(sampled.b * 0.55 + skin.b * 0.45),
        };
      }
      return avgPoints(
        [
          [eye.cx, eye.cy - eye.ry * 1.45],
          [eye.cx - eye.rx * 0.45, eye.cy - eye.ry * 1.35],
          [eye.cx + eye.rx * 0.45, eye.cy - eye.ry * 1.35],
          [eye.cx, eye.cy - eye.ry * 1.85],
        ],
        (r, g, b, a) => a > 200 && r > 95 && g > 72 && b > 60,
        skin,
      );
    };

    const lidL = sampleLid(rig.leftEye);
    const lidR = sampleLid(rig.rightEye);

    return { skin, lip, lash: fallback.lash, lidL, lidR };
  } catch {
    return fallback;
  }
}

/**
 * Builds an adaptive landmark-locked normalized coordinate array (0..1) so mesh vertices sit
 * directly on eyes, brows, split-lip seam, lower lip, and chin instead of coarse uniform cells.
 */
function buildAdaptiveAxis(baseCount: number, anchors: number[], minGap = 0.016): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= baseCount; i++) {
    pts.push(i / baseCount);
  }
  for (const raw of anchors) {
    const a = clamp(raw, 0.02, 0.98);
    // Replace nearest interior point if very close, otherwise insert
    let nearestIdx = -1;
    let nearestDist = Infinity;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs(pts[i] - a);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = i;
      }
    }
    if (nearestIdx !== -1 && nearestDist < minGap) {
      pts[nearestIdx] = a;
    } else {
      pts.push(a);
    }
  }
  pts.sort((a, b) => a - b);
  // Deduplicate ultra-close lines to keep triangle aspect ratios healthy
  const clean: number[] = [0];
  for (let i = 1; i < pts.length - 1; i++) {
    if (pts[i] - clean[clean.length - 1] >= 0.008 && 1 - pts[i] >= 0.008) {
      clean.push(pts[i]);
    }
  }
  clean.push(1);
  return clean;
}

interface DeformState {
  breath: number;
  headRollRad: number;
  headTx: number;
  headTy: number;
  yaw: number;
  pitch: number;
  gazeX: number;
  gazeY: number;
  browLiftL: number;
  browLiftR: number;
  browFurrow: number;
  browAnger: number;
  cheekSquint: number;
  smile: number;
  pout: number;
  blinkL: number;      // 0..1 eyelid close (enables natural blink + cute wink)
  blinkR: number;      // 0..1
  useMeshBlink: boolean;
  mouthOpen: number;    // 0..1
  mouthWidth: number;   // 0.55..1.35
  mouthFunnel: number;  // 0..1
  mouthPucker: number;  // 0..1
  mouthStretch: number; // 0..1
  mouthClose: number;   // 0..1
  mouthUpperUp: number; // 0..1
  cheekPuff: number;    // 0..1
  jawDrop: number;      // 0..1
  typingAmt: number;    // 0..1 打字形态强度（侧身看电脑图，手在键盘上动）
  typingPhase: number;  // 打字节奏相位（弧度，渲染循环推进）
}

/**
 * Evaluates live 2.5D LivePortrait-style facial & body vertex displacement in normalized image space (0..1).
 * Works seamlessly on BOTH real human photographs AND illustrated companions.
 */
function deformNormalizedPoint(
  u: number,
  v: number,
  rig: CompanionFaceRig,
  st: DeformState,
): [number, number] {
  let x = u;
  let y = v;

  // 1. Subtle organic torso/shoulder breathing (below neck)
  const bodyMask = smoothstep(rig.neckY - 0.04, rig.neckY + 0.09, v);
  if (bodyMask > 0.001) {
    const chestExpand = st.breath * 0.008 * bodyMask;
    x += (u - rig.headCx) * chestExpand * 2.1;
    y -= st.breath * 0.0052 * bodyMask;
  }

  // 2. Local facial micro-expressions BEFORE rigid head sway so every expression stays locked to the turning head
  const dxFace = (u - rig.headCx) / Math.max(0.08, rig.headRx);
  const dyFace = (v - rig.headCy) / Math.max(0.08, rig.headRy);
  const faceDist2 = dxFace * dxFace + dyFace * dyFace;

  if (faceDist2 < 2.4) {
    // 2a. True 3D spherical head-dome yaw & pitch projection (nose/cheeks/lips protrude in Z for authentic 3D turn)
    const domeZ = Math.sqrt(Math.max(0, 1 - Math.min(1, faceDist2 * 0.62)));
    const parallaxMask = Math.exp(-faceDist2 * 1.15);
    const zBoost = rig.mouthStyle === 'photo' ? (0.55 + domeZ * 0.72) : (0.5 + domeZ * 0.5);
    x += st.yaw * 0.022 * parallaxMask * zBoost;
    y += st.pitch * 0.019 * parallaxMask * zBoost;
    // Subtle 3D perspective foreshortening on the turned-away cheek/temple
    if (rig.mouthStyle === 'photo' && Math.abs(st.yaw) > 0.02) {
      x -= dxFace * Math.abs(st.yaw) * 0.0085 * parallaxMask;
    }

    // 2b. Living eye gaze micro-saccades + mesh-driven photorealistic eyelid closing & winking
    const applyEye = (
      eye: { cx: number; cy: number; rx: number; ry: number },
      blinkAmt: number,
    ) => {
      const ex = (u - eye.cx) / Math.max(0.02, eye.rx * 1.05);
      const ey = (v - eye.cy) / Math.max(0.018, eye.ry * 1.1);
      const d2 = ex * ex + ey * ey;
      if (d2 < 3.5) {
        const gazeW = Math.exp(-d2 * 2.0);
        x += st.gazeX * 0.0046 * gazeW;
        y += st.gazeY * 0.0036 * gazeW;

        // Photorealistic photos use mesh eyelid compression; illustrated chibi portraits keep crisp
        // eye sockets & glasses frames undistorted and rely on the dedicated anatomical eyelid pass.
        if (st.useMeshBlink && blinkAmt > 0.005) {
          if (rig.mouthStyle === 'photo') {
            const lidLineY = eye.cy + eye.ry * 0.35;
            const horizW = Math.exp(-(ex * ex) * 1.15);
            const vy = (v - eye.cy) / Math.max(0.02, eye.ry * 1.55);
            const vertW = Math.exp(-(vy * vy) * 1.35);
            const pull = (lidLineY - v) * blinkAmt * 0.88 * horizW * vertW;
            y += pull;
          } else {
            // Ultra-subtle natural brow/lid skin settle when blinking without warping iris or glasses
            const horizW = Math.exp(-(ex * ex) * 1.4);
            const upperW = Math.exp(-(((v - (eye.cy - eye.ry * 1.35)) / Math.max(0.02, eye.ry * 0.9)) ** 2));
            y += blinkAmt * 0.0032 * horizW * upperW;
          }
        }
      }
    };
    applyEye(rig.leftEye, st.blinkL);
    applyEye(rig.rightEye, st.blinkR);

    // 2c. Expressive Eyebrow Lift, Playful Asymmetry, Empathetic Inner-Arch, and Serious/Angry Furrow
    const isPhotoRig = rig.mouthStyle === 'photo';
    const browLiftGain = isPhotoRig ? 0.012 : 0.021;
    const browArchGain = isPhotoRig ? 0.006 : 0.014;
    const browAngerGain = isPhotoRig ? 0.0065 : 0.015;

    const lBx = (u - rig.leftEye.cx) / Math.max(0.03, rig.leftEye.rx * 1.32);
    const lBy = (v - rig.browY) / 0.044;
    const lBrowW = Math.exp(-(lBx * lBx + lBy * lBy) * 1.35);

    const rBx = (u - rig.rightEye.cx) / Math.max(0.03, rig.rightEye.rx * 1.32);
    const rBy = (v - rig.browY) / 0.044;
    const rBrowW = Math.exp(-(rBx * rBx + rBy * rBy) * 1.35);

    if (lBrowW > 0.01) {
      y -= st.browLiftL * browLiftGain * lBrowW;
      const innerFactorL = smoothstep(rig.leftEye.cx - rig.leftEye.rx * 0.5, rig.leftEye.cx + rig.leftEye.rx * 0.85, u);
      if (st.browFurrow > 0.01) {
        // Sad / empathetic / 撒娇: inner corner arches gently UP and inward
        x += st.browFurrow * 0.0075 * innerFactorL * lBrowW;
        y -= st.browFurrow * browArchGain * innerFactorL * lBrowW;
      }
      if (st.browAnger > 0.01) {
        // Serious / angry / focused: inner brow knits DOWN and inward
        x += st.browAnger * 0.0095 * innerFactorL * lBrowW;
        y += st.browAnger * browAngerGain * innerFactorL * lBrowW;
      }
    }
    if (rBrowW > 0.01) {
      y -= st.browLiftR * browLiftGain * rBrowW;
      const innerFactorR = 1 - smoothstep(rig.rightEye.cx - rig.rightEye.rx * 0.85, rig.rightEye.cx + rig.rightEye.rx * 0.5, u);
      if (st.browFurrow > 0.01) {
        x -= st.browFurrow * 0.0075 * innerFactorR * rBrowW;
        y -= st.browFurrow * browArchGain * innerFactorR * rBrowW;
      }
      if (st.browAnger > 0.01) {
        x -= st.browAnger * 0.0095 * innerFactorR * rBrowW;
        y += st.browAnger * browAngerGain * innerFactorR * rBrowW;
      }
    }

    // 2d. Duchenne Smile Eyes & Apple-Cheek Lift (clearly lifts lower lid & plump warm cheeks when happy!)
    if (st.cheekSquint > 0.01 || st.smile > 0.04) {
      const lSqX = (u - rig.leftEye.cx) / Math.max(0.03, rig.leftEye.rx * 1.25);
      const lSqY = (v - (rig.leftEye.cy + rig.leftEye.ry * 0.92)) / 0.046;
      const rSqX = (u - rig.rightEye.cx) / Math.max(0.03, rig.rightEye.rx * 1.25);
      const rSqY = (v - (rig.rightEye.cy + rig.rightEye.ry * 0.92)) / 0.046;
      const squintW = Math.min(1, Math.exp(-(lSqX * lSqX + lSqY * lSqY) * 1.35) + Math.exp(-(rSqX * rSqX + rSqY * rSqY) * 1.35));
      y -= st.cheekSquint * (isPhotoRig ? 0.010 : 0.0145) * squintW;

      const lCkX = (u - rig.leftCheek.cx) / Math.max(0.03, rig.leftCheek.r * 1.45);
      const lCkY = (v - rig.leftCheek.cy) / Math.max(0.03, rig.leftCheek.r * 1.25);
      const rCkX = (u - rig.rightCheek.cx) / Math.max(0.03, rig.rightCheek.r * 1.45);
      const rCkY = (v - rig.rightCheek.cy) / Math.max(0.03, rig.rightCheek.r * 1.25);
      const lCkW = Math.exp(-(lCkX * lCkX + lCkY * lCkY) * 1.3);
      const rCkW = Math.exp(-(rCkX * rCkX + rCkY * rCkY) * 1.3);
      const smileLift = Math.max(0, st.smile);
      y -= smileLift * (isPhotoRig ? 0.009 : 0.0135) * (lCkW + rCkW);
      x -= smileLift * (isPhotoRig ? 0.0065 : 0.0095) * lCkW;
      x += smileLift * (isPhotoRig ? 0.0065 : 0.0095) * rCkW;
    }

    // 2e. Mouth-corner smile curl + cute 撒娇 pout + real-time Jaw Drop deformation!
    const dxM = (u - rig.mouth.cx) / Math.max(0.04, rig.mouth.rx * 2.2);
    const dyM = (v - rig.mouth.cy) / Math.max(0.03, rig.mouth.ry * 2.4);
    const mouthAreaW = Math.exp(-(dxM * dxM * 1.1 + dyM * dyM * 1.5));

    if (mouthAreaW > 0.01) {
      // Smile curls left & right mouth corners noticeably upward (or gently downward when sad/concerned)
      if (Math.abs(st.smile) > 0.03) {
        const sideFactor = clamp(Math.abs(u - rig.mouth.cx) / Math.max(0.025, rig.mouth.rx * 0.88), 0, 1.35);
        y -= st.smile * (isPhotoRig ? 0.010 : 0.0155) * sideFactor * mouthAreaW;
        x += (u - rig.mouth.cx) * st.smile * (isPhotoRig ? 0.10 : 0.135) * mouthAreaW;
      }

      // Cute 撒娇 lip pout: gently narrows corners inward and plumps lower lip upward
      if (st.pout > 0.03) {
        x -= (u - rig.mouth.cx) * st.pout * 0.21 * mouthAreaW;
        if (v >= rig.mouth.cy - 0.005) {
          y -= st.pout * 0.0072 * mouthAreaW;
        }
      }

      // 3D Morph Target horizontal & lip-rounding deformation on mouth corners
      const widthDelta = st.mouthWidth - 1.0;
      const stretchForce = st.mouthStretch * 0.24 + widthDelta * (rig.mouthStyle === 'photo' ? 0.22 : 0.18);
      if (Math.abs(stretchForce) > 0.01) {
        x += (u - rig.mouth.cx) * stretchForce * mouthAreaW;
        if (st.mouthStretch > 0.05) {
          const cornerSide = clamp(Math.abs(u - rig.mouth.cx) / Math.max(0.025, rig.mouth.rx * 0.85), 0, 1.2);
          y -= st.mouthStretch * 0.0055 * cornerSide * mouthAreaW;
        }
      }
      const roundForce = st.mouthPucker * 0.24 + st.mouthFunnel * 0.14;
      if (roundForce > 0.015) {
        x -= (u - rig.mouth.cx) * roundForce * mouthAreaW;
      }
      // Crisp bilabial lip-press pinch (M/B/P)
      if (st.mouthClose > 0.08) {
        y += (rig.mouth.cy - v) * st.mouthClose * 0.18 * mouthAreaW;
      }
      // Upper-lip lift driven directly by mouthUpperUp & jawOpen so vowels articulate crisply
      const upperLiftAmt = Math.max(st.mouthUpperUp * 0.85, st.mouthOpen * 0.55);
      if (upperLiftAmt > 0.02 && v <= rig.mouth.cy + 0.004 && v >= rig.mouth.cy - 0.046) {
        const upW = Math.exp(-(dxM * dxM * 1.35 + ((v - (rig.mouth.cy - 0.012)) / 0.026) ** 2));
        y -= upperLiftAmt * (rig.mouthStyle === 'photo' ? 0.010 : 0.0085) * upW;
      }
    }

    // Subtle vocal-breath lower-cheek fullness coupled to cheekPuff + jaw articulation
    if (st.cheekPuff > 0.03) {
      const lPuffX = (u - (rig.leftCheek.cx * 0.72 + rig.mouth.cx * 0.28)) / Math.max(0.035, rig.leftCheek.r * 1.45);
      const lPuffY = (v - (rig.leftCheek.cy * 0.55 + rig.mouth.cy * 0.45)) / Math.max(0.035, rig.leftCheek.r * 1.35);
      const rPuffX = (u - (rig.rightCheek.cx * 0.72 + rig.mouth.cx * 0.28)) / Math.max(0.035, rig.rightCheek.r * 1.45);
      const rPuffY = (v - (rig.rightCheek.cy * 0.55 + rig.mouth.cy * 0.45)) / Math.max(0.035, rig.rightCheek.r * 1.35);
      const lPuffW = Math.exp(-(lPuffX * lPuffX + lPuffY * lPuffY) * 1.4);
      const rPuffW = Math.exp(-(rPuffX * rPuffX + rPuffY * rPuffY) * 1.4);
      x -= st.cheekPuff * 0.0062 * lPuffW;
      x += st.cheekPuff * 0.0062 * rPuffW;
      y -= st.cheekPuff * 0.0032 * (lPuffW + rPuffW);
    }

    // Real-time Split-Lip Lower Jaw & Chin Drop coupled strongly to Web Audio Morph Target jawDrop
    const jawAmt = Math.max(st.jawDrop, st.mouthOpen);
    if (jawAmt > 0.01 && v > rig.mouth.cy - 0.004) {
      const lipSepMask = smoothstep(rig.mouth.cy - 0.003, rig.mouth.cy + 0.018, v);
      const jawSpan = Math.max(0.055, (rig.chinY - rig.mouth.cy) * 1.42);
      const dyJaw = (v - (rig.mouth.cy + jawSpan * 0.42)) / jawSpan;
      const dxJaw = (u - rig.mouth.cx) / Math.max(0.08, rig.headRx * 0.94);
      const jawW = Math.exp(-(dxJaw * dxJaw * 1.12 + dyJaw * dyJaw * 0.92)) * lipSepMask;
      // 卡通款幅度收敛：此前 0.044 会把原嘴线拖到下巴上露出第二道嘴线（用户实测「下巴上叠着」）
      y += jawAmt * (rig.mouthStyle === 'photo' ? 0.056 : 0.028) * jawW;
    }
  }

  // 打字手部（用户 2026-11-28 20:57 定版）：干活形态手要在电脑上自然打字，
  // 两只手在键盘区交替轻按（反相正弦），幅度小、连贯，不拼贴不出重影。
  // 键盘区坐标按五张侧身看电脑图统一标定（手在画面下部中间）。
  if (st.typingAmt > 0.01) {
    const handSigmaX = 0.052;
    const handSigmaY = 0.040;
    const ldx = (u - 0.322) / handSigmaX;
    const ldy = (v - 0.892) / handSigmaY;
    const rdx = (u - 0.418) / handSigmaX;
    const rdy = (v - 0.892) / handSigmaY;
    const wL = Math.exp(-(ldx * ldx + ldy * ldy) * 1.35);
    const wR = Math.exp(-(rdx * rdx + rdy * rdy) * 1.35);
    const pressL = 0.5 + 0.5 * Math.sin(st.typingPhase);
    const pressR = 0.5 + 0.5 * Math.sin(st.typingPhase + Math.PI);
    y += st.typingAmt * 0.0042 * (pressL * wL + pressR * wR);
    x += st.typingAmt * 0.0016 * Math.sin(st.typingPhase * 0.5 + 0.7) * (wL + wR);
    // 前臂/肩部随打字节奏极轻微起伏，整个人连贯（不只手在动）
    const armW = Math.exp(-(((u - 0.37) / 0.16) ** 2 + ((v - 0.80) / 0.12) ** 2) * 1.2);
    y += st.typingAmt * 0.0012 * Math.sin(st.typingPhase * 0.5) * armW;
  }

  // 3. Living Head Sway & Micro-Nodding (pivoting naturally at neckY so shoulders stay grounded)
  const headMask = 1 - smoothstep(rig.neckY - 0.08, rig.neckY + 0.09, v);
  if (headMask > 0.001) {
    const px = rig.headCx;
    const py = rig.neckY;
    const angle = st.headRollRad * headMask;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const rx = x - px;
    const ry = y - py;
    x = px + rx * cosA - ry * sinA + st.headTx * headMask;
    y = py + rx * sinA + ry * cosA + st.headTy * headMask;
  }

  return [x, y];
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  sx0: number, sy0: number, sx1: number, sy1: number, sx2: number, sy2: number,
  dx0: number, dy0: number, dx1: number, dy1: number, dx2: number, dy2: number,
) {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-4) return;

  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const expand = (px: number, py: number): [number, number] => {
    const vx = px - cx;
    const vy = py - cy;
    const len = Math.hypot(vx, vy) || 1;
    return [px + (vx / len) * 0.65, py + (vy / len) * 0.65];
  };
  const [ex0, ey0] = expand(dx0, dy0);
  const [ex1, ey1] = expand(dx1, dy1);
  const [ex2, ey2] = expand(dx2, dy2);

  const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom;
  const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom;
  const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom;
  const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom;
  const e = (dx0 * (sx1 * sy2 - sx2 * sy1) + dx1 * (sx2 * sy0 - sx0 * sy2) + dx2 * (sx0 * sy1 - sx1 * sy0)) / denom;
  const f = (dy0 * (sx1 * sy2 - sx2 * sy1) + dy1 * (sx2 * sy0 - sx0 * sy2) + dy2 * (sx0 * sy1 - sx1 * sy0)) / denom;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Natural human-like anatomical eyelid blinking + Duchenne happy smiling lower-lid crescent.
 * On illustrated chibi portraits, sweeps a seamless face-skin eyelid curtain downward (80%)
 * while the lower eyelid rises gently (20%) to meet it, with a crisp curved lash rim locked
 * strictly to the descending eyelid margin (zero detached floating bars, zero eye-mesh distortion).
 */
function drawPhotorealisticEyelid(
  ctx: CanvasRenderingContext2D,
  eye: { cx: number; cy: number; rx: number; ry: number },
  lidColor: { r: number; g: number; b: number },
  lashColor: { r: number; g: number; b: number },
  cx: number,
  cy: number,
  unitScale: number,
  rollRad: number,
  blinkAmt: number,
  smile: number,
  cheekSquint = 0,
  rigStylePhoto = false,
) {
  const isChibi = !rigStylePhoto;
  const b = clamp(blinkAmt, 0, 1);
  // Subtle warm Duchenne lower-lid smile lift even while eyes are open!
  const smileEyeLift = isChibi ? smoothstep(0.38, 0.95, cheekSquint) * 0.24 : 0;
  if (b <= 0.015 && smileEyeLift <= 0.015) return;

  const rx = eye.rx * unitScale * (isChibi ? 1.07 : 1.16);
  const ry = Math.max(eye.ry * unitScale * (isChibi ? 1.08 : 1.24), rx * (isChibi ? 0.78 : 0.56));

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rollRad);

  // Clean eye-aperture contour sized to fit inside glasses frames & below eyebrows
  const traceEyeContour = () => {
    ctx.beginPath();
    ctx.moveTo(-rx, ry * 0.06);
    ctx.quadraticCurveTo(0, -ry * (isChibi ? 1.12 : 1.12), rx, ry * 0.06);
    ctx.quadraticCurveTo(0, ry * (isChibi ? 1.08 : 1.02), -rx, ry * 0.06);
    ctx.closePath();
  };

  const { r, g, b: bl } = lidColor;
  const lidLight = `rgb(${Math.min(255, r + 9)}, ${Math.min(255, g + 7)}, ${Math.min(255, bl + 6)})`;
  const lidMid = `rgb(${r}, ${g}, ${bl})`;
  const lidShade = `rgb(${Math.max(40, r - 18)}, ${Math.max(30, g - 16)}, ${Math.max(26, bl - 15)})`;

  // Real human blink kinematics: upper lid sweeps 80% down to meetY; lower lid rises 20% to meet it
  const happyCurve = smoothstep(0.32, 0.92, smile);
  const meetY = ry * (isChibi ? 0.34 - happyCurve * 0.14 : 0.42);
  const upperStartY = -ry * 1.12;
  const lowerStartY = ry * 1.10;

  const upperEdgeY = upperStartY + (meetY - upperStartY) * b;
  const lowerBlinkRise = (lowerStartY - meetY) * (b * 0.34);
  const lowerSmileRise = ry * smileEyeLift * (1 - b * 0.65);
  const lowerEdgeY = Math.max(upperEdgeY - 0.5, lowerStartY - lowerBlinkRise - lowerSmileRise);

  // Midpoint arch of upper eyelid margin: natural dome while descending, warm happy smile-arc when smiling
  const archOffset = isChibi
    ? (happyCurve > 0.35
        ? -ry * (0.28 * happyCurve * b + 0.08 * (1 - b))
        : ry * (0.14 * b - 0.10 * (1 - b)))
    : ry * (0.18 * b - 0.24 * happyCurve * b);
  const upperMidY = upperEdgeY + archOffset;
  const upperCornerY = upperEdgeY + ry * (happyCurve > 0.35 ? 0.10 * b : -0.04 * b);

  // 1. Clipped seamless face-skin upper & lower eyelid curtains
  ctx.save();
  traceEyeContour();
  ctx.clip();

  if (b > 0.015) {
    // Soft realistic drop-shadow cast by descending upper eyelid onto the iris below
    if (b < 0.92) {
      const shH = Math.max(2.2, ry * 0.28);
      const shGrad = ctx.createLinearGradient(0, upperEdgeY - 1, 0, upperEdgeY + shH);
      shGrad.addColorStop(0, `rgba(42, 24, 22, ${(0.24 * Math.sin(b * Math.PI)).toFixed(3)})`);
      shGrad.addColorStop(1, 'rgba(42, 24, 22, 0)');
      ctx.fillStyle = shGrad;
      ctx.beginPath();
      ctx.moveTo(-rx * 1.15, upperCornerY - 1);
      ctx.quadraticCurveTo(0, upperMidY - 1, rx * 1.15, upperCornerY - 1);
      ctx.lineTo(rx * 1.15, upperCornerY + shH);
      ctx.quadraticCurveTo(0, upperMidY + shH, -rx * 1.15, upperCornerY + shH);
      ctx.closePath();
      ctx.fill();
    }

    // Upper eyelid skin dome (fully opaque skin matched cleanly to forehead/cheek)
    const lidGrad = ctx.createLinearGradient(0, -ry * 1.25, 0, upperEdgeY + ry * 0.18);
    lidGrad.addColorStop(0, lidLight);
    lidGrad.addColorStop(0.68, lidMid);
    lidGrad.addColorStop(1, lidShade);

    ctx.globalAlpha = clamp(b * 3.2, 0, 1);
    ctx.fillStyle = lidGrad;
    ctx.beginPath();
    ctx.moveTo(-rx * 1.18, -ry * 1.35);
    ctx.lineTo(rx * 1.18, -ry * 1.35);
    ctx.lineTo(rx * 1.18, upperCornerY);
    ctx.quadraticCurveTo(0, upperMidY, -rx * 1.18, upperCornerY);
    ctx.closePath();
    ctx.fill();

    // Delicate anatomical eyelid crease fold just above the lashes
    if (b > 0.32) {
      ctx.globalAlpha = clamp((b - 0.3) * (isChibi ? 0.24 : 0.36), 0, 0.30);
      ctx.strokeStyle = lidShade;
      ctx.lineWidth = Math.max(0.85, unitScale * 0.0024);
      ctx.beginPath();
      ctx.moveTo(-rx * 0.68, upperCornerY - ry * 0.26);
      ctx.quadraticCurveTo(0, upperMidY - ry * 0.34, rx * 0.68, upperCornerY - ry * 0.26);
      ctx.stroke();
    }
  }

  // Gentle lower-eyelid rise (completes natural human blink closure AND creates warm Duchenne smiling eyes!)
  if (lowerEdgeY < lowerStartY - 0.5) {
    const lowAlpha = clamp(Math.max(b * 2.4, smileEyeLift * 3.2), 0, 1);
    const lowMidY = lowerEdgeY - ry * (0.14 * happyCurve + 0.06 * b);
    const lowGrad = ctx.createLinearGradient(0, lowerEdgeY - ry * 0.1, 0, ry * 1.2);
    lowGrad.addColorStop(0, lidLight);
    lowGrad.addColorStop(0.65, lidMid);
    lowGrad.addColorStop(1, lidMid);
    ctx.globalAlpha = lowAlpha;
    ctx.fillStyle = lowGrad;
    ctx.beginPath();
    ctx.moveTo(-rx * 1.18, lowerEdgeY + ry * 0.10);
    ctx.quadraticCurveTo(0, lowMidY, rx * 1.18, lowerEdgeY + ry * 0.10);
    ctx.lineTo(rx * 1.18, ry * 1.32);
    ctx.lineTo(-rx * 1.18, ry * 1.32);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 2. Crisp dark curved eyelash line LOCKED strictly onto the descending upper-eyelid margin
  if (b > 0.10) {
    ctx.save();
    ctx.globalAlpha = clamp((b - 0.08) * 1.35, 0, 0.96);
    ctx.strokeStyle = `rgb(${lashColor.r}, ${lashColor.g}, ${lashColor.b})`;
    ctx.lineWidth = Math.max(isChibi ? 1.85 : 1.35, unitScale * (isChibi ? 0.0074 : 0.0054));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 0.88, upperCornerY);
    ctx.quadraticCurveTo(0, upperMidY, rx * 0.88, upperCornerY);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle soft lower-lid crease hint when warmly smiling (eyes open)
  if (smileEyeLift > 0.08 && b < 0.35) {
    ctx.save();
    ctx.globalAlpha = clamp(smileEyeLift * 1.1 * (1 - b * 2.5), 0, 0.28);
    ctx.strokeStyle = lidShade;
    ctx.lineWidth = Math.max(0.9, unitScale * 0.0026);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-rx * 0.68, lowerEdgeY + ry * 0.08);
    ctx.quadraticCurveTo(0, lowerEdgeY - ry * 0.10, rx * 0.68, lowerEdgeY + ry * 0.08);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Dynamic 3D studio key-light & opposite-side contour rim shading that responds smoothly
 * to live head yaw & pitch, giving uploaded 2D portraits unmistakable 3D volume.
 */
function draw3DStudioShading(
  ctx: CanvasRenderingContext2D,
  rig: CompanionFaceRig,
  headX: number,
  headY: number,
  unitScale: number,
  rollRad: number,
  yaw: number,
  pitch: number,
) {
  const rx = rig.headRx * unitScale * 1.06;
  const ry = rig.headRy * unitScale * 1.06;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(rollRad);

  // Subtle moving studio key-light across forehead/cheekbone opposite head turn
  const lightX = -yaw * rx * 0.36 - rx * 0.16;
  const lightY = -pitch * ry * 0.28 - ry * 0.24;
  const keyGrad = ctx.createRadialGradient(lightX, lightY, rx * 0.06, lightX, lightY, rx * 1.18);
  keyGrad.addColorStop(0, 'rgba(255, 252, 245, 0.11)');
  keyGrad.addColorStop(0.55, 'rgba(255, 250, 242, 0.03)');
  keyGrad.addColorStop(1, 'rgba(255, 250, 242, 0)');
  ctx.fillStyle = keyGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.15, ry * 1.12, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft opposite-side 3D contour shadow that deepens subtly when head turns
  const shadowStrength = clamp(0.055 + Math.abs(yaw) * 0.065, 0.055, 0.14);
  const sideDir = yaw >= 0 ? -1 : 1;
  const shGrad = ctx.createLinearGradient(sideDir * rx * 1.05, 0, -sideDir * rx * 0.25, 0);
  shGrad.addColorStop(0, `rgba(22, 18, 28, ${shadowStrength.toFixed(3)})`);
  shGrad.addColorStop(0.5, `rgba(22, 18, 28, ${(shadowStrength * 0.32).toFixed(3)})`);
  shGrad.addColorStop(1, 'rgba(22, 18, 28, 0)');
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 1.08, ry * 1.08, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Photorealistic real-time articulated mouth synthesis for real human photographs (`mouthStyle === 'photo'`).
 * Scales opening anatomically off lip width (`mouth.rx`), hides the static closed-lip seam smoothly,
 * renders deep realistic oral cavity + upper teeth (formant-driven) + warm tongue + moving photo-sampled lips.
 */
function drawPhotorealisticMouth(
  ctx: CanvasRenderingContext2D,
  rig: CompanionFaceRig,
  colors: SampledColors,
  anchorX: number,
  anchorY: number,
  unitScale: number,
  rollRad: number,
  open: number,
  widthMul: number,
  pucker: number,
  teethWeight: number,
  smile: number,
  pout: number,
  jawShiftPx: number = 0,
) {
  if (open < 0.02 && pout < 0.15) return;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  ctx.rotate(rollRad);

  const baseHalfW = rig.mouth.rx * unitScale;
  // Anatomical vertical reference scaled from mouth width so mouth opening is unmistakably visible at EVERY avatar size!
  const refOpenUnit = Math.max(rig.mouth.ry * unitScale * 1.45, baseHalfW * 0.52);
  const { skin, lip } = colors;

  // Subtle cute pout sheen & gentle lower-lip plump when 撒娇 with closed lips
  if (pout > 0.15 && open < 0.06) {
    const poutAlpha = clamp((pout - 0.15) * 0.65, 0, 0.5) * (1 - open * 12);
    ctx.save();
    ctx.globalAlpha = poutAlpha;
    const sheenGrad = ctx.createRadialGradient(0, refOpenUnit * 0.18, 0.5, 0, refOpenUnit * 0.18, baseHalfW * 0.52);
    sheenGrad.addColorStop(0, 'rgba(255, 240, 238, 0.55)');
    sheenGrad.addColorStop(1, 'rgba(255, 240, 238, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.beginPath();
    ctx.ellipse(0, refOpenUnit * 0.18, baseHalfW * 0.45, refOpenUnit * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (open < 0.02) {
    ctx.restore();
    return;
  }

  const activeAlpha = clamp((open - 0.015) / 0.065, 0, 1);
  const smileWide = 1 + Math.max(0, smile) * 0.11;
  const puckerNarrow = 1 - clamp(pucker * 0.36 + pout * 0.14, 0, 0.46);
  const hw = baseHalfW * clamp(widthMul * smileWide * puckerNarrow * 0.94, 0.46, 1.22);

  // Vivid, unmistakable anatomical mouth opening height (reaches ~0.72 * baseHalfW on wide 'ah')
  const openCurve = Math.pow(clamp(open, 0, 1), 0.78);
  const openPx = openCurve * refOpenUnit * 1.42;
  const cornerY = -smile * refOpenUnit * 0.16 + (pucker + pout * 0.4) * refOpenUnit * 0.08;
  const upperMidY = -openPx * (0.24 + pucker * 0.10);
  const lowerMidY = openPx * (0.88 + pucker * 0.08);
  const apertureH = Math.max(1.5, lowerMidY - upperMidY);
  const lipThickUpper = Math.max(1.4, baseHalfW * 0.16);
  const lipThickLower = Math.max(1.8, baseHalfW * 0.22);

  // Cupid's-bow upper lip contour & smooth natural lower lip contour
  const ctrlX = hw * (0.52 + pucker * 0.24);
  const traceInnerAperture = () => {
    ctx.beginPath();
    ctx.moveTo(-hw, cornerY);
    ctx.bezierCurveTo(-ctrlX * 0.88, upperMidY - lipThickUpper * 0.08, -hw * 0.22, upperMidY, 0, upperMidY + openPx * 0.04);
    ctx.bezierCurveTo(hw * 0.22, upperMidY, ctrlX * 0.88, upperMidY - lipThickUpper * 0.08, hw, cornerY);
    ctx.bezierCurveTo(ctrlX * 0.94, lowerMidY, -ctrlX * 0.94, lowerMidY, -hw, cornerY);
    ctx.closePath();
  };

  // 1. Soft skin-feathered veil around moving lips so the photo's static closed mouth seam never ghosts inside the aperture
  ctx.save();
  ctx.globalAlpha = activeAlpha * 0.82;
  // 遮罩跟随下颌位移，避免被拖下去的原嘴缝从羽化边缘露出
  const veilCy = (upperMidY + lowerMidY) * 0.48 + jawShiftPx * 0.3;
  const veilRx = hw * 1.24;
  const veilRy = Math.max(refOpenUnit * 0.48, apertureH * 0.78 + lipThickLower * 0.95) + jawShiftPx * 0.4;
  ctx.translate(0, veilCy);
  ctx.scale(veilRx, veilRy);
  const veilGrad = ctx.createRadialGradient(0, 0, 0.28, 0, 0, 1);
  veilGrad.addColorStop(0, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0.92)`);
  veilGrad.addColorStop(0.62, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0.65)`);
  veilGrad.addColorStop(1, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0)`);
  ctx.fillStyle = veilGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. Natural photo-sampled Upper Lip & Moving Lower Lip Cushion (moves down dynamically with jaw!)
  ctx.save();
  ctx.globalAlpha = activeAlpha * 0.92;
  const upperLipDark = `rgba(${Math.max(45, lip.r - 22)}, ${Math.max(24, lip.g - 18)}, ${Math.max(24, lip.b - 16)}, 0.90)`;
  const lipMid = `rgba(${lip.r}, ${lip.g}, ${lip.b}, 0.88)`;
  const lipSoft = `rgba(${Math.min(255, lip.r + 18)}, ${Math.min(255, lip.g + 12)}, ${Math.min(255, lip.b + 12)}, 0.82)`;

  // Upper lip with subtle Cupid's bow
  const upGrad = ctx.createLinearGradient(0, upperMidY - lipThickUpper * 1.2, 0, upperMidY + 1);
  upGrad.addColorStop(0, lipSoft);
  upGrad.addColorStop(1, upperLipDark);
  ctx.fillStyle = upGrad;
  ctx.beginPath();
  ctx.moveTo(-hw * 1.03, cornerY);
  ctx.quadraticCurveTo(-hw * 0.42, upperMidY - lipThickUpper * 1.15, -hw * 0.16, upperMidY - lipThickUpper * 1.1);
  ctx.quadraticCurveTo(0, upperMidY - lipThickUpper * 0.72, hw * 0.16, upperMidY - lipThickUpper * 1.1);
  ctx.quadraticCurveTo(hw * 0.42, upperMidY - lipThickUpper * 1.15, hw * 1.03, cornerY);
  ctx.quadraticCurveTo(0, upperMidY + 1.5, -hw * 1.03, cornerY);
  ctx.closePath();
  ctx.fill();

  // Lower lip cushion that genuinely drops down with the jaw
  const lowGrad = ctx.createLinearGradient(0, lowerMidY - 1, 0, lowerMidY + lipThickLower * 1.35);
  lowGrad.addColorStop(0, lipMid);
  lowGrad.addColorStop(0.65, lipSoft);
  lowGrad.addColorStop(1, `rgba(${lip.r}, ${lip.g}, ${lip.b}, 0)`);
  ctx.fillStyle = lowGrad;
  ctx.beginPath();
  ctx.moveTo(-hw * 1.02, cornerY);
  ctx.bezierCurveTo(-ctrlX * 0.94, lowerMidY, ctrlX * 0.94, lowerMidY, hw * 1.02, cornerY);
  ctx.bezierCurveTo(ctrlX * 0.86, lowerMidY + lipThickLower * 1.35, -ctrlX * 0.86, lowerMidY + lipThickLower * 1.35, -hw * 1.02, cornerY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 3. Clipped Realistic Deep Oral Cavity + Formant-Driven Upper Teeth + Warm Tongue
  ctx.save();
  ctx.globalAlpha = activeAlpha * 0.98;
  traceInnerAperture();
  ctx.clip();

  const cavGrad = ctx.createLinearGradient(0, upperMidY - 1, 0, lowerMidY + 2);
  cavGrad.addColorStop(0, '#22090e');
  cavGrad.addColorStop(0.42, '#47161f');
  cavGrad.addColorStop(1, '#6e2732');
  ctx.fillStyle = cavGrad;
  ctx.fillRect(-hw - 4, upperMidY - lipThickUpper, hw * 2 + 8, apertureH + lipThickUpper + lipThickLower + 4);

  // Natural upper teeth row (driven by acoustic formant teethWeight + openness)
  const teethVis = clamp((open - 0.08) * 2.4, 0, 1) * clamp(teethWeight * 1.15, 0.15, 1) * (1 - pucker * 0.78) * (0.82 + Math.max(0, smile) * 0.25);
  const teethH = Math.min(apertureH * 0.38, lipThickUpper * 1.25) * teethVis;
  if (teethH > 0.7) {
    const teethGrad = ctx.createLinearGradient(0, upperMidY, 0, upperMidY + teethH * 1.25);
    teethGrad.addColorStop(0, 'rgba(205, 194, 188, 0.92)');
    teethGrad.addColorStop(0.32, 'rgba(250, 246, 242, 0.97)');
    teethGrad.addColorStop(1, 'rgba(232, 224, 218, 0.90)');
    ctx.fillStyle = teethGrad;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.78, upperMidY - 1);
    ctx.lineTo(hw * 0.78, upperMidY - 1);
    ctx.quadraticCurveTo(0, upperMidY + teethH * 1.42, -hw * 0.78, upperMidY - 1);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle lower teeth glint on wide 'ee' / 's' sounds
  if (open > 0.34 && teethWeight > 0.55 && pucker < 0.35) {
    const lowTeethH = Math.min(apertureH * 0.18, lipThickLower * 0.55);
    if (lowTeethH > 0.6) {
      ctx.fillStyle = 'rgba(234, 226, 220, 0.58)';
      ctx.beginPath();
      ctx.moveTo(-hw * 0.54, lowerMidY + 1);
      ctx.lineTo(hw * 0.54, lowerMidY + 1);
      ctx.quadraticCurveTo(0, lowerMidY - lowTeethH, -hw * 0.54, lowerMidY + 1);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Warm organic tongue depth on open vowels
  if (open > 0.22) {
    const tW = hw * (0.68 - pucker * 0.14);
    const tH = Math.max(1.5, apertureH * 0.44);
    const tY = lowerMidY - tH * 0.04;
    const tGrad = ctx.createRadialGradient(0, tY - tH * 0.22, 0.5, 0, tY, tW);
    tGrad.addColorStop(0, 'rgba(218, 118, 128, 0.88)');
    tGrad.addColorStop(0.65, 'rgba(168, 72, 84, 0.72)');
    tGrad.addColorStop(1, 'rgba(92, 32, 42, 0)');
    ctx.fillStyle = tGrad;
    ctx.beginPath();
    ctx.ellipse(0, tY, tW, tH, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 4. Soft natural inner lip rim shadow + delicate moving lower-lip sheen
  ctx.save();
  ctx.globalAlpha = activeAlpha * 0.45;
  ctx.strokeStyle = `rgb(${Math.max(35, lip.r - 58)}, ${Math.max(18, lip.g - 42)}, ${Math.max(20, lip.b - 38)})`;
  ctx.lineWidth = Math.max(0.9, unitScale * 0.0028);
  traceInnerAperture();
  ctx.stroke();

  ctx.globalAlpha = activeAlpha * 0.42;
  const glossY = lowerMidY + lipThickLower * 0.46;
  const glossGrad = ctx.createRadialGradient(0, glossY, 0.4, 0, glossY, hw * 0.52);
  glossGrad.addColorStop(0, 'rgba(255, 244, 242, 0.72)');
  glossGrad.addColorStop(1, 'rgba(255, 244, 242, 0)');
  ctx.fillStyle = glossGrad;
  ctx.beginPath();
  ctx.ellipse(0, glossY, hw * 0.46, lipThickLower * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

/**
 * Pixar/Disney-grade real-time 3D Morph Target articulated cartoon mouth synthesis
 * (`mouthStyle === 'human' | 'mascot'`).
 * Driven directly by zero-latency `LipMorphTargets` for crisp bilabial M/B/P press,
 * unmistakable round O/U funnel, bright stretched EE/IH teeth arch, generous open AH cavity
 * with sculpted 3D tongue & palate depth, and subtle moving under-lip chin shadow.
 */
function drawIllustratedMouth(
  ctx: CanvasRenderingContext2D,
  rig: CompanionFaceRig,
  colors: SampledColors,
  anchorX: number,
  anchorY: number,
  unitScale: number,
  rollRad: number,
  morph: LipMorphTargets,
  widthMul: number,
  smile: number,
  pout: number,
  minPatchYCanvas: number | null,
  teethRigOverride?: TeethMeshRig,
  jawShiftPx: number = 0,
) {
  const open = clamp(morph.jawOpen, 0, 1);
  const funnel = clamp(morph.mouthFunnel, 0, 1);
  const pucker = clamp(Math.max(morph.mouthPucker, funnel * 0.68), 0, 1);
  const stretch = clamp(morph.mouthStretch, 0, 1);
  const lipClose = clamp(morph.mouthClose, 0, 1);
  const upperUp = clamp(morph.mouthUpperUp, 0, 1);
  const tongueAmt = clamp(morph.tongueOut, 0, 1);

  // Expressive resting mouth micro-adjustments: bright curved smile when happy, gentle frown when concerned/sad, cute pout when 撒娇
  const smileOverride = clamp((Math.abs(smile) - 0.18) / 0.36, 0, 1);
  const poutOverride = clamp((pout - 0.18) / 0.38, 0, 1);
  const closeOverride = clamp((lipClose - 0.25) / 0.45, 0, 1);
  // Snap cleanly to 1.0 as soon as the mouth opens so the static closed smile never ghosts underneath
  const activeAlpha = clamp(Math.max(open * 16.0, closeOverride * 0.98, smileOverride * 0.96, poutOverride * 0.96), 0, 1);
  if (activeAlpha < 0.015) return;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  ctx.rotate(rollRad);

  const baseHalfW = rig.mouth.rx * unitScale;
  // Anatomical vertical reference ensures crisp, expressive articulation at 54px orb AND 200px fullscreen!
  const baseHalfH = Math.max(rig.mouth.ry * unitScale, baseHalfW * 0.34);
  const { skin } = colors;

  // 1. Clean opaque skin-matched base erase strictly over the static closed mouth line (zero double-mouth ghosting)
  // 补丁必须跟随网格下颌形变：原嘴线被下颌拖下 jawShiftPx，补丁中心与半径同步下移/扩大，
  // 否则被拖下去的原嘴线会从补丁羽化边缘露出，在下巴上形成第二道嘴线（用户实测）。
  const patchRx = baseHalfW * (1.46 + stretch * 0.26 + Math.max(0, widthMul - 1) * 0.34);
  const patchRy = baseHalfH * (1.28 + open * 0.58) + jawShiftPx * 0.55;
  let patchCy = open * baseHalfH * 0.14 + jawShiftPx * 0.5;
  if (minPatchYCanvas !== null) {
    const allowedTopLocal = minPatchYCanvas - anchorY;
    const minCy = allowedTopLocal + patchRy;
    if (patchCy < minCy) patchCy = minCy;
  }
  ctx.save();
  ctx.globalAlpha = activeAlpha;
  ctx.translate(0, patchCy);
  ctx.scale(patchRx, patchRy);
  const skinGrad = ctx.createRadialGradient(0, 0, 0.56, 0, 0, 1);
  skinGrad.addColorStop(0, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 1)`);
  skinGrad.addColorStop(0.84, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 1)`);
  skinGrad.addColorStop(1, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0)`);
  ctx.fillStyle = skinGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const smileWideBoost = 1 + Math.max(0, smile) * 0.14 + stretch * 0.22;
  const roundNarrow = 1 - clamp(pucker * 0.34 + funnel * 0.16 + pout * 0.22, 0, 0.52);
  const hw = baseHalfW * clamp(widthMul * smileWideBoost * roundNarrow, 0.42, 1.44);
  const cornerY =
    -smile * baseHalfH * (0.56 - open * 0.16) -
    stretch * baseHalfH * 0.18 +
    (pucker + pout * 0.55) * baseHalfH * 0.16 +
    jawShiftPx * 0.12;

  // Crisp bilabial M/B/P closure OR closed smile/pout state
  if (open < 0.042 || (lipClose > 0.48 && open < 0.09)) {
    ctx.save();
    ctx.globalAlpha = activeAlpha;
    ctx.strokeStyle = rig.lipLineColor;
    ctx.lineWidth = Math.max(1.25, unitScale * (lipClose > 0.42 ? 0.0052 : 0.0044));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const midDip = Math.max(0, smile) * baseHalfH * 0.54 + (smile < 0 ? smile * baseHalfH * 0.28 : 0);

    if (lipClose > 0.42) {
      // Distinct bilabial M/B/P lip-press (taut horizontal seam + gentle lower-lip cushion shadow)
      const pressHw = hw * (0.86 - lipClose * 0.08);
      ctx.beginPath();
      ctx.moveTo(-pressHw, cornerY * 0.45);
      ctx.quadraticCurveTo(0, -baseHalfH * 0.08 * lipClose, pressHw, cornerY * 0.45);
      ctx.stroke();
      ctx.globalAlpha = activeAlpha * 0.26;
      ctx.fillStyle = rig.upperLipColor;
      ctx.beginPath();
      ctx.ellipse(0, baseHalfH * 0.22, pressHw * 0.48, baseHalfH * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (pout > 0.35) {
      // Cute articulated 撒娇 pout curve
      ctx.beginPath();
      ctx.moveTo(-hw * 0.72, cornerY + baseHalfH * 0.08);
      ctx.quadraticCurveTo(0, -baseHalfH * 0.28 * pout, hw * 0.72, cornerY + baseHalfH * 0.08);
      ctx.stroke();
      ctx.fillStyle = rig.upperLipColor;
      ctx.globalAlpha = activeAlpha * 0.36;
      ctx.beginPath();
      ctx.ellipse(0, baseHalfH * 0.22, hw * 0.42, baseHalfH * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (rig.mouthStyle === 'mascot') {
      ctx.beginPath();
      ctx.moveTo(-hw * 0.92, cornerY);
      ctx.quadraticCurveTo(-hw * 0.42, midDip * 1.05 + baseHalfH * 0.25, 0, -baseHalfH * 0.06);
      ctx.quadraticCurveTo(hw * 0.42, midDip * 1.05 + baseHalfH * 0.25, hw * 0.92, cornerY);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-hw * 0.96, cornerY);
      ctx.quadraticCurveTo(0, midDip + baseHalfH * 0.22, hw * 0.96, cornerY);
      ctx.stroke();
      if (smile > 0.2) {
        ctx.fillStyle = rig.upperLipColor;
        ctx.globalAlpha = activeAlpha * 0.28;
        ctx.beginPath();
        ctx.ellipse(0, midDip * 0.65 + baseHalfH * 0.28, hw * 0.46, baseHalfH * 0.18, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.restore();
    return;
  }

  // 2. Sculpted 3D Aperture Geometry (dynamically morphs between Round O/U, Wide EE, and Open AH)
  const openCurve = Math.pow(open, 0.78);
  const openPx = openCurve * baseHalfH * (rig.mouthStyle === 'human' ? 1.88 : 2.02);
  let upperMidY = -openPx * (0.20 + funnel * 0.16 + upperUp * 0.06) - Math.max(0, smile) * baseHalfH * 0.06;
  // Never push upper lip above Panda's nose boundary
  if (minPatchYCanvas !== null) {
    const safeTop = minPatchYCanvas - anchorY + Math.max(1.2, unitScale * 0.004);
    if (upperMidY < safeTop) upperMidY = safeTop;
  }
  // 下唇跟随下颌位移一部分，画出来的嘴与被形变拖动的下巴连贯成一个整体
  const lowerMidY = openPx * (0.94 + pucker * 0.10 - stretch * 0.08) + Math.max(0, smile) * baseHalfH * 0.10 + jawShiftPx * 0.3;
  const apertureH = Math.max(1.6, lowerMidY - upperMidY);

  // Roundness shifts Bezier control handles toward circular 'O' on funnel/pucker vs crisp D-shape on AH/EE
  const roundness = clamp(funnel * 0.65 + pucker * 0.55, 0, 1);
  const ctrlX = hw * (0.56 + roundness * 0.34 - stretch * 0.06);
  const upperCtrlY = upperMidY - roundness * baseHalfH * 0.26;
  const lowerCtrlY = lowerMidY * (1.0 + roundness * 0.10);

  const traceMouthAperture = () => {
    ctx.beginPath();
    ctx.moveTo(-hw, cornerY);
    if (rig.mouthStyle === 'human' && roundness < 0.45) {
      // Delicate Cupid's-bow upper lip curve for anime/human cartoon companions
      ctx.bezierCurveTo(-ctrlX * 0.88, upperCtrlY, -hw * 0.22, upperMidY - openPx * 0.03, 0, upperMidY + openPx * 0.04);
      ctx.bezierCurveTo(hw * 0.22, upperMidY - openPx * 0.03, ctrlX * 0.88, upperCtrlY, hw, cornerY);
    } else {
      ctx.bezierCurveTo(-ctrlX, upperCtrlY, ctrlX, upperCtrlY, hw, cornerY);
    }
    ctx.bezierCurveTo(ctrlX * 0.96, lowerCtrlY, -ctrlX * 0.96, lowerCtrlY, -hw, cornerY);
    ctx.closePath();
  };

  ctx.save();
  ctx.globalAlpha = activeAlpha;

  // 3. Subtle moving chin / under-lip drop shadow (gives genuine 3D jaw weight as mouth opens!)
  if (open > 0.12) {
    ctx.save();
    ctx.globalAlpha = activeAlpha * clamp(open * 0.22, 0, 0.2);
    const chinShY = lowerMidY + Math.max(1.5, baseHalfH * 0.28);
    const chinGrad = ctx.createRadialGradient(0, chinShY, 0.5, 0, chinShY, hw * 0.85);
    chinGrad.addColorStop(0, 'rgba(60, 26, 32, 0.65)');
    chinGrad.addColorStop(1, 'rgba(60, 26, 32, 0)');
    ctx.fillStyle = chinGrad;
    ctx.beginPath();
    ctx.ellipse(0, chinShY, hw * 0.78, Math.max(1.4, baseHalfH * 0.24), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 4. Clipped 3D Oral Cavity: Upper Palate Shadow + Sculpted 3D Tongue + Pearlescent Curved Teeth Arch
  ctx.save();
  traceMouthAperture();
  ctx.clip();

  // Deep upper-palate to warm throat gradient
  const cavGrad = ctx.createLinearGradient(0, upperMidY - 2, 0, lowerMidY + 2);
  cavGrad.addColorStop(0, '#3a0e18');
  cavGrad.addColorStop(0.32, '#5c1b27');
  cavGrad.addColorStop(0.68, rig.cavityColor);
  cavGrad.addColorStop(1, '#ab4856');
  ctx.fillStyle = cavGrad;
  ctx.fillRect(-hw - 4, upperMidY - baseHalfH, hw * 2 + 8, apertureH + baseHalfH * 2);

  // Soft interior ambient occlusion shadow right along the upper lip edge
  const palateSh = ctx.createLinearGradient(0, upperMidY, 0, upperMidY + apertureH * 0.34);
  palateSh.addColorStop(0, 'rgba(28, 6, 12, 0.55)');
  palateSh.addColorStop(1, 'rgba(28, 6, 12, 0)');
  ctx.fillStyle = palateSh;
  ctx.fillRect(-hw - 2, upperMidY - 2, hw * 2 + 4, apertureH * 0.38);

  // Sculpted 3D Pink Tongue with central dimple & warm specular highlight
  const tongueVis = Math.max(tongueAmt, clamp((open - 0.14) * 1.15, 0, 1));
  if (tongueVis > 0.08 && apertureH > 2.2) {
    const tongueW = hw * (0.72 - pucker * 0.14);
    const tongueH = Math.max(1.4, apertureH * (0.48 + tongueVis * 0.12));
    const tongueY = lowerMidY - tongueH * 0.06;
    const tGrad = ctx.createRadialGradient(0, tongueY - tongueH * 0.28, tongueH * 0.08, 0, tongueY, tongueW);
    tGrad.addColorStop(0, '#ffc0c9');
    tGrad.addColorStop(0.48, rig.tongueColor);
    tGrad.addColorStop(1, '#b84c5c');
    ctx.fillStyle = tGrad;
    ctx.beginPath();
    ctx.ellipse(0, tongueY, tongueW, tongueH, 0, Math.PI, Math.PI * 2);
    ctx.ellipse(0, tongueY, tongueW, tongueH * 0.55, 0, 0, Math.PI);
    ctx.fill();

    // Subtle central tongue crease for Pixar-style depth
    if (apertureH > 6) {
      ctx.save();
      ctx.globalAlpha = activeAlpha * 0.26;
      ctx.strokeStyle = '#9c3648';
      ctx.lineWidth = Math.max(0.8, unitScale * 0.0024);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, tongueY - tongueH * 0.65);
      ctx.lineTo(0, tongueY - tongueH * 0.14);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3D Sculpted Upper & Lower Teeth Mesh rigged to upper alveolar ridge and moving lower jaw
  const teethCfg = teethRigOverride ?? rig.teethRig ?? DEFAULT_TEETH_MESH_RIG;
  if (teethCfg.enabled) {
    const teethW = hw * clamp(teethCfg.widthRatio, 0.72, 0.94);
    const upperDrive = clamp(0.76 + upperUp * 0.42 + stretch * 0.24, 0, 1) * (1 - roundness * 0.40);
    const upperVis =
      clamp((open - teethCfg.minOpenVisibility) * 6.0, 0, 1) *
      upperDrive *
      (0.94 + Math.max(0, smile) * 0.16);
    const upperTeethH =
      Math.min(apertureH * teethCfg.upperArchHeight, Math.max(2.4, baseHalfH * 0.62)) * upperVis;

    if (upperTeethH > 0.5) {
      ctx.save();
      // Parabolic 3D upper dental arch contour
      const archBottomY = upperMidY + upperTeethH * 1.46;
      const teethGrad = ctx.createLinearGradient(0, upperMidY - 1, 0, archBottomY);
      teethGrad.addColorStop(0, teethCfg.enamelTopColor);
      teethGrad.addColorStop(0.32, teethCfg.enamelMidColor);
      teethGrad.addColorStop(1, teethCfg.enamelBottomColor);
      ctx.fillStyle = teethGrad;
      ctx.beginPath();
      ctx.moveTo(-teethW, upperMidY - 1.2);
      ctx.lineTo(teethW, upperMidY - 1.2);
      ctx.quadraticCurveTo(teethW * 0.55, upperMidY + upperTeethH * 1.24, 0, archBottomY);
      ctx.quadraticCurveTo(-teethW * 0.55, upperMidY + upperTeethH * 1.24, -teethW, upperMidY - 1.2);
      ctx.closePath();
      ctx.fill();

      // Upper-lip cast ambient occlusion along gumline for authentic 3D depth inside the mouth
      if (teethCfg.occlusionDepth > 0.02) {
        const aoGrad = ctx.createLinearGradient(0, upperMidY - 1, 0, upperMidY + upperTeethH * 0.55);
        aoGrad.addColorStop(0, `rgba(72, 24, 34, ${(teethCfg.occlusionDepth * 0.85).toFixed(2)})`);
        aoGrad.addColorStop(1, 'rgba(72, 24, 34, 0)');
        ctx.fillStyle = aoGrad;
        ctx.fill();
      }

      // Subtle porcelain incisor specular sheen & central inter-incisor contour on larger portraits
      if (upperTeethH > 2.2 && teethCfg.incisorHighlight > 0.05) {
        ctx.globalAlpha = activeAlpha * clamp(teethCfg.incisorHighlight * 0.55, 0, 0.55);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.beginPath();
        ctx.ellipse(0, upperMidY + upperTeethH * 0.62, teethW * 0.36, upperTeethH * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();

        if (upperTeethH > 4.0) {
          ctx.globalAlpha = activeAlpha * 0.16;
          ctx.strokeStyle = 'rgba(155, 145, 142, 0.9)';
          ctx.lineWidth = Math.max(0.55, unitScale * 0.0014);
          ctx.beginPath();
          ctx.moveTo(0, upperMidY + upperTeethH * 0.25);
          ctx.lineTo(0, archBottomY - 0.5);
          ctx.moveTo(-teethW * 0.36, upperMidY + upperTeethH * 0.25);
          ctx.lineTo(-teethW * 0.34, upperMidY + upperTeethH * 1.05);
          ctx.moveTo(teethW * 0.36, upperMidY + upperTeethH * 0.25);
          ctx.lineTo(teethW * 0.34, upperMidY + upperTeethH * 1.05);
          ctx.stroke();
        }
      }

      // Crisp bottom incisal edge separation rim against deep cavity
      ctx.globalAlpha = activeAlpha * 0.32;
      ctx.strokeStyle = 'rgba(128, 76, 84, 0.72)';
      ctx.lineWidth = Math.max(0.6, unitScale * 0.0016);
      ctx.beginPath();
      ctx.moveTo(-teethW * 0.88, upperMidY + upperTeethH * 0.35);
      ctx.quadraticCurveTo(0, archBottomY, teethW * 0.88, upperMidY + upperTeethH * 0.35);
      ctx.stroke();
      ctx.restore();
    }

    // Lower Jaw Teeth Mesh anchored to lowerMidY (reveals naturally on wide / open vowels)
    if (open > 0.22 && roundness < 0.42) {
      const lowerDrive = clamp(0.45 + stretch * 0.58 + (open - 0.22) * 0.7, 0, 1);
      const lowTeethH =
        Math.min(apertureH * teethCfg.lowerArchHeight, Math.max(1.4, baseHalfH * 0.30)) * lowerDrive;
      if (lowTeethH > 0.5) {
        const lowW = teethW * 0.72;
        const lowGrad = ctx.createLinearGradient(0, lowerMidY - lowTeethH * 1.2, 0, lowerMidY + 1);
        lowGrad.addColorStop(0, 'rgba(255, 254, 252, 0.94)');
        lowGrad.addColorStop(1, 'rgba(226, 220, 218, 0.90)');
        ctx.fillStyle = lowGrad;
        ctx.beginPath();
        ctx.moveTo(-lowW, lowerMidY + 1.2);
        ctx.lineTo(lowW, lowerMidY + 1.2);
        ctx.quadraticCurveTo(0, lowerMidY - lowTeethH * 1.15, -lowW, lowerMidY + 1.2);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // 5. Lower-Lip Cushion Tint & Specular Rim Sheen (gives soft 3D Pixar lip volume)
  if (rig.mouthStyle === 'human') {
    ctx.save();
    ctx.strokeStyle = rig.upperLipColor;
    ctx.globalAlpha = activeAlpha * 0.48;
    ctx.lineWidth = Math.max(1.3, unitScale * 0.0052);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-hw * 0.74, lowerMidY + 0.7);
    ctx.quadraticCurveTo(0, lowerMidY + baseHalfH * 0.36, hw * 0.74, lowerMidY + 0.7);
    ctx.stroke();

    // Soft lower-lip specular sheen
    ctx.globalAlpha = activeAlpha * 0.42;
    const sheenY = lowerMidY + baseHalfH * 0.22;
    const sheenGrad = ctx.createRadialGradient(0, sheenY, 0.3, 0, sheenY, hw * 0.44);
    sheenGrad.addColorStop(0, 'rgba(255, 248, 246, 0.85)');
    sheenGrad.addColorStop(1, 'rgba(255, 248, 246, 0)');
    ctx.fillStyle = sheenGrad;
    ctx.beginPath();
    ctx.ellipse(0, sheenY, hw * 0.42, Math.max(1, baseHalfH * 0.16), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 6. Crisp Variable-Weight Cartoon Lip Contour (slightly bolder upper lip for expressive studio polish)
  ctx.globalAlpha = activeAlpha * 0.96;
  ctx.strokeStyle = rig.lipLineColor;
  ctx.lineWidth = Math.max(1.2, unitScale * (rig.mouthStyle === 'human' ? 0.0040 : 0.0050));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  traceMouthAperture();
  ctx.stroke();

  ctx.restore();
  ctx.restore();
}

export const LivePortraitCanvas: React.FC<LivePortraitCanvasProps> = ({
  edition,
  faceRig,
  size,
  phase,
  speaking,
  deskMode,
  typing = false,
  emotion = 'calm',
  emotionIntensity = 0.65,
  mouthLevel,
  mouthLevelSource,
  visemeSource,
  lipSyncSource,
  inputLevelSource,
  prosodyEmotionSource,
  imageSrcOverride,
  blinkSrcOverride,
  frameScaleOverride,
  frameOriginYOverride,
  teethRig,
  onError,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);

  const effectiveNeutralSrc = imageSrcOverride || edition.faceSrcs.neutral;
  const effectiveBlinkSrc = blinkSrcOverride === null ? null : (blinkSrcOverride || (imageSrcOverride ? null : edition.faceSrcs.blink));

  const propsRef = useRef({
    phase,
    speaking,
    deskMode,
    typing,
    emotion,
    emotionIntensity,
    mouthLevel,
    mouthLevelSource,
    visemeSource,
    lipSyncSource,
    inputLevelSource,
    prosodyEmotionSource,
    edition,
    faceRig,
    size,
    frameScaleOverride,
    frameOriginYOverride,
    teethRig,
  });
  propsRef.current = {
    phase,
    speaking,
    deskMode,
    typing,
    emotion,
    emotionIntensity,
    mouthLevel,
    mouthLevelSource,
    visemeSource,
    lipSyncSource,
    inputLevelSource,
    prosodyEmotionSource,
    edition,
    faceRig,
    size,
    frameScaleOverride,
    frameOriginYOverride,
    teethRig,
  };

  useEffect(() => {
    let alive = true;
    setReady(false);

    const neutralImg = new Image();
    neutralImg.crossOrigin = 'anonymous';
    neutralImg.decoding = 'async';

    let blinkImg: HTMLImageElement | null = null;
    let neutralLoaded = false;
    let blinkLoaded = false;

    let sampledColors: SampledColors = samplePortraitColors(neutralImg, faceRig);

    neutralImg.onload = () => {
      if (!alive) return;
      neutralLoaded = true;
      sampledColors = samplePortraitColors(neutralImg, propsRef.current.faceRig);
      setReady(true);
    };
    neutralImg.onerror = () => {
      if (alive) onError?.();
    };
    neutralImg.src = effectiveNeutralSrc;

    if (effectiveBlinkSrc && effectiveBlinkSrc !== effectiveNeutralSrc) {
      blinkImg = new Image();
      blinkImg.crossOrigin = 'anonymous';
      blinkImg.decoding = 'async';
      blinkImg.onload = () => {
        if (alive) blinkLoaded = true;
      };
      blinkImg.src = effectiveBlinkSrc;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const synthetic = createSyntheticLevelSource();
    const t0 = performance.now();
    const seedA = Math.random() * Math.PI * 2;
    const seedB = Math.random() * Math.PI * 2;
    const seedC = Math.random() * Math.PI * 2;

    const curMouth: MouthParams & { pucker: number; teeth: number; jawDrop: number } = {
      openness: 0,
      width: 1,
      pucker: 0,
      teeth: 0.45,
      jawDrop: 0,
    };
    const curMorph: LipMorphTargets = { ...CLOSED_MORPH_TARGETS };
    const tgtMorph: LipMorphTargets = { ...CLOSED_MORPH_TARGETS };
    let levelOpenness = 0;

    let curSmile = 0.24;
    let curPout = 0;
    let curBrowL = 0.1;
    let curBrowR = 0.1;
    let curFurrow = 0;
    let curAnger = 0;
    let curSquint = 0.16;
    let curBlush = 0.14;
    let curSparkle = 0.16;
    let curTiltBias = 0;
    let curPitchBias = 0;
    let curGazeBiasY = 0;

    // Independent left/right blink + playful 撒娇 wink state machine
    let blinkL = 0;
    let blinkR = 0;
    // 打字形态状态：强度平滑进出，相位按 ~2.6Hz 推进（带轻微随机变速，像真人打字）
    let typingAmt = 0;
    let typingPhase = seedA;
    let typingSpeedJitter = 1;
    let nextTypingJitterAt = t0 + 900;
    let blinkPhase: 'open' | 'closing' | 'hold' | 'opening' = 'open';
    let blinkTimer = 0;
    let nextBlinkAt = t0 + 1600 + Math.random() * 2400;
    let doubleBlinkPending = false;
    let winkMode: 'both' | 'left' | 'right' = 'both';

    // Organic eye micro-saccade state
    let gazeTargetX = 0;
    let gazeTargetY = 0;
    let curGazeX = 0;
    let curGazeY = 0;
    let nextGazeAt = t0 + 1400 + Math.random() * 2000;

    // Reactive spring micro-nod
    let nodImpulse = 0;
    let nodVelocity = 0;
    let lastNodAt = 0;
    let prevOpen = 0;

    // Adaptive landmark-locked 3D face mesh (exact vertices on eyes, brows, split-lips, and chin)
    let cachedGridRig: CompanionFaceRig | null = null;
    let gridU: number[] = [];
    let gridV: number[] = [];
    let meshX = new Float32Array(0);
    let meshY = new Float32Array(0);

    const ensureAdaptiveMesh = (rig: CompanionFaceRig) => {
      if (cachedGridRig === rig && gridU.length > 0) return;
      cachedGridRig = rig;
      const eyeMidY = (rig.leftEye.cy + rig.rightEye.cy) * 0.5;
      const eyeRy = Math.max(rig.leftEye.ry, rig.rightEye.ry);
      gridU = buildAdaptiveAxis(16, [
        rig.leftEye.cx - rig.leftEye.rx,
        rig.leftEye.cx,
        rig.leftEye.cx + rig.leftEye.rx,
        rig.mouth.cx - rig.mouth.rx,
        rig.mouth.cx,
        rig.mouth.cx + rig.mouth.rx,
        rig.rightEye.cx - rig.rightEye.rx,
        rig.rightEye.cx,
        rig.rightEye.cx + rig.rightEye.rx,
      ]);
      gridV = buildAdaptiveAxis(16, [
        rig.browY,
        eyeMidY - eyeRy,
        eyeMidY,
        eyeMidY + eyeRy,
        rig.mouth.cy - 0.015,
        rig.mouth.cy,
        rig.mouth.cy + 0.017,
        rig.mouth.cy + 0.042,
        rig.chinY,
      ]);
      const needed = gridU.length * gridV.length;
      if (meshX.length < needed) {
        meshX = new Float32Array(needed);
        meshY = new Float32Array(needed);
      }
    };

    let raf = 0;
    let lastTs = 0;
    // 降耗（Boss 2026-11-29 手机发烫）：页面切走/头像不在视口时完全暂停，
    // 由下方 IntersectionObserver + visibilitychange 驱动，回来自动恢复
    let paused = false;

    const renderFrame = (ts: number) => {
      if (!alive || paused) return;

      const canvas = canvasRef.current;
      if (!canvas || !neutralLoaded) {
        raf = window.requestAnimationFrame(renderFrame);
        return;
      }

      const p = propsRef.current;
      const rig = p.faceRig;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const targetW = Math.max(1, Math.round(p.size * dpr));
      const targetH = Math.max(1, Math.round(p.size * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        raf = window.requestAnimationFrame(renderFrame);
        return;
      }

      const t = (ts - t0) / 1000;
      const ramp = Math.min(1, t / 0.75);

      // 1. Zero-Latency Web Audio API -> 3D Morph Target Coefficient Ingestion
      // Directly maps live 512-pt Web Audio features to LipMorphTargets with zero double-lag!
      let targetWidth = 1.0;
      tgtMorph.jawOpen = 0;
      tgtMorph.mouthFunnel = 0;
      tgtMorph.mouthPucker = 0;
      tgtMorph.mouthStretch = 0;
      tgtMorph.mouthClose = 0;
      tgtMorph.mouthUpperUp = 0;
      tgtMorph.tongueOut = 0;
      tgtMorph.cheekPuff = 0;
      tgtMorph.onset = 0;

      const lipFrame = p.lipSyncSource?.() ?? null;
      const effectivelySpeaking = p.speaking || Boolean(lipFrame?.active);

      // 降耗分档：说话时 ~60fps 保口型逐帧跟音（定版效果不降），空闲 ~20fps
      // 只留眨眼/小动作；dt 按真绘制帧间隔算，跳帧不影响动画时间语义
      const minFrameInterval = effectivelySpeaking ? 15 : 50;
      if (lastTs > 0 && ts - lastTs < minFrameInterval) {
        raf = window.requestAnimationFrame(renderFrame);
        return;
      }
      const dt = lastTs ? clamp(ts - lastTs, 1, 80) : 16;
      lastTs = ts;
      let directAudioMorph = false;

      if (lipFrame && lipFrame.active) {
        directAudioMorph = true;
        targetWidth = lipFrame.width;
        const m = lipFrame.morph;
        tgtMorph.jawOpen = m.jawOpen;
        tgtMorph.mouthFunnel = m.mouthFunnel;
        tgtMorph.mouthPucker = m.mouthPucker;
        tgtMorph.mouthStretch = m.mouthStretch;
        tgtMorph.mouthClose = m.mouthClose;
        tgtMorph.mouthUpperUp = m.mouthUpperUp;
        tgtMorph.tongueOut = m.tongueOut;
        tgtMorph.cheekPuff = m.cheekPuff;
        tgtMorph.onset = m.onset;
      } else if (p.speaking) {
        const vs = p.visemeSource?.() ?? null;
        if (vs && vs.openness > 0.01) {
          const mp = visemeMouthParams(vs);
          targetWidth = mp.width;
          const isRound = vs.viseme === 'round';
          const isFlat = vs.viseme === 'flat';
          const isWide = vs.viseme === 'wide';
          tgtMorph.jawOpen = mp.openness;
          tgtMorph.mouthFunnel = isRound ? clamp(mp.openness * 1.1, 0.38, 1) : 0;
          tgtMorph.mouthPucker = isRound ? clamp(mp.openness * 0.95, 0.32, 0.92) : 0;
          tgtMorph.mouthStretch = isFlat ? clamp(0.6 + mp.openness * 0.35, 0, 1) : isWide ? 0.25 : 0;
          tgtMorph.mouthUpperUp = isFlat ? 0.88 : isRound ? 0.1 : 0.62;
          tgtMorph.tongueOut = clamp((mp.openness - 0.14) * 1.1, 0, 1);
          tgtMorph.cheekPuff = clamp(mp.openness * 0.35, 0, 0.6);
        } else {
          const rawLvl = p.mouthLevelSource
            ? p.mouthLevelSource()
            : p.mouthLevel !== undefined
              ? p.mouthLevel
              : NaN;
          const level = Number.isNaN(rawLvl) ? synthetic(ts) : rawLvl;
          levelOpenness = smoothOpenness(levelOpenness, levelToOpenness(level), dt);
          const mp = levelMouthParams(levelOpenness);
          const vowelMod = Math.sin(t * 7.8 + seedA) * 0.18 * levelOpenness;
          targetWidth = clamp(mp.width + vowelMod, 0.68, 1.28);
          tgtMorph.jawOpen = mp.openness;
          tgtMorph.mouthFunnel = vowelMod < -0.05 ? clamp(-vowelMod * 4.2, 0, 0.72) : 0;
          tgtMorph.mouthPucker = vowelMod < -0.07 ? clamp(-vowelMod * 3.8, 0, 0.62) : 0;
          tgtMorph.mouthStretch = vowelMod > 0.06 ? clamp(vowelMod * 4.0, 0, 0.75) : 0;
          tgtMorph.mouthUpperUp = clamp(0.55 * (1 - tgtMorph.mouthPucker * 0.8), 0.1, 0.75);
          tgtMorph.tongueOut = clamp((mp.openness - 0.16) * 1.1, 0, 1);
          tgtMorph.cheekPuff = clamp(level * 0.32, 0, 0.55);
        }
      } else {
        levelOpenness = 0;
      }

      // Single-stage ultra-fast morph lock (6ms attack / 22ms release when fed by real Web Audio!)
      const attackTau = directAudioMorph ? 6 : 14;
      const releaseTau = directAudioMorph ? 22 : 34;
      const shapeTau = directAudioMorph ? 12 : 24;

      curMorph.jawOpen = expLerp(curMorph.jawOpen, tgtMorph.jawOpen, dt, tgtMorph.jawOpen > curMorph.jawOpen ? attackTau : releaseTau);
      if (tgtMorph.jawOpen === 0 && curMorph.jawOpen < 0.008) curMorph.jawOpen = 0;
      curMorph.mouthFunnel = expLerp(curMorph.mouthFunnel, tgtMorph.mouthFunnel, dt, shapeTau);
      curMorph.mouthPucker = expLerp(curMorph.mouthPucker, tgtMorph.mouthPucker, dt, shapeTau);
      curMorph.mouthStretch = expLerp(curMorph.mouthStretch, tgtMorph.mouthStretch, dt, shapeTau);
      curMorph.mouthClose = expLerp(curMorph.mouthClose, tgtMorph.mouthClose, dt, tgtMorph.mouthClose > curMorph.mouthClose ? 7 : 18);
      curMorph.mouthUpperUp = expLerp(curMorph.mouthUpperUp, tgtMorph.mouthUpperUp, dt, shapeTau);
      curMorph.tongueOut = expLerp(curMorph.tongueOut, tgtMorph.tongueOut, dt, shapeTau);
      curMorph.cheekPuff = expLerp(curMorph.cheekPuff, tgtMorph.cheekPuff, dt, 18);
      curMorph.onset = expLerp(curMorph.onset, tgtMorph.onset, dt, tgtMorph.onset > curMorph.onset ? 5 : 44);

      curMouth.openness = curMorph.jawOpen;
      curMouth.width = expLerp(curMouth.width, targetWidth, dt, shapeTau);
      curMouth.pucker = Math.max(curMorph.mouthPucker, curMorph.mouthFunnel * 0.72);
      curMouth.teeth = curMorph.mouthUpperUp;
      curMouth.jawDrop = clamp(curMorph.jawOpen * (1 - curMorph.mouthPucker * 0.16), 0, 1);

      // 2. Real-time Automatic Emotion & Vocal Prosody Micro-Expressions (zero manual selection!)
      // Automatically blends live microphone vocal prosody with conversation sentiment
      const liveProsody = p.prosodyEmotionSource?.() ?? null;
      const baseEmoKey = (p.emotion || 'calm').toLowerCase();
      const useProsody =
        Boolean(liveProsody) &&
        (baseEmoKey === 'calm' || (p.phase === 'listening' && !effectivelySpeaking));
      const activeEmoName = useProsody && liveProsody ? liveProsody.emotion : p.emotion;
      const activeEmoIntensity = useProsody && liveProsody
        ? Math.max(liveProsody.intensity, p.emotionIntensity ?? 0.65)
        : (p.emotionIntensity ?? 0.72);

      const emoTargets = resolveEmotionTargets(activeEmoName, activeEmoIntensity, p.phase);
      const userInputLvl = p.inputLevelSource?.() ?? 0;
      // Muse Active-Listening Engagement: subtle attentive brow lift, warm listening smile & engaged lean while user speaks!
      const listenEngage =
        p.phase === 'listening' && !effectivelySpeaking
          ? clamp((userInputLvl - 0.05) * 3.2, 0, 1)
          : 0;
      const speechAccent = effectivelySpeaking
        ? clamp((curMorph.jawOpen - 0.24) * 0.62 + curMorph.onset * 0.28, 0, 0.52)
        : listenEngage * 0.24;
      // Dynamic breathing rhythm modulation on 撒娇 tilt so she sways gently like a living person!
      const coySwayBoost = emoTargets.pout > 0.35 ? Math.sin(t * 1.25 + seedA) * 2.2 * emoTargets.pout : 0;

      curSmile = expLerp(curSmile, clamp(emoTargets.smile + listenEngage * 0.16, -0.45, 1), dt, 210);
      curPout = expLerp(curPout, emoTargets.pout, dt, 240);
      curBrowL = expLerp(curBrowL, clamp(emoTargets.browLiftL + speechAccent, -0.6, 1.22), dt, 155);
      curBrowR = expLerp(curBrowR, clamp(emoTargets.browLiftR + speechAccent, -0.6, 1.22), dt, 155);
      curFurrow = expLerp(curFurrow, emoTargets.browFurrow, dt, 220);
      curAnger = expLerp(curAnger, emoTargets.browAnger, dt, 210);
      curSquint = expLerp(curSquint, clamp(emoTargets.cheekSquint + listenEngage * 0.14, 0, 1), dt, 220);
      curBlush = expLerp(curBlush, emoTargets.blush, dt, 300);
      curSparkle = expLerp(curSparkle, clamp(emoTargets.sparkle + listenEngage * 0.2, 0, 1), dt, 240);
      curTiltBias = expLerp(curTiltBias, emoTargets.tiltBias + coySwayBoost + listenEngage * 1.4, dt, 380);
      curPitchBias = expLerp(curPitchBias, emoTargets.pitchBias + listenEngage * 0.12, dt, 360);
      curGazeBiasY = expLerp(curGazeBiasY, emoTargets.gazeBiasY, dt, 300);

      // 打字形态推进：强度 300ms 平滑进出；节奏 ~2.6Hz 带随机变速；打字时整脸贴片关闭
      // （侧身图的眼睛/嘴不在正面 rig 坐标上，眨眼/嘴贴片会贴错位），只保留手+头+呼吸连贯动。
      typingAmt = expLerp(typingAmt, p.typing && !reducedMotion ? 1 : 0, dt, 300);
      if (typingAmt > 0.001) {
        if (ts >= nextTypingJitterAt) {
          typingSpeedJitter = 0.82 + Math.random() * 0.4;
          nextTypingJitterAt = ts + 700 + Math.random() * 900;
        }
        typingPhase += (dt / 1000) * Math.PI * 2 * 2.6 * typingSpeedJitter * typingAmt;
      }

      // 3. Natural Human-Paced Blinking (fast 58ms close -> brief 26ms hold -> smooth 118ms open)
      const useMeshBlink = !blinkLoaded || effectiveBlinkSrc === effectiveNeutralSrc || rig.mouthStyle === 'photo';
      let blinkWeight = 0;
      if (blinkPhase === 'open') {
        blinkWeight = 0;
        if (ts >= nextBlinkAt) {
          blinkPhase = 'closing';
          blinkTimer = 0;
          if (useMeshBlink && emoTargets.allowWink && Math.random() < 0.34) {
            winkMode = Math.random() < 0.5 ? 'left' : 'right';
            doubleBlinkPending = false;
          } else {
            winkMode = 'both';
            doubleBlinkPending = !doubleBlinkPending && Math.random() < 0.14;
          }
        }
      } else if (blinkPhase === 'closing') {
        const closeDur = winkMode === 'both' ? 58 : 105;
        blinkTimer += dt;
        const u = clamp(blinkTimer / closeDur, 0, 1);
        // Accelerating human eyelid drop (ease-in cubic)
        blinkWeight = u * u * (2 - u);
        if (blinkTimer >= closeDur) {
          blinkPhase = 'hold';
          blinkTimer = 0;
        }
      } else if (blinkPhase === 'hold') {
        const holdDur = winkMode === 'both' ? 26 : 175;
        blinkTimer += dt;
        blinkWeight = 1;
        if (blinkTimer >= holdDur) {
          blinkPhase = 'opening';
          blinkTimer = 0;
        }
      } else {
        const openDur = winkMode === 'both' ? 118 : 145;
        blinkTimer += dt;
        const u = clamp(blinkTimer / openDur, 0, 1);
        // Smooth decelerating human eyelid lift (ease-out cubic)
        blinkWeight = Math.pow(1 - u, 2.2);
        if (blinkTimer >= openDur) {
          blinkPhase = 'open';
          blinkWeight = 0;
          winkMode = 'both';
          nextBlinkAt = doubleBlinkPending
            ? ts + 150
            : ts + (emoTargets.allowWink ? 2600 + Math.random() * 2400 : p.speaking ? 2800 + Math.random() * 3000 : 2800 + Math.random() * 3200);
        }
      }
      blinkL = winkMode === 'right' ? blinkWeight * 0.10 : blinkWeight;
      blinkR = winkMode === 'left' ? blinkWeight * 0.10 : blinkWeight;
      if (p.typing) { blinkL = 0; blinkR = 0; }

      // 4. Living Eye Gaze Micro-Saccades（整脸连贯：眼神大幅转移时顺势眨眼，像真人）
      if (p.typing) {
        // 打字时眼神稳稳落在电脑屏幕方向，不乱飘
        gazeTargetX = 0.32;
        gazeTargetY = 0.38;
        nextGazeAt = ts + 2000;
      } else if (ts >= nextGazeAt) {
        const prevGazeX = gazeTargetX;
        const prevGazeY = gazeTargetY;
        if (p.speaking || p.phase === 'listening') {
          // 说话/聆听时眼神以看着用户为主，小幅游移（此前游移偏大，像心不在焉）
          gazeTargetX = (Math.random() - 0.5) * 0.4;
          gazeTargetY = (Math.random() - 0.5) * 0.28;
          nextGazeAt = ts + 1400 + Math.random() * 2400;
        } else if (p.phase === 'thinking') {
          gazeTargetX = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.45);
          gazeTargetY = -0.5 - Math.random() * 0.35;
          nextGazeAt = ts + 1100 + Math.random() * 1800;
        } else {
          const returnCenter = Math.random() < 0.52;
          gazeTargetX = returnCenter ? 0 : (Math.random() - 0.5) * 1.15;
          gazeTargetY = returnCenter ? 0 : (Math.random() - 0.5) * 0.6;
          nextGazeAt = ts + 1600 + Math.random() * 3000;
        }
        // 真人习惯：视线大幅转移时常顺带眨一下眼——眨眼与眼神有序协调，不各动各的
        const gazeJump = Math.hypot(gazeTargetX - prevGazeX, gazeTargetY - prevGazeY);
        if (gazeJump > 0.42 && blinkPhase === 'open' && Math.random() < 0.45) {
          nextBlinkAt = Math.min(nextBlinkAt, ts + 40 + Math.random() * 70);
        }
      }
      curGazeX = expLerp(curGazeX, gazeTargetX, dt, 180);
      curGazeY = expLerp(curGazeY, clamp(gazeTargetY + curGazeBiasY, -1, 1), dt, 180);

      // 5. Reactive Micro-Nods (Muse active listening nods + syllable-onset speaking emphasis!)
      if (!reducedMotion) {
        if (p.phase === 'listening' && userInputLvl > 0.12 && ts - lastNodAt > 1150) {
          nodVelocity += 2.05;
          lastNodAt = ts;
        } else if (
          effectivelySpeaking &&
          (curMorph.onset > 0.38 || curMorph.jawOpen - prevOpen > 0.20) &&
          ts - lastNodAt > 460
        ) {
          nodVelocity += (1.35 + curMorph.onset * 0.75) * emoTargets.energy;
          lastNodAt = ts;
        }
      }
      prevOpen = curMorph.jawOpen;
      const dtSec = dt / 1000;
      const springForce = -42 * nodImpulse - 11.5 * nodVelocity;
      nodVelocity += springForce * dtSec;
      nodImpulse += nodVelocity * dtSec;

      // 6. Living Organic Sway & Breathing (Pip-style slow continuous human motion!)
      const motionAmp = reducedMotion || p.deskMode ? 0 : ramp;
      const liveliness = emoTargets.energy;

      const breathPhase = t * 1.7 + seedC;
      const breath = (Math.sin(breathPhase) * 0.74 + Math.sin(breathPhase * 2 - 0.5) * 0.22) * motionAmp;

      const swayWave =
        Math.sin(t * 0.58 + seedA) * 2.0 +
        Math.sin(t * 0.28 + seedB) * 1.15 +
        Math.sin(t * 1.08 + seedC) * 0.36;
      const speakSwayScale = p.speaking ? 0.85 : 1.0;
      const rollDeg = (swayWave * speakSwayScale * liveliness + curTiltBias * 0.88) * motionAmp;
      const headRollRad = (rollDeg * Math.PI) / 180;

      const yaw = (
        Math.sin(t * 0.43 + seedB) * 0.66 +
        Math.sin(t * 0.19 + seedA) * 0.4 +
        curGazeX * 0.24
      ) * liveliness * motionAmp;

      const pitch = (
        Math.sin(t * 0.5 + seedC) * 0.38 +
        Math.sin(t * 0.22 + seedA) * 0.24 +
        curPitchBias +
        nodImpulse * 0.78 +
        // 眼神与头连贯：视线上下移动时头跟着微微俯仰，像真人整张脸一起动
        curGazeY * 0.05 +
        (p.speaking ? -curMouth.openness * 0.2 : 0)
      ) * motionAmp + typingAmt * 0.16;

      const headTx = (Math.sin(t * 0.37 + seedA) * 0.007 + yaw * 0.004) * motionAmp;
      const headTy = (
        Math.sin(t * 0.62 + seedB) * 0.006 -
        breath * 0.0032 +
        nodImpulse * 0.0088 -
        Math.max(0, curSmile - 0.35) * 0.0065
      ) * motionAmp
        // 打字时头随节奏极轻微点头 + 呼吸起伏，和手连贯成一个整体
        + typingAmt * (Math.sin(typingPhase * 0.5) * 0.0016 + Math.sin(t * 1.7 + seedC) * 0.0012);

      const deformState: DeformState = {
        breath,
        headRollRad,
        headTx,
        headTy,
        yaw,
        pitch,
        gazeX: curGazeX,
        gazeY: curGazeY,
        browLiftL: curBrowL,
        browLiftR: curBrowR,
        browFurrow: curFurrow,
        browAnger: curAnger,
        cheekSquint: curSquint,
        smile: curSmile,
        pout: curPout,
        blinkL,
        blinkR,
        useMeshBlink,
        mouthOpen: curMorph.jawOpen,
        mouthWidth: curMouth.width,
        mouthFunnel: curMorph.mouthFunnel,
        mouthPucker: curMorph.mouthPucker,
        mouthStretch: curMorph.mouthStretch,
        mouthClose: curMorph.mouthClose,
        mouthUpperUp: curMorph.mouthUpperUp,
        cheekPuff: curMorph.cheekPuff,
        jawDrop: curMouth.jawDrop,
        typingAmt,
        typingPhase,
      };

      // 7. Framing Transform
      const fScale = p.frameScaleOverride ?? p.edition.frameScale ?? 1.5;
      const originYPct = parseFloat(p.frameOriginYOverride ?? p.edition.frameOriginY ?? '6%') || 6;
      const originY = (originYPct / 100) * targetH;
      const originX = 0.5 * targetW;

      const toCanvasX = (nx: number) => originX + (nx * targetW - originX) * fScale;
      const toCanvasY = (ny: number) => originY + (ny * targetH - originY) * fScale;

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      ensureAdaptiveMesh(rig);
      const numCols = gridU.length;
      const numRows = gridV.length;

      for (let row = 0; row < numRows; row++) {
        const v = gridV[row];
        for (let col = 0; col < numCols; col++) {
          const u = gridU[col];
          const [du, dv] = deformNormalizedPoint(u, v, rig, deformState);
          const idx = row * numCols + col;
          meshX[idx] = toCanvasX(du);
          meshY[idx] = toCanvasY(dv);
        }
      }

      const imgW = neutralImg.naturalWidth || 512;
      const imgH = neutralImg.naturalHeight || 512;

      const renderMesh = (
        img: HTMLImageElement,
        minV = 0,
        maxV = 1,
        minU = 0,
        maxU = 1,
      ) => {
        const iw = img.naturalWidth || imgW;
        const ih = img.naturalHeight || imgH;
        for (let row = 0; row < numRows - 1; row++) {
          const v0 = gridV[row];
          const v1 = gridV[row + 1];
          if (v1 < minV || v0 > maxV) continue;
          const sy0 = v0 * ih;
          const sy1 = v1 * ih;
          for (let col = 0; col < numCols - 1; col++) {
            const u0 = gridU[col];
            const u1 = gridU[col + 1];
            if (u1 < minU || u0 > maxU) continue;
            const sx0 = u0 * iw;
            const sx1 = u1 * iw;
            const i00 = row * numCols + col;
            const i10 = i00 + 1;
            const i01 = i00 + numCols;
            const i11 = i01 + 1;

            drawTexturedTriangle(
              ctx, img,
              sx0, sy0, sx1, sy0, sx0, sy1,
              meshX[i00], meshY[i00], meshX[i10], meshY[i10], meshX[i01], meshY[i01],
            );
            drawTexturedTriangle(
              ctx, img,
              sx1, sy0, sx1, sy1, sx0, sy1,
              meshX[i10], meshY[i10], meshX[i11], meshY[i11], meshX[i01], meshY[i01],
            );
          }
        }
      };

      // Pass A: Full live 3D deformed portrait base
      renderMesh(neutralImg);

      const unitScale = targetW * fScale;

      // Pass A2: Dynamic 3D studio key-light & contour rim shading for photorealistic 3D presence
      if (rig.mouthStyle === 'photo') {
        const [hU, hV] = deformNormalizedPoint(rig.headCx, rig.headCy, rig, deformState);
        draw3DStudioShading(ctx, rig, toCanvasX(hU), toCanvasY(hV), unitScale, headRollRad, yaw, pitch);
      }

      // Pass B: Eyelid Blink Overlay (blinkImg for mascots OR true 3D skin-matched eyelids for any uploaded photo!)
      // 打字形态（侧身图）整脸贴片关闭：正面 rig 坐标对不上侧脸
      if (!p.typing && !useMeshBlink && blinkImg && blinkLoaded && blinkWeight > 0.01) {
        const [leU, leV] = deformNormalizedPoint(rig.leftEye.cx, rig.leftEye.cy, rig, deformState);
        const [reU, reV] = deformNormalizedPoint(rig.rightEye.cx, rig.rightEye.cy, rig, deformState);
        const leX = toCanvasX(leU);
        const leY = toCanvasY(leV);
        const reX = toCanvasX(reU);
        const reY = toCanvasY(reV);

        ctx.save();
        ctx.globalAlpha = clamp(blinkWeight, 0, 1);
        ctx.beginPath();
        ctx.ellipse(leX, leY, rig.leftEye.rx * unitScale * 1.18, rig.leftEye.ry * unitScale * 1.18, headRollRad, 0, Math.PI * 2);
        ctx.ellipse(reX, reY, rig.rightEye.rx * unitScale * 1.18, rig.rightEye.ry * unitScale * 1.18, headRollRad, 0, Math.PI * 2);
        ctx.clip();

        renderMesh(
          blinkImg,
          Math.max(0, Math.min(rig.leftEye.cy, rig.rightEye.cy) - 0.1),
          Math.min(1, Math.max(rig.leftEye.cy, rig.rightEye.cy) + 0.1),
          Math.max(0, rig.leftEye.cx - 0.12),
          Math.min(1, rig.rightEye.cx + 0.12),
        );
        ctx.restore();
      } else if (!p.typing && useMeshBlink && (blinkL > 0.015 || blinkR > 0.015 || curSquint > 0.36)) {
        const [leU, leV] = deformNormalizedPoint(rig.leftEye.cx, rig.leftEye.cy, rig, deformState);
        const [reU, reV] = deformNormalizedPoint(rig.rightEye.cx, rig.rightEye.cy, rig, deformState);
        drawPhotorealisticEyelid(
          ctx,
          rig.leftEye,
          sampledColors.lidL,
          sampledColors.lash,
          toCanvasX(leU),
          toCanvasY(leV),
          unitScale,
          headRollRad,
          blinkL,
          curSmile,
          curSquint,
          rig.mouthStyle === 'photo',
        );
        drawPhotorealisticEyelid(
          ctx,
          rig.rightEye,
          sampledColors.lidR,
          sampledColors.lash,
          toCanvasX(reU),
          toCanvasY(reV),
          unitScale,
          headRollRad,
          blinkR,
          curSmile,
          curSquint,
          rig.mouthStyle === 'photo',
        );
      }

      // Pass C: Warm Micro-Expression Cheek Blush & Eye Sparkle
      if (!p.typing && curBlush > 0.08) {
        const [lcU, lcV] = deformNormalizedPoint(rig.leftCheek.cx, rig.leftCheek.cy, rig, deformState);
        const [rcU, rcV] = deformNormalizedPoint(rig.rightCheek.cx, rig.rightCheek.cy, rig, deformState);
        const drawBlush = (cx: number, cy: number, r: number) => {
          const g = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
          g.addColorStop(0, rig.blushColor);
          g.addColorStop(1, 'rgba(255, 130, 145, 0)');
          ctx.save();
          ctx.globalAlpha = clamp((curBlush - 0.08) * (rig.mouthStyle === 'photo' ? 0.65 : 0.88), 0, 0.72);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(cx, cy, r * 1.18, r * 0.85, headRollRad, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        drawBlush(toCanvasX(lcU), toCanvasY(lcV), rig.leftCheek.r * unitScale);
        drawBlush(toCanvasX(rcU), toCanvasY(rcV), rig.rightCheek.r * unitScale);
      }

      if (curSparkle > 0.25) {
        const drawEyeSparkle = (eye: { cx: number; cy: number; rx: number; ry: number }, eyeBlink: number) => {
          if (eyeBlink > 0.35) return;
          const sparkleAlpha =
            clamp((curSparkle - 0.25) * (rig.mouthStyle === 'photo' ? 0.48 : 0.85), 0, 0.68) *
            (1 - eyeBlink * 2.5) *
            (0.86 + 0.14 * Math.sin(t * 4.5));
          if (sparkleAlpha <= 0.02) return;
          const [eu, ev] = deformNormalizedPoint(eye.cx - eye.rx * 0.2, eye.cy - eye.ry * 0.2, rig, deformState);
          const sx = toCanvasX(eu);
          const sy = toCanvasY(ev);
          const sr = Math.max(1.1, eye.rx * unitScale * (rig.mouthStyle === 'photo' ? 0.14 : 0.2));
          ctx.save();
          ctx.globalAlpha = sparkleAlpha;
          const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
          sg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          sg.addColorStop(0.55, 'rgba(255, 250, 235, 0.42)');
          sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        drawEyeSparkle(rig.leftEye, blinkL);
        drawEyeSparkle(rig.rightEye, blinkR);
      }

      // Pass D: 100% Real-Time Procedurally Generated Articulated Mouth
      // 打字形态（侧身图）不贴嘴：正面 rig 坐标对不上侧脸，贴了必错位。
      if (!p.typing) {
      const [mU, mV] = deformNormalizedPoint(rig.mouth.cx, rig.mouth.cy, rig, deformState);
      // 下颌位移量：嘴中心下方一点被网格拖动的超出量（px），嘴部补丁据此跟随盖住原嘴线
      const jawBelowV = deformNormalizedPoint(rig.mouth.cx, rig.mouth.cy + 0.016, rig, deformState)[1];
      const jawShiftPx = Math.max(0, (jawBelowV - mV - 0.016) * targetH * fScale);
      if (rig.mouthStyle === 'photo') {
        drawPhotorealisticMouth(
          ctx,
          rig,
          sampledColors,
          toCanvasX(mU),
          toCanvasY(mV),
          unitScale,
          headRollRad,
          curMouth.openness,
          curMouth.width,
          curMouth.pucker,
          curMouth.teeth,
          curSmile,
          curPout,
          jawShiftPx,
        );
      } else {
        const minPatchYCanvas = rig.patchMinY !== undefined
          ? toCanvasY(deformNormalizedPoint(rig.mouth.cx, rig.patchMinY, rig, deformState)[1])
          : null;
        drawIllustratedMouth(
          ctx,
          rig,
          sampledColors,
          toCanvasX(mU),
          toCanvasY(mV),
          unitScale,
          headRollRad,
          curMorph,
          curMouth.width,
          curSmile,
          curPout,
          minPatchYCanvas,
          p.teethRig,
          jawShiftPx,
        );
      }
      }

      raf = window.requestAnimationFrame(renderFrame);
    };

    // 降耗：document.hidden 或头像不在视口内（AI 中心切走/滚出屏幕）时停掉
    // 逐帧网格形变渲染，恢复可见时自动续跑；暂停期间不排 RAF，零空转
    let inView = true;
    const updatePaused = () => {
      const shouldPause = document.hidden || !inView;
      if (shouldPause && !paused) {
        paused = true;
        window.cancelAnimationFrame(raf);
      } else if (!shouldPause && paused) {
        paused = false;
        lastTs = 0;
        raf = window.requestAnimationFrame(renderFrame);
      }
    };
    const onVisibilityChange = () => updatePaused();
    document.addEventListener('visibilitychange', onVisibilityChange);
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && canvasRef.current) {
      io = new IntersectionObserver(
        (entries) => {
          inView = entries.some((entry) => entry.isIntersecting);
          updatePaused();
        },
        { threshold: 0.01 }
      );
      io.observe(canvasRef.current);
    }

    raf = window.requestAnimationFrame(renderFrame);
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      io?.disconnect();
    };
  }, [edition.id, effectiveNeutralSrc, effectiveBlinkSrc]);

  const fallbackScale = frameScaleOverride ?? edition.frameScale ?? 1.5;
  const fallbackOriginY = frameOriginYOverride ?? edition.frameOriginY ?? '6%';

  return (
    <span className="relative block h-full w-full">
      {!ready && (
        <img
          src={effectiveNeutralSrc}
          alt={edition.name}
          draggable={false}
          onError={onError}
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            transform: `scale(${fallbackScale})`,
            transformOrigin: `50% ${fallbackOriginY}`,
          }}
        />
      )}
      <canvas
        ref={canvasRef}
        aria-label={edition.name}
        className="absolute inset-0 h-full w-full"
        style={{ opacity: ready ? 1 : 0 }}
      />
    </span>
  );
};
