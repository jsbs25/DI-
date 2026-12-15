import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * PaperFlip (2026-12-14 New-Book Spine-Fulcrum WebGL 3D Conical Page-Curl Engine):
 * - True bound spine fulcrum ("支点"): conical curl radius tapers cleanly toward the spine pivot
 * - Anti-aliased analytical sheet silhouettes + physical cut-paper edge thickness rim
 * - Spine gutter depth + subtle book-block fore-edge stack shading + micro-fiber paper grain
 * - Soft Gaussian mirrored backface ink bleed-through + multi-bounce dynamic cast shadows
 * - Physics-calibrated spring-leaf ease & velocity-preserving interactive drag release
 * - Automatic multi-strip 3D fallback when WebGL is unavailable
 */

export interface PaperFlipState {
  id: number;
  dir: 'next' | 'prev';
  rtl: boolean;
  spread: boolean;
  paper: string;
  paperBack: string;
  /** Pre-captured crisp retina canvas of the outgoing stage (used directly as WebGL uFrontTex) */
  snapshotCanvas?: HTMLCanvasElement | null;
  /** Optional normalized Y (0=top .. 1=bottom) where the user started/dragged the curl */
  cornerRelY?: number;
  /** Dynamic diagonal curl-axis angle derived from the user's pointer vector (radians). */
  dragAngle?: number;
  /** Safe cloned DOM element fallback when WebGL is unavailable */
  snapshotNode?: HTMLElement | null;
  snapshotMaxWidth?: number;
  snapshotPadX?: number;
  snapshotPadY?: number;
  /** Raster data URLs for PDF original pages: [single] or [leftPage, rightPage] */
  snapshotImages?: (string | undefined)[];
  /** Optional ReactNode fallback */
  snapshot?: React.ReactNode | null;
  /** Interactive drag mode: controlled externally by progressRef until released */
  interactive?: boolean;
  /** 'curl' = conical WebGL curl; 'cover' = Cover Reveal slide (outgoing sheet slides away). */
  mode?: 'curl' | 'cover';
}

export interface ReaderChromeSnapshot {
  title: string;
  caption: string;
  progress: number;
  dark: boolean;
  direction?: 'ltr' | 'rtl';
}

export const PAPER_FLIP_MS = 560;
const FALLBACK_STRIP_COUNT = 18;

interface FlipMetrics {
  progress: number;
  cornerRelY: number;
  dragAngle: number;
  mode: 'idle' | 'dragging' | 'settling';
  targetProgress: number;
  releaseVelocity?: number; // progress units per second
  onSettled?: (completed: boolean) => void;
}

export function usePaperFlip() {
  const [flip, setFlip] = useState<PaperFlipState | null>(null);
  const metricsRef = useRef<FlipMetrics>({
    progress: 0,
    cornerRelY: 0.84,
    dragAngle: 0,
    mode: 'idle',
    targetProgress: 1,
    releaseVelocity: 0,
  });

  const trigger = useCallback((f: Omit<PaperFlipState, 'id' | 'interactive'>) => {
    metricsRef.current = {
      progress: 0,
      cornerRelY: typeof f.cornerRelY === 'number' ? f.cornerRelY : 0.84,
      dragAngle: typeof f.dragAngle === 'number' ? f.dragAngle : 0,
      mode: 'settling',
      targetProgress: 1,
      releaseVelocity: 0,
    };
    setFlip({ ...f, id: Date.now() + Math.random(), interactive: false });
  }, []);

  const beginInteractive = useCallback(
    (f: Omit<PaperFlipState, 'id' | 'interactive'>, initialProgress = 0.02, cornerRelY = 0.84) => {
      metricsRef.current = {
        progress: Math.min(0.98, Math.max(0.01, initialProgress)),
        cornerRelY: Math.min(0.92, Math.max(0.08, cornerRelY)),
        dragAngle: typeof f.dragAngle === 'number' ? f.dragAngle : 0,
        mode: 'dragging',
        targetProgress: 1,
        releaseVelocity: 0,
      };
      setFlip({ ...f, cornerRelY, id: Date.now() + Math.random(), interactive: true });
    },
    [],
  );

  const updateInteractive = useCallback((progress: number, cornerRelY?: number, dragAngle?: number) => {
    if (metricsRef.current.mode !== 'dragging') return;
    metricsRef.current.progress = Math.min(0.99, Math.max(0.01, progress));
    if (typeof cornerRelY === 'number') {
      metricsRef.current.cornerRelY = Math.min(0.92, Math.max(0.08, cornerRelY));
    }
    if (typeof dragAngle === 'number') {
      metricsRef.current.dragAngle = Math.min(0.62, Math.max(-0.62, dragAngle));
    }
  }, []);

  const settleInteractive = useCallback(
    (complete: boolean, onSettled?: (completed: boolean) => void, releaseVelocityProgressPerSec = 0) => {
      metricsRef.current.mode = 'settling';
      metricsRef.current.targetProgress = complete ? 1 : 0;
      metricsRef.current.releaseVelocity = Math.max(0, releaseVelocityProgressPerSec);
      metricsRef.current.onSettled = onSettled;
    },
    [],
  );

  const done = useCallback(() => {
    metricsRef.current.mode = 'idle';
    setFlip(null);
  }, []);

  return {
    flip,
    metricsRef,
    trigger,
    beginInteractive,
    updateInteractive,
    settleInteractive,
    done,
  };
}

/**
 * Asymmetric new-book leaf timing: brisk corner peel off the stack,
 * buoyant arc around the spine fulcrum, and cushioned aerodynamic settle.
 */
function bookLeafEase(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  const fastLift = 1 - Math.pow(1 - x, 2.65);
  const springArc = x < 0.44 ? 2.45 * x * x : 1 - Math.pow(-2 * x + 2, 3.1) / 2;
  return 0.32 * fastLift + 0.68 * springArc;
}

/**
 * Parse a hex color string ('#FAF6EE', '#fff', etc.) into normalized WebGL RGB floats [0..1].
 */
function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = (hex || '#FAF6EE').trim();
  const m = clean.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const raw = m[1];
    const full =
      raw.length === 3
        ? raw
            .split('')
            .map((c) => c + c)
            .join('')
        : raw;
    return [
      Number.parseInt(full.slice(0, 2), 16) / 255,
      Number.parseInt(full.slice(2, 4), 16) / 255,
      Number.parseInt(full.slice(4, 6), 16) / 255,
    ];
  }
  const rgbMatch = clean.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (rgbMatch) {
    return [
      Number(rgbMatch[1]) / 255,
      Number(rgbMatch[2]) / 255,
      Number(rgbMatch[3]) / 255,
    ];
  }
  return [0.98, 0.96, 0.93];
}

/**
 * Splits a single DOM Text node into exact per-visual-line substrings & rects
 * (works across multi-column CSS, CJK, English hyphenation, and Arabic RTL).
 */
function splitTextNodeByVisualLines(
  _doc: Document,
  node: Text,
  range: Range,
): Array<{ text: string; rect: DOMRect }> {
  const text = node.textContent || '';
  if (!text) return [];
  range.selectNodeContents(node);
  const fullRects = range.getClientRects();
  if (fullRects.length === 0) return [];
  if (fullRects.length === 1) {
    return [{ text, rect: fullRects[0] }];
  }

  const lines: Array<{ text: string; rect: DOMRect }> = [];
  let start = 0;
  const len = text.length;
  let safety = 0;
  while (start < len && safety < 160) {
    safety += 1;
    range.setStart(node, start);
    range.setEnd(node, len);
    const remRects = range.getClientRects();
    if (remRects.length <= 1) {
      if (remRects.length === 1) {
        lines.push({ text: text.slice(start), rect: remRects[0] });
      }
      break;
    }

    let lo = start + 1;
    let hi = len;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      range.setStart(node, start);
      range.setEnd(node, mid);
      if (range.getClientRects().length > 1) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    const lineEnd = Math.max(start + 1, lo - 1);
    range.setStart(node, start);
    range.setEnd(node, lineEnd);
    const lineRect = range.getClientRects()[0] || remRects[0];
    if (lineRect) {
      lines.push({ text: text.slice(start, lineEnd), rect: lineRect });
    }
    start = lineEnd;
  }
  return lines;
}

/**
 * Fast retina-grade snapshot of a DOM reading stage (prose, PDF canvases, or same-origin iframe body)
 * onto an offscreen HTMLCanvasElement ready for WebGL texture upload.
 */
export function captureStageSnapshotCanvas(
  stageEl: HTMLElement | null | undefined,
  paperBg: string,
  options?: {
    canvases?: HTMLCanvasElement[];
    canvasFilter?: string;
    documentBody?: HTMLElement | null;
    documentOffset?: { left: number; top: number };
    /** Reader title/footer painted into the same bitmap as the page before it curls. */
    readerChrome?: ReaderChromeSnapshot;
  },
): HTMLCanvasElement | null {
  if (!stageEl || typeof document === 'undefined') return null;
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width < 20 || stageRect.height < 20) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 600 ? 1.5 : 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(stageRect.width * dpr));
  canvas.height = Math.max(2, Math.round(stageRect.height * dpr));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = paperBg || '#FAF6EE';
  ctx.fillRect(0, 0, stageRect.width, stageRect.height);

  const drawReaderChrome = () => {
    const snapshot = options?.readerChrome;
    if (!snapshot) return;
    const header = stageEl.querySelector<HTMLElement>('.one-reader-chrome__top');
    const titleNode = header?.querySelector<HTMLElement>('.one-reader-chrome__title');
    const subtitleNode = header?.querySelector<HTMLElement>('.one-reader-chrome__subtitle');
    const footer = stageEl.querySelector<HTMLElement>('.one-reader-chrome__footer');
    const captionNode = footer?.querySelector<HTMLElement>('.one-reader-chrome__caption');
    const progressTrack = footer?.querySelector<HTMLElement>('.one-reader-chrome__progress');
    const progressFill = footer?.querySelector<HTMLElement>('.one-reader-chrome__progress-fill');

    const paintText = (node: HTMLElement | null | undefined, fallback: string, parent: HTMLElement | null | undefined, direction: 'ltr' | 'rtl') => {
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const style = window.getComputedStyle(node);
      const parentStyle = parent ? window.getComputedStyle(parent) : null;
      const ownOpacity = Number.parseFloat(style.opacity || '1');
      const parentOpacity = Number.parseFloat(parentStyle?.opacity || '1');
      if (style.display === 'none' || style.visibility === 'hidden' || ownOpacity * parentOpacity < 0.02) return;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, ownOpacity * parentOpacity));
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color || (snapshot.dark ? '#E5E5EA' : '#1D1D1F');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if ('direction' in ctx) (ctx as CanvasRenderingContext2D).direction = direction;
      const text = (node.textContent || fallback).replace(/\s+/g, ' ').trim();
      if (text) {
        ctx.fillText(
          text,
          rect.left - stageRect.left + rect.width / 2,
          rect.top - stageRect.top + rect.height / 2,
          Math.max(1, rect.width),
        );
      }
      ctx.restore();
    };

    const direction = snapshot.direction || 'ltr';
    paintText(titleNode, snapshot.title, header, direction);
    paintText(subtitleNode, '', header, direction);
    paintText(captionNode, snapshot.caption, footer, direction);

    if (progressTrack) {
      const trackRect = progressTrack.getBoundingClientRect();
      const trackStyle = window.getComputedStyle(progressTrack);
      const x = trackRect.left - stageRect.left;
      const y = trackRect.top - stageRect.top;
      if (trackRect.width > 0 && trackRect.height > 0) {
        ctx.save();
        ctx.fillStyle = trackStyle.backgroundColor || (snapshot.dark ? 'rgba(255,255,255,.16)' : 'rgba(75,72,66,.12)');
        ctx.fillRect(x, y, trackRect.width, trackRect.height);
        if (progressFill) {
          const fillRect = progressFill.getBoundingClientRect();
          const fillStyle = window.getComputedStyle(progressFill);
          ctx.fillStyle = fillStyle.backgroundColor || (snapshot.dark ? 'rgba(229,229,234,.72)' : 'rgba(153,112,76,.78)');
          ctx.fillRect(fillRect.left - stageRect.left, fillRect.top - stageRect.top, fillRect.width, fillRect.height);
        } else {
          ctx.fillStyle = snapshot.dark ? 'rgba(229,229,234,.72)' : 'rgba(153,112,76,.78)';
          ctx.fillRect(x, y, trackRect.width * Math.max(0, Math.min(100, snapshot.progress)) / 100, trackRect.height);
        }
        ctx.restore();
      }
    }
  };

  // 1. Direct PDF page canvas composite (then add the shared chrome to the same texture).
  if (options?.canvases && options.canvases.length > 0) {
    let drewAny = false;
    for (const srcCanvas of options.canvases) {
      if (!srcCanvas || srcCanvas.width < 2 || srcCanvas.height < 2) continue;
      const r = srcCanvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      try {
        ctx.save();
        if (options.canvasFilter && 'filter' in ctx) {
          (ctx as CanvasRenderingContext2D).filter = options.canvasFilter;
        }
        ctx.shadowColor = 'rgba(0,0,0,0.09)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 2;
        ctx.drawImage(
          srcCanvas,
          r.left - stageRect.left,
          r.top - stageRect.top,
          r.width,
          r.height,
        );
        ctx.restore();
        drewAny = true;
      } catch {}
    }
    if (drewAny) {
      drawReaderChrome();
      return canvas;
    }
  }

  // 2. DOM prose / same-origin EPUB iframe body snapshot
  const rootEl = options?.documentBody || stageEl.querySelector('article') || stageEl;
  const doc = rootEl.ownerDocument || document;
  const win = doc.defaultView || window;
  const offsetX = options?.documentOffset ? options.documentOffset.left - stageRect.left : -stageRect.left;
  const offsetY = options?.documentOffset ? options.documentOffset.top - stageRect.top : -stageRect.top;

  // Draw highlight <mark> backgrounds first
  const marks = rootEl.querySelectorAll('mark');
  marks.forEach((markEl) => {
    const cs = win.getComputedStyle(markEl);
    if (!cs.backgroundColor || cs.backgroundColor === 'rgba(0, 0, 0, 0)') return;
    ctx.fillStyle = cs.backgroundColor;
    for (const mr of Array.from(markEl.getClientRects())) {
      ctx.fillRect(mr.left + offsetX, mr.top + offsetY, mr.width, mr.height);
    }
  });

  // Draw inline <img> or <canvas> figures
  const mediaEls = rootEl.querySelectorAll('img, canvas');
  mediaEls.forEach((media) => {
    const mr = media.getBoundingClientRect();
    if (mr.width < 2 || mr.height < 2) return;
    try {
      ctx.drawImage(media as CanvasImageSource, mr.left + offsetX, mr.top + offsetY, mr.width, mr.height);
    } catch {}
  });

  // Draw every visible text line with its real computed font, color, and RTL/LTR direction
  const walker = doc.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  ctx.textBaseline = 'top';

  let cur = walker.nextNode();
  while (cur) {
    const textNode = cur as Text;
    const rawText = textNode.textContent || '';
    if (rawText.trim()) {
      const parentEl = textNode.parentElement;
      if (parentEl) {
        const cs = win.getComputedStyle(parentEl);
        if (cs.visibility !== 'hidden' && cs.display !== 'none' && Number.parseFloat(cs.opacity || '1') > 0.02) {
          const isRtl = cs.direction === 'rtl' || /[\u0600-\u06FF\u0750-\u077F]/.test(rawText);
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          ctx.fillStyle = cs.color || '#211C16';
          if ('direction' in ctx) {
            (ctx as CanvasRenderingContext2D).direction = cs.direction === 'rtl' ? 'rtl' : 'ltr';
          }

          const visualLines = splitTextNodeByVisualLines(doc, textNode, range);
          for (const line of visualLines) {
            const xLeft = line.rect.left + offsetX;
            const xRight = line.rect.right + offsetX;
            const yTop = line.rect.top + offsetY;
            if (xRight < 0 || xLeft > stageRect.width || yTop > stageRect.height || yTop + line.rect.height < 0) {
              continue;
            }
            const cleanLine = line.text.replace(/\s+/g, ' ');
            if (!cleanLine.trim()) continue;
            if (isRtl) {
              ctx.textAlign = 'right';
              ctx.fillText(cleanLine, xRight, yTop);
            } else {
              ctx.textAlign = 'left';
              ctx.fillText(cleanLine, xLeft, yTop);
            }
          }
        }
      }
    }
    cur = walker.nextNode();
  }

  drawReaderChrome();
  return canvas;
}

// =============================================================================
// WEBGL 1.0 CONICAL SPINE-FULCRUM PAGE-CURL SHADER
// =============================================================================

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

varying vec2 vUv;

uniform sampler2D uFrontTex;
uniform vec2 uRes;
uniform float uProgress;
uniform float uSpread;
uniform float uHingeLeft;
uniform float uCornerY;
uniform float uDragAngle;
uniform vec3 uPaper;
uniform vec3 uPaperBack;
uniform float uIsDark;

const float PI = 3.14159265;

vec2 texFromQ(vec2 Q, float aspect) {
  float tx;
  if (uSpread > 0.5) {
    float dirSign = uHingeLeft > 0.5 ? 1.0 : -1.0;
    tx = 0.5 + (Q.x * dirSign) / aspect;
  } else {
    tx = uHingeLeft > 0.5 ? (Q.x / aspect) : (1.0 - Q.x / aspect);
  }
  return vec2(tx, Q.y);
}

// Signed distance inside sheet bounds [0..sheetW] x [0..1]
float sheetEdgeDist(vec2 Q, float sheetW) {
  // Rounded rectangle signed distance: positive inside, negative outside.
  // This keeps the lower/free corner anti-aliased instead of exposing a square flap.
  float cornerRadius = min(0.012, max(3.0 / max(1.0, uRes.y), 0.008 * min(sheetW, 1.0)));
  vec2 center = vec2(sheetW * 0.5, 0.5);
  vec2 halfSize = center - vec2(cornerRadius);
  vec2 local = abs(Q - center) - halfSize;
  float outsideDistance = length(max(local, vec2(0.0)));
  float insideDistance = min(max(local.x, local.y), 0.0);
  return cornerRadius - (outsideDistance + insideDistance);
}

// Fine cotton/linen paper micro-fiber grain on curled stock
float paperFiberGrain(vec2 uv) {
  vec2 cell = floor(uv * uRes * 0.65);
  float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  return (h - 0.5) * (uIsDark > 0.5 ? 0.008 : 0.015);
}

// Smooth optical mirrored ink show-through on freshly printed paper stock
vec3 sampleBackface(vec2 Q, float aspect) {
  vec2 buv = texFromQ(Q, aspect);
  float d = 0.0018;
  vec3 f0 = texture2D(uFrontTex, clamp(buv, 0.001, 0.999)).rgb;
  vec3 f1 = texture2D(uFrontTex, clamp(buv + vec2(d, d * 0.4), 0.001, 0.999)).rgb;
  vec3 f2 = texture2D(uFrontTex, clamp(buv - vec2(d, d * 0.4), 0.001, 0.999)).rgb;
  vec3 f3 = texture2D(uFrontTex, clamp(buv + vec2(-d * 0.4, d), 0.001, 0.999)).rgb;
  vec3 f4 = texture2D(uFrontTex, clamp(buv - vec2(-d * 0.4, d), 0.001, 0.999)).rgb;
  vec3 avgFront = (f0 * 2.4 + f1 + f2 + f3 + f4) / 6.4;
  // Dark paper uses a restrained 18% optical show-through; light/sepia retain the existing 12%.
  float bleedWeight = uIsDark > 0.5 ? 0.18 : 0.12;
  return mix(uPaperBack, avgFront, bleedWeight) + vec3(paperFiberGrain(buv));
}

// Crisp cut-paper edge bevel + micro-shadow rim so the turning sheet shows authentic cotton stock thickness
vec3 applyPaperEdgeRim(vec3 col, float dEdge, float px, float arc) {
  float rimBand = smoothstep(px * 2.4, 0.0, abs(dEdge)) * step(-px * 0.8, dEdge);
  float innerBevel = smoothstep(px * 4.2, px * 1.1, dEdge) * (1.0 - smoothstep(px * 1.1, 0.0, dEdge));
  vec3 rimTint = uIsDark > 0.5 ? vec3(0.026, 0.023, 0.020) : vec3(0.095, 0.084, 0.066);
  float bevelShade = uIsDark > 0.5 ? 0.04 : 0.055;
  return col * (1.0 - innerBevel * bevelShade * arc) + rimTint * rimBand * (0.50 + 0.50 * arc);
}

// Premultiplied alpha over blend: top over bottom
vec4 overPremul(vec4 topCol, vec4 botCol) {
  float a = topCol.a + botCol.a * (1.0 - topCol.a);
  if (a < 0.0001) return vec4(0.0);
  vec3 rgb = (topCol.rgb * topCol.a + botCol.rgb * botCol.a * (1.0 - topCol.a)) / a;
  return vec4(rgb, a);
}

void main() {
  float aspect = max(0.3, uRes.x / max(1.0, uRes.y));
  float sheetW = uSpread > 0.5 ? 0.5 * aspect : aspect;
  float dirSign = uHingeLeft > 0.5 ? 1.0 : -1.0;
  float px = 1.65 / max(1.0, uRes.y);

  // Sheet-aligned space: active sheet is [0 .. sheetW], opposite spread half is [-sheetW .. 0]
  vec2 q;
  if (uSpread > 0.5) {
    q = vec2((vUv.x - 0.5) * dirSign * aspect, vUv.y);
  } else {
    float sx = uHingeLeft > 0.5 ? vUv.x : (1.0 - vUv.x);
    q = vec2(sx * aspect, vUv.y);
  }

  float p = clamp(uProgress, 0.0, 1.0);
  // In spread mode, complete the sweep onto the spine by p=0.90 so the flipped sheet lands flat before handoff
  float arcP = uSpread > 0.5 ? clamp(p / 0.90, 0.0, 1.0) : p;
  float arc = sin(arcP * PI);

  // Spine Fulcrum ("支点"): diagonal tilt anchored by opposite spine hinge, swinging upright at spine
  float glCornerY = 1.0 - clamp(uCornerY, 0.08, 0.92);
  float cornerBias = clamp((0.5 - glCornerY) * 2.0, -0.84, 0.84);
  float tiltStart = clamp(cornerBias * 0.54, -0.46, 0.46);
  float pivotCurve = pow(clamp(1.0 - arcP * 1.08, 0.0, 1.0), 1.35);
  float pointerTilt = clamp(uDragAngle, -0.62, 0.62);
  float tilt = (tiltStart * 0.52 + pointerTilt * 0.72) * pivotCurve;
  vec2 n = normalize(vec2(1.0, -tilt));

  float dMax = max(dot(vec2(sheetW, 0.0), n), dot(vec2(sheetW, 1.0), n));
  float dMin = min(dot(vec2(0.0, 0.0), n), dot(vec2(0.0, 1.0), n));
  float dStart = dMax + 0.010;
  float dEnd = uSpread > 0.5 ? -0.008 : (dMin - 0.055);

  float sweepP = uSpread > 0.5 ? smoothstep(0.0, 0.90, p) : smoothstep(0.0, 1.0, p);
  float dFold = mix(dStart, dEnd, sweepP);

  // Conical roll radius: tighter at the pinned spine fulcrum, loftier at the free turning corner
  float freePos = cornerBias >= 0.0 ? (1.0 - clamp(q.y, 0.0, 1.0)) : clamp(q.y, 0.0, 1.0);
  float coneScale = mix(1.0, mix(0.64, 1.24, freePos), min(1.0, abs(cornerBias) * 1.35));
  float baseR = clamp(sheetW * 0.148, 0.058, 0.175) * (0.14 + 0.86 * arc);
  float R = max(0.0022, baseR * coneScale);

  float s = dot(q, n) - dFold;
  float spreadSettleAlpha = uSpread > 0.5 ? (1.0 - smoothstep(0.89, 1.0, p)) : 1.0;

  // Dual-zone physical cast shadow: tight dark contact umbra near the roll tangent + wide soft ambient penumbra
  float dropShadow = 0.0;
  if (s > R) {
    float sd = s - R;
    if (uIsDark > 0.5) {
      dropShadow = (0.28 * exp(-sd / (R * 0.75)) + 0.17 * exp(-sd / (R * 2.6)) + 0.08 * exp(-sd / (R * 7.0))) * (0.32 + 0.68 * arc);
    } else {
      dropShadow = (0.34 * exp(-sd / (R * 0.62)) + 0.19 * exp(-sd / (R * 2.1)) + 0.08 * exp(-sd / (R * 5.8))) * (0.32 + 0.68 * arc);
    }
  } else if (s > 0.0) {
    dropShadow = (uIsDark > 0.5 ? 0.22 : 0.29) * arc;
  }
  vec3 shadowTint = uIsDark > 0.5 ? vec3(0.0) : vec3(0.048, 0.034, 0.018);
  vec4 revealShadow = vec4(shadowTint, clamp(dropShadow * spreadSettleAlpha, 0.0, uIsDark > 0.5 ? 0.42 : 0.54));

  // Subtle stacked fore-edge book-block depth lines on the newly revealed outer edge (single-page feel)
  if (s > R && q.x <= sheetW && q.x > sheetW - 0.011 && q.y >= 0.0 && q.y <= 1.0 && arc > 0.04) {
    float edgeT = clamp((sheetW - q.x) / 0.011, 0.0, 1.0);
    float stackRibs = 0.5 + 0.5 * sin((sheetW - q.x) * 980.0);
    float stackShade = (1.0 - edgeT) * (0.04 + 0.03 * stackRibs) * arc * spreadSettleAlpha;
    revealShadow = overPremul(vec4(vec3(0.16, 0.12, 0.08), stackShade), revealShadow);
  }

  vec4 outCol = vec4(0.0);

  if (s > R) {
    outCol = revealShadow;
  } else if (s >= 0.0) {
    // 3D conical rolled section [0 .. R]
    float ratio = clamp(s / R, 0.0, 1.0);
    float a1 = asin(ratio);
    float a2 = PI - a1;
    vec2 Q2 = q + (R * a2 - s) * n;
    vec2 Q1 = q + (R * a1 - s) * n;

    float d2 = sheetEdgeDist(Q2, sheetW);
    float d1 = sheetEdgeDist(Q1, sheetW);
    float cov2 = smoothstep(-px, px, d2);
    float cov1 = smoothstep(-px, px, d1);

    // Underlying layer: front curved under-fold over transparent destination shadow
    vec4 botLayer = revealShadow;
    if (cov1 > 0.001) {
      vec2 fuv = texFromQ(Q1, aspect);
      vec3 frontCol = texture2D(uFrontTex, clamp(fuv, 0.001, 0.999)).rgb;
      float liftShade = uIsDark > 0.5
        ? mix(0.88, 0.68, clamp(a1 / (PI * 0.5), 0.0, 1.0))
        : mix(0.96, 0.72, clamp(a1 / (PI * 0.5), 0.0, 1.0));
      vec3 lit1 = applyPaperEdgeRim(frontCol * liftShade, d1, px, arc);
      botLayer = overPremul(vec4(lit1, cov1 * spreadSettleAlpha), botLayer);
    }

    // Top layer: curved backface rolling over the crest
    if (cov2 > 0.001) {
      vec3 backCol = sampleBackface(Q2, aspect);
      float crestBroad = pow(clamp(sin(a2), 0.0, 1.0), 1.75);
      float crestSpec = pow(clamp(sin(a2 - 0.14), 0.0, 1.0), 5.5);
      float rimShade = smoothstep(PI, 1.78, a2);
      vec3 crestSheen = uIsDark > 0.5 ? vec3(0.022, 0.021, 0.019) : vec3(0.105, 0.098, 0.085);
      vec3 specTint = uIsDark > 0.5 ? vec3(0.018, 0.017, 0.016) : vec3(0.072, 0.068, 0.060);
      float diffuse = uIsDark > 0.5 ? mix(0.24, 0.31, rimShade) : mix(0.82, 1.02, rimShade);
      vec3 lit2 = backCol * diffuse + (crestSheen * crestBroad + specTint * crestSpec) * (0.45 + 0.55 * arc);
      lit2 = applyPaperEdgeRim(lit2, d2, px, arc);
      outCol = overPremul(vec4(lit2, cov2 * spreadSettleAlpha), botLayer);
    } else {
      outCol = botLayer;
    }
  } else {
    // Behind fold line (s < 0): flipped backface flap Q3 resting/sweeping over unpeeled page or opposite spread half
    vec2 Q3 = q + (PI * R - 2.0 * s) * n;
    float d3 = sheetEdgeDist(Q3, sheetW);
    float cov3 = smoothstep(-px, px, d3);

    vec4 baseUnder = vec4(0.0);
    float dUnpeeled = sheetEdgeDist(q, sheetW);
    if (dUnpeeled >= -px) {
      vec2 fuv = texFromQ(q, aspect);
      vec3 frontCol = texture2D(uFrontTex, clamp(fuv, 0.001, 0.999)).rgb;
      // Approaching crease AO + subtle spine hinge flexural bow shadow near q.x = 0
      float preShadow = 1.0 - 0.17 * exp(s / (R * 1.35)) * arc;
      float spineFlex = uSpread < 0.5 ? (1.0 - 0.06 * exp(-max(0.0, q.x) / 0.025) * (0.4 + 0.6 * arc)) : 1.0;
      float uCov = smoothstep(-px, px, dUnpeeled);
      baseUnder = vec4(frontCol * preShadow * spineFlex, uCov);
    } else if (uSpread > 0.5 && q.x < 0.0 && q.x >= -sheetW) {
      // Opposite static spread half before the turned sheet covers it
      vec3 oppCol = texture2D(uFrontTex, clamp(vUv, 0.001, 0.999)).rgb;
      float flapDist = min(abs(q.x), 0.28);
      float spineShad = 1.0 - 0.20 * exp(-flapDist / 0.09) * arc;
      float staticFade = 1.0 - smoothstep(0.86, 0.98, p);
      baseUnder = vec4(oppCol * spineShad, staticFade);
    }

    if (cov3 > 0.001) {
      vec3 backCol = sampleBackface(Q3, aspect);
      // Pocket crease depth right beside fold line + subtle satin paper bounce
      float crease = 1.0 - (uIsDark > 0.5 ? 0.10 : 0.16) * exp(s / (R * 1.12)) * arc;
      float bowSheen = 0.022 * exp(-abs(s) / (R * 4.5)) * arc * (uIsDark > 0.5 ? 0.16 : 1.0);
      float backfaceDiffuse = uIsDark > 0.5 ? 0.32 : 1.0;
      vec3 lit3 = applyPaperEdgeRim(backCol * crease * backfaceDiffuse + vec3(bowSheen), d3, px, arc);
      outCol = overPremul(vec4(lit3, cov3 * spreadSettleAlpha), baseUnder);
    } else {
      outCol = baseUnder;
    }
  }

  // Book-spine gutter depth & binding highlight in two-page spread mode
  if (uSpread > 0.5 && outCol.a > 0.05) {
    float spineDist = abs(vUv.x - 0.5) * aspect;
    float spineShadow = 1.0 - 0.085 * exp(-spineDist / 0.020);
    float spineRimGlow = 0.018 * exp(-pow((spineDist - 0.022) / 0.012, 2.0)) * (uIsDark > 0.5 ? 0.35 : 1.0);
    outCol.rgb = outCol.rgb * spineShadow + vec3(spineRimGlow);
  }

  // Output premultiplied alpha so browser WebGL compositing is artifact-free
  gl_FragColor = vec4(outCol.rgb * outCol.a, outCol.a);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

// =============================================================================
// FALLBACK MULTI-STRIP OVERLAY (when WebGL is unavailable)
// =============================================================================

interface Geometry {
  side: 'full' | 'left' | 'right';
  hingeLeft: boolean;
  innerShift: string;
}

function geometryFor(flip: PaperFlipState): Geometry {
  const { dir, rtl, spread } = flip;
  const next = dir === 'next';
  if (!spread) {
    return { side: 'full', hingeLeft: next !== rtl, innerShift: '0%' };
  }
  const sheetOnRight = next !== rtl;
  return {
    side: sheetOnRight ? 'right' : 'left',
    hingeLeft: sheetOnRight,
    innerShift: sheetOnRight ? '-50%' : '0%',
  };
}

const ClonedDomSlice: React.FC<{
  source: HTMLElement;
  maxWidth?: number;
  padX?: number;
  padY?: number;
}> = React.memo(({ source, maxWidth, padX = 20, padY = 16 }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const cloned = source.cloneNode(true) as HTMLElement;
    cloned.style.overflow = 'hidden';
    if (maxWidth) {
      cloned.style.maxWidth = `${maxWidth}px`;
      cloned.style.marginInline = 'auto';
    }
    host.replaceChildren(cloned);
  }, [maxWidth, source]);
  return (
    <div
      className="h-full w-full flex items-center justify-center overflow-hidden"
      style={{ paddingInline: padX, paddingTop: padY, paddingBottom: padY }}
    >
      <div ref={hostRef} className="h-full w-full flex items-center justify-center overflow-hidden" />
    </div>
  );
});

const CssStripFallback: React.FC<{
  flip: PaperFlipState;
  metricsRef?: React.MutableRefObject<FlipMetrics>;
  onDone: () => void;
}> = ({ flip, metricsRef, onDone }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const snapshotDataUrl = useMemo(() => {
    if (!flip.snapshotCanvas || flip.snapshotCanvas.width < 2 || flip.snapshotCanvas.height < 2) return null;
    try {
      return flip.snapshotCanvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }, [flip.id, flip.snapshotCanvas]);
  const paperRgb = hexToRgbNorm(flip.paper);
  const isDarkPaper = (paperRgb[0] + paperRgb[1] + paperRgb[2]) / 3 < 0.35;
  const backfaceInkOpacity = isDarkPaper ? 0.18 : 0.12;
  const geo = geometryFor(flip);

  useEffect(() => {
    let rafId = 0;
    const startTime = performance.now();
    const tick = (now: number) => {
      const m = metricsRef?.current;
      const p = !m || !flip.interactive
        ? Math.min(1, (now - startTime) / PAPER_FLIP_MS)
        : m.mode === 'dragging'
          ? m.progress
          : Math.min(1, m.progress + 0.08);
      const containerW = stageRef.current?.clientWidth || window.innerWidth || 800;
      const sheetW = geo.side === 'full' ? containerW : containerW * 0.5;
      const stripW = sheetW / FALLBACK_STRIP_COUNT;
      const sign = geo.hingeLeft ? -1 : 1;
      const eased = bookLeafEase(p);
      const baseDeg = eased * 180;
      let xAcc = 0;
      let zAcc = 0;
      for (let idx = 0; idx < FALLBACK_STRIP_COUNT; idx += 1) {
        const si = geo.hingeLeft ? idx : FALLBACK_STRIP_COUNT - 1 - idx;
        const el = stripRefs.current[si];
        if (!el) continue;
        const deg = Math.min(180, Math.max(0, baseDeg));
        const rad = (deg * Math.PI) / 180;
        const ox = geo.hingeLeft ? xAcc : sheetW - xAcc - stripW;
        const stripRatio = si / Math.max(1, FALLBACK_STRIP_COUNT - 1) - 0.5;
        const diagonal = stripRatio * (m?.dragAngle || 0) * 16;
        el.style.transform = `translate3d(${ox.toFixed(1)}px, 0, ${zAcc.toFixed(1)}px) rotateZ(${diagonal.toFixed(2)}deg) rotateY(${(sign * deg).toFixed(1)}deg)`;
        xAcc += Math.cos(rad) * stripW;
        zAcc += Math.sin(rad) * stripW;
      }
      if (!flip.interactive && p >= 1) {
        onDone();
        return;
      }
      if (flip.interactive && m?.mode === 'settling') {
        m.progress = m.targetProgress >= 0.5 ? Math.min(1, p) : Math.max(0, p - 0.16);
        if ((m.targetProgress >= 0.5 && m.progress >= 1) || (m.targetProgress < 0.5 && m.progress <= 0)) {
          const cb = m.onSettled;
          m.onSettled = undefined;
          cb?.(m.targetProgress >= 0.5);
          onDone();
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  const sheetWidthPct = geo.side === 'full' ? 100 : 50;
  const sheetLeftPct = geo.side === 'right' ? 50 : 0;

  return (
    <div
      ref={stageRef}
      aria-hidden
      className="absolute inset-0 overflow-hidden pointer-events-none select-none"
      style={{ perspective: '2000px', zIndex: 32 }}
    >
      <div
        className="absolute top-0 bottom-0"
        style={{ left: `${sheetLeftPct}%`, width: `${sheetWidthPct}%`, transformStyle: 'preserve-3d' }}
      >
        {Array.from({ length: FALLBACK_STRIP_COUNT }, (_, idx) => (
          <div
            key={idx}
            ref={(el) => {
              stripRefs.current[idx] = el;
            }}
            className="absolute top-0 bottom-0"
            style={{
              left: 0,
              width: `calc(${100 / FALLBACK_STRIP_COUNT}% + 1px)`,
              transformOrigin: geo.hingeLeft ? 'left center' : 'right center',
              transformStyle: 'preserve-3d',
            }}
          >
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ backfaceVisibility: 'hidden', backgroundColor: flip.paper }}
            >
              <div
                className="absolute top-0 bottom-0"
                style={{ left: `${-(idx * 100)}%`, width: `${FALLBACK_STRIP_COUNT * 100}%` }}
              >
                {snapshotDataUrl || flip.snapshotNode ? (
                  <div
                    style={{ width: geo.side === 'full' ? '100%' : '200%', transform: `translateX(${geo.innerShift})` }}
                    className="h-full"
                  >
                    {snapshotDataUrl ? (
                      <img
                        src={snapshotDataUrl}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                        className="block h-full w-full select-none"
                        style={{ objectFit: 'fill' }}
                      />
                    ) : flip.snapshotNode ? (
                      <ClonedDomSlice
                        source={flip.snapshotNode}
                        maxWidth={flip.snapshotMaxWidth}
                        padX={flip.snapshotPadX}
                        padY={flip.snapshotPadY}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)', backgroundColor: flip.paperBack }}
            >
              {snapshotDataUrl && (
                <div
                  className="absolute top-0 bottom-0"
                  style={{ left: `-${idx * 100}%`, width: `${FALLBACK_STRIP_COUNT * 100}%` }}
                >
                  <div
                    style={{ width: geo.side === 'full' ? '100%' : '200%', transform: `translateX(${geo.innerShift})` }}
                    className="h-full"
                  >
                    <img
                      src={snapshotDataUrl}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="block h-full w-full select-none"
                      style={{
                        objectFit: 'fill',
                        opacity: backfaceInkOpacity,
                        filter: 'grayscale(1) contrast(.82) brightness(.92)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};


// =============================================================================
// COVER REVEAL OVERLAY (Apple Books slide: outgoing sheet slides away,
// incoming page stays still underneath and is revealed)
// =============================================================================

export const COVER_REVEAL_MS = 320;

/** cubic-bezier(0.22, 1, 0.36, 1) — Apple damping curve. */
function coverRevealEase(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  // Solve bezier x(u)=x for u (Newton), then return y(u).
  let u = x;
  for (let i = 0; i < 5; i++) {
    const xu = 3 * (1 - u) * (1 - u) * u * 0.22 + 3 * (1 - u) * u * u * 0.36 + u * u * u;
    const dxu = 3 * (1 - u) * (1 - u) * 0.22 + 6 * (1 - u) * u * (0.36 - 0.22) + 3 * u * u * (1 - 0.36);
    if (Math.abs(dxu) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - (xu - x) / dxu));
  }
  return 3 * (1 - u) * u * u + u * u * u;
}

const CoverRevealOverlay: React.FC<{
  flip: PaperFlipState;
  metricsRef?: React.MutableRefObject<FlipMetrics>;
  onDone: () => void;
}> = ({ flip, metricsRef, onDone }) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Travel direction of the outgoing sheet: next slides toward the spine side
  // (left in LTR, right in RTL); prev slides back the opposite way.
  const sign = (flip.dir === 'next') !== flip.rtl ? -1 : 1;
  const paperRgb = hexToRgbNorm(flip.paper);
  const isDark = (paperRgb[0] + paperRgb[1] + paperRgb[2]) / 3 < 0.35;

  // Mount the outgoing page snapshot (header/footer already baked in) as the sheet.
  useEffect(() => {
    const host = contentRef.current;
    if (!host) return;
    host.innerHTML = '';
    if (flip.snapshotCanvas && flip.snapshotCanvas.width > 0) {
      const c = document.createElement('canvas');
      c.width = flip.snapshotCanvas.width;
      c.height = flip.snapshotCanvas.height;
      c.style.width = '100%';
      c.style.height = '100%';
      c.style.display = 'block';
      c.getContext('2d')?.drawImage(flip.snapshotCanvas, 0, 0);
      host.appendChild(c);
    } else if (flip.snapshotImages?.some(Boolean)) {
      const img = document.createElement('img');
      img.src = flip.snapshotImages.find(Boolean) as string;
      img.alt = '';
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'contain';
      host.appendChild(img);
    } else if (flip.snapshotNode) {
      host.appendChild(flip.snapshotNode.cloneNode(true));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      if (metricsRef?.current?.onSettled) {
        metricsRef.current.onSettled(metricsRef.current.targetProgress >= 0.5);
      }
      onDone();
      return;
    }
    let rafId = 0;
    let disposed = false;
    const startTime = performance.now();
    let lastFrac = 0;
    let settleStartFrac = 0;
    let settleStartTime = startTime;
    let settleDuration = COVER_REVEAL_MS;
    let prevMode: FlipMetrics['mode'] = metricsRef?.current?.mode || 'settling';

    const apply = (frac: number) => {
      lastFrac = frac;
      const el = sheetRef.current;
      if (el) el.style.transform = `translateX(${sign * frac * 100}%)`;
    };

    const tick = (now: number) => {
      if (disposed) return;
      const m = metricsRef?.current;
      if (!m || !flip.interactive) {
        const t = Math.min(1, (now - startTime) / COVER_REVEAL_MS);
        apply(coverRevealEase(t));
        if (t >= 1) { onDone(); return; }
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (m.mode === 'dragging') {
        prevMode = 'dragging';
        // Drag span in callers is ~0.64 of width for progress=1; map back so
        // the sheet tracks the finger 1:1.
        apply(Math.min(1, m.progress * 0.64));
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (m.mode === 'settling') {
        if (prevMode !== 'settling') {
          prevMode = 'settling';
          settleStartFrac = lastFrac;
          settleStartTime = now;
          const target = m.targetProgress >= 0.5 ? 1 : 0;
          const remain = Math.abs(target - settleStartFrac);
          settleDuration = Math.max(120, Math.min(COVER_REVEAL_MS, remain * COVER_REVEAL_MS * 1.4));
        }
        const target = m.targetProgress >= 0.5 ? 1 : 0;
        const t = Math.min(1, (now - settleStartTime) / settleDuration);
        apply(settleStartFrac + (target - settleStartFrac) * coverRevealEase(t));
        if (t >= 1) {
          const cb = m.onSettled;
          m.onSettled = undefined;
          cb?.(target >= 0.5);
          onDone();
          return;
        }
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => { disposed = true; cancelAnimationFrame(rafId); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none select-none" style={{ zIndex: 32 }}>
      <div
        ref={sheetRef}
        className="absolute inset-0 will-change-transform"
        style={{
          zIndex: 2,
          backgroundColor: flip.paper,
          // Only a whisper of paper-edge shadow on the reveal edge.
          boxShadow: sign < 0
            ? `6px 0 16px rgba(0,0,0,${isDark ? 0.35 : 0.06})`
            : `-6px 0 16px rgba(0,0,0,${isDark ? 0.35 : 0.06})`,
        }}
      >
        <div ref={contentRef} className="absolute inset-0 overflow-hidden" />
      </div>
    </div>
  );
};

// =============================================================================
// PRIMARY OVERLAY COMPONENT (WebGL Shader + Auto Canvas Synthesis)
// =============================================================================

const CurlPaperFlipOverlay: React.FC<{
  flip: PaperFlipState;
  metricsRef?: React.MutableRefObject<FlipMetrics>;
  onDone: () => void;
}> = ({ flip, metricsRef, onDone }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [webglUnsupported, setWebglUnsupported] = useState(false);
  const geo = geometryFor(flip);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      if (metricsRef?.current?.onSettled) {
        metricsRef.current.onSettled(metricsRef.current.targetProgress >= 0.5);
      }
      onDone();
      return;
    }

    const glCanvas = canvasRef.current;
    if (!glCanvas) return;

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setWebglUnsupported(true);
    };
    glCanvas.addEventListener('webglcontextlost', onContextLost, { once: true });

    const parent = glCanvas.parentElement;
    const width = Math.max(2, parent?.clientWidth || window.innerWidth || 800);
    const height = Math.max(2, parent?.clientHeight || window.innerHeight || 600);
    const mobileViewport = window.innerWidth < 600;
    const dpr = Math.min(window.devicePixelRatio || 1, mobileViewport ? 1.5 : 2);
    glCanvas.width = Math.round(width * dpr);
    glCanvas.height = Math.round(height * dpr);

    const gl = glCanvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: !mobileViewport,
      powerPreference: 'high-performance',
      depth: false,
      stencil: false,
    });
    if (!gl) {
      setWebglUnsupported(true);
      return;
    }

    const prog = createProgram(gl);
    if (!prog) {
      setWebglUnsupported(true);
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    let disposed = false;

    const uploadCanvasTexture = (src: HTMLCanvasElement) => {
      if (disposed) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    };

    if (flip.snapshotCanvas && flip.snapshotCanvas.width > 0 && flip.snapshotCanvas.height > 0) {
      uploadCanvasTexture(flip.snapshotCanvas);
    } else {
      const off = document.createElement('canvas');
      off.width = Math.max(2, Math.round(width * dpr));
      off.height = Math.max(2, Math.round(height * dpr));
      const octx = off.getContext('2d');
      if (octx) {
        octx.setTransform(dpr, 0, 0, dpr, 0, 0);
        octx.fillStyle = flip.paper || '#FAF6EE';
        octx.fillRect(0, 0, width, height);
        uploadCanvasTexture(off);

        const imgs = (flip.snapshotImages || []).filter(Boolean) as string[];
        if (imgs.length > 0) {
          Promise.all(
            imgs.map(
              (url) =>
                new Promise<HTMLImageElement | null>((resolve) => {
                  const im = new Image();
                  im.onload = () => resolve(im);
                  im.onerror = () => resolve(null);
                  im.src = url;
                }),
            ),
          ).then((loaded) => {
            if (disposed || !octx) return;
            const valid = loaded.filter(Boolean) as HTMLImageElement[];
            if (valid.length === 1) {
              const im = valid[0];
              const scale = Math.min((width - 24) / im.width, (height - 24) / im.height);
              const dw = im.width * scale;
              const dh = im.height * scale;
              octx.drawImage(im, (width - dw) / 2, (height - dh) / 2, dw, dh);
            } else if (valid.length >= 2) {
              const halfW = width * 0.5 - 16;
              valid.slice(0, 2).forEach((im, i) => {
                const scale = Math.min(halfW / im.width, (height - 24) / im.height);
                const dw = im.width * scale;
                const dh = im.height * scale;
                const slotCenter = i === 0 ? width * 0.25 : width * 0.75;
                octx.drawImage(im, slotCenter - dw / 2, (height - dh) / 2, dw, dh);
              });
            }
            uploadCanvasTexture(off);
          });
        }
      }
    }

    const uFrontTex = gl.getUniformLocation(prog, 'uFrontTex');
    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uProgress = gl.getUniformLocation(prog, 'uProgress');
    const uSpread = gl.getUniformLocation(prog, 'uSpread');
    const uHingeLeft = gl.getUniformLocation(prog, 'uHingeLeft');
    const uCornerY = gl.getUniformLocation(prog, 'uCornerY');
    const uDragAngle = gl.getUniformLocation(prog, 'uDragAngle');
    const uPaper = gl.getUniformLocation(prog, 'uPaper');
    const uPaperBack = gl.getUniformLocation(prog, 'uPaperBack');
    const uIsDark = gl.getUniformLocation(prog, 'uIsDark');

    const paperRgb = hexToRgbNorm(flip.paper);
    const backRgb = hexToRgbNorm(flip.paperBack);
    const isDarkVal = (paperRgb[0] + paperRgb[1] + paperRgb[2]) / 3 < 0.35 ? 1.0 : 0.0;

    gl.uniform1i(uFrontTex, 0);
    gl.uniform2f(uRes, width, height);
    gl.uniform1f(uSpread, flip.spread ? 1.0 : 0.0);
    gl.uniform1f(uHingeLeft, geo.hingeLeft ? 1.0 : 0.0);
    gl.uniform3f(uPaper, paperRgb[0], paperRgb[1], paperRgb[2]);
    gl.uniform3f(uPaperBack, backRgb[0], backRgb[1], backRgb[2]);
    gl.uniform1f(uIsDark, isDarkVal);

    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.clearColor(0, 0, 0, 0);

    const drawFrame = (p: number, cornerY: number, dragAngle = 0) => {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uProgress, Math.min(1, Math.max(0, p)));
      gl.uniform1f(uCornerY, Math.min(0.92, Math.max(0.08, cornerY)));
      gl.uniform1f(uDragAngle, Math.min(0.62, Math.max(-0.62, dragAngle)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    let rafId = 0;
    const startTime = performance.now();
    let lastProgress = metricsRef?.current ? metricsRef.current.progress : 0;
    let settleStartProgress = lastProgress;
    let settleStartTime = startTime;
    let settleDuration = PAPER_FLIP_MS * 0.72;
    let prevMode: FlipMetrics['mode'] = metricsRef?.current?.mode || 'settling';

    const tick = (now: number) => {
      if (disposed) return;
      const m = metricsRef?.current;
      const cornerY = m?.cornerRelY ?? flip.cornerRelY ?? 0.84;

      if (!m || !flip.interactive) {
        const t = Math.min(1, (now - startTime) / PAPER_FLIP_MS);
        drawFrame(bookLeafEase(t), cornerY);
        if (t >= 1) {
          onDone();
          return;
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (m.mode === 'dragging') {
        lastProgress = m.progress;
        prevMode = 'dragging';
        drawFrame(m.progress, cornerY, m.dragAngle);
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (m.mode === 'settling') {
        if (prevMode !== 'settling') {
          prevMode = 'settling';
          settleStartProgress = lastProgress;
          settleStartTime = now;
          const remain = Math.abs(m.targetProgress - settleStartProgress);
          const vel = Math.max(1.25, m.releaseVelocity || 0);
          const velBasedMs = (remain / vel) * 1000 * 1.15;
          settleDuration = Math.min(440, Math.max(150, Math.min(remain * PAPER_FLIP_MS * 0.85, velBasedMs || 440)));
        }
        const t = Math.min(1, (now - settleStartTime) / Math.max(120, settleDuration));
        const easeOut = 1 - Math.pow(1 - t, 3);
        const p = settleStartProgress + (m.targetProgress - settleStartProgress) * easeOut;
        lastProgress = p;
        drawFrame(p, cornerY, m.dragAngle);
        if (t >= 1) {
          const completed = m.targetProgress >= 0.5;
          const cb = m.onSettled;
          m.onSettled = undefined;
          cb?.(completed);
          onDone();
          return;
        }
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      glCanvas.removeEventListener('webglcontextlost', onContextLost);
      try { gl.deleteTexture(tex); } catch {}
      try { gl.deleteBuffer(buf); } catch {}
      try { gl.deleteProgram(prog); } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  if (webglUnsupported) {
    return <CssStripFallback flip={flip} metricsRef={metricsRef} onDone={onDone} />;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="absolute inset-0 w-full h-full pointer-events-none select-none"
      style={{ zIndex: 32, clipPath: 'inset(0)', contain: 'paint' }}
    />
  );
};

export const PaperFlipOverlay: React.FC<{
  flip: PaperFlipState;
  metricsRef?: React.MutableRefObject<FlipMetrics>;
  onDone: () => void;
}> = ({ flip, metricsRef, onDone }) => {
  if (flip.mode === 'cover') {
    return <CoverRevealOverlay flip={flip} metricsRef={metricsRef} onDone={onDone} />;
  }
  return <CurlPaperFlipOverlay flip={flip} metricsRef={metricsRef} onDone={onDone} />;
};
