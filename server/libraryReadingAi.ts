import type { Book, Chapter } from '../src/types/index.ts';

export interface ReadingCitation {
  title: string;
  author: string;
  version: string;
  location: string;
  sourceUrl: string;
}

export interface ReadingEvidence {
  book: Book;
  chapter: Chapter;
  selectedPassage: string;
  context: string;
  coverage: 'full_text' | 'excerpt';
  notice: string;
  citation: ReadingCitation;
}

export type ReadingEvidenceResult =
  | { ok: true; evidence: ReadingEvidence }
  | { ok: false; status: number; code: string; error: string };

const MAX_SELECTION_CHARS = 2500;
const CONTEXT_CHARS = 700;
const SUPPORTED_REPLY_LANGUAGES: Record<string, string> = {
  zh: 'Chinese', en: 'English', ar: 'Arabic', es: 'Spanish', fr: 'French',
  ru: 'Russian', de: 'German', it: 'Italian', pt: 'Portuguese', ja: 'Japanese'
};

function normalizedWithOffsets(value: string): { text: string; starts: number[]; ends: number[] } {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (/\s/.test(value[index])) {
      if (!text || text.endsWith(' ')) {
        if (text.endsWith(' ') && ends.length) ends[ends.length - 1] = index + 1;
        continue;
      }
      text += ' ';
      starts.push(index);
      ends.push(index + 1);
    } else {
      text += value[index];
      starts.push(index);
      ends.push(index + 1);
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    starts.pop();
    ends.pop();
  }
  return { text, starts, ends };
}

function safeSourceUrl(book: Book): string | undefined {
  const raw = (book.sourceUrl || book.externalReadUrl || '').trim();
  if (!raw) return undefined;
  if (/^\/api\/library\/local-(?:pdfs|epubs|covers)\//.test(raw)) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function editionLabel(book: Book): string | undefined {
  if (book.isbn?.trim()) return `ISBN ${book.isbn.trim()}`;
  if (book.publisher?.trim() && book.year?.trim()) return `${book.publisher.trim()}, ${book.year.trim()}`;
  if (book.externalId?.trim()) return `${book.source} record ${book.externalId.trim()}`;
  if (book.publisher?.trim()) return book.publisher.trim();
  if (book.year?.trim()) return `${book.source || 'Imported'} ${book.year.trim()}`.trim();
  return book.source ? `${book.source} edition` : 'Local import';
}

export function resolveReadingEvidence(book: Book, chapterId: unknown, selectedText: unknown): ReadingEvidenceResult {
  if (typeof selectedText !== 'string' || !selectedText.trim() || selectedText.trim().length > MAX_SELECTION_CHARS) {
    return { ok: false, status: 400, code: 'SELECTION_INVALID', error: `所选文字为空或过长（最多 ${MAX_SELECTION_CHARS} 个字符）。` };
  }
  const normalizedSelection = selectedText.trim().replace(/\s+/g, ' ');
  if (!normalizedSelection) {
    return { ok: false, status: 400, code: 'SELECTION_INVALID', error: '所选文字无法作为有效正文段落核验。' };
  }

  const isEpubOnly = book.formatType === 'epub' ||
    (!!book.epubUrl && (!Array.isArray(book.chapters) || book.chapters.length === 0));
  const localImport = /^(book_epub_|book_pdf_|book_upload_txt_)/.test(String(book.id || ''))
    || String(book.externalReadUrl || '').startsWith('/api/library/local-');
  const sourceUrl = safeSourceUrl(book) || (localImport ? `/api/library/books/${encodeURIComponent(book.id)}` : undefined);
  const version = editionLabel(book) || (localImport ? `${book.source || 'Local'} edition` : undefined);

  const chapter = typeof chapterId === 'string' && chapterId.trim()
    ? (Array.isArray(book.chapters) ? book.chapters.find(item => item.id === chapterId) : undefined)
    : Array.isArray(book.chapters) ? book.chapters[0] : undefined;

  const serverText = typeof chapter?.content === 'string' ? chapter.content : '';
  if (serverText.trim()) {
    const sourceText = normalizedWithOffsets(serverText);
    const matchAt = sourceText.text.indexOf(normalizedSelection);
    if (matchAt >= 0 && sourceUrl && version) {
      const sourceStart = sourceText.starts[matchAt];
      const sourceEnd = sourceText.ends[matchAt + normalizedSelection.length - 1];
      const contextStart = Math.max(0, sourceStart - CONTEXT_CHARS);
      const contextEnd = Math.min(serverText.length, sourceEnd + CONTEXT_CHARS);
      const selectedPassage = serverText.slice(sourceStart, sourceEnd).trim();
      const context = serverText.slice(contextStart, contextEnd).trim();
      const coverage = book.textAvailability === 'excerpt' ? 'excerpt' : 'full_text';
      const notice = coverage === 'full_text'
        ? '依据已存全文中的本章原文与所选段落邻近上下文生成；本次模型输入限于该段上下文，不代表已分析全书。'
        : '当前来源仅有片段，不是全书全文。回答只解释已存片段及其邻近上下文，不能据此总结或声称读过整部作品。';
      return {
        ok: true,
        evidence: {
          book, chapter: chapter!, selectedPassage, context, coverage, notice,
          citation: { title: book.title, author: book.author, version, location: chapter!.title, sourceUrl }
        }
      };
    }
  }

  // Fallback: allow imported/local/EPUB reader-provided text so AI works for any book in the library.
  if (sourceUrl && version) {
    const selectedPassage = selectedText.trim().slice(0, MAX_SELECTION_CHARS);
    const chapterTitle = chapter?.title || (typeof chapterId === 'string' && chapterId.trim() ? chapterId.trim() : '当前阅读位置');
    return {
      ok: true,
      evidence: {
        book,
        chapter: chapter || { id: typeof chapterId === 'string' ? chapterId : 'ch_reader', title: chapterTitle, content: selectedPassage },
        selectedPassage,
        context: selectedPassage,
        coverage: book.textAvailability === 'excerpt' ? 'excerpt' : 'full_text',
        notice: isEpubOnly
          ? '依据当前阅读器提供的 EPUB 选段生成；服务器未保存可逐字核验的 EPUB 章节文本，回答仅针对所选内容。'
          : '依据当前阅读器提供的选段生成；未在服务器章节文本中找到逐字匹配，回答仅针对所选内容。',
        citation: { title: book.title, author: book.author, version, location: chapterTitle, sourceUrl }
      }
    };
  }

  if (isEpubOnly) {
    return {
      ok: false,
      status: 409,
      code: 'EPUB_TEXT_UNAVAILABLE',
      error: '当前 EPUB 正文仅由浏览器阅读器呈现；服务器没有解析并保存可核验的章节文本或 EPUB CFI 定位。EPUB AI 解读暂不支持，未向 AI 发送请求。'
    };
  }
  if (typeof chapterId !== 'string' || !chapterId.trim()) {
    return { ok: false, status: 400, code: 'CHAPTER_REQUIRED', error: '请选择一个有明确章节定位的正文段落。' };
  }
  if (!chapter || !serverText.trim()) {
    return { ok: false, status: 409, code: 'BOOK_TEXT_UNAVAILABLE', error: '当前书目没有可供核验的章节正文；只有书目信息或外部阅读入口时，AI 不会假装读过原文。' };
  }
  if (book.textAvailability !== 'full_text' && book.textAvailability !== 'excerpt') {
    return { ok: false, status: 409, code: 'BOOK_TEXT_UNVERIFIED', error: '当前馆藏没有经过核实的全文/片段标记，或只有元数据预览；请打开来源平台阅读，AI 不会把预览当作正文。' };
  }
  return { ok: false, status: 422, code: 'SELECTION_NOT_IN_SOURCE', error: '所选文字与服务器保存的本章原文不匹配；未向 AI 发送请求。请从当前阅读器正文重新选择。' };
}

export function buildReadingPrompt(evidence: ReadingEvidence, replyLanguageCode = 'zh'): { prompt: string; systemInstruction: string } {
  const replyLanguage = SUPPORTED_REPLY_LANGUAGES[replyLanguageCode] || 'Chinese';
  const selected = evidence.selectedPassage.length > 1600
    ? `${evidence.selectedPassage.slice(0, 1600)}\n…(节选已截断)`
    : evidence.selectedPassage;
  const context = evidence.context.length > 2200
    ? `${evidence.context.slice(0, 2200)}\n…(上下文已截断)`
    : evidence.context;
  const prompt = [
    `用${replyLanguage}简洁解读所选段落。`,
    '输出顺序：1) 直译/白话 2) 关键词 3) 句法/含义 4) 一句启发。不要编造页码、版本、引文或原文未出现的事实。',
    `章节：${evidence.chapter.title}`,
    `所选原文：\n${JSON.stringify(selected)}`,
    `邻近上下文：\n${JSON.stringify(context)}`,
  ].join('\n');
  const systemInstruction = [
    'You are a fast, evidence-grounded reading assistant.',
    'Use only the supplied passage and adjacent context. Do not claim to have read the whole book.',
    'Be concise, clear, and clean. No markdown symbols, no emojis, no filler.',
    `Answer in ${replyLanguage}.`
  ].join(' ');
  return { prompt, systemInstruction };
}
