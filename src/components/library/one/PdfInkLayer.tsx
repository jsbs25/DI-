import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { BookAnnotation, BookInkPoint, BookInkStroke } from '../../../types/index.ts';

export type PdfInkTool = 'pen' | 'highlighter' | 'eraser';

interface PdfInkLayerProps {
  pageNumber: number;
  enabled: boolean;
  tool: PdfInkTool;
  color: string;
  width: number;
  allowFinger: boolean;
  annotations: BookAnnotation[];
  onCreate: (stroke: BookInkStroke, pageNumber: number) => void;
  onErase: (annotation: BookAnnotation) => void;
}

interface ActiveStroke {
  pointerId: number;
  points: BookInkPoint[];
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function pressureOf(event: PointerEvent): number {
  // Mouse events commonly report pressure=0; use a predictable width in that case.
  return event.pointerType === 'mouse' || event.pressure <= 0 ? 0.5 : clamp01(event.pressure);
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: BookInkStroke,
  pageWidth: number,
  pageHeight: number,
) {
  if (stroke.points.length < 1) return;
  const widthScale = pageWidth / 1000;
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.28 : 0.96;
  ctx.globalCompositeOperation = stroke.tool === 'highlighter' ? 'multiply' : 'source-over';

  if (stroke.points.length === 1) {
    const point = stroke.points[0];
    const pressure = Math.max(0.32, point.pressure);
    const base = stroke.tool === 'highlighter' ? Math.max(7, stroke.width * 2.4) : stroke.width;
    const radius = Math.max(0.45, base * widthScale * pressure / 2);
    ctx.beginPath();
    ctx.arc(point.x * pageWidth, point.y * pageHeight, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < stroke.points.length; i += 1) {
    const a = stroke.points[i - 1];
    const b = stroke.points[i];
    const pressure = Math.max(0.32, (a.pressure + b.pressure) / 2);
    const base = stroke.tool === 'highlighter' ? Math.max(7, stroke.width * 2.4) : stroke.width;
    ctx.lineWidth = Math.max(0.6, base * widthScale * pressure);
    ctx.beginPath();
    ctx.moveTo(a.x * pageWidth, a.y * pageHeight);
    ctx.lineTo(b.x * pageWidth, b.y * pageHeight);
    ctx.stroke();
  }
  ctx.restore();
}

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return (px - x) ** 2 + (py - y) ** 2;
}

function hitTestStroke(stroke: BookInkStroke, point: BookInkPoint, tolerance: number): boolean {
  const limit = tolerance * tolerance;
  for (let i = 1; i < stroke.points.length; i += 1) {
    const a = stroke.points[i - 1];
    const b = stroke.points[i];
    if (pointToSegmentDistanceSq(point.x, point.y, a.x, a.y, b.x, b.y) <= limit) return true;
  }
  return false;
}

export const PdfInkLayer: React.FC<PdfInkLayerProps> = ({
  pageNumber,
  enabled,
  tool,
  color,
  width,
  allowFinger,
  annotations,
  onCreate,
  onErase,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<ActiveStroke | null>(null);
  const redrawRef = useRef<() => void>(() => undefined);
  const erasedInGestureRef = useRef<Set<string>>(new Set());
  const pageStrokes = useMemo(
    () => annotations.filter(
      (annotation) => annotation.pageIndex === pageNumber && annotation.kind === 'ink' && annotation.inkStroke,
    ),
    [annotations, pageNumber],
  );

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const pixelWidth = Math.round(rect.width * dpr);
    const pixelHeight = Math.round(rect.height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    for (const annotation of pageStrokes) {
      if (annotation.inkStroke) drawStroke(ctx, annotation.inkStroke, rect.width, rect.height);
    }
    const active = activeStrokeRef.current;
    if (active && active.points.length > 0) {
      const preview: BookInkStroke = {
        tool: tool === 'highlighter' ? 'highlighter' : 'pen',
        color,
        width: (tool === 'highlighter' ? Math.max(width, 7) : width) * 1000 / rect.width,
        points: active.points,
      };
      drawStroke(ctx, preview, rect.width, rect.height);
    }
  }, [color, pageStrokes, tool, width]);

  useEffect(() => {
    redrawRef.current = redraw;
    redraw();
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => redrawRef.current());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [redraw]);

  const readPoint = useCallback((event: PointerEvent): BookInkPoint | null => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width < 1 || rect.height < 1) return null;
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
      pressure: pressureOf(event),
    };
  }, []);

  const eraseAt = useCallback((point: BookInkPoint) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const tolerance = Math.max(9 / rect.width, 9 / rect.height);
    for (let i = pageStrokes.length - 1; i >= 0; i -= 1) {
      const annotation = pageStrokes[i];
      if (!annotation.id || erasedInGestureRef.current.has(annotation.id) || !annotation.inkStroke) continue;
      if (hitTestStroke(annotation.inkStroke, point, tolerance)) {
        erasedInGestureRef.current.add(annotation.id);
        onErase(annotation);
        return;
      }
    }
  }, [onErase, pageStrokes]);

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!enabled || event.button !== 0) return;
    if (event.pointerType === 'touch' && !allowFinger) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = readPoint(event.nativeEvent);
    if (!point) return;

    if (tool === 'eraser') {
      erasedInGestureRef.current = new Set();
      eraseAt(point);
      return;
    }
    activeStrokeRef.current = { pointerId: event.pointerId, points: [point] };
    redrawRef.current();
  }, [allowFinger, enabled, eraseAt, readPoint, tool]);

  const handlePointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!enabled || (event.pointerType === 'touch' && !allowFinger)) return;
    event.stopPropagation();
    if (tool === 'eraser' && event.buttons !== 0) {
      const point = readPoint(event.nativeEvent);
      if (point) eraseAt(point);
      return;
    }
    const active = activeStrokeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault();
    const native = event.nativeEvent as PointerEvent & { getCoalescedEvents?: () => PointerEvent[] };
    const events = native.getCoalescedEvents?.() ?? [native];
    for (const sample of events) {
      const point = readPoint(sample);
      if (!point) continue;
      const last = active.points[active.points.length - 1];
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.00045) continue;
      active.points.push(point);
    }
    redrawRef.current();
  }, [allowFinger, enabled, eraseAt, readPoint, tool]);

  const finishStroke = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    event.stopPropagation();
    const active = activeStrokeRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    activeStrokeRef.current = null;
    const rect = canvasRef.current?.getBoundingClientRect();
    const finalPoint = readPoint(event.nativeEvent);
    if (finalPoint) {
      const last = active.points[active.points.length - 1];
      if (!last || Math.hypot(finalPoint.x - last.x, finalPoint.y - last.y) > 0.0002) {
        active.points.push(finalPoint);
      }
    }
    if (rect && active.points.length >= 1) {
      const pixelWidth = tool === 'highlighter' ? Math.max(width, 7) : width;
      onCreate({
        tool: tool === 'highlighter' ? 'highlighter' : 'pen',
        color,
        width: pixelWidth * 1000 / Math.max(1, rect.width),
        points: active.points,
      }, pageNumber);
    }
    redrawRef.current();
  }, [color, onCreate, pageNumber, readPoint, tool, width]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={`Handwriting layer for PDF page ${pageNumber}`}
      className="absolute inset-0 z-[5] h-full w-full"
      style={{
        pointerEvents: enabled ? 'auto' : 'none',
        // When Apple Pencil-only mode is active, ordinary finger gestures must still scroll the PDF.
        touchAction: enabled && allowFinger ? 'none' : 'auto',
        cursor: enabled ? tool === 'eraser' ? 'cell' : 'crosshair' : 'default',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      onClick={(event) => {
        if (!enabled) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onLostPointerCapture={() => {
        activeStrokeRef.current = null;
        redrawRef.current();
      }}
    />
  );
};
