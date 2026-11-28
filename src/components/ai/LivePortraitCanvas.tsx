import React, { useEffect, useRef, useState } from 'react';
import type { CompanionEdition, CompanionFaceRig } from './companionEditions.ts';
import { createSyntheticLevelSource, levelToOpenness, smoothOpenness } from './mouthMotion.ts';
import { levelMouthParams, visemeMouthParams, type MouthParams, type VisemeState } from './visemeMotion.ts';

export type PortraitEmotion =
  | 'calm'
  | 'happy'
  | 'cheerful'
  | 'excited'
  | 'playful'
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
  emotion?: string;
  emotionIntensity?: number;
  mouthLevel?: number;
  mouthLevelSource?: () => number;
  visemeSource?: () => VisemeState | null;
  inputLevelSource?: () => number;
  onError?: () => void;
}

interface EmotionTargets {
  smile: number;       // -0.25 .. 1.0
  browLiftL: number;   // -0.5 .. 1.0
  browLiftR: number;   // -0.5 .. 1.0
  browFurrow: number;  // 0 .. 1.0
  cheekSquint: number; // 0 .. 1.0 (Duchenne happy eyes)
  blush: number;       // 0 .. 1.0
  sparkle: number;     // 0 .. 1.0
  energy: number;      // 0.6 .. 1.45 (head movement liveliness)
  tiltBias: number;    // degrees
}

function resolveEmotionTargets(
  rawEmotion: string | undefined,
  intensity: number,
  phase: string,
): EmotionTargets {
  const emo = (rawEmotion || 'calm').toLowerCase();
  const k = Math.max(0.25, Math.min(1, intensity));

  switch (emo) {
    case 'excited':
      return {
        smile: 0.95 * k,
        browLiftL: 0.85 * k,
        browLiftR: 0.85 * k,
        browFurrow: 0,
        cheekSquint: 0.88 * k,
        blush: 0.85 * k,
        sparkle: 0.95 * k,
        energy: 1.38,
        tiltBias: 1.2 * k,
      };
    case 'happy':
    case 'cheerful':
      return {
        smile: 0.86 * k,
        browLiftL: 0.58 * k,
        browLiftR: 0.58 * k,
        browFurrow: 0,
        cheekSquint: 0.76 * k,
        blush: 0.72 * k,
        sparkle: 0.75 * k,
        energy: 1.22,
        tiltBias: 0.8 * k,
      };
    case 'playful':
      return {
        smile: 0.82 * k,
        browLiftL: 0.78 * k,
        browLiftR: 0.22 * k,
        browFurrow: 0,
        cheekSquint: 0.62 * k,
        blush: 0.65 * k,
        sparkle: 0.8 * k,
        energy: 1.3,
        tiltBias: 2.4 * k,
      };
    case 'affectionate':
      return {
        smile: 0.74 * k,
        browLiftL: 0.35 * k,
        browLiftR: 0.35 * k,
        browFurrow: 0,
        cheekSquint: 0.68 * k,
        blush: 0.82 * k,
        sparkle: 0.55 * k,
        energy: 1.02,
        tiltBias: 2.0 * k,
      };
    case 'curious':
      return {
        smile: 0.24 * k,
        browLiftL: 0.76 * k,
        browLiftR: 0.16 * k,
        browFurrow: 0,
        cheekSquint: 0.14 * k,
        blush: 0.16 * k,
        sparkle: 0.35 * k,
        energy: 1.08,
        tiltBias: 3.1 * k,
      };
    case 'empathetic':
      return {
        smile: 0.3 * k,
        browLiftL: 0.22 * k,
        browLiftR: 0.22 * k,
        browFurrow: 0.42 * k,
        cheekSquint: 0.24 * k,
        blush: 0.25 * k,
        sparkle: 0.15 * k,
        energy: 0.86,
        tiltBias: -2.4 * k,
      };
    case 'concerned':
      return {
        smile: -0.18 * k,
        browLiftL: -0.1 * k,
        browLiftR: -0.1 * k,
        browFurrow: 0.78 * k,
        cheekSquint: 0,
        blush: 0.05,
        sparkle: 0,
        energy: 0.78,
        tiltBias: -1.8 * k,
      };
    case 'thinking':
    case 'focused':
      return {
        smile: 0.08,
        browLiftL: 0.35 * k,
        browLiftR: -0.08 * k,
        browFurrow: 0.24 * k,
        cheekSquint: 0.06,
        blush: 0.06,
        sparkle: 0.12,
        energy: 0.82,
        tiltBias: 2.2 * k,
      };
    default: {
      // Calm/default still responds subtly to listening vs thinking vs idle
      if (phase === 'listening') {
        return {
          smile: 0.32,
          browLiftL: 0.24,
          browLiftR: 0.24,
          browFurrow: 0,
          cheekSquint: 0.22,
          blush: 0.2,
          sparkle: 0.22,
          energy: 1.04,
          tiltBias: 1.8,
        };
      }
      if (phase === 'thinking') {
        return {
          smile: 0.08,
          browLiftL: 0.3,
          browLiftR: -0.05,
          browFurrow: 0.2,
          cheekSquint: 0.05,
          blush: 0.05,
          sparkle: 0.1,
          energy: 0.85,
          tiltBias: 2.0,
        };
      }
      return {
        smile: 0.22,
        browLiftL: 0.1,
        browLiftR: 0.1,
        browFurrow: 0,
        cheekSquint: 0.14,
        blush: 0.12,
        sparkle: 0.14,
        energy: 1.0,
        tiltBias: 0,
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

interface SampledSkin {
  r: number;
  g: number;
  b: number;
}

function sampleSkinAroundMouth(img: HTMLImageElement, rig: CompanionFaceRig): SampledSkin {
  const fallback: SampledSkin = rig.mouthStyle === 'human'
    ? { r: 251, g: 224, b: 211 }
    : { r: 252, g: 247, b: 238 };
  try {
    const dim = 256;
    const off = document.createElement('canvas');
    off.width = dim;
    off.height = dim;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, dim, dim);
    const points: Array<[number, number]> = [
      [rig.mouth.cx - rig.mouth.rx * 1.45, rig.mouth.cy],
      [rig.mouth.cx + rig.mouth.rx * 1.45, rig.mouth.cy],
      [rig.mouth.cx - rig.mouth.rx * 0.9, rig.mouth.cy + rig.mouth.ry * 1.25],
      [rig.mouth.cx + rig.mouth.rx * 0.9, rig.mouth.cy + rig.mouth.ry * 1.25],
      [rig.mouth.cx, Math.min(rig.chinY - 0.015, rig.mouth.cy + rig.mouth.ry * 1.35)],
    ];
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let count = 0;
    for (const [ux, uy] of points) {
      const px = clamp(Math.round(ux * dim), 0, dim - 1);
      const py = clamp(Math.round(uy * dim), 0, dim - 1);
      const d = ctx.getImageData(px, py, 1, 1).data;
      // Ignore dark outlines/noses or transparent background
      if (d[3] > 200 && d[0] > 180 && d[1] > 155 && d[2] > 140) {
        sr += d[0];
        sg += d[1];
        sb += d[2];
        count += 1;
      }
    }
    if (count === 0) return fallback;
    return {
      r: Math.round(sr / count),
      g: Math.round(sg / count),
      b: Math.round(sb / count),
    };
  } catch {
    return fallback;
  }
}

interface DeformState {
  breath: number;
  headRollRad: number;
  headTx: number;      // normalized image units
  headTy: number;
  yaw: number;         // -1..1 pseudo-3D turn
  pitch: number;       // -1..1 pseudo-3D nod
  gazeX: number;       // -1..1
  gazeY: number;       // -1..1
  browLiftL: number;
  browLiftR: number;
  browFurrow: number;
  cheekSquint: number;
  smile: number;
  mouthOpen: number;   // 0..1
  mouthWidth: number;  // 0.55..1.35
  mouthPucker: number; // 0..1
}

/**
 * Evaluates live 2.5D Live2D-style facial & body vertex displacement in normalized image space (0..1).
 * Keeps the portrait cohesive while bringing head sway, breathing, gaze, eyebrows, smiling eyes,
 * cheeks, and jaw motion to life at 60fps.
 */
function deformNormalizedPoint(
  u: number,
  v: number,
  rig: CompanionFaceRig,
  st: DeformState,
): [number, number] {
  let x = u;
  let y = v;

  // 1. Subtle organic torso breathing (below neck)
  const bodyMask = smoothstep(rig.neckY - 0.03, rig.neckY + 0.08, v);
  if (bodyMask > 0.001) {
    const chestExpand = st.breath * 0.0075 * bodyMask;
    x += (u - rig.headCx) * chestExpand * 2.1;
    y -= st.breath * 0.0048 * bodyMask;
  }

  // 2. Local facial micro-expressions BEFORE rigid head sway so they rotate cohesively with the head
  const dxFace = (u - rig.headCx) / Math.max(0.08, rig.headRx);
  const dyFace = (v - rig.headCy) / Math.max(0.08, rig.headRy);
  const faceDist2 = dxFace * dxFace + dyFace * dyFace;

  if (faceDist2 < 2.2) {
    // 2a. Pseudo-3D yaw & pitch parallax: inner face shifts more than outer head contour
    const parallaxMask = Math.exp(-faceDist2 * 1.45);
    x += st.yaw * 0.015 * parallaxMask;
    y += st.pitch * 0.014 * parallaxMask;

    // 2b. Subtle living eye gaze micro-saccades (tightly localized inside eye ellipses)
    const lEx = (u - rig.leftEye.cx) / Math.max(0.02, rig.leftEye.rx * 0.95);
    const lEy = (v - rig.leftEye.cy) / Math.max(0.02, rig.leftEye.ry * 0.95);
    const lEyeW = Math.exp(-(lEx * lEx + lEy * lEy) * 2.1);

    const rEx = (u - rig.rightEye.cx) / Math.max(0.02, rig.rightEye.rx * 0.95);
    const rEy = (v - rig.rightEye.cy) / Math.max(0.02, rig.rightEye.ry * 0.95);
    const rEyeW = Math.exp(-(rEx * rEx + rEy * rEy) * 2.1);

    const eyeW = Math.min(1, lEyeW + rEyeW);
    if (eyeW > 0.01) {
      x += st.gazeX * 0.0042 * eyeW;
      y += st.gazeY * 0.0032 * eyeW;
    }

    // 2c. Eyebrow lift & furrow (curiosity, happiness, empathy)
    const lBx = (u - rig.leftEye.cx) / Math.max(0.03, rig.leftEye.rx * 1.15);
    const lBy = (v - rig.browY) / 0.036;
    const lBrowW = Math.exp(-(lBx * lBx + lBy * lBy) * 1.5);

    const rBx = (u - rig.rightEye.cx) / Math.max(0.03, rig.rightEye.rx * 1.15);
    const rBy = (v - rig.browY) / 0.036;
    const rBrowW = Math.exp(-(rBx * rBx + rBy * rBy) * 1.5);

    if (lBrowW > 0.01) {
      y -= st.browLiftL * 0.0095 * lBrowW;
      // Inner brow draws subtly inward/upward when empathetic/concerned
      if (st.browFurrow > 0.01 && u > rig.leftEye.cx - 0.01) {
        x += st.browFurrow * 0.004 * lBrowW;
        y -= st.browFurrow * 0.0035 * lBrowW;
      }
    }
    if (rBrowW > 0.01) {
      y -= st.browLiftR * 0.0095 * rBrowW;
      if (st.browFurrow > 0.01 && u < rig.rightEye.cx + 0.01) {
        x -= st.browFurrow * 0.004 * rBrowW;
        y -= st.browFurrow * 0.0035 * rBrowW;
      }
    }

    // 2d. Duchenne smile eyes & happy cheek lift (lower eyelid gently curves upward when happy!)
    if (st.cheekSquint > 0.01 || st.smile > 0.05) {
      const lSqX = (u - rig.leftEye.cx) / Math.max(0.03, rig.leftEye.rx * 1.25);
      const lSqY = (v - (rig.leftEye.cy + rig.leftEye.ry * 0.82)) / 0.042;
      const rSqX = (u - rig.rightEye.cx) / Math.max(0.03, rig.rightEye.rx * 1.25);
      const rSqY = (v - (rig.rightEye.cy + rig.rightEye.ry * 0.82)) / 0.042;
      const squintW = Math.min(1, Math.exp(-(lSqX * lSqX + lSqY * lSqY) * 1.5) + Math.exp(-(rSqX * rSqX + rSqY * rSqY) * 1.5));
      y -= st.cheekSquint * 0.0085 * squintW;

      // Cheek plumpness lifts slightly outward & up on smile
      const lCkX = (u - rig.leftCheek.cx) / Math.max(0.03, rig.leftCheek.r * 1.35);
      const lCkY = (v - rig.leftCheek.cy) / Math.max(0.03, rig.leftCheek.r * 1.15);
      const rCkX = (u - rig.rightCheek.cx) / Math.max(0.03, rig.rightCheek.r * 1.35);
      const rCkY = (v - rig.rightCheek.cy) / Math.max(0.03, rig.rightCheek.r * 1.15);
      const lCkW = Math.exp(-(lCkX * lCkX + lCkY * lCkY) * 1.4);
      const rCkW = Math.exp(-(rCkX * rCkX + rCkY * rCkY) * 1.4);
      const smileLift = Math.max(0, st.smile);
      y -= smileLift * 0.0068 * (lCkW + rCkW);
      x -= smileLift * 0.0045 * lCkW;
      x += smileLift * 0.0045 * rCkW;
    }

    // 2e. Real-time Jaw Drop & Lip-Corner Cheek Coupling (keeps chin alive with speech!)
    const dxM = (u - rig.mouth.cx) / Math.max(0.04, rig.mouth.rx * 2.5);
    const dyJaw = (v - (rig.mouth.cy + 0.028)) / Math.max(0.035, (rig.chinY - rig.mouth.cy) * 1.25);
    if (st.mouthOpen > 0.01 && v > rig.mouth.cy - 0.008) {
      const jawW = Math.exp(-(dxM * dxM * 1.2 + dyJaw * dyJaw * 1.3));
      y += st.mouthOpen * 0.0165 * jawW;
    }
    // Pucker/round pulls lower cheeks slightly inward; wide/flat pulls slightly outward
    const widthDelta = st.mouthWidth - 1.0;
    if (Math.abs(widthDelta) > 0.015) {
      const dyM = (v - rig.mouth.cy) / 0.055;
      const cornerW = Math.exp(-(dxM * dxM * 1.1 + dyM * dyM * 1.6));
      x += (u - rig.mouth.cx) * widthDelta * 0.12 * cornerW;
    }
  }

  // 3. Living Head Sway & Micro-Nodding (pivoting naturally at neckY so shoulders stay grounded)
  const headMask = 1 - smoothstep(rig.neckY - 0.06, rig.neckY + 0.09, v);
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

/**
 * Draws a single textured triangle onto Canvas2D with slight outward centroid expansion
 * (0.6px) to eliminate any sub-pixel hairline seams between adjacent mesh triangles.
 */
function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  sx0: number, sy0: number, sx1: number, sy1: number, sx2: number, sy2: number,
  dx0: number, dy0: number, dx1: number, dy1: number, dx2: number, dy2: number,
) {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-4) return;

  // Expand clip triangle slightly from centroid to guarantee zero hairline seams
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
 * Renders a 100% real-time procedurally articulated mouth at the live deformed mouth anchor.
 * Driven continuously by openness, horizontal width (round/flat/wide), lip pucker, and smile.
 */
function drawProceduralMouth(
  ctx: CanvasRenderingContext2D,
  rig: CompanionFaceRig,
  skin: SampledSkin,
  anchorX: number,
  anchorY: number,
  unitScale: number,
  rollRad: number,
  open: number,
  widthMul: number,
  pucker: number,
  smile: number,
  minPatchYCanvas: number | null,
) {
  // Determine how strongly we replace the static closed mouth stroke
  const smileOverride = clamp((Math.abs(smile) - 0.28) / 0.45, 0, 1);
  const activeAlpha = clamp(Math.max(open * 5.8, smileOverride * 0.92), 0, 1);
  if (activeAlpha < 0.015) return;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  ctx.rotate(rollRad);

  const baseHalfW = rig.mouth.rx * unitScale;
  const baseHalfH = rig.mouth.ry * unitScale;

  // 1. Soft skin/fur-matched base blend strictly over the original tiny closed mouth line
  //    so zero ghost double-mouth ever shows through.
  const patchRx = baseHalfW * (1.28 + Math.max(0, widthMul - 1) * 0.4);
  const patchRy = baseHalfH * (0.98 + open * 0.55);
  let patchCy = open * baseHalfH * 0.12;
  if (minPatchYCanvas !== null) {
    // Respect nose ceiling (e.g. Panda's black nose directly above mouth)
    const allowedTopLocal = minPatchYCanvas - anchorY;
    const minCy = allowedTopLocal + patchRy;
    if (patchCy < minCy) {
      patchCy = minCy;
    }
  }
  ctx.save();
  ctx.globalAlpha = activeAlpha;
  ctx.translate(0, patchCy);
  ctx.scale(patchRx, patchRy);
  const skinGrad = ctx.createRadialGradient(0, 0, 0.35, 0, 0, 1);
  skinGrad.addColorStop(0, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 1)`);
  skinGrad.addColorStop(0.68, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0.96)`);
  skinGrad.addColorStop(1, `rgba(${skin.r}, ${skin.g}, ${skin.b}, 0)`);
  ctx.fillStyle = skinGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. Real-time articulated Bézier mouth geometry
  // Horizontal half-width narrows smoothly on round vowels (o/u) and widens on flat/happy smiles
  const smileWideBoost = 1 + Math.max(0, smile) * 0.16;
  const puckerNarrow = 1 - pucker * 0.32;
  const hw = baseHalfW * clamp(widthMul * smileWideBoost * puckerNarrow, 0.46, 1.38);

  // Corner vertical shift: happy smile curls corners UP (negative Y); concerned turns slightly down
  const cornerY = -smile * baseHalfH * (0.58 - open * 0.16) + pucker * baseHalfH * 0.14;

  // Vertical opening: upper lip lifts slightly, lower jaw drops smoothly
  const openPx = Math.pow(clamp(open, 0, 1), 0.88) * baseHalfH * (rig.mouthStyle === 'human' ? 1.55 : 1.72);
  const upperLift = openPx * (0.16 + pucker * 0.14);
  const lowerDrop = openPx * (0.86 + pucker * 0.12);

  // Closed-mouth expressive smile/mood curve when open is tiny
  if (open < 0.045) {
    ctx.save();
    ctx.globalAlpha = activeAlpha;
    ctx.strokeStyle = rig.lipLineColor;
    ctx.lineWidth = Math.max(1.2, unitScale * 0.0044);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const midDip = Math.max(0, smile) * baseHalfH * 0.56 + (smile < 0 ? smile * baseHalfH * 0.3 : 0);

    if (rig.mouthStyle === 'mascot') {
      // Cute articulated 'w' smile that curves cheerfully upward when happy
      ctx.beginPath();
      ctx.moveTo(-hw * 0.92, cornerY);
      ctx.quadraticCurveTo(-hw * 0.42, midDip * 1.05 + baseHalfH * 0.25, 0, -baseHalfH * 0.06);
      ctx.quadraticCurveTo(hw * 0.42, midDip * 1.05 + baseHalfH * 0.25, hw * 0.92, cornerY);
      ctx.stroke();
    } else {
      // Warm soft human smile curve + subtle lower lip shade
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

  // Open articulated talking mouth (continuous real-time Bézier aperture!)
  const upperMidY = -upperLift - Math.max(0, smile) * baseHalfH * 0.08;
  const lowerMidY = lowerDrop + Math.max(0, smile) * baseHalfH * 0.12;
  // Control point tightness: round vowels have fuller rounded sides; wide/smile has crisp corners
  const ctrlX = hw * (0.58 + pucker * 0.26);
  const lowerCtrlY = lowerMidY * (0.98 + pucker * 0.08);
  const upperCtrlY = upperMidY - pucker * baseHalfH * 0.22;

  const traceMouthAperture = () => {
    ctx.beginPath();
    ctx.moveTo(-hw, cornerY);
    // Upper lip curve (subtle cupid's bow smoothness for human, clean dome for mascot)
    ctx.bezierCurveTo(-ctrlX, upperCtrlY, ctrlX, upperCtrlY, hw, cornerY);
    // Lower lip curve
    ctx.bezierCurveTo(ctrlX * 0.95, lowerCtrlY, -ctrlX * 0.95, lowerCtrlY, -hw, cornerY);
    ctx.closePath();
  };

  ctx.save();
  ctx.globalAlpha = activeAlpha;

  // Clip interior elements (cavity gradient, teeth, tongue) inside the live mouth aperture
  ctx.save();
  traceMouthAperture();
  ctx.clip();

  // Deep warm mouth cavity gradient
  const cavGrad = ctx.createLinearGradient(0, upperMidY - 2, 0, lowerMidY + 2);
  cavGrad.addColorStop(0, '#5a1e28');
  cavGrad.addColorStop(0.45, rig.cavityColor);
  cavGrad.addColorStop(1, '#a94856');
  ctx.fillStyle = cavGrad;
  ctx.fillRect(-hw - 4, upperMidY - baseHalfH, hw * 2 + 8, lowerMidY - upperMidY + baseHalfH * 2);

  // Soft warm pink tongue nestled inside lower aperture
  if (open > 0.14) {
    const tongueW = hw * (0.68 - pucker * 0.12);
    const tongueH = Math.max(1.2, (lowerMidY - upperMidY) * 0.52);
    const tongueY = lowerMidY - tongueH * 0.12;
    const tGrad = ctx.createRadialGradient(0, tongueY - tongueH * 0.2, tongueH * 0.1, 0, tongueY, tongueW);
    tGrad.addColorStop(0, '#ffadb7');
    tGrad.addColorStop(0.65, rig.tongueColor);
    tGrad.addColorStop(1, '#c45b68');
    ctx.fillStyle = tGrad;
    ctx.beginPath();
    ctx.ellipse(0, tongueY, tongueW, tongueH, 0, Math.PI, Math.PI * 2);
    ctx.ellipse(0, tongueY, tongueW, tongueH * 0.55, 0, 0, Math.PI);
    ctx.fill();
  }

  // Subtle clean upper teeth arc (for human characters on open/wide/flat/happy sounds)
  if (rig.mouthStyle === 'human' && open > 0.16 && pucker < 0.62) {
    const teethVis = clamp((open - 0.14) * 2.2, 0, 1) * (1 - pucker * 0.85) * (0.72 + Math.max(0, smile) * 0.35);
    const teethH = Math.min((lowerMidY - upperMidY) * 0.30, baseHalfH * 0.42) * teethVis;
    if (teethH > 0.6) {
      ctx.fillStyle = 'rgba(255, 252, 250, 0.94)';
      ctx.beginPath();
      ctx.moveTo(-hw * 0.78, upperMidY - 1);
      ctx.lineTo(hw * 0.78, upperMidY - 1);
      ctx.quadraticCurveTo(0, upperMidY + teethH * 1.45, -hw * 0.78, upperMidY - 1);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore(); // end clip

  // Soft outer lower-lip tint & subtle highlight (human characters)
  if (rig.mouthStyle === 'human') {
    ctx.strokeStyle = rig.upperLipColor;
    ctx.globalAlpha = activeAlpha * 0.45;
    ctx.lineWidth = Math.max(1.2, unitScale * 0.005);
    ctx.beginPath();
    ctx.moveTo(-hw * 0.72, lowerMidY + 0.6);
    ctx.quadraticCurveTo(0, lowerMidY + baseHalfH * 0.34, hw * 0.72, lowerMidY + 0.6);
    ctx.stroke();
  }

  // Crisp art-matched mouth outline
  ctx.globalAlpha = activeAlpha * 0.95;
  ctx.strokeStyle = rig.lipLineColor;
  ctx.lineWidth = Math.max(1.15, unitScale * (rig.mouthStyle === 'human' ? 0.0038 : 0.0048));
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
  emotion = 'calm',
  emotionIntensity = 0.65,
  mouthLevel,
  mouthLevelSource,
  visemeSource,
  inputLevelSource,
  onError,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);

  const propsRef = useRef({
    phase,
    speaking,
    deskMode,
    emotion,
    emotionIntensity,
    mouthLevel,
    mouthLevelSource,
    visemeSource,
    inputLevelSource,
    edition,
    faceRig,
    size,
  });
  propsRef.current = {
    phase,
    speaking,
    deskMode,
    emotion,
    emotionIntensity,
    mouthLevel,
    mouthLevelSource,
    visemeSource,
    inputLevelSource,
    edition,
    faceRig,
    size,
  };

  useEffect(() => {
    let alive = true;
    setReady(false);

    const neutralImg = new Image();
    const blinkImg = new Image();
    neutralImg.decoding = 'async';
    blinkImg.decoding = 'async';

    let neutralLoaded = false;
    let blinkLoaded = false;
    let sampledSkin: SampledSkin = faceRig.mouthStyle === 'human'
      ? { r: 251, g: 224, b: 211 }
      : { r: 252, g: 247, b: 238 };

    neutralImg.onload = () => {
      if (!alive) return;
      neutralLoaded = true;
      sampledSkin = sampleSkinAroundMouth(neutralImg, faceRig);
      setReady(true);
    };
    neutralImg.onerror = () => {
      if (alive) onError?.();
    };
    blinkImg.onload = () => {
      if (alive) blinkLoaded = true;
    };

    neutralImg.src = edition.faceSrcs.neutral;
    blinkImg.src = edition.faceSrcs.blink;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const synthetic = createSyntheticLevelSource();
    const t0 = performance.now();
    const seedA = Math.random() * Math.PI * 2;
    const seedB = Math.random() * Math.PI * 2;
    const seedC = Math.random() * Math.PI * 2;

    // Continuous spring-smoothed live facial parameters
    const curMouth: MouthParams & { pucker: number } = { openness: 0, width: 1, pucker: 0 };
    let levelOpenness = 0;

    let curSmile = 0.22;
    let curBrowL = 0.1;
    let curBrowR = 0.1;
    let curFurrow = 0;
    let curSquint = 0.14;
    let curBlush = 0.12;
    let curSparkle = 0.14;
    let curTiltBias = 0;

    // Organic blink state machine (fast close ~65ms, brief hold ~30ms, smooth open ~115ms)
    let blinkWeight = 0;
    let blinkPhase: 'open' | 'closing' | 'hold' | 'opening' = 'open';
    let blinkTimer = 0;
    let nextBlinkAt = t0 + 1800 + Math.random() * 2600;
    let doubleBlinkPending = false;

    // Organic eye micro-saccade state
    let gazeTargetX = 0;
    let gazeTargetY = 0;
    let curGazeX = 0;
    let curGazeY = 0;
    let nextGazeAt = t0 + 1600 + Math.random() * 2200;

    // Reactive micro-nod (when user speaks or AI hits emphasis)
    let nodImpulse = 0;
    let nodVelocity = 0;
    let lastNodAt = 0;
    let prevOpen = 0;

    // Grid resolution (14x14 = 392 triangles: ultra-smooth face curvature, <0.45ms per frame)
    const GRID = 14;
    const cols = GRID + 1;
    const meshX = new Float32Array(cols * cols);
    const meshY = new Float32Array(cols * cols);

    let raf = 0;
    let lastTs = 0;

    const renderFrame = (ts: number) => {
      if (!alive) return;
      const dt = lastTs ? clamp(ts - lastTs, 1, 80) : 16;
      lastTs = ts;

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
      const ramp = Math.min(1, t / 0.8);

      // 1. Real-time Mouth Parameters from visemeSource -> mouthLevelSource -> synthetic fallback
      let targetMouth: MouthParams = { openness: 0, width: 1 };
      let targetPucker = 0;

      if (p.speaking) {
        const vs = p.visemeSource?.() ?? null;
        if (vs) {
          targetMouth = visemeMouthParams(vs);
          targetPucker = vs.viseme === 'round' ? clamp(vs.openness * 1.15, 0.35, 1) : 0;
        } else {
          const rawLvl = p.mouthLevelSource
            ? p.mouthLevelSource()
            : p.mouthLevel !== undefined
              ? p.mouthLevel
              : NaN;
          const level = Number.isNaN(rawLvl) ? synthetic(ts) : rawLvl;
          levelOpenness = smoothOpenness(levelOpenness, levelToOpenness(level), dt);
          targetMouth = levelMouthParams(levelOpenness);
          // Subtle organic vowel width modulation when only volume level is available
          const vowelMod = Math.sin(t * 7.8 + seedA) * 0.14 * levelOpenness;
          targetMouth.width = clamp(targetMouth.width + vowelMod, 0.72, 1.24);
          targetPucker = vowelMod < -0.05 ? clamp(-vowelMod * 4.5, 0, 0.65) : 0;
        }
      } else {
        levelOpenness = 0;
      }

      // Snappy open (26ms) to catch every consonant/syllable, gentle close (52ms) for natural flow
      curMouth.openness = expLerp(
        curMouth.openness,
        targetMouth.openness,
        dt,
        targetMouth.openness > curMouth.openness ? 26 : 52,
      );
      if (targetMouth.openness === 0 && curMouth.openness < 0.01) curMouth.openness = 0;
      curMouth.width = expLerp(curMouth.width, targetMouth.width, dt, 42);
      curMouth.pucker = expLerp(curMouth.pucker, targetPucker, dt, 45);

      // 2. Real-time Emotion & Micro-Expression Interpolation
      const emoTargets = resolveEmotionTargets(p.emotion, p.emotionIntensity ?? 0.65, p.phase);
      // Speaking syllabic micro-brow lift (people subtly raise brows on stressed syllables!)
      const speechAccent = p.speaking ? clamp((curMouth.openness - 0.35) * 0.7, 0, 0.42) : 0;

      curSmile = expLerp(curSmile, emoTargets.smile, dt, 260);
      curBrowL = expLerp(curBrowL, clamp(emoTargets.browLiftL + speechAccent, -0.5, 1.15), dt, 220);
      curBrowR = expLerp(curBrowR, clamp(emoTargets.browLiftR + speechAccent, -0.5, 1.15), dt, 220);
      curFurrow = expLerp(curFurrow, emoTargets.browFurrow, dt, 260);
      curSquint = expLerp(curSquint, emoTargets.cheekSquint, dt, 260);
      curBlush = expLerp(curBlush, emoTargets.blush, dt, 340);
      curSparkle = expLerp(curSparkle, emoTargets.sparkle, dt, 300);
      curTiltBias = expLerp(curTiltBias, emoTargets.tiltBias, dt, 520);

      // 3. Natural Organic Blinking (fast close, brief hold, smooth open + occasional double-blink)
      if (blinkPhase === 'open') {
        blinkWeight = 0;
        if (ts >= nextBlinkAt) {
          blinkPhase = 'closing';
          blinkTimer = 0;
          doubleBlinkPending = !doubleBlinkPending && Math.random() < 0.14;
        }
      } else if (blinkPhase === 'closing') {
        blinkTimer += dt;
        blinkWeight = smoothstep(0, 68, blinkTimer);
        if (blinkTimer >= 68) {
          blinkPhase = 'hold';
          blinkTimer = 0;
        }
      } else if (blinkPhase === 'hold') {
        blinkTimer += dt;
        blinkWeight = 1;
        if (blinkTimer >= 34) {
          blinkPhase = 'opening';
          blinkTimer = 0;
        }
      } else {
        blinkTimer += dt;
        blinkWeight = 1 - smoothstep(0, 118, blinkTimer);
        if (blinkTimer >= 118) {
          blinkPhase = 'open';
          blinkWeight = 0;
          nextBlinkAt = doubleBlinkPending
            ? ts + 145
            : ts + (p.speaking ? 3100 + Math.random() * 3400 : 2800 + Math.random() * 4000);
        }
      }

      // 4. Living Eye Gaze Micro-Saccades (always warm & engaged, never dead-staring)
      if (ts >= nextGazeAt) {
        if (p.speaking || p.phase === 'listening') {
          // Stay focused on the user with tiny natural micro-glances
          gazeTargetX = (Math.random() - 0.5) * 0.55;
          gazeTargetY = (Math.random() - 0.5) * 0.35;
          nextGazeAt = ts + 1400 + Math.random() * 2400;
        } else if (p.phase === 'thinking') {
          gazeTargetX = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.45);
          gazeTargetY = -0.55 - Math.random() * 0.35;
          nextGazeAt = ts + 1200 + Math.random() * 1800;
        } else {
          const returnCenter = Math.random() < 0.55;
          gazeTargetX = returnCenter ? 0 : (Math.random() - 0.5) * 1.1;
          gazeTargetY = returnCenter ? 0 : (Math.random() - 0.5) * 0.65;
          nextGazeAt = ts + 1800 + Math.random() * 3200;
        }
      }
      curGazeX = expLerp(curGazeX, gazeTargetX, dt, 180);
      curGazeY = expLerp(curGazeY, gazeTargetY, dt, 180);

      // 5. Reactive Micro-Nods (on user voice while listening OR speech emphasis while speaking)
      const userInputLvl = p.inputLevelSource?.() ?? 0;
      if (!reducedMotion && !p.deskMode) {
        if (p.phase === 'listening' && userInputLvl > 0.14 && ts - lastNodAt > 1450) {
          nodVelocity += 1.9;
          lastNodAt = ts;
        } else if (p.speaking && curMouth.openness - prevOpen > 0.24 && ts - lastNodAt > 620) {
          nodVelocity += 1.45 * emoTargets.energy;
          lastNodAt = ts;
        }
      }
      prevOpen = curMouth.openness;
      // Critically damped spring for natural head nod
      const dtSec = dt / 1000;
      const springForce = -42 * nodImpulse - 11.5 * nodVelocity;
      nodVelocity += springForce * dtSec;
      nodImpulse += nodVelocity * dtSec;

      // 6. Living Organic Sway & Breathing (Pip-style slow human idle motion!)
      const motionAmp = reducedMotion || p.deskMode ? 0 : ramp;
      const liveliness = emoTargets.energy;

      // Asymmetric organic breath (~3.6s cycle)
      const breathPhase = t * 1.72 + seedC;
      const breath = (Math.sin(breathPhase) * 0.72 + Math.sin(breathPhase * 2 - 0.5) * 0.22) * motionAmp;

      // Multi-harmonic slow human head sway (never feels like a robotic pendulum)
      const swayWave =
        Math.sin(t * 0.58 + seedA) * 1.85 +
        Math.sin(t * 0.29 + seedB) * 1.05 +
        Math.sin(t * 1.12 + seedC) * 0.35;
      const speakSwayScale = p.speaking ? 0.82 : 1.0;
      const rollDeg = (swayWave * speakSwayScale * liveliness + curTiltBias * 0.85) * motionAmp;
      const headRollRad = (rollDeg * Math.PI) / 180;

      // Subtle 2.5D yaw (left-right face turn) & pitch (up-down nod)
      const yaw = (
        Math.sin(t * 0.44 + seedB) * 0.62 +
        Math.sin(t * 0.19 + seedA) * 0.38 +
        curGazeX * 0.22
      ) * liveliness * motionAmp;

      const pitch = (
        Math.sin(t * 0.51 + seedC) * 0.36 +
        Math.sin(t * 0.23 + seedA) * 0.24 +
        nodImpulse * 0.75 +
        (p.speaking ? -curMouth.openness * 0.22 : 0) +
        (curSmile > 0.55 ? -0.14 : 0)
      ) * motionAmp;

      const headTx = (Math.sin(t * 0.38 + seedA) * 0.0065 + yaw * 0.0035) * motionAmp;
      const headTy = (
        Math.sin(t * 0.64 + seedB) * 0.0055 -
        breath * 0.003 +
        nodImpulse * 0.0085 -
        Math.max(0, curSmile - 0.35) * 0.006
      ) * motionAmp;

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
        cheekSquint: curSquint,
        smile: curSmile,
        mouthOpen: curMouth.openness,
        mouthWidth: curMouth.width,
        mouthPucker: curMouth.pucker,
      };

      // 7. Compute Framing Transform (matches edition.frameScale & edition.frameOriginY)
      const fScale = p.edition.frameScale ?? 1.5;
      const originYPct = parseFloat(p.edition.frameOriginY ?? '6%') || 6;
      const originY = (originYPct / 100) * targetH;
      const originX = 0.5 * targetW;

      const toCanvasX = (nx: number) => originX + (nx * targetW - originX) * fScale;
      const toCanvasY = (ny: number) => originY + (ny * targetH - originY) * fScale;

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      // Evaluate deformed mesh vertices once per frame
      for (let row = 0; row <= GRID; row++) {
        const v = row / GRID;
        for (let col = 0; col <= GRID; col++) {
          const u = col / GRID;
          const [du, dv] = deformNormalizedPoint(u, v, rig, deformState);
          const idx = row * cols + col;
          meshX[idx] = toCanvasX(du);
          meshY[idx] = toCanvasY(dv);
        }
      }

      const imgW = neutralImg.naturalWidth || 512;
      const imgH = neutralImg.naturalHeight || 512;

      // Helper to draw a textured deformed mesh (used for neutral base + tightly-clipped blink overlay)
      const renderMesh = (img: HTMLImageElement, minRow = 0, maxRow = GRID, minCol = 0, maxCol = GRID) => {
        const iw = img.naturalWidth || imgW;
        const ih = img.naturalHeight || imgH;
        for (let row = minRow; row < maxRow; row++) {
          const sy0 = (row / GRID) * ih;
          const sy1 = ((row + 1) / GRID) * ih;
          for (let col = minCol; col < maxCol; col++) {
            const sx0 = (col / GRID) * iw;
            const sx1 = ((col + 1) / GRID) * iw;
            const i00 = row * cols + col;
            const i10 = i00 + 1;
            const i01 = i00 + cols;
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

      // Pass A: Full live deformed portrait base
      renderMesh(neutralImg);

      // Pass B: Eyelid Blink Overlay (rendered ONLY inside tightly-deformed eye ellipses so zero full-face flicker!)
      if (blinkLoaded && blinkWeight > 0.01) {
        const [leU, leV] = deformNormalizedPoint(rig.leftEye.cx, rig.leftEye.cy, rig, deformState);
        const [reU, reV] = deformNormalizedPoint(rig.rightEye.cx, rig.rightEye.cy, rig, deformState);
        const leX = toCanvasX(leU);
        const leY = toCanvasY(leV);
        const reX = toCanvasX(reU);
        const reY = toCanvasY(reV);
        const unitScale = targetW * fScale;

        ctx.save();
        ctx.globalAlpha = clamp(blinkWeight, 0, 1);
        ctx.beginPath();
        ctx.ellipse(leX, leY, rig.leftEye.rx * unitScale * 1.18, rig.leftEye.ry * unitScale * 1.18, headRollRad, 0, Math.PI * 2);
        ctx.ellipse(reX, reY, rig.rightEye.rx * unitScale * 1.18, rig.rightEye.ry * unitScale * 1.18, headRollRad, 0, Math.PI * 2);
        ctx.clip();

        // Only draw triangles overlapping the eye rows for extra speed
        const eyeTopRow = Math.max(0, Math.floor((Math.min(rig.leftEye.cy, rig.rightEye.cy) - 0.1) * GRID));
        const eyeBotRow = Math.min(GRID, Math.ceil((Math.max(rig.leftEye.cy, rig.rightEye.cy) + 0.1) * GRID));
        const eyeLeftCol = Math.max(0, Math.floor((rig.leftEye.cx - 0.12) * GRID));
        const eyeRightCol = Math.min(GRID, Math.ceil((rig.rightEye.cx + 0.12) * GRID));
        renderMesh(blinkImg, eyeTopRow, eyeBotRow, eyeLeftCol, eyeRightCol);
        ctx.restore();
      }

      const unitScale = targetW * fScale;

      // Pass C: Subtle Warm Happy Cheek Blush & Eye Sparkle Micro-Expressions
      if (curBlush > 0.08) {
        const [lcU, lcV] = deformNormalizedPoint(rig.leftCheek.cx, rig.leftCheek.cy, rig, deformState);
        const [rcU, rcV] = deformNormalizedPoint(rig.rightCheek.cx, rig.rightCheek.cy, rig, deformState);
        const drawBlush = (cx: number, cy: number, r: number) => {
          const g = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
          g.addColorStop(0, rig.blushColor);
          g.addColorStop(1, 'rgba(255, 130, 145, 0)');
          ctx.save();
          ctx.globalAlpha = clamp((curBlush - 0.08) * 0.9, 0, 0.78);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(cx, cy, r * 1.18, r * 0.85, headRollRad, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        drawBlush(toCanvasX(lcU), toCanvasY(lcV), rig.leftCheek.r * unitScale);
        drawBlush(toCanvasX(rcU), toCanvasY(rcV), rig.rightCheek.r * unitScale);
      }

      // Warm eye sparkle glint when happy / excited (hidden during blink)
      if (curSparkle > 0.25 && blinkWeight < 0.35) {
        const sparkleAlpha = clamp((curSparkle - 0.25) * 0.85, 0, 0.7) * (1 - blinkWeight * 2.5) * (0.85 + 0.15 * Math.sin(t * 4.5));
        if (sparkleAlpha > 0.02) {
          const drawEyeSparkle = (eye: { cx: number; cy: number; rx: number; ry: number }) => {
            const [eu, ev] = deformNormalizedPoint(eye.cx - eye.rx * 0.22, eye.cy - eye.ry * 0.22, rig, deformState);
            const sx = toCanvasX(eu);
            const sy = toCanvasY(ev);
            const sr = Math.max(1.2, eye.rx * unitScale * 0.2);
            ctx.save();
            ctx.globalAlpha = sparkleAlpha;
            const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
            sg.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
            sg.addColorStop(0.55, 'rgba(255, 250, 235, 0.45)');
            sg.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(sx, sy, sr, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          };
          drawEyeSparkle(rig.leftEye);
          drawEyeSparkle(rig.rightEye);
        }
      }

      // Pass D: 100% Real-Time Procedurally Generated Articulated Mouth
      const [mU, mV] = deformNormalizedPoint(rig.mouth.cx, rig.mouth.cy, rig, deformState);
      const minPatchYCanvas = rig.patchMinY !== undefined
        ? toCanvasY(deformNormalizedPoint(rig.mouth.cx, rig.patchMinY, rig, deformState)[1])
        : null;

      drawProceduralMouth(
        ctx,
        rig,
        sampledSkin,
        toCanvasX(mU),
        toCanvasY(mV),
        unitScale,
        headRollRad,
        curMouth.openness,
        curMouth.width,
        curMouth.pucker,
        curSmile,
        minPatchYCanvas,
      );

      raf = window.requestAnimationFrame(renderFrame);
    };

    raf = window.requestAnimationFrame(renderFrame);
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
    };
  }, [edition.id, edition.faceSrcs.neutral, edition.faceSrcs.blink]);

  return (
    <span className="relative block h-full w-full">
      {/* Instant placeholder before canvas textures decode */}
      {!ready && (
        <img
          src={edition.faceSrcs.neutral}
          alt={edition.name}
          draggable={false}
          onError={onError}
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            transform: `scale(${edition.frameScale ?? 1.5})`,
            transformOrigin: `50% ${edition.frameOriginY ?? '6%'}`,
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
