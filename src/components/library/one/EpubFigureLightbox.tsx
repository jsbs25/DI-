import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, X } from 'lucide-react';
import type { EpubFigurePayload } from '../../../utils/epubFigureUtils.ts';
import type { Language } from '../../../types/index.ts';

interface EpubFigureLightboxProps {
  figure: EpubFigurePayload;
  locale: Language;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

export const EpubFigureLightbox: React.FC<EpubFigureLightboxProps> = ({
  figure,
  locale,
  onClose,
}) => {
  const [scale, setScale] = useState<number>(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });
  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startScale: number;
  }>({ active: false, startDist: 0, startScale: 1 });
  const lastTapRef = useRef<number>(0);

  const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(s.toFixed(2))));

  const resetZoom = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback((delta: number) => {
    setScale((prev) => {
      const next = clampScale(prev + delta);
      if (next <= 1.02) {
        setOffset({ x: 0, y: 0 });
        return 1;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(0.5);
      } else if (e.key === '-') {
        e.preventDefault();
        stepZoom(-0.5);
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, resetZoom, stepZoom]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.3 : -0.3;
    stepZoom(delta);
  };

  const handleDoubleAction = () => {
    if (scale > 1.05) {
      resetZoom();
    } else {
      setScale(2.35);
      setOffset({ x: 0, y: 0 });
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.pointerType === 'touch') return;
    if (scale <= 1.02) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    e.stopPropagation();
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset({ x: dragRef.current.originX + dx, y: dragRef.current.originY + dy });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        startDist: Math.hypot(dx, dy) || 1,
        startScale: scale,
      };
      dragRef.current.active = false;
      return;
    }
    if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        handleDoubleAction();
        return;
      }
      lastTapRef.current = now;
      if (scale > 1.02) {
        dragRef.current = {
          active: true,
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          originX: offset.x,
          originY: offset.y,
        };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy) || 1;
      const next = clampScale((dist / pinchRef.current.startDist) * pinchRef.current.startScale);
      setScale(next);
      if (next <= 1.02) setOffset({ x: 0, y: 0 });
      return;
    }
    if (dragRef.current.active && e.touches.length === 1) {
      const dx = e.touches[0].clientX - dragRef.current.startX;
      const dy = e.touches[0].clientY - dragRef.current.startY;
      setOffset({ x: dragRef.current.originX + dx, y: dragRef.current.originY + dy });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) pinchRef.current.active = false;
    if (e.touches.length === 0) dragRef.current.active = false;
  };

  const captionText = figure.caption || figure.alt || '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={captionText || (locale === 'en' ? 'Illustration viewer' : '插图高清浏览')}
      onClick={(e) => {
        e.stopPropagation();
        if (scale <= 1.02) onClose();
      }}
      onWheel={handleWheel}
      className="fixed inset-0 z-[290] flex flex-col bg-black/94 backdrop-blur-md text-white select-none animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between px-4 pb-2 z-10"
        style={{ paddingTop: 'max(14px, calc(var(--one-reader-safe-top, env(safe-area-inset-top, 0px)) + 10px))' }}
      >
        <div className="text-[12px] text-white/65 tabular-nums font-medium">
          {Math.round(scale * 100)}%
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => stepZoom(-0.5)}
            disabled={scale <= MIN_SCALE}
            aria-label={locale === 'en' ? 'Zoom out' : '缩小'}
            className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/20 disabled:opacity-35 flex items-center justify-center transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => stepZoom(0.5)}
            disabled={scale >= MAX_SCALE}
            aria-label={locale === 'en' ? 'Zoom in' : '放大'}
            className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/20 disabled:opacity-35 flex items-center justify-center transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
          {scale > 1.02 && (
            <button
              type="button"
              onClick={resetZoom}
              aria-label={locale === 'en' ? 'Reset zoom' : '还原'}
              className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/20 flex items-center justify-center transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={locale === 'en' ? 'Close' : '关闭'}
            className="w-9 h-9 rounded-full bg-white/16 hover:bg-white/25 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        className="flex-1 flex items-center justify-center overflow-hidden px-4 py-2 touch-none"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <img
          src={figure.src}
          alt={figure.alt || figure.caption || ''}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            handleDoubleAction();
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: dragRef.current.active || pinchRef.current.active ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
            cursor: scale > 1.02 ? 'grab' : 'zoom-in',
          }}
          className="max-w-[96vw] max-h-[80vh] object-contain rounded-lg shadow-2xl"
        />
      </div>

      <div
        onClick={(e) => e.stopPropagation()}
        className="px-6 pt-2 text-center"
        style={{ paddingBottom: 'max(18px, calc(var(--one-reader-safe-bottom, env(safe-area-inset-bottom, 0px)) + 14px))' }}
      >
        {captionText ? (
          <p className="max-w-2xl mx-auto text-[13px] leading-relaxed text-white/80">
            {captionText}
          </p>
        ) : (
          <p className="text-[11px] text-white/45">
            {locale === 'en' ? 'Double-tap or pinch to zoom' : '双击或双指捏合可高清缩放'}
          </p>
        )}
      </div>
    </div>
  );
};
