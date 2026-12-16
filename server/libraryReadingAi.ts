import type { Book, BookReadingPosition, Chapter } from '../src/types/index.ts';
import { buildClockPromptSection } from '../src/utils/clockContext.ts';
import { IDENTITY_LOCK_PROMPT_EN } from './ai/identityLock.ts';
import { CONFIDENTIALITY_LOCK_PROMPT_EN } from './ai/confidentialityLock.ts';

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

const MAX_SELECTION_CHARS = 4000;
const CONTEXT_CHARS = 1200;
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

export function resolveReadingEvidence(
  book: Book,
  chapterId: unknown,
  selectedText: unknown,
  contextText?: unknown
): ReadingEvidenceResult {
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

  // Fallback: allow imported/local/EPUB/PDF reader-provided text so AI works for any book in the library.
  if (sourceUrl && version) {
    const selectedPassage = selectedText.trim().slice(0, MAX_SELECTION_CHARS);
    const suppliedContext =
      typeof contextText === 'string' && contextText.trim().length > selectedPassage.length
        ? contextText.trim().slice(0, CONTEXT_CHARS * 2)
        : selectedPassage;
    const chapterTitle = chapter?.title || (typeof chapterId === 'string' && chapterId.trim() ? chapterId.trim() : '当前阅读位置');
    return {
      ok: true,
      evidence: {
        book,
        chapter: chapter || { id: typeof chapterId === 'string' ? chapterId : 'ch_reader', title: chapterTitle, content: suppliedContext },
        selectedPassage,
        context: suppliedContext,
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

export type ReadingAiAction =
  | 'explain'
  | 'translate'
  | 'fact_check'
  | 'vocabulary'
  | 'grammar'
  | 'arabic_grammar'
  | 'background'
  | 'summarize'
  | 'ask'
  | 'study_material';

export type LibraryTranslationStyle = 'idiomatic' | 'literal' | 'academic';

export interface BuildReadingPromptOptions {
  action?: ReadingAiAction;
  question?: string;
  targetLanguage?: string;
  translationStyle?: LibraryTranslationStyle;
  pageNumber?: number;
  readerLocation?: BookReadingPosition;
  readerFormat?: 'epub' | 'pdf' | 'text';
}

export function buildReadingPrompt(
  evidence: ReadingEvidence,
  replyLanguageCode = 'zh',
  options?: BuildReadingPromptOptions
): { prompt: string; systemInstruction: string } {
  const replyLanguage = SUPPORTED_REPLY_LANGUAGES[replyLanguageCode] || 'Chinese';
  const action: ReadingAiAction = options?.action || 'explain';
  const targetCode = options?.targetLanguage || replyLanguageCode || 'zh';
  const targetLang = options?.targetLanguage
    ? (SUPPORTED_REPLY_LANGUAGES[options.targetLanguage] || options.targetLanguage)
    : replyLanguage;
  const translationStyle: LibraryTranslationStyle =
    options?.translationStyle === 'literal' || options?.translationStyle === 'academic'
      ? options.translationStyle
      : 'idiomatic';
  const userQuestion = typeof options?.question === 'string' ? options.question.trim().slice(0, 800) : '';
  const pageHint = typeof options?.pageNumber === 'number' && options.pageNumber > 0
    ? ` · 第 ${options.pageNumber} 页`
    : '';
  const locationHint = options?.readerLocation
    ? options.readerLocation.type === 'epub-cfi'
      ? ` · EPUB CFI ${options.readerLocation.cfi.slice(0, 180)}`
      : options.readerLocation.type === 'pdf-page'
        ? ` · PDF 第 ${options.readerLocation.page}${options.readerLocation.pageCount ? ` / ${options.readerLocation.pageCount}` : ''} 页`
        : ` · 段落 ${options.readerLocation.segmentId || options.readerLocation.segmentIndex || '未知'}，字符偏移 ${options.readerLocation.offset}`
    : '';

  let taskDirective = [
    `请用自然温暖的${replyLanguage}，像坐在灯下一起共读的好友一样，把用户选出的这段书页讲透、讲活。`,
    '顺着这段话自然讲清楚：如果涉及外语或古语先给地道传神的翻译，再点破关键表达与语境里的深意，让人一读就豁然开朗。',
  ].join('\n');

  switch (action) {
    case 'translate': {
      const styleDirective =
        translationStyle === 'literal'
          ? '采用「逐句直译对照」方式：保留原文语序与核心词义，每句先给原文关键片段再给精准直译，帮助读者看懂语言结构。'
          : translationStyle === 'academic'
            ? '采用「学术严谨」译风：术语规范统一、逻辑严密，首次出现的重要专名或古典术语可在括号内保留原文词形。'
            : '采用出版级「信、达、雅」精译标准：彻底杜绝生硬直译与翻译腔，忠实还原语气张力、修辞意象与深层语境。';
      taskDirective = `请将所选原文精准翻译为${targetLang}。${styleDirective}\n先直接输出完整译文正文；若涉及典故、习语、专有名词或经典术语，另起一段用简明注脚点出出处与真实含义。`;
      break;
    }
    case 'fact_check':
      taskDirective = `请用${replyLanguage}对所选原文进行严谨的「AI 查证与出处核验」：\n1）先给出一句明确核验结论（区分：可证史实 / 存在争议或出入 / 属作者个人观点或修辞 / 证据不足）；\n2）梳理这段话在当前书内上下文里的原意，严格区分「书内原话」与「书外背景知识」；\n3）对涉及的年代、人名、典故、引文或数据逐点查证，拿不准的明确标注待考，绝不编造页码或虚假出处。`;
      break;
    case 'vocabulary':
      taskDirective = `请用${replyLanguage}为所选原文中的核心生词、专有名词或经典表达做精炼词汇解析：列出词条、读音/词根（若为阿拉伯语请标注完整标音 Tashkeel、词根 الجذر 与词性）、在本句中的确切含义、高频搭配及一个简短双语例句。`;
      break;
    case 'grammar':
      taskDirective = `请用${replyLanguage}清晰解析所选句子的语法结构、句式成分与修辞逻辑，让读者既看懂主谓宾/从句关系，也体会作者为何这样组织句子。`;
      break;
    case 'arabic_grammar':
      taskDirective = `请用${replyLanguage}对所选阿拉伯语文本进行专业而易懂的语言学解析：1）地道意译；2）重点词的完整标音（التشكيل）、词根（الجذر）与词形变化（الصرف）；3）关键句法成分与格位分析（الإعراب）；4）如有古典修辞或语境细微差别，简要点明。`;
      break;
    case 'background':
      taskDirective = `请用${replyLanguage}结合所选原文与邻近上下文，阐释这段内容背后的思想脉络、历史或文化语境，以及作者的立场与用意。凡涉及原文之外的背景常识，请明确区分哪些来自当前文本、哪些是一般历史文化背景。`;
      break;
    case 'summarize':
      taskDirective = `请用${replyLanguage}对所选章节或段落做凝练清晰的结构化摘要：提炼核心论点/情节、关键概念与逻辑脉络，严格忠于给定文本，不推断未给出的章节。`;
      break;
    case 'study_material':
      taskDirective = `请用${replyLanguage}将所选章节或段落转化为一份高质量学习材料，包含：1）核心要点（3–5条）；2）值得记忆的重点词汇/概念（含简洁释义）；3）2–3道启发思考的自测题与参考提示。所有内容严格基于所提供文本。`;
      break;
    case 'ask':
      taskDirective = userQuestion
        ? `请用${replyLanguage}紧扣所选原文和邻近上下文，直接、清晰、真诚地回答读者的提问：「${userQuestion}」。`
        : taskDirective;
      break;
    default:
      break;
  }

  const prompt = [
    taskDirective,
    '所有结论严格忠于下面提供的原文与邻近上下文；如果片段信息不足，坦诚温柔说明即可，不要编造页码、未读章节或引文。',
    `书名：《${evidence.book.title}》 · 作者：${evidence.book.author}`,
    `章节定位：${evidence.chapter.title}${pageHint}${locationHint}`,
    `阅读格式：${options?.readerFormat || 'unknown'}`,
    '定位信息仅用于指明当前阅读位置；不得据此推断未提供的正文内容。',
    '所选原文（来自已核验的正文）：',
    JSON.stringify(evidence.selectedPassage),
    '邻近上下文（同一章节）：',
    JSON.stringify(evidence.context),
  ].join('\n');

  const needsSimplifiedZh = replyLanguageCode === 'zh' || (action === 'translate' && targetCode === 'zh');

  const systemInstruction = [
    'You are a deeply warm, insightful, real human reading companion and scholar-friend sitting beside the reader by lamplight.',
    'Speak with genuine human warmth, literary sensitivity, and effortless clarity—never dry, mechanical, or robotic.',
    'Stay strictly faithful to the supplied source passage and its adjacent context as evidence for claims about this book.',
    'Do not claim to have read the whole book. Do not infer missing text, page numbers, editions, or citations.',
    'Output clean, readable prose without stiff AI clichés.',
    `Answer in ${replyLanguage}.`,
    needsSimplifiedZh ? 'Strictly output Simplified Chinese (简体中文) only; never output Traditional Chinese characters.' : '',
    // 时钟段（2026-12-01 日期说错修复）：涉及今天/日期的问题以系统时钟为准
    buildClockPromptSection(new Date(), undefined, 'en'),
    IDENTITY_LOCK_PROMPT_EN,
    CONFIDENTIALITY_LOCK_PROMPT_EN,
  ]
    .filter(Boolean)
    .join(' ');
  return { prompt, systemInstruction };
}
