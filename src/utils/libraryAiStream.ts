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
  onMeta?: (meta: { citedSections?: string[]; chunkCount?: number }) => void;
  onDelta?: (delta: string, accumulated: string) => void;
  onDone?: (result: {
    text: string;
    citedSections: string[];
    chunkCount: number;
    recommendedBooks: LibraryAiRecommendedBook[];
    globalBooks?: LibraryAiGlobalBook[];
    modelLabel?: string;
  }) => void;
  onError?: (errorMessage: string) => void;
}

/**
 * Lightweight SSE stream consumer for `/api/library/ai/stream`.
 * Propagates real server errors cleanly without masking failures.
 */
export async function streamLibraryAi(
  payload: LibraryAiStreamPayload,
  callbacks: LibraryAiStreamCallbacks
): Promise<string> {
  const { signal, onMeta, onDelta, onDone, onError } = callbacks;
  let accumulated = '';
  let receivedDone = false;

  try {
    const res = await fetch('/api/library/ai/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      let errMsg = `服务响应异常（${res.status}）`;
      try {
        const j = await res.json();
        if (j?.error) errMsg = String(j.error);
      } catch {
        // ignore JSON parse failure on non-JSON error
      }
      onError?.(errMsg);
      return '';
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      const data = await res.json().catch(() => ({}));
      const txt = String(data?.text || data?.answer || data?.explanation || data?.summary || '').trim();
      if (txt) {
        onDone?.({
          text: txt,
          citedSections: Array.isArray(data?.citedSections) ? data.citedSections : [],
          chunkCount: Number(data?.chunkCount || 0),
          recommendedBooks: Array.isArray(data?.recommendedBooks) ? data.recommendedBooks : [],
          globalBooks: Array.isArray(data?.globalBooks) ? data.globalBooks : [],
        });
        return txt;
      }
      onError?.(data?.error || 'ONE AI 暂时无法响应，请稍后重试。');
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
        });
      } else if (eventName === 'delta') {
        const piece = typeof parsed?.text === 'string' ? parsed.text : '';
        if (piece) {
          accumulated += piece;
          onDelta?.(piece, accumulated);
        }
      } else if (eventName === 'done') {
        receivedDone = true;
        const finalText = typeof parsed?.text === 'string' && parsed.text.trim() ? parsed.text.trim() : accumulated.trim();
        accumulated = finalText;
        onDone?.({
          text: finalText,
          citedSections: Array.isArray(parsed?.citedSections) ? parsed.citedSections : [],
          chunkCount: typeof parsed?.chunkCount === 'number' ? parsed.chunkCount : 0,
          recommendedBooks: Array.isArray(parsed?.recommendedBooks) ? parsed.recommendedBooks : [],
          globalBooks: Array.isArray(parsed?.globalBooks) ? parsed.globalBooks : [],
          modelLabel: typeof parsed?.modelLabel === 'string' ? parsed.modelLabel : undefined,
        });
      } else if (eventName === 'error') {
        receivedDone = true;
        onError?.(String(parsed?.error || 'ONE AI 响应异常，请稍后重试。'));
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
        });
      } else if (!signal?.aborted) {
        onError?.('连接意外中断，未收到完整回复，请重试。');
      }
    }
    return accumulated;
  } catch (err: any) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      return accumulated;
    }
    onError?.(err?.message || '网络连接波动，请稍后重试。');
    return '';
  }
}
