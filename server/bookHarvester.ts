/**
 * EARTH ONE - AUTOMATED MODERN & ROMANCE NOVEL HARVESTER
 *
 * Periodically ingests verified, legitimate published full-text Modern Novels &
 * Romance Novels from Internet Archive (_djvu.txt public-domain published editions)
 * and zh.wikisource.org (modern Chinese literary & romantic fiction).
 *
 * Never creates fabricated summaries or ancient primer clutter: every harvested
 * book carries authentic chapter text and legitimate published edition metadata.
 */

import { Book, Chapter } from '../src/types/index.ts';
import { store } from './store.ts';
import { fetchWikisourceFullText } from './webFetcher.ts';

interface WikisourceModernEntry {
  kind: 'wikisource';
  id: string;
  pageTitle: string;
  title: string;
  author: string;
  year: string;
  category: Book['category'];
  coverImage: string;
  description: string;
}

interface ArchiveNovelEntry {
  kind: 'archive';
  id: string;
  identifier: string;
  textFile: string;
  title: string;
  author: string;
  year: string;
  publisher: string;
  category: Book['category'];
  coverImage: string;
  description: string;
}

type HarvestNovelEntry = WikisourceModernEntry | ArchiveNovelEntry;

/** Ancient primers explicitly pruned so they never clutter the modern novel shelf. */
export const PRUNED_ANCIENT_IDS: string[] = [
  'wikisource_classic_茶经',
  'wikisource_classic_弟子规',
  'wikisource_classic_三字经',
  'wikisource_classic_千字文',
  'wikisource_classic_百家姓',
  'wikisource_classic_朱子治家格言',
  'wikisource_classic_千家诗',
  'wikisource_classic_声律启蒙',
  'wikisource_classic_增广贤文',
  'wikisource_classic_孙子兵法',
  'wikisource_classic_宋词三百首',
  'wikisource_classic_唐诗三百首',
  'modern_zh_regret_past',
  'modern_zh_sinking',
];

export const CURATED_MODERN_NOVELS: HarvestNovelEntry[] = [
  {
    kind: 'wikisource',
    id: 'modern_zh_spring_nights',
    pageTitle: '春風沉醉的晚上',
    title: '春风沉醉的晚上 · 现代浪漫短篇',
    author: '郁达夫',
    year: '1923',
    category: 'romance',
    coverImage: '/assets/library/cover-spring-romance.webp',
    description:
      '中国现代浪漫主义文学经典中短篇小说。写上海春夜阁楼里青年作家与女工陈二妹之间温柔克制、彼此照亮的都市温情故事，全文采自正规公版现代文学出版底本。',
  },
  {
    kind: 'archive',
    id: 'novel_jane_eyre',
    identifier: 'JaneEyre-CharlotteBronte',
    textFile: 'jane_eyre_djvu.txt',
    title: '简·爱 · Jane Eyre',
    author: '夏洛蒂·勃朗特 (Charlotte Brontë)',
    year: '1847',
    publisher: 'Smith, Elder & Co. / Internet Archive 典藏全本',
    category: 'romance',
    coverImage: '/assets/library/cover-jane-eyre.webp',
    description:
      '世界言情与成长文学巅峰之作。独立坚韧的家庭教师简·爱与桑菲尔德庄园主人罗切斯特之间跨越阶层与命运的炽热爱恋，支持一键中文精译与双语对照阅读。',
  },
  {
    kind: 'archive',
    id: 'novel_wuthering_heights',
    identifier: 'wutheringheights01bron',
    textFile: 'wutheringheights01bron_djvu.txt',
    title: '呼啸山庄 · Wuthering Heights',
    author: '艾米莉·勃朗特 (Emily Brontë)',
    year: '1847',
    publisher: 'Thomas Cautley Newby / Internet Archive 原版全本',
    category: 'romance',
    coverImage: '/assets/library/cover-wuthering-heights.webp',
    description:
      '约克郡荒原上惊心动魄的爱恨传奇。希斯克利夫与凯瑟琳跨越生死的炽烈情感，被誉为世界文学中最震撼人心的哥特言情经典，全本支持实时中文精译。',
  },
  {
    kind: 'archive',
    id: 'novel_great_gatsby',
    identifier: 'in.ernet.dli.2015.184960',
    textFile: '2015.184960.The-Great-Gatsby_djvu.txt',
    title: '了不起的盖茨比 · The Great Gatsby',
    author: 'F·斯科特·菲茨杰拉德 (F. Scott Fitzgerald)',
    year: '1925',
    publisher: 'Charles Scribner’s Sons / Internet Archive 原版全本',
    category: 'modern_fiction',
    coverImage: '/assets/library/cover-great-gatsby.webp',
    description:
      '爵士时代最璀璨的现代都市爱情小说。长岛海湾对岸那盏绿灯、奢华夏夜派对与盖茨比执着一生的深情幻梦，打开即可享受精准中文译读。',
  },
  {
    kind: 'archive',
    id: 'novel_room_with_view',
    identifier: 'roomwithview00forsrich',
    textFile: 'roomwithview00forsrich_djvu.txt',
    title: '看得见风景的房间 · A Room with a View',
    author: 'E·M·福斯特 (E. M. Forster)',
    year: '1908',
    publisher: 'Edward Arnold / Internet Archive 原版全本',
    category: 'romance',
    coverImage: '/assets/library/cover-room-with-view.webp',
    description:
      '温柔明媚的现代浪漫爱情小说。佛罗伦萨阳光露台上的奇妙换房邂逅，让年轻女孩露西在世俗礼教与热烈真心之间勇敢奔向爱情。',
  },
  {
    kind: 'archive',
    id: 'novel_anne_green_gables',
    identifier: 'cu31924013243963',
    textFile: 'cu31924013243963_djvu.txt',
    title: '绿山墙的安妮 · Anne of Green Gables',
    author: '露西·莫德·蒙哥马利 (L. M. Montgomery)',
    year: '1908',
    publisher: 'L. C. Page & Co. / Internet Archive 原版全本',
    category: 'modern_fiction',
    coverImage: '/assets/library/cover-anne-green-gables.webp',
    description:
      '温暖治愈的现代成长小说经典。红发少女安妮带着天马行空的想象力来到爱德华王子岛绿山墙农舍，收获真挚亲情、友情与青涩悸动。',
  },
  {
    kind: 'archive',
    id: 'novel_sense_sensibility',
    identifier: 'sensesensibility00austrich',
    textFile: 'sensesensibility00austrich_djvu.txt',
    title: '理智与情感 · Sense and Sensibility',
    author: '简·奥斯汀 (Jane Austen)',
    year: '1896',
    publisher: 'Macmillan / Internet Archive 原版全本',
    category: 'romance',
    coverImage: 'https://archive.org/services/img/sensesensibility00austrich',
    description:
      '简·奥斯汀细腻动人的双姐妹爱情名篇。冷静克制的埃莉诺与热烈奔放的玛丽安在爱情波折与成长中各自找到真正的灵魂伴侣。',
  },
  {
    kind: 'archive',
    id: 'novel_little_women',
    identifier: 'littlewomen0000alco_t3z5',
    textFile: 'littlewomen0000alco_t3z5_djvu.txt',
    title: '小妇人 · Little Women',
    author: '路易莎·梅·奥尔科特 (Louisa May Alcott)',
    year: '1908',
    publisher: 'Little, Brown / Internet Archive 原版全本',
    category: 'modern_fiction',
    coverImage: 'https://archive.org/services/img/littlewomen0000alco_t3z5',
    description:
      '马奇家四姐妹温暖闪耀的青春成长与爱情故事。温柔真挚、细节丰沛，是一百多年来最受读者喜爱的治愈系长篇小说之一。',
  },
  {
    kind: 'archive',
    id: 'novel_persuasion',
    identifier: 'persuasion00austuoft',
    textFile: 'persuasion00austuoft_djvu.txt',
    title: '劝导 · Persuasion',
    author: '简·奥斯汀 (Jane Austen)',
    year: '1905',
    publisher: 'Dent / Internet Archive 原版全本',
    category: 'romance',
    coverImage: 'https://archive.org/services/img/persuasion00austuoft',
    description:
      '简·奥斯汀最深情温柔的破镜重圆爱情小说。安妮与温特沃斯上校阔别八年重逢，那封字字滚烫的表白信令无数读者念念不忘。',
  },
];

function cleanOcrProse(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\f/g, '\n\n')
    // Rejoin soft hyphenated line wraps from scanned books
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    // Preserve paragraph breaks while unwrapping hard line breaks inside paragraphs
    .replace(/\n{3,}/g, '\n\n')
    .split('\n\n')
    .map((para) =>
      para
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !/^\d{1,4}$/.test(line))
        .join(' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    )
    .filter((para) => para.length >= 12)
    .join('\n\n');
}

function splitArchiveNovelIntoChapters(rawText: string, bookTitle: string): Chapter[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\f/g, '\n\n');
  // Find chapter markers like "CHAPTER I", "Chapter 1", "I.", etc.
  const chapterRegex = /\n\s*((?:CHAPTER|Chapter)\s+(?:[IVXLCDM]+|\d+)(?:[.:—\-\s][^\n]{0,70})?)\s*\n/g;
  const matches: Array<{ title: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = chapterRegex.exec(normalized)) !== null) {
    const label = m[1].replace(/\s+/g, ' ').trim();
    matches.push({ title: label, index: m.index });
  }

  const chapters: Chapter[] = [];
  if (matches.length >= 3) {
    // Skip table-of-contents clusters (matches that are < 400 chars apart)
    const realMatches = matches.filter((curr, idx) => {
      const next = matches[idx + 1];
      const span = next ? next.index - curr.index : normalized.length - curr.index;
      return span >= 800;
    });

    if (realMatches.length >= 2) {
      const maxChapters = Math.min(realMatches.length, 48);
      for (let i = 0; i < maxChapters; i++) {
        const start = realMatches[i].index;
        const end = i + 1 < realMatches.length ? realMatches[i + 1].index : normalized.length;
        const chunk = cleanOcrProse(normalized.slice(start, end));
        if (chunk.length >= 300) {
          chapters.push({
            id: `ch${chapters.length + 1}`,
            title: realMatches[i].title.slice(0, 80),
            content: chunk.slice(0, 32000),
          });
        }
      }
    }
  }

  if (chapters.length >= 2) {
    return chapters;
  }

  // Fallback: split cleanly by ~9,000-char narrative sections along paragraph boundaries
  const cleanAll = cleanOcrProse(normalized);
  // Skip brief scanning header if present
  const bodyStart = Math.min(Math.floor(cleanAll.length * 0.03), 1800);
  const body = cleanAll.slice(bodyStart);
  const paragraphs = body.split('\n\n');
  const chunkSize = 8500;
  let buf: string[] = [];
  let bufLen = 0;
  let partNum = 1;
  for (const p of paragraphs) {
    buf.push(p);
    bufLen += p.length;
    if (bufLen >= chunkSize && partNum <= 36) {
      chapters.push({
        id: `ch${partNum}`,
        title: `第 ${partNum} 节 · Part ${partNum}`,
        content: buf.join('\n\n'),
      });
      partNum += 1;
      buf = [];
      bufLen = 0;
    }
  }
  if (buf.length > 0 && bufLen >= 300 && partNum <= 38) {
    chapters.push({
      id: `ch${partNum}`,
      title: `第 ${partNum} 节 · Part ${partNum}`,
      content: buf.join('\n\n'),
    });
  }

  if (chapters.length === 0 && cleanAll.length >= 400) {
    chapters.push({
      id: 'ch1',
      title: `${bookTitle} · 全文`,
      content: cleanAll.slice(0, 28000),
    });
  }
  return chapters;
}

async function harvestEntry(entry: HarvestNovelEntry): Promise<Book | null> {
  // 2026-12-14 定版：维基文库/Internet Archive 已撤，不再回填抓取；已有书目保留。
  if (true as boolean) return null;
  if (entry.kind === 'wikisource') {
    const fullText = await fetchWikisourceFullText(entry.pageTitle);
    if (!fullText) return null;
    const chapters = fullText.chapters
      .map((ch, i) => ({ id: `ch${i + 1}`, title: ch.title || `第 ${i + 1} 节`, content: ch.content.trim() }))
      .filter((ch) => ch.content.length >= 40);
    if (chapters.length === 0) return null;
    const totalChars = chapters.reduce((acc, c) => acc + c.content.length, 0);
    return {
      id: entry.id,
      title: entry.title,
      author: entry.author,
      category: entry.category,
      language: 'zh',
      year: entry.year,
      publisher: '现代文学正规公版全本 · 维基文库',
      source: 'Open Access',
      coverImage: entry.coverImage,
      description: entry.description,
      readProgress: 0,
      chapters,
      copyrightStatus: 'public_domain',
      formatType: 'text',
      textAvailability: 'full_text',
      sourceUrl: `https://zh.wikisource.org/wiki/${encodeURIComponent(entry.pageTitle)}`,
      totalChars,
      estimatedMinutes: Math.max(5, Math.round(totalChars / 420)),
    };
  }

  const downloadUrl = `https://archive.org/download/${encodeURIComponent(entry.identifier)}/${encodeURIComponent(entry.textFile)}`;
  const res = await fetch(downloadUrl, {
    headers: { 'User-Agent': 'EarthOneLibrary/2.0 (Educational Reader)' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return null;
  const rawText = await res.text();
  if (!rawText || rawText.length < 3000) return null;

  const chapters = splitArchiveNovelIntoChapters(rawText, entry.title);
  if (chapters.length === 0) return null;
  const totalChars = chapters.reduce((acc, c) => acc + c.content.length, 0);

  return {
    id: entry.id,
    title: entry.title,
    author: entry.author,
    category: entry.category,
    language: 'en',
    originalLanguage: 'en',
    year: entry.year,
    publisher: entry.publisher,
    source: 'Internet Archive',
    coverImage: entry.coverImage,
    description: entry.description,
    readProgress: 0,
    chapters,
    copyrightStatus: 'public_domain',
    formatType: 'text',
    textAvailability: 'full_text',
    connectorId: 'archive',
    externalId: entry.identifier,
    sourceUrl: `https://archive.org/details/${encodeURIComponent(entry.identifier)}`,
    totalChars,
    estimatedMinutes: Math.max(15, Math.round(totalChars / 950)),
  };
}

let wikisourceCooldownUntil = 0;

/**
 * Prunes ancient primer clutter, promotes curated romance/modern titles,
 * and backfills authentic full-text Modern Novels & Romance Novels.
 */
export async function runBookHarvest(options?: { maxBackfill?: number }): Promise<string> {
  const maxBackfill = options?.maxBackfill ?? 4;

  // 1. Prune ancient primer clutter that users explicitly asked to remove
  let pruned = 0;
  for (const oldId of PRUNED_ANCIENT_IDS) {
    if (store.deleteBook(oldId)) pruned += 1;
  }

  // 2. Ensure existing modern classics are categorized cleanly under romance / modern_fiction
  const pride = store.books.find((b) => b.id === 'book_pride');
  if (pride && pride.category !== 'romance') {
    store.updateBook('book_pride', {
      category: 'romance',
      coverImage: '/assets/library/cover-pride-prejudice.webp',
    });
  }
  const littlePrince = store.books.find((b) => b.id === 'book_little_prince');
  if (littlePrince && littlePrince.category !== 'modern_fiction') {
    store.updateBook('book_little_prince', {
      category: 'modern_fiction',
      coverImage: '/assets/library/cover-little-prince.webp',
    });
  }

  const existingById = new Map(store.books.map((b) => [b.id, b]));
  const missingEntries = CURATED_MODERN_NOVELS.filter((entry) => {
    const existing = existingById.get(entry.id);
    return !existing || !Array.isArray(existing.chapters) || existing.chapters.length === 0;
  });

  if (missingEntries.length > 0) {
    const batch = missingEntries.slice(0, maxBackfill);
    const logs: string[] = [];
    for (let i = 0; i < batch.length; i++) {
      const entry = batch[i];
      if (entry.kind === 'wikisource' && Date.now() < wikisourceCooldownUntil) {
        logs.push(`${entry.title}:cooldown`);
        continue;
      }
      if (i > 0) await new Promise((r) => setTimeout(r, entry.kind === 'wikisource' ? 2200 : 500));
      try {
        const book = await harvestEntry(entry);
        if (!book) {
          logs.push(`${entry.title}:empty`);
          continue;
        }
        store.addBook(book);
        logs.push(`${entry.title}:${book.chapters.length}ch`);
      } catch (err: any) {
        const msg = String(err?.message || err || '');
        if (entry.kind === 'wikisource' && /\b429\b/.test(msg)) {
          wikisourceCooldownUntil = Date.now() + 6 * 60 * 60 * 1000;
          logs.push(`${entry.title}:rate-limited-deferred`);
        } else {
          logs.push(`${entry.title}:skipped`);
        }
      }
    }
    return `[BookHarvest] pruned=${pruned}, backfilled ${batch.length} modern/romance novels (${logs.join(', ')})`;
  }

  return `[BookHarvest] catalog ready (${CURATED_MODERN_NOVELS.length} curated novels available, pruned=${pruned})`;
}
