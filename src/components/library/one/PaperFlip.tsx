import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * PaperFlip（2026-12-01 阅读器统一）：真纸翻页动效覆盖层，三分支共用。
 * - 翻页时一张纸（正面=旧页内容快照，背面=纸色）绕书脊 rotateY 翻过去，
 *   带明暗扫光与落影；新页在下方已渲染，动效纯装饰（pointer-events:none），
 *   任何情况下都不影响内容正确性。
 * - 单页：纸覆盖整幅，书脊在前进侧边缘；双页展开（spread）：纸覆盖半幅，
 *   书脊在中缝。RTL（阿语书）镜像。
 * - foliate 分支拿不到 iframe 快照时 snapshot 传 null，纸面为纯纸色+折痕渐变。
 */

export interface PaperFlipState {
  id: number;
  dir: 'next' | 'prev';
  rtl: boolean;
  spread: boolean;
  paper: string;
  paperBack: string;
  /** 纸正面内容（旧页快照）；spread 时为整幅内容，组件按半幅裁切 */
  snapshot: React.ReactNode | null;
}

export const PAPER_FLIP_MS = 480;

export function usePaperFlip() {
  const [flip, setFlip] = useState<PaperFlipState | null>(null);
  const trigger = useCallback((f: Omit<PaperFlipState, 'id'>) => {
    setFlip({ ...f, id: Date.now() + Math.random() });
  }, []);
  const done = useCallback(() => setFlip(null), []);
  return { flip, trigger, done };
}

interface Geometry {
  /** 纸所在侧：'full' | 'left' | 'right' */
  side: 'full' | 'left' | 'right';
  origin: string;
  fromDeg: number;
  toDeg: number;
  /** 快照内层横向偏移（spread 裁切用） */
  innerShift: string;
}

function geometryFor(flip: PaperFlipState): Geometry {
  const { dir, rtl, spread } = flip;
  const next = dir === 'next';
  if (!spread) {
    // 单页：书脊在「来」的一侧边缘，纸从平放翻向另一侧
    // LTR next: 左脊 0→-180；LTR prev: 右脊 0→+180；RTL 镜像
    const originLeft = next !== rtl;
    return {
      side: 'full',
      origin: originLeft ? 'left center' : 'right center',
      fromDeg: 0,
      toDeg: originLeft ? -180 : 180,
      innerShift: '0%',
    };
  }
  // 双页展开：纸为半幅，绕中缝翻
  // LTR next: 右半幅，左脊（中缝）0→-180；LTR prev: 左半幅，右脊（中缝）0→+180；RTL 镜像
  const sheetOnRight = next !== rtl;
  return {
    side: sheetOnRight ? 'right' : 'left',
    origin: sheetOnRight ? 'left center' : 'right center',
    fromDeg: 0,
    toDeg: sheetOnRight ? -180 : 180,
    innerShift: sheetOnRight ? '-50%' : '0%',
  };
}

export const PaperFlipOverlay: React.FC<{ flip: PaperFlipState; onDone: () => void }> = ({ flip, onDone }) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const backShadeRef = useRef<HTMLDivElement>(null);
  const castRef = useRef<HTMLDivElement>(null);
  const geo = geometryFor(flip);

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) {
      onDone();
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onDone();
      return;
    }
    const easing = 'cubic-bezier(0.3, 0.65, 0.35, 1)';
    const anims: Animation[] = [];
    anims.push(
      sheet.animate(
        [
          { transform: `rotateY(${geo.fromDeg}deg)` },
          { transform: `rotateY(${geo.toDeg}deg)` },
        ],
        { duration: PAPER_FLIP_MS, easing, fill: 'forwards' },
      ),
    );
    // 正面扫光：翻起时渐暗（背光），过半后由背面承接
    if (shadeRef.current) {
      anims.push(
        shadeRef.current.animate(
          [{ opacity: 0 }, { opacity: 0.34, offset: 0.5 }, { opacity: 0.34 }],
          { duration: PAPER_FLIP_MS, easing, fill: 'forwards' },
        ),
      );
    }
    if (backShadeRef.current) {
      anims.push(
        backShadeRef.current.animate(
          [{ opacity: 0.3 }, { opacity: 0.3, offset: 0.5 }, { opacity: 0.04 }],
          { duration: PAPER_FLIP_MS, easing, fill: 'forwards' },
        ),
      );
    }
    // 落影：纸下方页面上的移动阴影
    if (castRef.current) {
      anims.push(
        castRef.current.animate(
          [{ opacity: 0 }, { opacity: 0.22, offset: 0.45 }, { opacity: 0 }],
          { duration: PAPER_FLIP_MS, easing, fill: 'forwards' },
        ),
      );
    }
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        onDone();
      }
    };
    anims[0].onfinish = finish;
    const timer = window.setTimeout(finish, PAPER_FLIP_MS + 120);
    return () => {
      window.clearTimeout(timer);
      anims.forEach((a) => {
        try {
          a.cancel();
        } catch {}
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flip.id]);

  const sheetWidth = geo.side === 'full' ? '100%' : '50%';
  const sheetLeft = geo.side === 'right' ? '50%' : '0%';
  // 落影在纸的落点侧
  const castLeft = geo.side === 'full' ? '0%' : geo.side === 'right' ? '0%' : '50%';
  const castWidth = geo.side === 'full' ? '100%' : '50%';

  return (
    <div
      aria-hidden
      className="absolute inset-0 overflow-hidden"
      style={{ perspective: '1800px', pointerEvents: 'none', zIndex: 30 }}
    >
      {/* 落影 */}
      <div
        ref={castRef}
        className="absolute top-0 bottom-0"
        style={{
          left: castLeft,
          width: castWidth,
          opacity: 0,
          background:
            'linear-gradient(to right, rgba(0,0,0,0.55), rgba(0,0,0,0.18) 45%, rgba(0,0,0,0) 80%)',
        }}
      />
      {/* 纸 */}
      <div
        ref={sheetRef}
        className="absolute top-0 bottom-0"
        style={{
          left: sheetLeft,
          width: sheetWidth,
          transformStyle: 'preserve-3d',
          transformOrigin: geo.origin,
          willChange: 'transform',
        }}
      >
        {/* 正面 */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            backgroundColor: flip.paper,
            boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.04)',
          }}
        >
          {flip.snapshot != null ? (
            <div
              className="absolute top-0 bottom-0"
              style={{
                width: geo.side === 'full' ? '100%' : '200%',
                left: 0,
                transform: `translateX(${geo.innerShift})`,
              }}
            >
              {flip.snapshot}
            </div>
          ) : (
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(to right, rgba(0,0,0,0.05), rgba(0,0,0,0) 18%, rgba(0,0,0,0) 82%, rgba(0,0,0,0.06))',
              }}
            />
          )}
          <div
            ref={shadeRef}
            className="absolute inset-0"
            style={{
              opacity: 0,
              background:
                'linear-gradient(to right, rgba(20,14,6,0.85), rgba(20,14,6,0.35) 55%, rgba(20,14,6,0.1))',
            }}
          />
        </div>
        {/* 背面 */}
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
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to left, rgba(0,0,0,0.06), rgba(0,0,0,0) 20%, rgba(0,0,0,0) 80%, rgba(0,0,0,0.05))',
            }}
          />
          <div
            ref={backShadeRef}
            className="absolute inset-0"
            style={{
              opacity: 0.3,
              background:
                'linear-gradient(to left, rgba(20,14,6,0.8), rgba(20,14,6,0.3) 55%, rgba(20,14,6,0.08))',
            }}
          />
        </div>
      </div>
    </div>
  );
};
