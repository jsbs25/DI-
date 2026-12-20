/**
 * EARTH ONE — Formal Published Book Quality Filter
 *
 * Strictly filters out non-book internet clutter (magazines, journals,
 * newspapers, bulletins, annual reports, catalogs, theses, exam papers,
 * court rulings, lecture slides, pamphlets, raw scan filenames, etc.) so
 * the Digital Library ONLY surfaces authentic, formal published books.
 */

export interface BookQualityCandidate {
  title?: string | null;
  author?: string | null;
  description?: string | null;
  subject?: string | string[] | null;
  collection?: string | string[] | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  pageCount?: number | null;
  mediaType?: string | null;
  source?: string | null;
}

// Minimum PDF size for a genuine published book (filters out 1-page flyers, covers, stubs)
export const MIN_FORMAL_BOOK_PDF_BYTES = 260 * 1024;
export const MIN_TEXT_BOOK_PDF_BYTES = 160 * 1024;

// Hard-reject title patterns: periodicals, newspapers, legal filings, exams, flyers, raw dumps
const NON_BOOK_TITLE_PATTERNS: RegExp[] = [
  // Chinese non-book documents & periodicals
  /(?:杂志|期刊|学报|周刊|月刊|季刊|双月刊|半月刊|旬刊|日报|晚报|晨报|早报|画报|文摘|报刊|简报|公报|通报|快报|专刊|增刊|特刊|副刊)/,
  /(?:年鉴|年报|年度报告|统计年鉴|工作报告|调查报告|研究报告|评估报告|审计报告|财务报告|调研报告|白皮书|蓝皮书)/,
  /(?:判决书|裁定书|起诉书|民事一审|民事二审|刑事一审|仲裁裁决|合同纠纷|行政处罚|听证会|法律意见书)/,
  /(?:硕士学位论文|博士学位论文|毕业论文|学位论文|开题报告|答辩|课程设计|实验报告|实习报告|实训报告)/,
  /(?:试卷|真题|模拟题|模拟试卷|习题集答案|课后答案|参考答案|考试大纲|考点汇总|押题|冲刺卷|练习册|作业本|寒假作业|暑假作业)/,
  /(?:课件|教案|讲义|演示文稿|PPT|教学大纲|课程表|招生简章|考试指南|复习提纲|笔记整理|思维导图)/,
  /(?:产品手册|用户手册|使用说明书|操作指南|安装指南|维护手册|规格书|价目表|宣传册|折页|海报|通知|公告|启事|会议纪要|议程|名录|通讯录|花名册|时刻表|日程表|黄历|日历|挂历|台历)/,
  /(?:第\s*\d+\s*期|总第\s*\d+\s*期|\d{4}\s*年第\s*\d+\s*期|\bNo\.\s*\d+\b|\bIssue\s*\d+\b)/i,

  // English non-book documents & periodicals
  /\b(?:magazine|journal|newspaper|gazette|bulletin|newsletter|periodical|almanac|calendar|yearbook|annual\s+report|quarterly|monthly|weekly|biweekly|daily\s+news)\b/i,
  /\b(?:proceedings\s+of|conference\s+paper|symposium|colloquium|minutes\s+of|congressional\s+record|federal\s+register|hearing\s+before|committee\s+on|senate\s+report|house\s+report)\b/i,
  /\b(?:dissertation|master'?s\s+thesis|doctoral\s+thesis|ph\.?\s*d\.?\s+thesis|bachelor\s+thesis|term\s+paper|working\s+paper|technical\s+report|white\s+paper)\b/i,
  /\b(?:catalog(?:ue)?|directory|price\s+list|brochure|pamphlet|leaflet|flyer|poster|syllabus|worksheet|workbook|exam\s+paper|question\s+paper|answer\s+key|lecture\s+notes|lecture\s+slides|cheat\s+sheet)\b/i,
  /\b(?:user'?s?\s+manual|owner'?s?\s+manual|service\s+manual|repair\s+manual|instruction\s+manual|datasheet|specification\s+sheet|press\s+release|invoice|receipt|form\s+\d+|tax\s+form)\b/i,

  // Arabic non-book documents & periodicals
  /(?:مجلة|جريدة|صحيفة|نشرة\s+دورية|تقرير\s+سنوي|التقرير\s+السنوي|وقائع\s+مؤتمر|أطروحة\s+دكتوراه|رسالة\s+ماجستير|رسالة\s+دكتوراه|امتحان|اختبار|كتالوج|دليل\s+المستخدم|كراس\s+الشروط|الجريدة\s+الرسمية|الوقائع\s+المصرية)/,

  // Raw file dumps, bulk packs, video/audio uploads, scan artifact names, URLs, placeholders
  /\.(?:pdf|djvu|epub|mobi|docx?|xlsx?|pptx?|txt|zip|rar|7z|jpe?g|png|tiff?)\b/i,
  /^(?:img|dsc|doc|scan|file|page|book|pdf|ebook|upload|archive|untitled|document|新建文档|未命名|扫描件|副本)[_\-\s\d]*$/i,
  /(?:^|[_\-\s])(?:scan\d+|img_\d+|doc_\d+|ocr_only|raw_scan|watermarked|sample_only)(?:[_\-\s]|$)/i,
  /(?:打包下载|百度网盘|资源合集|电子书合集|书单合集|有声书|听书|朗读版|精讲视频|解说视频|\d{2,4}\s*(?:本|册|部)(?:\s|$|合集|打包|全集))/i,
  /(?:https?:\/\/|www\.|\.com\b|\.org\b|\.net\b)/i,
  /\b[0-9a-f]{12,}\b/i,
  /^\d{4}[-_/]\d{1,2}[-_/]\d{1,2}/,
];

// Subject / collection terms that indicate non-book archival items
const NON_BOOK_METADATA_RE =
  /\b(?:periodicals?|newspapers?|magazines?|newsletters?|bulletins?|government\s+documents?|congressional\s+hearings?|dissertations?|theses|ephemera|pamphlets?|catalogs?|directories|advertisements?|trade\s+catalogs?|comic\s+books?|zines?|yearbooks?|manuals?)\b|期刊|杂志|报纸|公报|学位论文|年鉴|宣传册|说明书/i;

// Unacceptable garbage/spam uploader handles masquerading as author
const GARBAGE_AUTHOR_RE =
  /^(?:admin|uploader|user\d+|guest|test|unknown\s+uploader|scanner|digitizer|google\s+books\s+scanner|pdf\s+uploader)$/i;

/** Clean noisy filename/edition debris from book display titles */
export function cleanFormalBookTitle(rawTitle: string): string {
  let t = String(rawTitle || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\.(?:pdf|djvu|epub|txt)$/i, '')
    .trim()
    .replace(
      /^\s*[\[【(（]\s*(?:高清|扫描|影印|文字|完整|精排|全本|电子书|PDF|EPUB|OCR|版|\s)+\s*[\]】)）]\s*/gi,
      ''
    )
    .replace(
      /\s*[\[【(（]\s*(?:高清|扫描|影印|文字|完整|精排|全本|电子书|PDF|EPUB|OCR|版|\s)+\s*[\]】)）]\s*$/gi,
      ''
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (t.length > 96) {
    t = t.slice(0, 94).trim();
  }
  return t;
}

/**
 * Returns true if the candidate metadata passes strict formal published-book
 * quality gates. Rejects periodicals, newspapers, bulletins, legal filings,
 * theses, exams, slides, manuals, flyers, and raw uncurated file dumps.
 */
export function isFormalPublishedBook(input: BookQualityCandidate): boolean {
  const rawTitle = String(input.title || '').trim();
  if (rawTitle.length < 2 || rawTitle.length > 140) return false;

  // Reject pure numbers, symbols, or date stamps
  if (/^[\d\s._\-/()[\]—–·:;!?@#%^&*+=]+$/.test(rawTitle)) return false;

  // Reject titles with excessive digits (> 40% digits in a title >= 8 chars usually means serial numbers/issue logs)
  const compact = rawTitle.replace(/\s+/g, '');
  const digitCount = (compact.match(/\d/g) || []).length;
  if (compact.length >= 8 && digitCount / compact.length > 0.4) return false;

  // Reject titles with excessive underscores or pipe separators (raw filename dumps)
  const underscoreCount = (rawTitle.match(/_/g) || []).length;
  if (underscoreCount >= 3) return false;

  // Check hard-reject patterns on title
  for (const re of NON_BOOK_TITLE_PATTERNS) {
    if (re.test(rawTitle)) return false;
  }

  // Check subject & collection metadata for periodicals/theses/ephemera
  const subjectText = Array.isArray(input.subject)
    ? input.subject.join(' ')
    : String(input.subject || '');
  const collectionText = Array.isArray(input.collection)
    ? input.collection.join(' ')
    : String(input.collection || '');
  const metaBlob = `${subjectText} ${collectionText}`.trim();
  if (metaBlob && NON_BOOK_METADATA_RE.test(metaBlob)) {
    return false;
  }

  // Check description for obvious non-book markers (only strong signals in opening 200 chars)
  const descHead = String(input.description || '').slice(0, 220);
  if (
    descHead &&
    /\b(?:monthly\s+magazine|weekly\s+newspaper|annual\s+report\s+of|submitted\s+in\s+partial\s+fulfillment\s+of\s+the\s+requirements\s+for\s+the\s+degree|official\s+gazette|court\s+of\s+appeals)\b|本刊为|主办单位.*编辑部|硕士学位论文|博士学位论文|民事判决书/i.test(
      descHead
    )
  ) {
    return false;
  }

  // Check filename if provided (reject cover-only, sample-only, flyer, slides)
  const fileName = String(input.fileName || '').trim();
  if (fileName) {
    const base = fileName.split('/').pop() || fileName;
    if (
      /(?:^|[_\-.\s])(cover|ghilaf|front|titlepage|sample|excerpt|flyer|brochure|slides|ppt|exam|syllabus)(?:[_\-.\s.]|$)/i.test(
        base
      )
    ) {
      return false;
    }
  }

  // Enforce real book PDF file size when known
  if (typeof input.fileSizeBytes === 'number' && input.fileSizeBytes > 0) {
    if (input.fileSizeBytes < MIN_TEXT_BOOK_PDF_BYTES) {
      return false;
    }
  }

  // Reject tiny pamphlets (< 24 pages when page count is explicitly known)
  if (typeof input.pageCount === 'number' && input.pageCount > 0 && input.pageCount < 20) {
    return false;
  }

  // Reject garbage uploader handles when clearly automated spam
  const author = String(input.author || '').trim();
  if (author && GARBAGE_AUTHOR_RE.test(author)) {
    return false;
  }

  return true;
}

/**
 * Checks whether an Internet Archive file entry represents a full, legitimate
 * non-encrypted book PDF (not a cover image PDF, encrypted loan, or tiny flyer).
 */
export function isFormalArchivePdfFile(file: {
  name?: string;
  format?: string;
  size?: number | string;
}): boolean {
  const name = String(file?.name || '').trim();
  if (!name || !/\.pdf$/i.test(name)) return false;
  const fmt = String(file?.format || '');
  if (/encrypted/i.test(fmt)) return false;

  const base = name.split('/').pop() || name;
  if (
    /^0{2,}[_\-.\s]/i.test(base) ||
    /^0+\.pdf$/i.test(base) ||
    /(^|[_\-.\s])(cover|ghilaf|front|titlepage|wagheha|fihris_00|00_cover|sample|preview)([_\-.\s.]|$)/i.test(base)
  ) {
    return false;
  }

  const bytes = Number(file?.size || 0);
  const isTextPdf = /text\s+pdf/i.test(fmt);
  const minBytes = isTextPdf ? MIN_TEXT_BOOK_PDF_BYTES : MIN_FORMAL_BOOK_PDF_BYTES;
  if (bytes > 0 && bytes < minBytes) return false;
  return bytes >= minBytes;
}

/**
 * Scores a formal book candidate so well-documented, published editions
 * (named author, publication year, clean title) rank ahead of sparse records.
 */
export function scoreFormalBookQuality(input: BookQualityCandidate): number {
  let score = 0;
  const title = cleanFormalBookTitle(String(input.title || ''));
  if (title.length >= 2 && title.length <= 42) score += 3;
  else if (title.length <= 72) score += 1;

  const author = String(input.author || '').trim();
  if (
    author &&
    author.length >= 2 &&
    !/^(?:unknown|anonymous|internet\s+archive|世界数字图书馆藏|مكتبة\s+العالم)/i.test(author)
  ) {
    score += 4;
  }

  if (typeof input.fileSizeBytes === 'number') {
    if (input.fileSizeBytes >= 600 * 1024 && input.fileSizeBytes <= 65 * 1024 * 1024) {
      score += 3;
    } else if (input.fileSizeBytes >= MIN_FORMAL_BOOK_PDF_BYTES) {
      score += 1;
    }
  }

  if (input.source === 'wikisource' || input.source === 'gutenberg' || input.source === 'openlibrary') {
    score += 2;
  }
  return score;
}

/** Archive.org Lucene exclusion clause to block periodicals, newspapers, and theses at query time */
export const ARCHIVE_FORMAL_BOOK_EXCLUSION =
  '-collection:(periodicals OR magazines OR newspapers OR magazine_rack OR newsstand OR governmentdocuments OR fedlink OR usgovernmentdocuments) -subject:(periodicals OR newspapers OR magazines OR dissertation OR thesis)';
