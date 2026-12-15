import type { BookInkPoint, BookInkStroke } from '../types/index.ts';

export function pointToSegmentDistanceSq(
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

/** Hit-test normalized page coordinates; tolerance is also normalized to page width. */
export function hitTestInkStroke(
  stroke: BookInkStroke,
  point: BookInkPoint,
  tolerance: number,
): boolean {
  if (!stroke.points.length || !Number.isFinite(tolerance) || tolerance < 0) return false;
  const limit = tolerance * tolerance;
  if (stroke.points.length === 1) {
    const only = stroke.points[0];
    return (point.x - only.x) ** 2 + (point.y - only.y) ** 2 <= limit;
  }
  for (let i = 1; i < stroke.points.length; i += 1) {
    const a = stroke.points[i - 1];
    const b = stroke.points[i];
    if (pointToSegmentDistanceSq(point.x, point.y, a.x, a.y, b.x, b.y) <= limit) return true;
  }
  return false;
}
