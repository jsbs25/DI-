import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * PaperFlip (2026-12-13 Apple Books WebGL 3D Conical Page-Curl Engine):
 * - Real-time WebGL fragment shader rendering diagonal conical/cylindrical page curls (纸张斜角弯曲)
 * - Optical mirrored semi-transparent backface ink bleed-through (背面透字)
 * - Cylindrical roll crest specular sheen + sweeping dynamic drop shadow (实时阴影变化)
 * - Transparent destination reveal so the live DOM/Canvas destination page stays razor sharp
 * - Fast zero-dependency DOM/Canvas stage snapshotter (<3ms, supports CJK, Latin, RTL Arabic, PDF canvases)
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
}

export const PAPER_FLIP_MS = 540;
const FALLBACK_STRIP_COUNT = 16;

interface FlipMetrics {
  progress: number;
  cornerRelY: number;
  mode: 'idle' | 'dragging' | 'settling';
  targetProgress: number;
  onSettled?: (completed: boolean) => void;
}

export function usePaperFlip() {
  const [flip, setFlip] = useState<PaperFlipState | null>(null);
  const metricsRef = useRef<FlipMetrics>({
    progress: 0,
    cornerRelY: 0.84,
    mode: 'idle',
    targetProgress: 1,
  });

  const trigger = useCallback((f: Omit<PaperFlipState, 'id' | 'interactive'>) => {
    metricsRef.current = {
      progress: 0,
      cornerRelY: typeof f.cornerRelY === 'number' ? f.cornerRelY : 0.84,
      mode: 'settling',
      targetProgress: 1,
    };
    setFlip({ ...f, id: Date.now() + Math.random(), interactive: false });
  }, []);

  const beginInteractive = useCallback(
    (f: Omit<PaperFlipState, 'id' | 'interactive'>, initialProgress = 0.02, cornerRelY = 0.84) => {
      metricsRef.current = {
        progress: Math.min(0.98, Math.max(0.01, initialProgress)),
        cornerRelY: Math.min(0.9, Math.max(0.1, cornerRelY)),
        mode: 'dragging',
        targetProgress: 1,
      };
      setFlip({ ...f, cornerRelY, id: Date.now() + Math.random(), interactive: true });
    },
    [],
  );

  const updateInteractive = useCallback((progress: number, cornerRelY?: number) => {
    if (metricsRef.current.mode !== 'dragging') return;
    metricsRef.current.progress = Math.min(0.99, Math.max(0.01, progress));
    if (typeof cornerRelY === 'number') {
      metricsRef.current.cornerRelY = Math.min(0.9, Math.max(0.1, cornerRelY));
    }
  }, []);

  const settleInteractive = useCallback((complete: boolean, onSettled?: (completed: boolean) => void) => {
    metricsRef.current.mode = 'settling';
    metricsRef.current.targetProgress = complete ? 1 : 0;
    metricsRef.current.onSettled = onSettled;
  }, []);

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
  doc: Document,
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
  // Walk line breaks via binary search on getClientRects() height steps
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
  },
): HTMLCanvasElement | null {
  if (!stageEl || typeof document === 'undefined') return null;
  const stageRect = stageEl.getBoundingClientRect();
  if (stageRect.width < 20 || stageRect.height < 20) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(stageRect.width * dpr));
  canvas.height = Math.max(2, Math.round(stageRect.height * dpr));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = paperBg || '#FAF6EE';
  ctx.fillRect(0, 0, stageRect.width, stageRect.height);

  // 1. Direct PDF page canvas fast composite (pixel-perfect, <0.5ms)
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
    if (drewAny) return canvas;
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

  return canvas;
}

// =============================================================================
// WEBGL 1.0 CONICAL / DIAGONAL PAGE-CURL SHADER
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

bool insideSheet(vec2 Q, float sheetW) {
  return Q.x >= 0.0 && Q.x <= sheetW && Q.y >= 0.0 && Q.y <= 1.0;
}

vec3 sampleBackface(vec2 Q, float aspect) {
  vec2 buv = texFromQ(Q, aspect);
  float d = 0.0024;
  vec3 f0 = texture2D(uFrontTex, clamp(buv, 0.001, 0.999)).rgb;
  vec3 f1 = texture2D(uFrontTex, clamp(buv + vec2(d, 0.0), 0.001, 0.999)).rgb;
  vec3 f2 = texture2D(uFrontTex, clamp(buv - vec2(d, 0.0), 0.001, 0.999)).rgb;
  vec3 f3 = texture2D(uFrontTex, clamp(buv + vec2(0.0, d), 0.001, 0.999)).rgb;
  vec3 f4 = texture2D(uFrontTex, clamp(buv - vec2(0.0, d), 0.001, 0.999)).rgb;
  vec3 avgFront = (f0 * 2.0 + f1 + f2 + f3 + f4) / 6.0;
  // Optical mirrored ink bleed-through (背面透字)
  float bleedWeight = uIsDark > 0.5 ? 0.17 : 0.25;
  return mix(uPaperBack, avgFront, bleedWeight);
}

void main() {
  float aspect = max(0.3, uRes.x / max(1.0, uRes.y));
  float sheetW = uSpread > 0.5 ? 0.5 * aspect : aspect;
  float dirSign = uHingeLeft > 0.5 ? 1.0 : -1.0;

  // Map screen vUv into sheet-aligned coordinates:
  // Active turning sheet spans q.x in [0, sheetW], opposite spread half is q.x in [-sheetW, 0]
  vec2 q;
  if (uSpread > 0.5) {
    q = vec2((vUv.x - 0.5) * dirSign * aspect, vUv.y);
  } else {
    float sx = uHingeLeft > 0.5 ? vUv.x : (1.0 - vUv.x);
    q = vec2(sx * aspect, vUv.y);
  }

  float p = clamp(uProgress, 0.0, 1.0);
  float arc = sin(p * PI);

  // Diagonal curl orientation from corner (defaults to bottom outer corner, or follows drag Y)
  float glCornerY = 1.0 - clamp(uCornerY, 0.08, 0.92);
  float baseTilt = clamp((0.5 - glCornerY) * 0.85, -0.34, 0.34);
  // Straighten tilt softly right before landing flat
  float tilt = baseTilt * (1.0 - smoothstep(0.62, 0.97, p));
  vec2 n = normalize(vec2(1.0, -tilt));

  float dMax = max(dot(vec2(sheetW, 0.0), n), dot(vec2(sheetW, 1.0), n));
  float dMin = min(dot(vec2(0.0, 0.0), n), dot(vec2(0.0, 1.0), n));
  float dStart = dMax + 0.012;
  float dEnd = uSpread > 0.5 ? 0.0 : (dMin - 0.04);

  // Fast-out / cushioned settle along curl sweep
  float sweepP = smoothstep(0.0, 1.0, p);
  float dFold = mix(dStart, dEnd, sweepP);

  // Realistic virtual paper roll radius: swells mid-flight, flattens at rest
  float R = clamp(sheetW * 0.145, 0.055, 0.165) * (0.18 + 0.82 * arc);
  R = max(0.0025, R);

  float s = dot(q, n) - dFold;

  // Fade out softly in the final 16% of a spread turn once the sheet lands flat over the opposite half
  float spreadSettleAlpha = uSpread > 0.5 ? (1.0 - smoothstep(0.80, 1.0, p)) : 1.0;

  // Sweeping drop shadow over the revealed new page underneath
  float dropShadow = 0.0;
  if (s > R) {
    float sd = s - R;
    dropShadow = (0.34 * exp(-sd / (R * 1.15)) + 0.11 * exp(-sd / (R * 3.8))) * (0.25 + 0.75 * arc);
  } else if (s > 0.0) {
    dropShadow = 0.22 * arc;
  }

  vec4 outCol = vec4(0.0);

  if (s > R) {
    // Peeled open: transparent reveal of real destination page beneath + soft sweeping shadow
    float sa = clamp(dropShadow * spreadSettleAlpha, 0.0, 0.45);
    outCol = vec4(vec3(0.06, 0.04, 0.02), sa);
  } else if (s >= 0.0) {
    // Inside the 3D rolled cylinder [0 .. R]
    float ratio = clamp(s / R, 0.0, 1.0);
    float a1 = asin(ratio);       // front curving layer [0 .. PI/2]
    float a2 = PI - a1;           // top curved backface [PI/2 .. PI]
    vec2 Q2 = q + (R * a2 - s) * n;
    vec2 Q1 = q + (R * a1 - s) * n;

    if (insideSheet(Q2, sheetW)) {
      vec3 backCol = sampleBackface(Q2, aspect);
      // Cylindrical roll crest highlight + inner crease gradient
      float crest = pow(clamp(sin(a2), 0.0, 1.0), 1.6);
      float rimShade = smoothstep(PI, 1.9, a2);
      vec3 lit = backCol * mix(0.86, 1.0, rimShade) + vec3(0.09, 0.085, 0.075) * crest * (0.4 + 0.6 * arc);
      outCol = vec4(lit, spreadSettleAlpha);
    } else if (insideSheet(Q1, sheetW)) {
      vec2 fuv = texFromQ(Q1, aspect);
      vec3 frontCol = texture2D(uFrontTex, clamp(fuv, 0.001, 0.999)).rgb;
      float liftShade = mix(0.95, 0.74, clamp(a1 / (PI * 0.5), 0.0, 1.0));
      outCol = vec4(frontCol * liftShade, spreadSettleAlpha);
    } else {
      float sa = clamp(dropShadow * spreadSettleAlpha, 0.0, 0.45);
      outCol = vec4(vec3(0.06, 0.04, 0.02), sa);
    }
  } else {
    // Behind the fold line (s < 0): check flat/curled backface flap Q3 overlapping onto page
    vec2 Q3 = q + (PI * R - 2.0 * s) * n;
    if (insideSheet(Q3, sheetW)) {
      vec3 backCol = sampleBackface(Q3, aspect);
      // Pocket crease shadow right next to s = 0, lifting cleanly outward
      float crease = 1.0 - 0.14 * exp(s / (R * 1.15)) * arc;
      // Edge bevel highlight on outer boundary of flipped sheet
      float edgeGlow = smoothstep(sheetW - 0.012, sheetW, Q3.x) * 0.04;
      vec3 lit = backCol * crease + vec3(edgeGlow);
      outCol = vec4(lit, spreadSettleAlpha);
    } else if (insideSheet(q, sheetW)) {
      // Unpeeled region of active sheet
      vec2 fuv = texFromQ(q, aspect);
      vec3 frontCol = texture2D(uFrontTex, clamp(fuv, 0.001, 0.999)).rgb;
      // Subtle approaching crease shadow right ahead of fold line
      float preShadow = 1.0 - 0.16 * exp(s / (R * 1.4)) * arc;
      outCol = vec4(frontCol * preShadow, 1.0);
    } else if (uSpread > 0.5 && q.x < 0.0 && q.x >= -sheetW) {
      // Opposite static spread half before the turned flap covers it
      vec3 oppCol = texture2D(uFrontTex, clamp(vUv, 0.001, 0.999)).rgb;
      // Cast shadow swept onto the opposite half by the turning flap
      float flapDist = min(abs(q.x), 0.25);
      float spineShad = 1.0 - 0.18 * exp(-flapDist / 0.08) * arc;
      float staticFade = 1.0 - smoothstep(0.66, 0.94, p);
      outCol = vec4(oppCol * spineShad, staticFade);
    }
  }

  // Soft center book-spine gutter depth in spread mode
  if (uSpread > 0.5 && outCol.a > 0.05) {
    float spineDist = abs(vUv.x - 0.5) * aspect;
    float spineShadow = 1.0 - 0.07 * exp(-spineDist / 0.018);
    outCol.rgb *= spineShadow;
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
      const eased = 1 - Math.pow(1 - p, 2);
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
        el.style.transform = `translate3d(${ox.toFixed(1)}px, 0, ${zAcc.toFixed(1)}px) rotateY(${(sign * deg).toFixed(1)}deg)`;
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
                {flip.snapshotNode ? (
                  <div style={{ width: geo.side === 'full' ? '100%' : '200%', transform: `translateX(${geo.innerShift})` }} className="h-full">
                    <ClonedDomSlice source={flip.snapshotNode} maxWidth={flip.snapshotMaxWidth} padX={flip.snapshotPadX} padY={flip.snapshotPadY} />
                  </div>
                ) : null}
              </div>
            </div>
            <div
              className="absolute inset-0"
              style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)', backgroundColor: flip.paperBack }}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

// =============================================================================
// PRIMARY OVERLAY COMPONENT (WebGL Shader + Auto Canvas Synthesis)
// =============================================================================

export const PaperFlipOverlay: React.FC<{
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

    const parent = glCanvas.parentElement;
    const width = Math.max(2, parent?.clientWidth || window.innerWidth || 800);
    const height = Math.max(2, parent?.clientHeight || window.innerHeight || 600);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    glCanvas.width = Math.round(width * dpr);
    glCanvas.height = Math.round(height * dpr);

    const gl = glCanvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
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

    // Fullscreen triangle-strip quad
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    // Build source texture canvas synchronously or asynchronously (PDF data URLs)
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
      // Fallback: synthesize solid paper texture immediately, then paint snapshotImages if provided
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

    const drawFrame = (p: number, cornerY: number) => {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uProgress, Math.min(1, Math.max(0, p)));
      gl.uniform1f(uCornerY, Math.min(0.92, Math.max(0.08, cornerY)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    let rafId = 0;
    const startTime = performance.now();
    let lastProgress = metricsRef?.current ? metricsRef.current.progress : 0;
    let settleStartProgress = lastProgress;
    let settleStartTime = startTime;
    let prevMode: FlipMetrics['mode'] = metricsRef?.current?.mode || 'settling';

    const tick = (now: number) => {
      if (disposed) return;
      const m = metricsRef?.current;
      const cornerY = m?.cornerRelY ?? flip.cornerRelY ?? 0.84;

      if (!m || !flip.interactive) {
        const t = Math.min(1, (now - startTime) / PAPER_FLIP_MS);
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        drawFrame(eased, cornerY);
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
        drawFrame(m.progress, cornerY);
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (m.mode === 'settling') {
        if (prevMode !== 'settling') {
          prevMode = 'settling';
          settleStartProgress = lastProgress;
          settleStartTime = now;
        }
        const remain = Math.abs(m.targetProgress - settleStartProgress);
        const duration = Math.max(180, remain * PAPER_FLIP_MS * 0.85);
        const t = Math.min(1, (now - settleStartTime) / duration);
        const easeOut = 1 - Math.pow(1 - t, 3);
        const p = settleStartProgress + (m.targetProgress - settleStartProgress) * easeOut;
        lastProgress = p;
        drawFrame(p, cornerY);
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
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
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
      style={{ zIndex: 32 }}
    />
  );
};
