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

// Hard-reject Communist Party / Communism / Marxism-Leninism content (2026-12-31 permanent gate)
export const EXCLUDED_COMMUNIST_CONTENT_RE =
  /(?:共产党|中国共产党|中共(?!存)|党建|党史|党章|党支部|党员|党旗|党徽|党校|党课|党委|党组|入党|党中央|政治局|共青团|少先队|红军|八路军|新四军|解放军|人民解放军|延安|长征|红岩|建党|建军|中宣部|学习强国|共产主义|社会主义|无产阶级|苏维埃|苏联共产党|苏共|布尔什维克|马克思|列宁|恩格斯|斯大林|毛泽东|毛主席|邓小平|习近平|资本论|共产党宣言|红歌|东方红|人民日报|新华社|求是杂志|中央电视台|央视|\bcommunis[mt]s?\b|\bccp\b|\bcpc\b|\bmarxis[mt]s?\b|\bkarl\s+marx\b|\bmarx,\s*karl\b|\bfriedrich\s+engels\b|\bengels,\s*friedrich\b|\bleninis[mt]s?\b|\bvladimir\s+lenin\b|\bstalin(?:is[mt])?\b|\bmao(?:ism|ist)?\b|\bmao\s+zedong\b|\bchairman\s+mao\b|\bxi\s+jinping\b|\bdeng\s+xiaoping\b|\bbolsheviks?\b|\bproletariat\b|\bpolitburo\b|\bcommunist\s+manifesto\b|\bdas\s+kapital\b|\bred\s+army\b|\bpeople'?s\s+liberation\s+army\b|\bpeople'?s\s+daily\b|\bxinhua\b|\bsoviet\s+union\b|\bussr\b|الشيوعي|الشيوعية|الحزب\s+الشيوعي|كارل\s+ماركس|ماركسية|لينين|ستالين|إنجلز|ماو\s+تسي\s+تونغ|البيان\s+الشيوعي|رأس\s+المال)/i;

export function isExcludedCommunistContent(text?: string | null): boolean {
  if (!text) return false;
  return EXCLUDED_COMMUNIST_CONTENT_RE.test(String(text));
}

// Hard-reject title patterns: periodicals, newspapers, legal filings, exams, flyers, raw dumps
const NON_BOOK_TITLE_PATTERNS: RegExp[] = [
  EXCLUDED_COMMUNIST_CONTENT_RE,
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

  // Government bulletins, epidemic reports, political speeches, court/legal circulars (2026-12-14 permanent gate)
  /(?:国情咨文|新型冠状病毒|冠状病毒|疫情情况|疫情通报|疫情防控|肺炎疫情|疫情|卫健委|卫生健康委|国务院|外交部|国防部|人口普查|人权纪录|预算执行|审计结果|部门单位|共同宣言|联合声明|联合公报|新闻公报|新闻发布会|新闻稿|发言人|答记者问|情况通报|备忘录|照会|号文|号文件|申请支付令|民事令|支付令|调解书|起诉状|答辩状|执行裁定|民事诉讼|刑事诉讼|行政诉讼|人民法院|人民检察院|公证书|合同书|协议书|招标|投标文件|财务报表|数据集|台站|监测数据|观测数据|总统令|行政命令|就职演说|演说稿|演讲稿|致辞|司法解释|有限公司|股份公司)/,
  /(?:决定|通知|通告|公告|命令|条例|办法|规定|批复|复函|公函|议案|法案|宣言|名单|名录|大事记|时间表)$/,
  /^\d{1,2}月\d{1,2}日/,
  /^\d{4}年\d{1,2}月/,
  /^\d{4}年.*(?:咨文|报告|通报|公告|通知|公报|讲话|演说|致辞|声明|情况|统计|普查|疫情|决定|法案|预算|审计)/,
  /\b(?:state\s+of\s+the\s+union|executive\s+order|coronavirus|covid[-\s]?19|epidemic|pandemic|court\s+judgment|litigation|indictment|ordinance|statute|proclamation)\b/i,
  /(?:قرار\s+وزاري|مرسوم\s+ملكي|مرسوم\s+جمهوري|حكم\s+قضائي|قرار\s+قضائي|محكمة|بيان\s+صحفي|نشرة\s+وبائية|محضر\s+جلسة|تعميم\s+وزاري)/,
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

  // Check subject & collection metadata for periodicals/theses/ephemera or excluded political content
  const subjectText = Array.isArray(input.subject)
    ? input.subject.join(' ')
    : String(input.subject || '');
  const collectionText = Array.isArray(input.collection)
    ? input.collection.join(' ')
    : String(input.collection || '');
  const metaBlob = `${subjectText} ${collectionText}`.trim();
  if (metaBlob && (NON_BOOK_METADATA_RE.test(metaBlob) || EXCLUDED_COMMUNIST_CONTENT_RE.test(metaBlob))) {
    return false;
  }

  // Check author & description against excluded Communist Party / Communism content
  if (
    EXCLUDED_COMMUNIST_CONTENT_RE.test(String(input.author || '')) ||
    EXCLUDED_COMMUNIST_CONTENT_RE.test(String(input.description || ''))
  ) {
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


/**
 * Normalizes a book title into a canonical deduplication key.
 * Strips Arabic tashkeel/diacritics, tatweel, alef/ta-marbuta/ya variants,
 * punctuation, and repeated whitespace so diacritic or spacing duplicates collapse.
 */
export function normalizeBookTitleKey(rawTitle: string): string {
  return String(rawTitle || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\s\u200B-\u200F\uFEFF·•—–\-_:：;；,，.。!！?？()（）\[\]【】《》«»"'`]+/g, "")
    .trim();
}

/**
 * Unified permanent anti-junk gate for both resourceLibrary & persisted store.books.
 * Rejects government bulletins, COVID notices, State of the Union speeches, court verdicts,
 * raw unauthored Wikisource single-poem stubs, and tiny stub entries without a real book file.
 */
export function isCatalogJunkBook(input: {
  title?: string | null;
  author?: string | null;
  source?: string | null;
  description?: string | null;
  hasFileOrReader?: boolean;
  charCount?: number;
}): boolean {
  const title = String(input.title || "").trim();
  const author = String(input.author || "").trim();
  const source = String(input.source || "").toLowerCase();

  if (title.length < 2 || title.length > 140) return true;
  if (/^[\d\s\-~～.·\/_()\[\]]+$/.test(title)) return true;

  // Run full formal-book gate on title + author + description
  if (!isFormalPublishedBook({ title, author, description: input.description, source })) {
    return true;
  }

  // Also check author field for court/agency/corporate junk markers
  if (
    author &&
    /(?:人民法院|人民检察院|卫生健康委|卫健委|国务院|外交部|国家统计局|审计署|有限公司|股份公司|court\s+of|supreme\s+court|ministry\s+of\s+health)/i.test(
      author
    )
  ) {
    return true;
  }

  // Reject unauthored Wikisource/ar_wikisource stubs & single-verse poem fragments
  if ((source === "wikisource" || source === "ar_wikisource") && !author) {
    return true;
  }
  // Reject Arabic single-verse poetic opening stubs (e.g. "ألا ليتَ أُمّي لمْ تلدني سويّةً") with no author
  if (!author && /^(?:ألا\s+ليت|يا\s+ليت|قفا\s+نبك|أراك\s+عصي)/u.test(title.replace(/[\u064B-\u065F\u0670\u0640]/g, ""))) {
    return true;
  }

  // Reject tiny external/imported stub entries (< 1500 chars) that have no PDF/EPUB/external reader
  if (
    typeof input.charCount === "number" &&
    input.charCount > 0 &&
    input.charCount < 1500 &&
    !input.hasFileOrReader
  ) {
    return true;
  }

  return false;
}
