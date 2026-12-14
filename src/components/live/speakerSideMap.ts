import type { SubtitleLine } from '../../../server/live-audio/subtitleManager.ts';

/**
 * Assign stable left/right chat lanes by first-seen speaker identity.
 * Repeated partial/final updates from one speaker keep the same lane.
 */
export function buildSpeakerSideMap(lines: SubtitleLine[]): Record<string, 'left' | 'right'> {
  const sides: Record<string, 'left' | 'right'> = {};
  for (const line of lines) {
    const id = line.speakerId || line.speakerLabel || 'unknown';
    if (sides[id]) continue;
    const speakerIndex = Object.keys(sides).length;
    sides[id] = speakerIndex % 2 === 0 ? 'right' : 'left';
  }
  return sides;
}
