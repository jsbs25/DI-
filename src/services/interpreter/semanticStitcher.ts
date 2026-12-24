/**
 * L1 Semantic Stitching Engine (语义缝合与原地定稿引擎)
 *
 * Eliminates fragmented chat bubbles:
 *  - Never splits a paragraph on brief 0.5s–3s pauses.
 *  - Stitches consecutive utterances from the same speaker into ONE continuous document paragraph.
 *  - Only opens a new paragraph when:
 *      (a) Speaker/role changes,
 *      (b) Explicit topic/discourse transition phrase starts the sentence,
 *      (c) Silence gap >= 9.5s AND previous sentence closed cleanly, OR
 *      (d) Paragraph length exceeds ~320 chars AND previous sentence closed cleanly.
 *  - Flows active streaming speech (livePartial) inline right at the end of the active paragraph
 *    so words smoothly transition from muted draft gray into finalized crisp prose in-place.
 */
import type {
  SovereignCaptionItem,
  StitchedParagraph,
} from '../../components/interpreter/sovereign/types.ts';

const TERMINAL_PUNCT_RE = /[。！？.!?؟»”’]$/;

const TOPIC_SHIFT_RE =
  /^(?:第[二三四五六七八九十百]+[、，,.\s]|接下来|下面我们|另一方面|换个角度|总结一下|最后我们|综上所述|首先|其次|此外|再来看|now let(?:'s| us)|next,|secondly|thirdly|moving on|in conclusion|to summarize|finally,|on the other hand|ثانياً|ثالثاً|أخيراً|ننتقل الآن|خلاصة القول|من ناحية أخرى)/i;

function needsSpaceBetween(prev: string, next: string): boolean {
  if (!prev || !next) return false;
  const lastChar = prev.slice(-1);
  const firstChar = next.slice(0, 1);
  // CJK characters flow directly without inserting ASCII spaces
  const isPrevCjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(lastChar);
  const isNextCjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(firstChar);
  if (isPrevCjk && isNextCjk) return false;
  if (/\s/.test(lastChar) || /\s/.test(firstChar)) return false;
  return true;
}

export function joinFlowText(prev: string, next: string): string {
  const a = String(prev || '').trim();
  const b = String(next || '').trim();
  if (!a) return b;
  if (!b) return a;
  return needsSpaceBetween(a, b) ? `${a} ${b}` : `${a}${b}`;
}

/**
 * Lightweight client-side verbal filler cleaner for display polish (mirrors backend cleaner).
 */
export function cleanSpokenTextLight(raw: string): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  // Remove leading/repeated Chinese verbal hesitations when followed by comma or pause
  s = s.replace(/^(?:嗯+|啊+|呃+|那个|就是说|也就是说|然后呢)[，,\s]+/g, '');
  s = s.replace(/(?:[，,\s])(?:那个|就是说|也就是说|呃+|嗯+)(?=[，,\s])/g, '$1');
  // English leading fillers
  s = s.replace(/^(?:um+|uh+|er+|you know|like)[,\s]+/i, '');
  // Arabic leading fillers
  s = s.replace(/^(?:يعني|آه|اممم)[،,\s]+/g, '');
  s = s.replace(/\s{2,}/g, ' ').trim();
  return s || String(raw || '').trim();
}

export function stitchSegmentsIntoParagraphs(
  segments: SovereignCaptionItem[],
  livePartial: SovereignCaptionItem | null,
  cleanedMap?: Record<string, { source: string; translation: string }>,
): StitchedParagraph[] {
  const paragraphs: StitchedParagraph[] = [];

  for (const seg of segments) {
    const srcText = cleanSpokenTextLight(seg.sourceText);
    const tgtText = cleanSpokenTextLight(seg.translatedText);
    if (!srcText && !tgtText) continue;

    const prev = paragraphs[paragraphs.length - 1];
    let shouldBreak = false;

    if (!prev) {
      shouldBreak = true;
    } else {
      const speakerChanged =
        (prev.direction || 'A') !== (seg.direction || 'A') ||
        prev.speakerId !== seg.speakerId ||
        prev.speakerLabel !== seg.speakerLabel ||
        prev.speakerRole !== seg.speakerRole;

      const prevClosed =
        TERMINAL_PUNCT_RE.test(prev.translatedText.trim()) ||
        TERMINAL_PUNCT_RE.test(prev.sourceText.trim());

      const gapMs = Math.max(0, (seg.startMs || 0) - (prev.endMs || prev.startMs || 0));
      const longPauseClosure = gapMs >= 9500 && prevClosed;
      const lengthClosure =
        (prev.translatedText.length >= 300 || prev.sourceText.length >= 320) && prevClosed;
      const explicitTopicShift =
        TOPIC_SHIFT_RE.test(srcText) || TOPIC_SHIFT_RE.test(tgtText);
      const hardLengthCap = prev.translatedText.length >= 520 || prev.sourceText.length >= 560;

      if (speakerChanged || longPauseClosure || lengthClosure || explicitTopicShift || hardLengthCap) {
        shouldBreak = true;
      }
    }

    if (shouldBreak) {
      paragraphs.push({
        id: `para_${seg.id}`,
        segmentIds: [seg.id],
        direction: seg.direction,
        speakerId: seg.speakerId,
        speakerLabel: seg.speakerLabel,
        speakerRole: seg.speakerRole,
        sourceLanguage: seg.sourceLanguage,
        targetLanguage: seg.targetLanguage,
        sourceText: srcText,
        translatedText: tgtText,
        startMs: seg.startMs,
        endMs: Math.max(seg.endMs || seg.startMs, seg.startMs),
        isLiveStreaming: false,
        bookmarkKind: seg.bookmarkKind,
      });
    } else {
      prev.segmentIds.push(seg.id);
      prev.sourceText = joinFlowText(prev.sourceText, srcText);
      prev.translatedText = joinFlowText(prev.translatedText, tgtText);
      prev.endMs = Math.max(prev.endMs, seg.endMs || seg.startMs);
      if (seg.sourceLanguage && seg.sourceLanguage !== 'auto') {
        prev.sourceLanguage = seg.sourceLanguage;
      }
      if (seg.targetLanguage) {
        prev.targetLanguage = seg.targetLanguage;
      }
      if (seg.bookmarkKind && !prev.bookmarkKind) {
        prev.bookmarkKind = seg.bookmarkKind;
      }
    }
  }

  // Apply AI-polished filler-free text from L2 Cognitive Engine when available
  if (cleanedMap) {
    for (const p of paragraphs) {
      const cleaned = cleanedMap[p.id];
      if (cleaned) {
        if (cleaned.source && cleaned.source.trim().length >= Math.min(8, p.sourceText.length * 0.45)) {
          p.sourceText = cleaned.source.trim();
        }
        if (cleaned.translation && cleaned.translation.trim().length >= Math.min(8, p.translatedText.length * 0.45)) {
          p.translatedText = cleaned.translation.trim();
        }
      }
    }
  }

  // Seamlessly flow livePartial into the trailing open paragraph (In-Place Finalization)
  if (livePartial && (livePartial.sourceText.trim() || livePartial.translatedText.trim())) {
    const prev = paragraphs[paragraphs.length - 1];
    const draftSrc = livePartial.sourceText.trim();
    const draftStable = (livePartial.stablePrefix || '').trim();
    const draftTail = livePartial.stablePrefix
      ? (livePartial.draftSuffix || '')
      : livePartial.translatedText.trim();

    const canStitchIntoPrev =
      Boolean(prev) &&
      (prev.direction || 'A') === (livePartial.direction || 'A') &&
      prev.speakerId === livePartial.speakerId &&
      prev.speakerLabel === livePartial.speakerLabel &&
      prev.translatedText.length < 340 &&
      !TOPIC_SHIFT_RE.test(draftSrc) &&
      !TOPIC_SHIFT_RE.test(draftStable || draftTail);

    if (canStitchIntoPrev && prev) {
      prev.isLiveStreaming = true;
      prev.draftSourceTail = draftSrc;
      prev.draftTranslatedStable = draftStable || undefined;
      prev.draftTranslatedTail = draftTail;
      prev.endMs = Math.max(prev.endMs, livePartial.endMs || livePartial.startMs);
    } else {
      paragraphs.push({
        id: `para_live_${livePartial.id}`,
        segmentIds: [],
        direction: livePartial.direction,
        speakerId: livePartial.speakerId,
        speakerLabel: livePartial.speakerLabel,
        speakerRole: livePartial.speakerRole,
        sourceLanguage: livePartial.sourceLanguage,
        targetLanguage: livePartial.targetLanguage,
        sourceText: '',
        translatedText: '',
        draftSourceTail: draftSrc,
        draftTranslatedStable: draftStable || undefined,
        draftTranslatedTail: draftTail,
        startMs: livePartial.startMs,
        endMs: livePartial.endMs || livePartial.startMs,
        isLiveStreaming: true,
      });
    }
  }

  return paragraphs;
}
