import type { BookInkStroke, BookInkPoint } from '../../src/types/index.ts';

const MAX_INK_POINTS = 4096;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Validate and compact one normalized PDF-page ink stroke before storage.
 * Normalized coordinates preserve alignment across zoom and device pixel ratios.
 */
export function sanitizeBookInkStroke(value: unknown): BookInkStroke | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.tool !== 'pen' && input.tool !== 'highlighter') return null;
  if (typeof input.color !== 'string' || !HEX_COLOR.test(input.color)) return null;
  if (
    typeof input.width !== 'number' ||
    !Number.isFinite(input.width) ||
    input.width < 0.5 ||
    input.width > 40
  ) return null;
  if (
    !Array.isArray(input.points) ||
    input.points.length < 1 ||
    input.points.length > MAX_INK_POINTS
  ) return null;

  const points: BookInkPoint[] = [];
  for (const item of input.points) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const point = item as Record<string, unknown>;
    const x = point.x;
    const y = point.y;
    const pressure = point.pressure;
    if (
      typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1 ||
      typeof y !== 'number' || !Number.isFinite(y) || y < 0 || y > 1 ||
      typeof pressure !== 'number' || !Number.isFinite(pressure) || pressure < 0 || pressure > 1
    ) return null;
    points.push({ x, y, pressure });
  }

  return {
    tool: input.tool,
    color: input.color.toLowerCase(),
    width: input.width,
    points,
  };
}
