export interface LibraryAiRecommendedBook {
  id: string;
  title: string;
  author: string;
  coverImage?: string;
  category: string;
  year?: string;
  language: string;
  chapterCount: number;
}

export interface LibraryAiGlobalBook {
  id: string;
  title: string;
  author?: string;
  description?: string;
  language?: string;
  source?: string;
  sourceName?: string;
  pdfUrl?: string;
  textUrl?: string;
  sourcePageUrl?: string;
  year?: string;
  coverImage?: string;
  savedBookId?: string;
}

export interface LibraryAiStreamPayload {
  action: 'explain' | 'qa' | 'summarize' | 'quotes' | 'quiz' | 'translate' | 'librarian';
  bookId?: string;
  bookTitle?: string;
  author?: string;
  chapterTitle?: string;
  chapterIndex?: number;
  pageNumber?: number;
  passage?: string;
  currentSectionText?: string;
  question?: string;
  lens?: 'standard' | 'simple' | 'metaphor' | 'background' | 'context';
  scope?: 'paragraph' | 'chapter' | 'book';
  targetLang?: 'zh' | 'en' | 'ar';
  pageImageBase64?: string;
  fullBookChunks?: Array<{ label?: string; page?: number; text: string }>;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  lang?: 'zh' | 'en';
}

export interface LibraryAiStreamCallbacks {
  signal?: AbortSignal;
  onMeta?: (meta: { citedSections?: string[]; chunkCount?: number; notice?: string; cached?: boolean }) => void;
  onDelta?: (delta: string, accumulated: string) => void;
  onDone?: (result: {
    text: string;
    citedSections: string[];
    chunkCount: number;
    recommendedBooks: LibraryAiRecommendedBook[];
    globalBooks?: LibraryAiGlobalBook[];
    modelLabel?: string;
    notice?: string;
    ttftMs?: number;
  }) => void;
  onError?: (errorMessage: string) => void;
}

/**
 * Reusable SSE response consumer for Library AI endpoints (`/api/library/ai/stream`,
 * `/api/library/books/:id/ai-reading`, `/api/library/ai/explain-page`).
 */
export async function consumeLibrarySseResponse(
  res: Response,
  callbacks: LibraryAiStreamCallbacks,
  startedAt = Date.now(),
): Promise<string> {
  const { signal, onMeta, onDelta, onDone, onError } = callbacks;
  let accumulated = '';
  let receivedDone = false;
  let ttftMs: number | undefined;

  if (!res.ok) {
    let errMsg = `服务响应异常（${res.status}）`;
    try {
      const j = await res.json();
      if (j?.error) errMsg = String(j.error);
    } catch {
      // ignore non-JSON error body
    }
    onError?.(errMsg);
    return '';
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const data = await res.json().catch(() => ({}));
    const txt = String(
      data?.message?.content || data?.text || data?.answer || data?.explanation || data?.summary || '',
    ).trim();
    if (txt) {
      onDone?.({
        text: txt,
        citedSections: Array.isArray(data?.citedSections) ? data.citedSections : [],
        chunkCount: Number(data?.chunkCount || 0),
        recommendedBooks: Array.isArray(data?.recommendedBooks) ? data.recommendedBooks : [],
        globalBooks: Array.isArray(data?.globalBooks) ? data.globalBooks : [],
        notice: typeof data?.notice === 'string' ? data.notice : undefined,
        ttftMs: Date.now() - startedAt,
      });
      return txt;
    }
    onError?.(data?.error || '阅读助手暂时无法响应，请稍后重试。');
    return '';
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: any = null;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventName === 'meta') {
      onMeta?.({
        citedSections: Array.isArray(parsed?.citedSections) ? parsed.citedSections : undefined,
        chunkCount: typeof parsed?.chunkCount === 'number' ? parsed.chunkCount : undefined,
        notice: typeof parsed?.notice === 'string' ? parsed.notice : undefined,
        cached: Boolean(parsed?.cached),
      });
    } else if (eventName === 'delta') {
      const piece = typeof parsed?.text === 'string' ? parsed.text : '';
      if (piece) {
        if (ttftMs === undefined) ttftMs = Date.now() - startedAt;
        accumulated += piece;
        onDelta?.(piece, accumulated);
      }
    } else if (eventName === 'done') {
      receivedDone = true;
      const finalText =
        typeof parsed?.text === 'string' && parsed.text.trim()
          ? parsed.text.trim()
          : typeof parsed?.message?.content === 'string' && parsed.message.content.trim()
            ? parsed.message.content.trim()
            : accumulated.trim();
      accumulated = finalText;
      onDone?.({
        text: finalText,
        citedSections: Array.isArray(parsed?.citedSections) ? parsed.citedSections : [],
        chunkCount: typeof parsed?.chunkCount === 'number' ? parsed.chunkCount : 0,
        recommendedBooks: Array.isArray(parsed?.recommendedBooks) ? parsed.recommendedBooks : [],
        globalBooks: Array.isArray(parsed?.globalBooks) ? parsed.globalBooks : [],
        modelLabel: typeof parsed?.modelLabel === 'string' ? parsed.modelLabel : undefined,
        notice: typeof parsed?.notice === 'string' ? parsed.notice : undefined,
        ttftMs: ttftMs ?? Date.now() - startedAt,
      });
    } else if (eventName === 'error') {
      receivedDone = true;
      onError?.(String(parsed?.error || '阅读助手响应异常，请稍后重试。'));
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || '';
    for (const block of blocks) {
      if (block.trim()) processBlock(block);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }

  if (!receivedDone) {
    if (accumulated.trim()) {
      onDone?.({
        text: accumulated.trim(),
        citedSections: [],
        chunkCount: 0,
        recommendedBooks: [],
        ttftMs: ttftMs ?? Date.now() - startedAt,
      });
    } else if (!signal?.aborted) {
      onError?.('连接意外中断，未收到完整回复，请重试。');
    }
  }
  return accumulated;
}

/**
 * Lightweight SSE stream consumer for `/api/library/ai/stream`.
 * Propagates real server errors cleanly without masking failures.
 */
export async function streamLibraryAi(
  payload: LibraryAiStreamPayload,
  callbacks: LibraryAiStreamCallbacks,
): Promise<string> {
  const { signal, onError } = callbacks;
  const startedAt = Date.now();

  try {
    const res = await fetch('/api/library/ai/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      credentials: 'include',
      body: JSON.stringify(payload),
      signal,
    });
    return await consumeLibrarySseResponse(res, callbacks, startedAt);
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      return '';
    }
    onError?.(err?.message || '网络连接波动，请稍后重试。');
    return '';
  }
}
