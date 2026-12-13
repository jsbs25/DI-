import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * PaperFlip (2026-12-13 Apple Books 3D Curved Paper-Curl Engine):
 * - Multi-strip cylindrical/conic paper bending (纸张弯曲)
 * - Mirrored semi-transparent backface show-through (背面透字)
 * - Real-time fold specular highlights & dynamic cast shadows (实时阴影变化)
 * - Supports both animated tap/keyboard turns AND interactive pointer-drag curling
 * - Works for single-page prose, 2-column EPUB spreads, and 1-page / 2-page PDF spreads
 */

export interface PaperFlipState {
  id: number;
  dir: 'next' | 'prev';
  rtl: boolean;
  spread: boolean;
  paper: string;
  paperBack: string;
  /** Safe cloned DOM element for prose/reflowable snapshots (rendered per curved strip safely) */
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

export const PAPER_FLIP_MS = 520;
const STRIP_COUNT = 16;

interface FlipMetrics {
  progress: number;
  mode: 'idle' | 'dragging' | 'settling';
  targetProgress: number;
  onSettled?: (completed: boolean) => void;
}

export function usePaperFlip() {
  const [flip, setFlip] = useState<PaperFlipState | null>(null);
  const metricsRef = useRef<FlipMetrics>({
    progress: 0,
    mode: 'idle',
    targetProgress: 1,
  });

  const trigger = useCallback((f: Omit<PaperFlipState, 'id' | 'interactive'>) => {
    metricsRef.current = { progress: 0, mode: 'settling', targetProgress: 1 };
    setFlip({ ...f, id: Date.now() + Math.random(), interactive: false });
  }, []);

  const beginInteractive = useCallback((f: Omit<PaperFlipState, 'id' | 'interactive'>, initialProgress = 0.02) => {
    metricsRef.current = {
      progress: Math.min(0.98, Math.max(0.01, initialProgress)),
      mode: 'dragging',
      targetProgress: 1,
    };
    setFlip({ ...f, id: Date.now() + Math.random(), interactive: true });
  }, []);

  const updateInteractive = useCallback((progress: number) => {
    if (metricsRef.current.mode !== 'dragging') return;
    metricsRef.current.progress = Math.min(0.99, Math.max(0.01, progress));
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

interface Geometry {
  side: 'full' | 'left' | 'right';
  /** True when the spine/hinge is on the left edge of the active sheet */
  hingeLeft: boolean;
  /** Offset inside spread container ('0%' or '-50%') */
  innerShift: string;
}

function geometryFor(flip: PaperFlipState): Geometry {
  const { dir, rtl, spread } = flip;
  const next = dir === 'next';
  if (!spread) {
    const hingeLeft = next !== rtl;
    return {
      side: 'full',
      hingeLeft,
      innerShift: '0%',
    };
  }
  const sheetOnRight = next !== rtl;
  return {
    side: sheetOnRight ? 'right' : 'left',
    hingeLeft: sheetOnRight,
    innerShift: sheetOnRight ? '-50%' : '0%',
  };
}

/**
 * Safely clones a snapshot DOM element per strip without injecting HTML strings.
 */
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

const SheetSurfaceContent: React.FC<{
  flip: PaperFlipState;
  geo: Geometry;
  backface?: boolean;
}> = React.memo(({ flip, geo, backface = false }) => {
  const hasImages = Array.isArray(flip.snapshotImages) && flip.snapshotImages.some(Boolean);
  const spreadTotalWidth = geo.side === 'full' ? '100%' : '200%';

  if (hasImages) {
    const imgs = flip.snapshotImages!;
    const activeUrl =
      geo.side === 'full'
        ? imgs[0]
        : flip.rtl
          ? geo.side === 'right'
            ? imgs[0]
            : imgs[1] || imgs[0]
          : geo.side === 'left'
            ? imgs[0]
            : imgs[1] || imgs[0];

    if (activeUrl) {
      return (
        <div
          className="h-full w-full flex items-center justify-center p-2 sm:p-4"
          style={
            backface
              ? {
                  transform: 'scaleX(-1)',
                  opacity: 0.2,
                  filter: 'blur(0.45px) contrast(1.05)',
                }
              : undefined
          }
        >
          <img
            src={activeUrl}
            alt=""
            draggable={false}
            className="max-h-full max-w-full object-contain rounded-[3px] select-none"
          />
        </div>
      );
    }
  }

  if (flip.snapshotNode) {
    const cropped = (
      <div
        className="h-full"
        style={{
          width: spreadTotalWidth,
          transform: `translateX(${geo.innerShift})`,
        }}
      >
        <ClonedDomSlice
          source={flip.snapshotNode}
          maxWidth={flip.snapshotMaxWidth}
          padX={flip.snapshotPadX}
          padY={flip.snapshotPadY}
        />
      </div>
    );
    if (backface) {
      return (
        <div
          className="h-full w-full"
          style={{
            transform: 'scaleX(-1)',
            opacity: 0.19,
            filter: 'blur(0.35px)',
          }}
        >
          {cropped}
        </div>
      );
    }
    return cropped;
  }

  if (flip.snapshot != null && !backface) {
    return (
      <div
        className="h-full"
        style={{
          width: spreadTotalWidth,
          transform: `translateX(${geo.innerShift})`,
        }}
      >
        {flip.snapshot}
      </div>
    );
  }

  return (
    <div
      className="h-full w-full"
      style={{
        background:
          'linear-gradient(to right, rgba(0,0,0,0.03), rgba(0,0,0,0) 20%, rgba(0,0,0,0) 80%, rgba(0,0,0,0.04))',
      }}
    />
  );
});

export const PaperFlipOverlay: React.FC<{
  flip: PaperFlipState;
  metricsRef?: React.MutableRefObject<FlipMetrics>;
  onDone: () => void;
}> = ({ flip, metricsRef, onDone }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const frontShadeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const backShadeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const specRefs = useRef<(HTMLDivElement | null)[]>([]);
  const castRef = useRef<HTMLDivElement>(null);
  const underShadowRef = useRef<HTMLDivElement>(null);

  const geo = geometryFor(flip);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      if (metricsRef?.current?.onSettled) {
        metricsRef.current.onSettled(metricsRef.current.targetProgress >= 0.5);
      }
      onDone();
      return;
    }

    let rafId = 0;
    let startTime = performance.now();
    let lastProgress = metricsRef?.current ? metricsRef.current.progress : 0;
    let settleStartProgress = lastProgress;
    let settleStartTime = startTime;
    let prevMode: FlipMetrics['mode'] = metricsRef?.current?.mode || 'settling';

    const applyCurlPose = (rawP: number) => {
      const p = Math.min(1, Math.max(0, rawP));
      const containerW = stageRef.current?.clientWidth || window.innerWidth || 800;
      const sheetW = geo.side === 'full' ? containerW : containerW * 0.5;
      const stripW = sheetW / STRIP_COUNT;
      const sign = geo.hingeLeft ? -1 : 1;

      // Base spine angle rotates from 0 -> ±180deg, curved via smooth ease
      const eased = 1 - Math.pow(1 - p, 2.2);
      const baseAngle = eased * 180;
      // Cylindrical curl intensity rises sharply at lift-off and flattens cleanly on landing
      const curlArc = Math.sin(p * Math.PI);
      const maxBendDeg = 46 * curlArc;

      // Cumulative arc integration across strips for true curved bending (no rigid board)
      let xAccum = 0;
      let zAccum = 0;

      for (let idx = 0; idx < STRIP_COUNT; idx += 1) {
        // i_ordered runs 0 (spine) -> STRIP_COUNT-1 (free outer edge)
        const distRatio = idx / (STRIP_COUNT - 1);
        const stripIndex = geo.hingeLeft ? idx : STRIP_COUNT - 1 - idx;
        const el = stripRefs.current[stripIndex];
        if (!el) continue;

        // Outer edge curls earlier & steeper than spine
        const localDegRaw = baseAngle * (0.72 + 0.28 * distRatio) + maxBendDeg * Math.pow(distRatio, 1.35) * (p < 0.52 ? -0.45 : 0.35);
        const localDeg = Math.min(180, Math.max(0, localDegRaw));
        const rad = (localDeg * Math.PI) / 180;

        // Position of strip origin in 3D space relative to spine edge
        const offsetX = geo.hingeLeft ? xAccum : sheetW - xAccum - stripW;
        const offsetZ = zAccum;

        el.style.transform = `translate3d(${offsetX.toFixed(2)}px, 0px, ${offsetZ.toFixed(2)}px) rotateY(${(sign * localDeg).toFixed(2)}deg)`;

        // Advance along the curved sheet tangent for next strip
        const stepX = Math.cos(rad) * stripW;
        const stepZ = Math.sin(rad) * stripW;
        xAccum += stepX;
        zAccum += stepZ;

        // Real-time front/back shading & specular roll crest
        const frontOpacity = localDeg < 90 ? Math.min(0.42, (localDeg / 90) * 0.26 + curlArc * 0.14) : 0.42;
        const backOpacity = localDeg >= 90 ? Math.max(0.03, ((180 - localDeg) / 90) * 0.28) : 0.32;
        const crestGlow = Math.pow(Math.sin((distRatio * 0.85 + 0.1) * Math.PI), 2) * curlArc * 0.34;

        const fs = frontShadeRefs.current[stripIndex];
        if (fs) fs.style.opacity = frontOpacity.toFixed(3);
        const bs = backShadeRefs.current[stripIndex];
        if (bs) bs.style.opacity = backOpacity.toFixed(3);
        const sp = specRefs.current[stripIndex];
        if (sp) sp.style.opacity = crestGlow.toFixed(3);
      }

      // Real-time sweeping cast shadow on underlying destination page
      if (castRef.current) {
        const castAlpha = curlArc * 0.28;
        const sweepShift = geo.hingeLeft
          ? `${(1 - p) * 28}%`
          : `${-(1 - p) * 28}%`;
        castRef.current.style.opacity = castAlpha.toFixed(3);
        castRef.current.style.transform = `translateX(${sweepShift})`;
      }

      // Soft lift shadow directly along the curl crest / spine gap
      if (underShadowRef.current) {
        underShadowRef.current.style.opacity = (curlArc * 0.24).toFixed(3);
      }
    };

    const tick = (now: number) => {
      const m = metricsRef?.current;
      if (!m || !flip.interactive) {
        const t = Math.min(1, (now - startTime) / PAPER_FLIP_MS);
        const easedT = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        applyCurlPose(easedT);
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
        applyCurlPose(m.progress);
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
        applyCurlPose(p);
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
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  const sheetWidthPct = geo.side === 'full' ? 100 : 50;
  const sheetLeftPct = geo.side === 'right' ? 50 : 0;
  const castLeftPct = geo.side === 'full' ? 0 : geo.side === 'right' ? 0 : 50;
  const castWidthPct = geo.side === 'full' ? 100 : 50;

  return (
    <div
      ref={stageRef}
      aria-hidden
      className="absolute inset-0 overflow-hidden pointer-events-none select-none"
      style={{ perspective: '2200px', zIndex: 32 }}
    >
      {/* Dynamic sweeping cast shadow across underlying static page */}
      <div
        ref={castRef}
        className="absolute top-0 bottom-0"
        style={{
          left: `${castLeftPct}%`,
          width: `${castWidthPct}%`,
          opacity: 0,
          background: geo.hingeLeft
            ? 'linear-gradient(to right, rgba(16,12,8,0.62), rgba(16,12,8,0.22) 38%, rgba(16,12,8,0) 78%)'
            : 'linear-gradient(to left, rgba(16,12,8,0.62), rgba(16,12,8,0.22) 38%, rgba(16,12,8,0) 78%)',
        }}
      />

      {/* Ambient under-leaf shadow along active side */}
      <div
        ref={underShadowRef}
        className="absolute top-0 bottom-0"
        style={{
          left: `${sheetLeftPct}%`,
          width: `${sheetWidthPct}%`,
          opacity: 0,
          background: geo.hingeLeft
            ? 'linear-gradient(to right, rgba(18,14,10,0.45), rgba(18,14,10,0.08) 42%, rgba(18,14,10,0) 75%)'
            : 'linear-gradient(to left, rgba(18,14,10,0.45), rgba(18,14,10,0.08) 42%, rgba(18,14,10,0) 75%)',
        }}
      />

      {/* Active curved turning sheet made of 16 seamless 3D strips */}
      <div
        className="absolute top-0 bottom-0"
        style={{
          left: `${sheetLeftPct}%`,
          width: `${sheetWidthPct}%`,
          transformStyle: 'preserve-3d',
        }}
      >
        {Array.from({ length: STRIP_COUNT }, (_, idx) => {
          const sliceLeftPct = (idx / STRIP_COUNT) * 100;
          const sliceWidthPct = 100 / STRIP_COUNT;
          const innerLeftPct = -(idx * 100);
          const innerWidthPct = STRIP_COUNT * 100;

          return (
            <div
              key={idx}
              ref={(el) => {
                stripRefs.current[idx] = el;
              }}
              className="absolute top-0 bottom-0"
              style={{
                left: 0,
                width: `calc(${sliceWidthPct}% + 1.2px)`,
                transformOrigin: geo.hingeLeft ? 'left center' : 'right center',
                transformStyle: 'preserve-3d',
                willChange: 'transform',
                transform: `translate3d(${sliceLeftPct}%, 0, 0)`,
              }}
            >
              {/* Front Face of Strip */}
              <div
                className="absolute inset-0 overflow-hidden"
                style={{
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  backgroundColor: flip.paper,
                }}
              >
                <div
                  className="absolute top-0 bottom-0"
                  style={{
                    left: `${innerLeftPct}%`,
                    width: `${innerWidthPct}%`,
                  }}
                >
                  <SheetSurfaceContent flip={flip} geo={geo} backface={false} />
                </div>
                {/* Cylindrical fold lighting sheen */}
                <div
                  ref={(el) => {
                    specRefs.current[idx] = el;
                  }}
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    opacity: 0,
                    background:
                      'linear-gradient(to right, rgba(255,255,255,0), rgba(255,255,255,0.48) 50%, rgba(255,255,255,0))',
                  }}
                />
                {/* Front curl ambient shading */}
                <div
                  ref={(el) => {
                    frontShadeRefs.current[idx] = el;
                  }}
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    opacity: 0,
                    background: 'linear-gradient(to right, rgba(16,12,8,0.52), rgba(16,12,8,0.18))',
                  }}
                />
              </div>

              {/* Back Face of Strip — Translucent Mirrored Ink Show-Through (背面透字) */}
              <div
                className="absolute inset-0 overflow-hidden"
                style={{
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  transform: 'rotateY(180deg)',
                  backgroundColor: flip.paperBack,
                }}
              >
                <div
                  className="absolute top-0 bottom-0"
                  style={{
                    left: `${innerLeftPct}%`,
                    width: `${innerWidthPct}%`,
                  }}
                >
                  <SheetSurfaceContent flip={flip} geo={geo} backface={true} />
                </div>
                {/* Paper curl interior specular + fold shadow */}
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: geo.hingeLeft
                      ? 'linear-gradient(to left, rgba(255,255,255,0.22), rgba(255,255,255,0) 45%, rgba(0,0,0,0.08))'
                      : 'linear-gradient(to right, rgba(255,255,255,0.22), rgba(255,255,255,0) 45%, rgba(0,0,0,0.08))',
                  }}
                />
                <div
                  ref={(el) => {
                    backShadeRefs.current[idx] = el;
                  }}
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    opacity: 0.25,
                    background: 'linear-gradient(to left, rgba(16,12,8,0.58), rgba(16,12,8,0.16))',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
