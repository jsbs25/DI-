/// <reference lib="webworker" />

/**
 * Dedicated Full-Text Inverted Search Index Web Worker
 * - Builds an incremental CJK + Arabic + Latin normalized inverted token index
 *   off the main thread so book-wide searches run in < 8ms without dropping frames.
 */

export interface SearchIndexUnit {
  unitIndex: number; // chapterIndex (EPUB/text) or 1-based pageNumber (PDF)
  label: string;
  text: string;
  cfi?: string;
}

export interface SearchWorkerHit {
  unitIndex: number;
  label: string;
  snippet: string;
  matchCount: number;
  score: number;
  cfi?: string;
}

interface StoredUnit extends SearchIndexUnit {
  normalizedText: string;
}

interface BookSearchIndex {
  units: Map<number, StoredUnit>;
  postings: Map<string, Set<number>>;
}

const bookIndices = new Map<string, BookSearchIndex>();

function normalizeForSearch(raw: string): string {
  return String(raw || '')
    // Strip Arabic diacritics (tashkeel) and tatweel so Arabic queries match effortlessly
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Normalize Alef / Teh Marbuta variants lightly
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function extractTokens(normalized: string): Set<string> {
  const tokens = new Set<string>();
  // 1. Word tokens (Latin, Cyrillic, Arabic, numbers)
  const words = normalized.match(/[\p{L}\p{N}]{2,}/gu);
  if (words) {
    for (const w of words) {
      tokens.add(w);
      if (w.length >= 4) {
        tokens.add(w.slice(0, 3));
      }
    }
  }
  // 2. CJK bigrams & unigrams so Chinese classical & modern queries hit immediately
  const cjk = normalized.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g);
  if (cjk) {
    for (let i = 0; i < cjk.length; i++) {
      tokens.add(cjk[i]);
      if (i + 1 < cjk.length) {
        tokens.add(cjk[i] + cjk[i + 1]);
      }
    }
  }
  return tokens;
}

function ensureBookIndex(bookId: string): BookSearchIndex {
  let idx = bookIndices.get(bookId);
  if (!idx) {
    idx = { units: new Map(), postings: new Map() };
    bookIndices.set(bookId, idx);
  }
  return idx;
}

function addUnits(bookId: string, units: SearchIndexUnit[], replace = false): number {
  if (replace) {
    bookIndices.delete(bookId);
  }
  const idx = ensureBookIndex(bookId);
  for (const u of units) {
    const normalizedText = normalizeForSearch(u.text);
    idx.units.set(u.unitIndex, { ...u, normalizedText });
    const tokens = extractTokens(normalizedText);
    for (const tok of tokens) {
      let set = idx.postings.get(tok);
      if (!set) {
        set = new Set<number>();
        idx.postings.set(tok, set);
      }
      set.add(u.unitIndex);
    }
  }
  return idx.units.size;
}

function makeSnippet(rawText: string, queryNorm: string): { snippet: string; matchCount: number } {
  const norm = normalizeForSearch(rawText);
  let pos = norm.indexOf(queryNorm);
  if (pos === -1) {
    const words = queryNorm.split(/\s+/).filter(Boolean);
    for (const w of words) {
      const p = norm.indexOf(w);
      if (p !== -1) {
        pos = p;
        break;
      }
    }
  }
  if (pos === -1) {
    return { snippet: rawText.slice(0, 140).trim(), matchCount: 1 };
  }

  let count = 0;
  let cursor = 0;
  while (count < 25) {
    const found = norm.indexOf(queryNorm, cursor);
    if (found === -1) break;
    count++;
    cursor = found + Math.max(1, queryNorm.length);
  }

  const ratio = rawText.length / Math.max(1, norm.length);
  const rawPos = Math.floor(pos * ratio);
  const start = Math.max(0, rawPos - 44);
  const end = Math.min(rawText.length, rawPos + queryNorm.length + 76);
  const snippet =
    (start > 0 ? '…' : '') +
    rawText.slice(start, end).replace(/\s+/g, ' ').trim() +
    (end < rawText.length ? '…' : '');
  return { snippet, matchCount: Math.max(1, count) };
}

function queryBookIndex(bookId: string, rawQuery: string, limit = 60): SearchWorkerHit[] {
  const idx = bookIndices.get(bookId);
  if (!idx) return [];
  const qNorm = normalizeForSearch(rawQuery).trim();
  if (!qNorm) return [];

  const qTokens = Array.from(extractTokens(qNorm));
  let candidateUnitIds: number[] = [];

  if (qTokens.length > 0) {
    // Intersect posting lists starting with smallest bucket
    const sortedBuckets = qTokens
      .map((t) => idx.postings.get(t))
      .filter((s): s is Set<number> => Boolean(s && s.size > 0))
      .sort((a, b) => a.size - b.size);

    if (sortedBuckets.length > 0) {
      const first = sortedBuckets[0];
      const candidates: number[] = [];
      for (const uid of first) {
        if (sortedBuckets.every((b) => b.has(uid))) {
          candidates.push(uid);
        }
      }
      candidateUnitIds = candidates.length > 0 ? candidates : Array.from(first);
    }
  }

  if (candidateUnitIds.length === 0 && qNorm.length <= 2) {
    candidateUnitIds = Array.from(idx.units.keys());
  }

  const hits: SearchWorkerHit[] = [];
  for (const uid of candidateUnitIds) {
    const unit = idx.units.get(uid);
    if (!unit) continue;
    const directIdx = unit.normalizedText.indexOf(qNorm);
    if (directIdx === -1) continue;
    const { snippet, matchCount } = makeSnippet(unit.text, qNorm);
    hits.push({
      unitIndex: unit.unitIndex,
      label: unit.label,
      snippet,
      matchCount,
      score: matchCount * 10 + (directIdx < 400 ? 5 : 0),
      cfi: unit.cfi,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.unitIndex - b.unitIndex);
  return hits.slice(0, limit);
}

self.onmessage = (event: MessageEvent) => {
  const { id, action, payload } = event.data || {};
  if (!id) return;

  try {
    if (action === 'ping') {
      self.postMessage({ id, type: 'result', result: { ok: true } });
      return;
    }
    if (action === 'indexUnits') {
      const count = addUnits(
        String(payload.bookId || ''),
        Array.isArray(payload.units) ? payload.units : [],
        Boolean(payload.replace)
      );
      self.postMessage({ id, type: 'result', result: { count } });
      return;
    }
    if (action === 'search') {
      const hits = queryBookIndex(
        String(payload.bookId || ''),
        String(payload.query || ''),
        Number(payload.limit) || 60
      );
      self.postMessage({ id, type: 'result', result: { hits } });
      return;
    }
    if (action === 'drop') {
      bookIndices.delete(String(payload.bookId || ''));
      self.postMessage({ id, type: 'result', result: { ok: true } });
      return;
    }
    throw new Error(`Unknown search worker action: ${action}`);
  } catch (err: any) {
    self.postMessage({
      id,
      type: 'error',
      error: err?.message || 'Search worker failure',
    });
  }
};
