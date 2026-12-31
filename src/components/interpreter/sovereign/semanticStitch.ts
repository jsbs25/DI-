import type { SovereignCaptionItem } from './types.ts';

export interface SemanticTextRun {
  id: string;
  text: string;
  partial: boolean;
  stableText?: string;
  draftText?: string;
  segment: SovereignCaptionItem;
}

export interface SemanticParagraph {
  id: string;
  speakerId: string;
  speakerLabel: string;
  direction: 'A' | 'B';
  sourceLanguage: string;
  targetLanguage: string;
  startMs: number;
  endMs: number;
  sourceRuns: SemanticTextRun[];
  translationRuns: SemanticTextRun[];
  segmentIds: string[];
  isLive: boolean;
  bookmarkKind?: SovereignCaptionItem['bookmarkKind'];
}

const TOPIC_SHIFT_PREFIX =
  /^(?:另一个(?:问题|方面|主题)|接下来(?:我们)?(?:谈|看|讨论)|换一个(?:话题|方面)|另一方面|与此不同|现在转向|最后讨论|转向(?:另一个)?(?:问题|主题)|in contrast|on another topic|moving on|now let(?:'|’)s turn to|another issue|regarding|أما عن|بالانتقال إلى|ومن جهة أخرى|من ناحية أخرى|ننتقل إلى|موضوع آخر)/iu;

const PARAGRAPH_TERMINATOR = /[.!?。！？؟؛…]\s*$/u;
const CJK_CHAR = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u;
const OPENING_PUNCTUATION = /^[,.;:!?，。！？；：、؟؛…)}\]»]/u;

function joinRuns(runs: SemanticTextRun[]): string {
  let output = '';
  for (const run of runs) {
    const next = String(run.text || '').trim();
    if (!next) continue;
    if (!output) {
      output = next;
      continue;
    }
    const left = output.slice(-1);
    const right = next.slice(0, 1);
    const needsSpace =
      !/\s/u.test(left) &&
      !OPENING_PUNCTUATION.test(right) &&
      !(CJK_CHAR.test(left) && CJK_CHAR.test(right));
    output += `${needsSpace ? ' ' : ''}${next}`;
  }
  return output;
}

function explicitTopicShift(previousText: string, nextText: string): boolean {
  const previous = String(previousText || '').trim();
  const next = String(nextText || '').trim();
  return Boolean(previous && next && PARAGRAPH_TERMINATOR.test(previous) && TOPIC_SHIFT_PREFIX.test(next));
}

function canStitch(previous: SemanticParagraph, next: SovereignCaptionItem): boolean {
  if (previous.speakerId !== next.speakerId) return false;
  if (previous.direction !== next.direction) return false;
  if (previous.sourceLanguage !== next.sourceLanguage || previous.targetLanguage !== next.targetLanguage) return false;
  const previousSource = joinRuns(previous.sourceRuns);
  return !explicitTopicShift(previousSource, next.sourceText);
}

function makeRun(segment: SovereignCaptionItem): SemanticTextRun {
  const partial = segment.status === 'partial';
  return {
    id: segment.id,
    text: String(segment.sourceText || ''),
    partial,
    stableText: partial ? String(segment.stablePrefix || '') : undefined,
    draftText: partial ? String(segment.draftSuffix || '') : undefined,
    segment,
  };
}

function makeParagraph(segment: SovereignCaptionItem): SemanticParagraph {
  const run = makeRun(segment);
  return {
    id: segment.id,
    speakerId: segment.speakerId,
    speakerLabel: segment.speakerLabel,
    direction: segment.direction,
    sourceLanguage: segment.sourceLanguage,
    targetLanguage: segment.targetLanguage,
    startMs: segment.startMs,
    endMs: segment.endMs,
    sourceRuns: [run],
    translationRuns: [{
      ...run,
      text: String(segment.translatedText || ''),
    }],
    segmentIds: [segment.id],
    isLive: run.partial,
    bookmarkKind: segment.bookmarkKind,
  };
}

/**
 * Joins ASR segments by speaker and explicit discourse changes, never by elapsed pause.
 * Raw segment identities remain attached to every paragraph for playback, bookmarks and
 * exact timestamp navigation. Revisions replace their original run even after later
 * speakers have started; stale partials cannot overwrite finalized text.
 */
export function stitchSemanticParagraphs(
  items: SovereignCaptionItem[],
): SemanticParagraph[] {
  const ordered = [...items].sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.status !== b.status) return a.status === 'partial' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  const paragraphs: SemanticParagraph[] = [];
  // Segment IDs are stable across the stream. Keep an owner index so late revisions
  // remain O(1) to locate instead of scanning every paragraph in long lectures.
  const segmentOwners = new Map<string, { paragraph: SemanticParagraph; index: number }>();
  for (const item of ordered) {
    const existing = segmentOwners.get(item.id);
    if (existing) {
      const { paragraph: owner, index: existingIndex } = existing;
      const sourceRun = makeRun(item);
      const translationRun = { ...sourceRun, text: String(item.translatedText || '') };
      owner.sourceRuns[existingIndex] = sourceRun;
      owner.translationRuns[existingIndex] = translationRun;
      owner.endMs = Math.max(owner.endMs, item.endMs);
      owner.isLive = owner.sourceRuns.some((run) => run.partial);
      owner.bookmarkKind = item.bookmarkKind || owner.bookmarkKind;
      continue;
    }

    const last = paragraphs[paragraphs.length - 1];
    if (!last || !canStitch(last, item)) {
      const paragraph = makeParagraph(item);
      paragraphs.push(paragraph);
      segmentOwners.set(item.id, { paragraph, index: 0 });
      continue;
    }

    const sourceRun = makeRun(item);
    last.sourceRuns.push(sourceRun);
    last.translationRuns.push({ ...sourceRun, text: String(item.translatedText || '') });
    last.segmentIds.push(item.id);
    segmentOwners.set(item.id, { paragraph: last, index: last.segmentIds.length - 1 });
    last.endMs = Math.max(last.endMs, item.endMs);
    last.isLive = last.isLive || sourceRun.partial;
    last.bookmarkKind = item.bookmarkKind || last.bookmarkKind;
  }

  return paragraphs;
}

export function semanticParagraphText(paragraph: SemanticParagraph, track: 'source' | 'translation'): string {
  const runs = track === 'source' ? paragraph.sourceRuns : paragraph.translationRuns;
  return joinRuns(runs);
}
