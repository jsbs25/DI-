import fs from 'fs';
import path from 'path';
import type { Book } from '../src/types/index.ts';
import { runUnifiedAiTurn } from './ai/unifiedAiCore.ts';

export type DisciplineId =
  | 'literature'
  | 'history'
  | 'philosophy'
  | 'science'
  | 'religion'
  | 'islamic_studies'
  | 'education'
  | 'computer_science';

export type ExhibitionId =
  | 'exhibition_civilizations'
  | 'exhibition_arabic_silkroad'
  | 'exhibition_science_frontier'
  | 'exhibition_world_aesthetics';

export interface DailyCuratedBookItem {
  id: string;
  title: string;
  author: string;
  category: DisciplineId;
  language: string;
  year?: string;
  coverImage: string;
  description: string;
  source: string;
  sourceUrl: string;
  embedUrl?: string;
  pdfUrl?: string;
  textUrl?: string;
  epubUrl?: string;
  identifier?: string;
  externalId?: string;
  connectorId?: string;
  canImport?: boolean;
  dailyThemeTag?: string;
  dailyDateKey: string;
}

export interface DailyDisciplineCatalog {
  category: DisciplineId;
  label: string;
  dailyTheme: string;
  count: number;
  books: DailyCuratedBookItem[];
}

export interface DailyExhibitionCatalog {
  id: ExhibitionId;
  title: string;
  subtitle: string;
  curatorialNote: string;
  bannerKey: 'grand_reading_room' | 'manuscripts' | 'scholarly_atlas' | 'world_aesthetics';
  dailyDateKey: string;
  count: number;
  books: DailyCuratedBookItem[];
}

export interface DailyLibraryCatalogSnapshot {
  version: number;
  dateKey: string;
  generatedAt: string;
  aiCurated: boolean;
  aiDigest: string;
  disciplines: Record<DisciplineId, DailyDisciplineCatalog>;
  exhibitions: Record<ExhibitionId, DailyExhibitionCatalog>;
}

const DAILY_CATALOG_PATH = path.resolve(process.cwd(), 'data', 'daily_library_catalog.json');
const CATALOG_VERSION = 2;
export const MIN_BOOKS_PER_DISCIPLINE = 50;
export const TARGET_BOOKS_PER_DISCIPLINE = 56;
export const TARGET_BOOKS_PER_EXHIBITION = 24;

interface DisciplineSpec {
  id: DisciplineId;
  label: string;
  olSlugs: string[];
  iaQueries: string[];
  defaultThemes: string[];
}

const DISCIPLINE_SPECS: DisciplineSpec[] = [
  {
    id: 'literature',
    label: '文学与艺术',
    olSlugs: ['literature', 'classic_literature', 'poetry', 'drama', 'world_literature', 'fiction', 'literary_criticism'],
    iaQueries: ['world literature classics', 'classic poetry drama essays', 'modern fiction masterpiece'],
    defaultThemes: ['世界文学黄金时代与跨语种经典', '诗学传统、戏剧结构与叙事艺术', '近代小说与散文美学精选'],
  },
  {
    id: 'history',
    label: '历史与文明',
    olSlugs: ['history', 'world_history', 'ancient_history', 'ancient_civilization', 'modern_history', 'renaissance'],
    iaQueries: ['world history civilizations', 'ancient empires chronicles', 'historical biography archives'],
    defaultThemes: ['人类大历史与文明交汇之路', '古代帝国兴衰与丝路编年史', '近现代转型与世界史料选萃'],
  },
  {
    id: 'philosophy',
    label: '哲学与思想',
    olSlugs: ['philosophy', 'ethics', 'logic', 'metaphysics', 'ancient_philosophy', 'political_philosophy'],
    iaQueries: ['classical philosophy ethics', 'metaphysics logic philosophy', 'stoicism political philosophy'],
    defaultThemes: ['存在、理性与古典形而上学谱系', '东西方伦理学与公共哲学经典', '逻辑学、认识论与人类思辨史'],
  },
  {
    id: 'science',
    label: '科学与技术',
    olSlugs: ['science', 'physics', 'astronomy', 'mathematics', 'biology', 'chemistry', 'earth_sciences'],
    iaQueries: ['astronomy physics natural science', 'mathematics principles scientific discovery', 'biology evolution chemistry'],
    defaultThemes: ['宇宙学、天体物理与数学原理', '生命演化、博物志与自然科学史', '实验科学方法论与工程奇观'],
  },
  {
    id: 'religion',
    label: '古代典籍与人文',
    olSlugs: ['religion', 'mythology', 'classical_studies', 'cultural_studies', 'anthropology', 'ethics'],
    iaQueries: ['comparative mythology world cultures', 'ancient classical humanities manuscripts', 'anthropology cultural traditions'],
    defaultThemes: ['比较神话学与人类早期文化记忆', '世界古代礼俗、典章与人文研究', '人类学视野下的跨文明对话'],
  },
  {
    id: 'islamic_studies',
    label: '阿拉伯语古典文献',
    olSlugs: ['arabic', 'arabic_literature', 'middle_east', 'history_of_ideas', 'philosophy'],
    iaQueries: ['arabic literature classical texts', 'ibn khaldun sibawayh arabic grammar', 'arabic manuscripts lexicon'],
    defaultThemes: ['阿拉伯古典辞书、修辞与语法学', '地中海与丝路学者手稿典藏', '阿语历史文献与古典诗文汇编'],
  },
  {
    id: 'education',
    label: '教育与语言',
    olSlugs: ['education', 'linguistics', 'pedagogy', 'rhetoric', 'language_arts', 'teaching'],
    iaQueries: ['linguistics language pedagogy', 'rhetoric grammar education classics', 'study skills critical thinking'],
    defaultThemes: ['语言学理论、修辞与多语习得', '教育哲学与博雅通识治学方法', '跨文化沟通与学术写作指南'],
  },
  {
    id: 'computer_science',
    label: '计算与 AI',
    olSlugs: ['computer_science', 'artificial_intelligence', 'programming', 'algorithms', 'mathematics', 'information_theory'],
    iaQueries: ['computer science algorithms computation', 'artificial intelligence cybernetics', 'programming software engineering'],
    defaultThemes: ['算法基石、图灵机与可计算性理论', '人工智能、控制论与机器智能史', '现代系统架构与软件工程典籍'],
  },
];

interface ExhibitionSpec {
  id: ExhibitionId;
  title: string;
  subtitle: string;
  bannerKey: DailyExhibitionCatalog['bannerKey'];
  olSlugs: string[];
  iaQueries: string[];
  category: DisciplineId;
  defaultNote: string;
}

const EXHIBITION_SPECS: ExhibitionSpec[] = [
  {
    id: 'exhibition_civilizations',
    title: '东西方文明与思想史典藏',
    subtitle: '伦理、治道、形而上学与世界文明转折节点',
    bannerKey: 'grand_reading_room',
    olSlugs: ['political_philosophy', 'stoicism', 'ancient_philosophy', 'ethics'],
    iaQueries: ['plato aristotle confucius philosophy civilization', 'stoic philosophy meditations republic'],
    category: 'philosophy',
    defaultNote: '今日由 AI 策展官从东西方轴心时代至近现代思想档案中遴选，聚焦政治哲学、伦理秩序与跨文明对话。',
  },
  {
    id: 'exhibition_arabic_silkroad',
    title: '阿拉伯语与丝路古典写本特展',
    subtitle: '丝路手稿、词源训诂与中亚阿拉伯古典文献全集',
    bannerKey: 'manuscripts',
    olSlugs: ['arabic', 'arabic_literature', 'middle_east_history', 'arabic_poetry'],
    iaQueries: ['kitab arabic manuscript al-ghazali ibn sina', 'arabic lexicon grammar literature'],
    category: 'islamic_studies',
    defaultNote: '今日由 AI 策展官从开放古典文献库检索精选阿拉伯语手稿、古典辞书与丝路历史写本，直连真实馆藏封面与阅览入口。',
  },
  {
    id: 'exhibition_science_frontier',
    title: '科学星图与前沿探索特展',
    subtitle: '天体物理、数学原理、控制论与人工智能里程碑',
    bannerKey: 'scholarly_atlas',
    olSlugs: ['astronomy', 'history_of_science', 'artificial_intelligence', 'physics'],
    iaQueries: ['astronomy newton euclid galileo science', 'turing cybernetics computing intelligence'],
    category: 'science',
    defaultNote: '今日由 AI 策展官精选近代科学革命以来的天文星图、数理公理与人工智能奠基文本，每日零点自动轮换更新。',
  },
  {
    id: 'exhibition_world_aesthetics',
    title: '世界文学、诗学与艺术典藏',
    subtitle: '跨国界诗歌、建筑美学、叙事名作与艺术图典',
    bannerKey: 'world_aesthetics',
    olSlugs: ['fine_arts', 'poetry', 'aesthetics', 'architecture'],
    iaQueries: ['world poetry classics literary art', 'architecture aesthetics renaissance art book'],
    category: 'literature',
    defaultNote: '今日由 AI 策展官策展全球诗歌、视觉艺术与经典叙事长卷，带来每日焕新的世界美学书单。',
  },
];

export function getTodayDateKey(date = new Date()): string {
  // Use Asia/Shanghai (UTC+8) calendar date so midnight rotation matches Chinese day boundary
  const shanghaiMs = date.getTime() + 8 * 60 * 60 * 1000;
  return new Date(shanghaiMs).toISOString().slice(0, 10);
}

function getDaySeed(dateKey: string): number {
  let h = 0;
  for (let i = 0; i < dateKey.length; i++) {
    h = (h * 33 + dateKey.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function normalizeCoverUrl(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/images\.unsplash\.com|source\.unsplash\.com/i.test(s)) return '';
  if (s.startsWith('http://')) return `https://${s.slice(7)}`;
  if (s.startsWith('https://') || s.startsWith('/assets/') || s.startsWith('/api/')) return s;
  return '';
}

function dedupeTitleKey(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/[《》「」『』"'.,:;!?()[\]\-—·]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

async function fetchOpenLibrarySubjectWithCovers(
  slug: string,
  limit: number,
  offset: number,
  category: DisciplineId,
  dateKey: string,
  dailyThemeTag?: string
): Promise<DailyCuratedBookItem[]> {
  try {
    const cleanSlug = encodeURIComponent(slug.toLowerCase().replace(/[^a-z0-9_-]/g, '_'));
    const url = `https://openlibrary.org/subjects/${cleanSlug}.json?limit=${Math.min(100, limit)}&offset=${Math.max(0, offset)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'EarthOne/1.0 (world-library-curator)', Accept: 'application/json' },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const works: any[] = Array.isArray(data?.works) ? data.works : [];
    const out: DailyCuratedBookItem[] = [];
    for (const w of works) {
      const coverId = Number(w?.cover_id);
      if (!Number.isFinite(coverId) || coverId <= 0) continue;
      const title = String(w?.title || '').trim();
      if (!title || title.length < 2) continue;
      const key = String(w?.key || '');
      const olid = key.replace(/^\/works\//, '').trim() || String(coverId);
      const authors = Array.isArray(w?.authors)
        ? w.authors
            .map((a: any) => String(a?.name || '').trim())
            .filter(Boolean)
            .slice(0, 2)
            .join(', ')
        : '';
      const iaId = Array.isArray(w?.ia) && w.ia[0] ? String(w.ia[0]).trim() : '';
      const subjects = Array.isArray(w?.subject)
        ? w.subject
            .map((s: any) => String(s || '').trim())
            .filter((s: string) => s.length > 1 && s.length < 40)
            .slice(0, 3)
            .join(' · ')
        : '';
      const coverImage = `https://covers.openlibrary.org/b/id/${coverId}-M.jpg?default=false`;
      out.push({
        id: `daily_ol_${olid}`,
        title,
        author: authors || 'Open Library 收录作者',
        category,
        language: /[\u0600-\u06FF]/.test(title) ? 'ar' : /[\u4e00-\u9fff]/.test(title) ? 'zh' : 'en',
        year: w?.first_publish_year ? String(w.first_publish_year) : undefined,
        coverImage,
        description: subjects
          ? `学科标签：${subjects}${iaId ? ' · 支持站内在线全本扫描阅览与导入' : ''}`
          : iaId
            ? 'Open Library × Internet Archive 真实馆藏，支持在线阅读'
            : 'Open Library 全球馆藏书目（含真实馆藏封面）',
        source: iaId ? 'Internet Archive · Open Library' : 'Open Library',
        sourceUrl: key ? `https://openlibrary.org${key}` : `https://openlibrary.org/search?q=${encodeURIComponent(title)}`,
        embedUrl: iaId ? `https://archive.org/embed/${encodeURIComponent(iaId)}` : undefined,
        identifier: iaId || undefined,
        externalId: iaId || olid,
        connectorId: iaId ? 'archive' : 'openlibrary',
        canImport: Boolean(iaId),
        dailyThemeTag,
        dailyDateKey: dateKey,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchInternetArchiveBooksWithCovers(
  query: string,
  rows: number,
  page: number,
  sortMode: string,
  category: DisciplineId,
  dateKey: string,
  dailyThemeTag?: string
): Promise<DailyCuratedBookItem[]> {
  try {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    const iaQ = `(${cleanQ}) AND mediatype:(texts)`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(iaQ)}&fl[]=identifier,title,creator,year,language,description,subject&sort[]=${encodeURIComponent(sortMode)}&rows=${Math.min(50, rows)}&page=${Math.max(1, page)}&output=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'EarthOne/1.0 (world-library-curator)', Accept: 'application/json' },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const docs: any[] = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const out: DailyCuratedBookItem[] = [];
    for (const d of docs) {
      const identifier = String(d?.identifier || '').trim();
      if (!identifier) continue;
      const rawTitle = Array.isArray(d?.title) ? d.title[0] : d?.title;
      const title = String(rawTitle || '').trim();
      if (!title || title.length < 2) continue;
      const authorRaw = Array.isArray(d?.creator) ? d.creator[0] : d?.creator;
      const langRaw = Array.isArray(d?.language) ? d.language[0] : d?.language;
      const langNorm = String(langRaw || '').toLowerCase();
      const lang = /arab|ar/.test(langNorm) || /[\u0600-\u06FF]/.test(title)
        ? 'ar'
        : /chin|zh/.test(langNorm) || /[\u4e00-\u9fff]/.test(title)
          ? 'zh'
          : 'en';
      const coverImage = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;
      const subj = Array.isArray(d?.subject)
        ? d.subject.slice(0, 3).join(' · ')
        : typeof d?.subject === 'string'
          ? d.subject.slice(0, 90)
          : '';
      const descRaw = Array.isArray(d?.description) ? d.description[0] : d?.description;
      out.push({
        id: `daily_ia_${identifier}`,
        title,
        author: authorRaw ? String(authorRaw).trim() : 'Internet Archive 馆藏文献',
        category,
        language: lang,
        year: d?.year ? String(d.year).slice(0, 12) : undefined,
        coverImage,
        description: descRaw
          ? String(descRaw).replace(/<[^>]+>/g, '').trim().slice(0, 180)
          : subj
            ? `主题：${subj}`
            : 'Internet Archive 原版扫描书籍（支持站内阅览与全本导入）',
        source: 'Internet Archive',
        sourceUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
        embedUrl: `https://archive.org/embed/${encodeURIComponent(identifier)}`,
        identifier,
        externalId: identifier,
        connectorId: 'archive',
        canImport: true,
        dailyThemeTag,
        dailyDateKey: dateKey,
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface AiCurationPlan {
  aiCurated: boolean;
  aiDigest: string;
  disciplineQueries: Partial<Record<DisciplineId, { theme: string; extraQuery: string }>>;
  exhibitionNotes: Partial<Record<ExhibitionId, { note: string; extraQuery: string }>>;
}

async function generateDailyAiCurationPlan(dateKey: string): Promise<AiCurationPlan> {
  const daySeed = getDaySeed(dateKey);
  const fallback: AiCurationPlan = {
    aiCurated: false,
    aiDigest: `世界图书馆今日（${dateKey}）已按学科与特藏展厅完成轮换编目，每门学科不少于 ${MIN_BOOKS_PER_DISCIPLINE} 部带真实封面的全球原著与学术文献。`,
    disciplineQueries: {},
    exhibitionNotes: {},
  };

  try {
    const prompt = [
      `今天日期是 ${dateKey}（轮换种子 ${daySeed % 997}）。你是世界数字图书馆的首席 AI 编目与策展专家。`,
      `请为今天自动轮换以下 8 个学科（literature, history, philosophy, science, religion, islamic_studies, education, computer_science）和 4 个特藏展厅（exhibition_civilizations, exhibition_arabic_silkroad, exhibition_science_frontier, exhibition_world_aesthetics）规划“今日主题关键词”与“简短中文导读”。`,
      `请严格输出合法 JSON（不要 markdown 代码块），格式如下：`,
      `{"aiDigest":"今日全馆策展一句话总览","disciplines":{"literature":{"theme":"中文今日主题","extraQuery":"english search keywords for open library/archive"},"history":{...},...},"exhibitions":{"exhibition_civilizations":{"note":"中文策展导语","extraQuery":"english keywords"},...}}`,
      `注意：extraQuery 必须是简短有效的 2-4 个英文检索词（便于直连 Internet Archive / Open Library 检索真书与真实封面），每天换不同角度！`,
    ].join('\n');

    const res = await Promise.race([
      runUnifiedAiTurn({
        prompt,
        systemInstruction: 'Return strict JSON only. No markdown fences.',
        maxTokens: 1100,
        speed: 'fast',
        mode: 'library-fast',
        subjectKey: 'system:daily-library-curator',
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500)),
    ]);

    if (!res || !res.success || !res.content) return fallback;
    const raw = res.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return fallback;
    const parsed = JSON.parse(match[0]);

    const disciplineQueries: AiCurationPlan['disciplineQueries'] = {};
    if (parsed?.disciplines && typeof parsed.disciplines === 'object') {
      for (const spec of DISCIPLINE_SPECS) {
        const entry = parsed.disciplines[spec.id];
        if (entry && typeof entry === 'object') {
          disciplineQueries[spec.id] = {
            theme: String(entry.theme || '').trim().slice(0, 60),
            extraQuery: String(entry.extraQuery || '').trim().slice(0, 60),
          };
        }
      }
    }

    const exhibitionNotes: AiCurationPlan['exhibitionNotes'] = {};
    if (parsed?.exhibitions && typeof parsed.exhibitions === 'object') {
      for (const spec of EXHIBITION_SPECS) {
        const entry = parsed.exhibitions[spec.id];
        if (entry && typeof entry === 'object') {
          exhibitionNotes[spec.id] = {
            note: String(entry.note || '').trim().slice(0, 160),
            extraQuery: String(entry.extraQuery || '').trim().slice(0, 60),
          };
        }
      }
    }

    return {
      aiCurated: true,
      aiDigest: String(parsed?.aiDigest || fallback.aiDigest).trim().slice(0, 180),
      disciplineQueries,
      exhibitionNotes,
    };
  } catch {
    return fallback;
  }
}

async function curateSingleDiscipline(
  spec: DisciplineSpec,
  dateKey: string,
  daySeed: number,
  aiPlan: AiCurationPlan,
  storeBooks: Book[]
): Promise<DailyDisciplineCatalog> {
  const aiEntry = aiPlan.disciplineQueries[spec.id];
  const dailyTheme =
    (aiEntry?.theme && aiEntry.theme.length >= 4 ? aiEntry.theme : '') ||
    spec.defaultThemes[daySeed % spec.defaultThemes.length];

  const primarySlug = spec.olSlugs[daySeed % spec.olSlugs.length];
  const secondarySlug = spec.olSlugs[(daySeed + 2) % spec.olSlugs.length];
  const tertiarySlug = spec.olSlugs[(daySeed + 4) % spec.olSlugs.length];
  const olOffset1 = ((daySeed * 17) % 160);
  const olOffset2 = ((daySeed * 23 + 35) % 180);

  const iaSortModes = ['downloads desc', 'week desc', 'avg_rating desc', 'month desc'];
  const sortMode = iaSortModes[daySeed % iaSortModes.length];
  const iaQuery = aiEntry?.extraQuery || spec.iaQueries[daySeed % spec.iaQueries.length];
  const iaPage = (daySeed % 5) + 1;

  // Run primary Open Library Subject + Internet Archive crawls in parallel
  const batches = await Promise.all([
    fetchOpenLibrarySubjectWithCovers(primarySlug, 75, olOffset1, spec.id, dateKey, dailyTheme),
    fetchOpenLibrarySubjectWithCovers(secondarySlug, 65, olOffset2, spec.id, dateKey, dailyTheme),
    fetchInternetArchiveBooksWithCovers(iaQuery, 35, iaPage, sortMode, spec.id, dateKey, dailyTheme),
  ]);

  const seenKeys = new Set<string>();
  const collected: DailyCuratedBookItem[] = [];

  const pushUnique = (item: DailyCuratedBookItem) => {
    const cleanCover = normalizeCoverUrl(item.coverImage);
    if (!cleanCover) return;
    const tKey = dedupeTitleKey(item.title);
    if (!tKey || seenKeys.has(tKey) || seenKeys.has(item.id)) return;
    seenKeys.add(tKey);
    seenKeys.add(item.id);
    collected.push({ ...item, coverImage: cleanCover });
  };

  // Interleave local store books belonging to this discipline that already have a verified real cover
  for (const b of storeBooks) {
    if (b.category !== spec.id) continue;
    const cover = normalizeCoverUrl(b.coverImage);
    if (!cover) continue;
    pushUnique({
      id: b.id,
      title: b.title,
      author: b.author || '馆藏作者',
      category: spec.id,
      language: b.language || 'zh',
      year: b.year,
      coverImage: cover,
      description: String(b.description || '').slice(0, 180),
      source: b.source || '世界图书馆典藏',
      sourceUrl: b.sourceUrl || '',
      pdfUrl: b.formatType === 'pdf' ? b.externalReadUrl : undefined,
      epubUrl: b.epubUrl,
      dailyThemeTag: dailyTheme,
      dailyDateKey: dateKey,
    });
  }

  // Round-robin merge the parallel batches so sources & sub-topics are nicely balanced
  const maxBatchLen = Math.max(...batches.map((b) => b.length), 0);
  for (let i = 0; i < maxBatchLen; i++) {
    for (const batch of batches) {
      if (i < batch.length) pushUnique(batch[i]);
    }
  }

  // Top-up safety pass: guarantee strictly >= MIN_BOOKS_PER_DISCIPLINE (50) unique real-cover books
  if (collected.length < MIN_BOOKS_PER_DISCIPLINE) {
    const extraBatches = await Promise.all([
      fetchOpenLibrarySubjectWithCovers(tertiarySlug, 80, (olOffset1 + 60) % 240, spec.id, dateKey, dailyTheme),
      fetchOpenLibrarySubjectWithCovers(spec.olSlugs[0], 80, 0, spec.id, dateKey, dailyTheme),
      fetchInternetArchiveBooksWithCovers(spec.iaQueries[(daySeed + 1) % spec.iaQueries.length], 40, iaPage + 1, 'downloads desc', spec.id, dateKey, dailyTheme),
    ]);
    for (const batch of extraBatches) {
      for (const item of batch) {
        pushUnique(item);
        if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE) break;
      }
      if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE) break;
    }
  }

  const finalBooks = collected.slice(0, Math.max(TARGET_BOOKS_PER_DISCIPLINE, MIN_BOOKS_PER_DISCIPLINE));
  return {
    category: spec.id,
    label: spec.label,
    dailyTheme,
    count: finalBooks.length,
    books: finalBooks,
  };
}

async function curateSingleExhibition(
  spec: ExhibitionSpec,
  dateKey: string,
  daySeed: number,
  aiPlan: AiCurationPlan,
  usedAcrossExhibitions: Set<string>
): Promise<DailyExhibitionCatalog> {
  const aiEntry = aiPlan.exhibitionNotes[spec.id];
  const curatorialNote =
    (aiEntry?.note && aiEntry.note.length >= 10 ? aiEntry.note : '') || spec.defaultNote;

  const slug1 = spec.olSlugs[daySeed % spec.olSlugs.length];
  const slug2 = spec.olSlugs[(daySeed + 1) % spec.olSlugs.length];
  const offset = (daySeed * 13 + 7) % 110;
  const iaQuery = aiEntry?.extraQuery || spec.iaQueries[daySeed % spec.iaQueries.length];
  const iaPage = (daySeed % 4) + 1;

  const batches = await Promise.all([
    fetchInternetArchiveBooksWithCovers(iaQuery, 30, iaPage, 'downloads desc', spec.category, dateKey, spec.title),
    fetchOpenLibrarySubjectWithCovers(slug1, 45, offset, spec.category, dateKey, spec.title),
    fetchOpenLibrarySubjectWithCovers(slug2, 45, (offset + 25) % 130, spec.category, dateKey, spec.title),
  ]);

  const books: DailyCuratedBookItem[] = [];
  const maxBatchLen = Math.max(...batches.map((b) => b.length), 0);
  for (let i = 0; i < maxBatchLen; i++) {
    for (const batch of batches) {
      if (i >= batch.length) continue;
      const item = batch[i];
      const cover = normalizeCoverUrl(item.coverImage);
      const tKey = dedupeTitleKey(item.title);
      if (!cover || !tKey || usedAcrossExhibitions.has(tKey) || usedAcrossExhibitions.has(item.id)) continue;
      usedAcrossExhibitions.add(tKey);
      usedAcrossExhibitions.add(item.id);
      books.push({ ...item, coverImage: cover });
      if (books.length >= TARGET_BOOKS_PER_EXHIBITION) break;
    }
    if (books.length >= TARGET_BOOKS_PER_EXHIBITION) break;
  }

  return {
    id: spec.id,
    title: spec.title,
    subtitle: spec.subtitle,
    curatorialNote,
    bannerKey: spec.bannerKey,
    dailyDateKey: dateKey,
    count: books.length,
    books,
  };
}

let inMemoryCatalog: DailyLibraryCatalogSnapshot | null = null;
let activeRefreshPromise: Promise<DailyLibraryCatalogSnapshot> | null = null;

function isSnapshotComplete(snap: DailyLibraryCatalogSnapshot | null): boolean {
  if (!snap || snap.version !== CATALOG_VERSION) return false;
  for (const spec of DISCIPLINE_SPECS) {
    const d = snap.disciplines?.[spec.id];
    if (!d || !Array.isArray(d.books) || d.books.length < MIN_BOOKS_PER_DISCIPLINE) return false;
  }
  for (const spec of EXHIBITION_SPECS) {
    const e = snap.exhibitions?.[spec.id];
    if (!e || !Array.isArray(e.books) || e.books.length < 12) return false;
  }
  return true;
}

export function loadDailyLibraryCatalogFromDisk(): DailyLibraryCatalogSnapshot | null {
  if (inMemoryCatalog) return inMemoryCatalog;
  try {
    if (!fs.existsSync(DAILY_CATALOG_PATH)) return null;
    const raw = fs.readFileSync(DAILY_CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as DailyLibraryCatalogSnapshot;
    if (parsed && parsed.disciplines && parsed.exhibitions) {
      inMemoryCatalog = parsed;
      return parsed;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function saveDailyCatalogToDisk(snapshot: DailyLibraryCatalogSnapshot): void {
  try {
    fs.mkdirSync(path.dirname(DAILY_CATALOG_PATH), { recursive: true });
    fs.writeFileSync(DAILY_CATALOG_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch (err) {
    console.warn('[DailyLibraryCurator] failed to persist snapshot:', err);
  }
}

export async function refreshDailyLibraryCatalog(
  store: { books: Book[]; saveToDisk?: () => void },
  force = false
): Promise<DailyLibraryCatalogSnapshot> {
  const dateKey = getTodayDateKey();
  const existing = loadDailyLibraryCatalogFromDisk();
  if (!force && existing && existing.dateKey === dateKey && isSnapshotComplete(existing)) {
    return existing;
  }

  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    try {
      const effectiveDateKey = force ? `${dateKey}#r${Date.now().toString(36)}` : dateKey;
      const daySeed = getDaySeed(effectiveDateKey);
      const aiPlan = await generateDailyAiCurationPlan(dateKey);

      // Run 8 disciplines in two bounded waves of 4 to avoid rate-limiting OpenLibrary/Archive
      const disciplines = {} as Record<DisciplineId, DailyDisciplineCatalog>;
      for (let i = 0; i < DISCIPLINE_SPECS.length; i += 4) {
        const wave = DISCIPLINE_SPECS.slice(i, i + 4);
        const results = await Promise.all(
          wave.map((spec) => curateSingleDiscipline(spec, dateKey, daySeed, aiPlan, store.books))
        );
        for (const r of results) {
          disciplines[r.category] = r;
        }
      }

      // Curate all 4 Special Exhibitions sequentially with shared deduplication Set
      // so every exhibition shows 100% distinct, non-overlapping books!
      const exhibitions = {} as Record<ExhibitionId, DailyExhibitionCatalog>;
      const usedAcrossExhibitions = new Set<string>();
      for (const spec of EXHIBITION_SPECS) {
        const exCatalog = await curateSingleExhibition(
          spec,
          dateKey,
          daySeed,
          aiPlan,
          usedAcrossExhibitions
        );
        exhibitions[exCatalog.id] = exCatalog;
      }

      const snapshot: DailyLibraryCatalogSnapshot = {
        version: CATALOG_VERSION,
        dateKey,
        generatedAt: new Date().toISOString(),
        aiCurated: aiPlan.aiCurated,
        aiDigest: aiPlan.aiDigest,
        disciplines,
        exhibitions,
      };
      inMemoryCatalog = snapshot;
      saveDailyCatalogToDisk(snapshot);
      const countsSummary = DISCIPLINE_SPECS.map((s) => `${s.id}:${disciplines[s.id]?.books.length || 0}`).join(', ');
      console.log(`[DailyLibraryCurator] Rotated daily catalog (${dateKey}, ai=${aiPlan.aiCurated}): ${countsSummary}`);
      return snapshot;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

// ---------------------------------------------------------------------------
// Real Cover Lookup & Store Cover Enrichment (never leave books without real covers)
// ---------------------------------------------------------------------------
const coverLookupCache = new Map<string, string>();

const CLASSICAL_COVER_QUERY_ALIASES: Array<[RegExp, string]> = [
  [/孙子兵法|art of war/i, 'Art of War Sun Tzu'],
  [/庄子|zhuangzi|chuang tzu/i, 'Chuang Tzu'],
  [/历史绪论|المقدمة|muqaddimah/i, 'Muqaddimah Ibn Khaldun'],
  [/道德经|tao te ching/i, 'Tao Te Ching'],
  [/论语|analects/i, 'Analects Confucius'],
  [/史记|grand historian/i, 'Records of the Grand Historian'],
  [/物种起源|origin of species/i, 'On the Origin of Species'],
  [/理想国|republic/i, 'Republic Plato'],
  [/沉思录|meditations/i, 'Meditations Marcus Aurelius'],
  [/唐诗三百首/i, 'Three Hundred Tang Poems'],
  [/三字经/i, 'Three Character Classic'],
  [/弟子规/i, 'Standards for Being a Good Pupil Di Zi Gui'],
  [/千字文/i, 'Thousand Character Classic'],
  [/百家姓/i, 'Hundred Family Surnames'],
  [/朱子治家格言|朱子家训/i, 'Chinese Proverbs Confucian'],
];

export async function resolveRealBookCoverUrl(title: string, author?: string): Promise<string> {
  const cleanTitle = String(title || '')
    .replace(/[《》「」『』]/g, '')
    .split(/[·|｜]/)[0]
    .trim();
  if (!cleanTitle) return '';
  const cacheKey = `${cleanTitle.toLowerCase()}::${String(author || '').toLowerCase()}`;
  if (coverLookupCache.has(cacheKey)) {
    return coverLookupCache.get(cacheKey) || '';
  }

  const parts = String(title || '').split(/[·|｜]/).map((s) => s.trim()).filter(Boolean);
  const latinPart = parts.find((p) => /[a-zA-Z]{3,}/.test(p));
  const aliasMatch = CLASSICAL_COVER_QUERY_ALIASES.find(([re]) => re.test(title));
  const candidateTitles = Array.from(
    new Set([aliasMatch?.[1], latinPart, cleanTitle].filter((x): x is string => Boolean(x && x.trim())))
  );
  const cleanAuthor = String(author || '').split(/[·|｜,]/)[0].trim();

  const tryInternetArchive = async (qStr: string): Promise<string> => {
    try {
      const iaRes = await fetch(
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qStr)}&fl[]=identifier&sort[]=downloads+desc&rows=3&output=json`,
        { headers: { 'User-Agent': 'EarthOne/1.0' }, signal: AbortSignal.timeout(3000) }
      );
      if (iaRes.ok) {
        const iaJson: any = await iaRes.json();
        const firstId = iaJson?.response?.docs?.[0]?.identifier;
        if (firstId) {
          return `https://archive.org/services/img/${encodeURIComponent(String(firstId))}`;
        }
      }
    } catch {}
    return '';
  };

  // Phase 1: Fast Internet Archive lookups across all candidate titles
  for (const qt of candidateTitles) {
    if (cleanAuthor && /[a-zA-Z]{3,}/.test(cleanAuthor)) {
      const hitWithAuthor = await tryInternetArchive(`title:(${qt}) AND creator:(${cleanAuthor}) AND mediatype:(texts)`);
      if (hitWithAuthor) {
        coverLookupCache.set(cacheKey, hitWithAuthor);
        return hitWithAuthor;
      }
    }
    const hitTitleField = await tryInternetArchive(`title:(${qt}) AND mediatype:(texts)`);
    if (hitTitleField) {
      coverLookupCache.set(cacheKey, hitTitleField);
      return hitTitleField;
    }
  }

  // Phase 2: Open Library Search API fallback
  for (const qt of candidateTitles) {
    try {
      const olUrl = `https://openlibrary.org/search.json?title=${encodeURIComponent(qt)}&limit=3&fields=cover_i,ia`;
      const olRes = await fetch(olUrl, {
        headers: { 'User-Agent': 'EarthOne/1.0' },
        signal: AbortSignal.timeout(3200),
      });
      if (olRes.ok) {
        const olJson: any = await olRes.json();
        const docs: any[] = Array.isArray(olJson?.docs) ? olJson.docs : [];
        for (const d of docs) {
          if (d?.cover_i) {
            const url = `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg?default=false`;
            coverLookupCache.set(cacheKey, url);
            return url;
          }
          if (Array.isArray(d?.ia) && d.ia[0]) {
            const url = `https://archive.org/services/img/${encodeURIComponent(String(d.ia[0]))}`;
            coverLookupCache.set(cacheKey, url);
            return url;
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  coverLookupCache.set(cacheKey, '');
  return '';
}

export async function enrichBooksWithRealCovers<
  T extends { title: string; author?: string; coverImage?: string }
>(items: T[], maxLookups = 8): Promise<T[]> {
  let remaining = maxLookups;
  const tasks = items.map(async (item) => {
    const existing = normalizeCoverUrl(item.coverImage);
    if (existing) {
      return existing === item.coverImage ? item : { ...item, coverImage: existing };
    }
    if (remaining <= 0) return item;
    remaining -= 1;
    const found = await resolveRealBookCoverUrl(item.title, item.author);
    return found ? { ...item, coverImage: found } : item;
  });
  return Promise.all(tasks);
}

export async function enrichMissingStoreBookCovers(store: {
  books: Book[];
  saveToDisk?: () => void;
}): Promise<number> {
  let updated = 0;
  const targets = store.books.filter((book) => !normalizeCoverUrl(book.coverImage));
  await Promise.all(
    targets.map(async (book) => {
      const found = await resolveRealBookCoverUrl(book.title, book.author);
      if (found) {
        book.coverImage = found;
        updated += 1;
      }
    })
  );
  if (updated > 0) {
    store.saveToDisk?.();
    console.log(`[DailyLibraryCurator] Enriched ${updated} store books with real covers.`);
  }
  return updated;
}

export function startDailyLibraryCuratorDaemon(store: {
  books: Book[];
  saveToDisk?: () => void;
}): void {
  // Boot non-blocking: enrich any store books missing real covers + ensure today's 8x50+ & 4 exhibitions are ready
  const bootRun = async () => {
    try {
      await enrichMissingStoreBookCovers(store);
    } catch (err) {
      console.warn('[DailyLibraryCurator] store cover enrichment warning:', err);
    }
    try {
      await refreshDailyLibraryCatalog(store, false);
    } catch (err) {
      console.warn('[DailyLibraryCurator] initial daily rotation warning:', err);
    }
  };
  void bootRun();

  // Check every 30 minutes for date change (daily rotation at midnight) or incomplete disciplines
  const timer = setInterval(() => {
    const snap = loadDailyLibraryCatalogFromDisk();
    if (!snap || snap.dateKey !== getTodayDateKey() || !isSnapshotComplete(snap)) {
      void refreshDailyLibraryCatalog(store, false);
    }
  }, 30 * 60 * 1000);
  timer.unref?.();
}
