/**
 * ONE LANGUAGE INTELLIGENCE · 发音训练（pronunciation.ts）
 *
 * 口径（诚实边界，铁律）：本模块做的是「语音识别文本与目标文本的词级比对」，
 * 得到的是识别匹配度，不是音素级发音评分。识别不准可能来自发音、也可能来自
 * 识别引擎本身，结果里必须带 honestyNote 明示这一点，界面文案不得冒充发音分。
 * 词级匹配思路复用现有跟读实验室（ShadowingImmersionLab 的 normalizeTokenForMatch
 * + 词集合命中统计）；没听清（识别文本为空）诚实标记 heardNothing，不假评测。
 *
 * 阿拉伯语专项：静态规则提示表（字母 / 长短元音 / 辅音 / 词尾变化），
 * MSA 与方言差异在 dialectNote 里标注。
 */
import { normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, newLangId, nowIso } from './db.ts';
import { isGuestSubject, logStudyEvent, updateSkillScores } from './profile.ts';
import { invalidInput, type AiFail } from './aiJson.ts';

/** 诚实标注文案（固定口径，勿改） */
export const PRONUNCIATION_HONESTY_NOTE = '识别匹配度，不是音素级发音评分';

export interface PronunciationTokenResult {
  raw: string;
  matched: boolean;
}

export interface CheckPronunciationOk {
  ok: true;
  recordId: string;
  lang: SupportedStudyLang;
  targetText: string;
  recognizedText: string;
  /** 识别匹配度 0–100（词级命中比例），不是音素级发音分 */
  matchScore: number;
  honestyNote: string;
  /** 识别文本为空 = 没听清：诚实标记，前端应提示重说而不是展示分数 */
  heardNothing: boolean;
  tokens: PronunciationTokenResult[];
  missingWords: string[];
  extraWords: string[];
  tipsZh: string[];
  suggestionZh: string;
}

export interface ArabicPronunciationTip {
  id: string;
  category: '字母' | '长短元音' | '辅音' | '词尾变化';
  titleZh: string;
  ruleZh: string;
  examples: Array<{ ar: string; translit: string; zh: string }>;
  dialectNote: string;
}

/**
 * 阿拉伯语发音专项规则提示表（静态数据，MSA 口径）。
 * 方言差异只在 dialectNote 里标注，不与 MSA 规则混写。
 */
export const ARABIC_PRONUNCIATION_TIPS: ArabicPronunciationTip[] = [
  {
    id: 'ar_throat_letters',
    category: '字母',
    titleZh: '喉音字母 ح خ ع غ ق',
    ruleZh: 'ح 是清喉擦音（像哈气但更深），خ 是小舌擦音（像清喉咙），ع 是浊咽擦音（喉咙中部收紧发声），غ 是小舌浊擦音，ق 是小舌塞音（比 k 更靠后）。这几个音汉语里没有，要靠喉咙后部发力，不能用 h / k 代替。',
    examples: [
      { ar: 'حَال', translit: 'ḥāl', zh: '状态' },
      { ar: 'خُبْز', translit: 'khubz', zh: '面包' },
      { ar: 'عِلْم', translit: 'ʿilm', zh: '知识' },
      { ar: 'قَلَم', translit: 'qalam', zh: '笔' },
    ],
    dialectNote: '方言里 ق 常变读：开罗读作 ʾ（声门塞音），黎凡特口语也常读 ʾ，贝都因与海湾部分方言读 g；MSA 正式朗读保持 q。',
  },
  {
    id: 'ar_emphatic_letters',
    category: '辅音',
    titleZh: '强调音 ص ض ط ظ',
    ruleZh: 'ص ض ط ظ 是 s d t z 的强调（咽化）版本：发音时舌根后缩、口腔发闷，邻近元音也会变暗。跟普通 س د ت ذ 的区别能改变词义，必须分开练。',
    examples: [
      { ar: 'صَبَاح', translit: 'ṣabāḥ', zh: '早晨' },
      { ar: 'ضَوْء', translit: 'ḍawʾ', zh: '光' },
      { ar: 'طَالِب', translit: 'ṭālib', zh: '学生' },
      { ar: 'ظَهْر', translit: 'ẓahr', zh: '背' },
    ],
    dialectNote: '方言里 ظ 多读作 ẓ 或 z（如埃及方言读 z），MSA 朗读保持强调的 ẓ。',
  },
  {
    id: 'ar_interdental',
    category: '辅音',
    titleZh: '齿间音 ث ذ',
    ruleZh: 'ث 是清齿间擦音（英语 think 的 th），ذ 是浊齿间擦音（英语 this 的 th）。舌尖要轻触上齿，不能读成 s / z。',
    examples: [
      { ar: 'ثَلَاثَة', translit: 'thalātha', zh: '三' },
      { ar: 'ذَهَب', translit: 'dhahab', zh: '金子' },
    ],
    dialectNote: '埃及等方言常把 ث 读作 s、ذ 读作 z；MSA 与古兰经诵读保持齿间音。',
  },
  {
    id: 'ar_long_vowels',
    category: '长短元音',
    titleZh: '长元音 ā ī ū 与短元音 a i u',
    ruleZh: '长元音由 ا و ي 表示，时长约是短元音的两倍，长短不同词义不同（如 كَتَبَ kataba 他写了 / كَاتَبَ kātaba 他通信）。短元音在无标音文本里不写出，朗读时要按词形补上。',
    examples: [
      { ar: 'كِتَاب', translit: 'kitāb', zh: '书（ā 长音）' },
      { ar: 'نُور', translit: 'nūr', zh: '光（ū 长音）' },
      { ar: 'كَبِير', translit: 'kabīr', zh: '大的（ī 长音）' },
    ],
    dialectNote: '方言里词尾短元音普遍脱落，长元音相对保留；MSA 正式朗读长短都要读足。',
  },
  {
    id: 'ar_sun_moon',
    category: '辅音',
    titleZh: '定冠词 ال 的太阳字母同化',
    ruleZh: 'ال 后面是太阳字母（ت ث د ذ ر ز س ش ص ض ط ظ ل ن）时，ل 不发音、后一字母双读：الشَّمْس 读 ash-shams，不读 al-shams。月字母则正常读 al-。',
    examples: [
      { ar: 'الشَّمْس', translit: 'ash-shams', zh: '太阳' },
      { ar: 'القَمَر', translit: 'al-qamar', zh: '月亮' },
    ],
    dialectNote: '太阳字母同化在 MSA 与各方言里一致，是通用规则。',
  },
  {
    id: 'ar_ta_marbuta',
    category: '词尾变化',
    titleZh: '词尾 ة（tāʾ marbūṭa）',
    ruleZh: 'ة 在停顿（词尾单独读）时读作 a（如 مَدْرَسَة madrasa 学校），在连读或带格尾时读作 at（如 مَدْرَسَةُ madrasatu）。阴性名词词尾最常见。',
    examples: [
      { ar: 'مَدْرَسَة', translit: 'madrasa', zh: '学校（停顿读法）' },
      { ar: 'جَامِعَة', translit: 'jāmiʿa', zh: '大学（停顿读法）' },
    ],
    dialectNote: '方言口语里 ة 基本都读 a，不读 at；MSA 连读时读 at。',
  },
  {
    id: 'ar_case_endings',
    category: '词尾变化',
    titleZh: '格尾与停顿读法',
    ruleZh: 'MSA 名词词尾有主格 -u、宾格 -a、属格 -i 三种格尾，正式朗读（如新闻、诵读）要读出来；句子停顿处按停顿规则省去格尾（宾格 -an 读 -ā）。日常口语一般不读格尾。',
    examples: [
      { ar: 'كِتَابٌ', translit: 'kitābun', zh: '一本书（主格不定指）' },
      { ar: 'الكِتَابُ', translit: 'al-kitābu', zh: '这本书（主格定指）' },
    ],
    dialectNote: '各方言口语都不读格尾；只有 MSA 正式场合与古兰经诵读保留。学日常口语时不要硬加格尾。',
  },
  {
    id: 'ar_hamza',
    category: '字母',
    titleZh: '声门塞音 ء（hamza）',
    ruleZh: 'ء 是声门塞音（喉咙短暂停顿再出气），写法随位置变化：أ إ ؤ ئ。词首的 ا 多数是带 hamza 的（أَكَلَ akala 他吃了），不要读成纯元音开头。',
    examples: [
      { ar: 'أَكَلَ', translit: 'akala', zh: '他吃了' },
      { ar: 'سُؤَال', translit: 'suʾāl', zh: '问题' },
    ],
    dialectNote: '方言里词中 hamza 常弱化或脱落（如黎凡特口语），MSA 朗读保持清晰。',
  },
];

/** 与跟读实验室同口径的词归一化：小写、去阿拉伯语标音符号、去标点 */
export function normalizeTokenForMatch(word: string): string {
  return String(word || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[.,!?;:"'()\[\]—–\-،؟؛«»]/g, '')
    .trim();
}

function tokenize(text: string): string[] {
  return String(text || '')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/** 按目标文本特征挑相关的阿拉伯语发音提示（只挑命中的，不堆砌） */
function pickArabicTips(targetText: string): string[] {
  const tips: string[] = [];
  const has = (re: RegExp) => re.test(targetText);
  if (has(/[حخعغق]/)) tips.push('这句有喉音字母（ح خ ع غ ق）：发音位置在喉咙后部，不要用 h / k 代替，听示范音慢慢跟读。');
  if (has(/[صضطظ]/)) tips.push('这句有强调音（ص ض ط ظ）：舌根后缩、声音发闷，和普通 s d t z 分开读。');
  if (has(/[ثذ]/)) tips.push('这句有齿间音（ث ذ）：舌尖轻触上齿，不要读成 s / z。');
  if (has(/[اوي]/)) tips.push('注意长元音（ā ī ū）要读足时长，长短不同意思不同。');
  if (has(/ة/)) tips.push('词尾 ة 停顿时读 a、连读时读 at，跟示范音的读法走。');
  if (has(/ال[تثدذرزسشصضطظلن]/)) tips.push('ال 后面是太阳字母时 ل 不发音、后一字母双读（如 ash-shams）。');
  if (has(/[أإؤئء]/)) tips.push('ء（hamza）是喉咙短暂停顿的声门塞音，读的时候要干脆。');
  return tips.slice(0, 3);
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:pronunciation] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

/**
 * 发音练习比对：目标文本 vs 语音识别文本，词级命中统计 → 识别匹配度。
 * 结果明示 honestyNote；识别为空时 heardNothing=true（没听清，不假评测）。
 * 每次比对都写入 lang_pronunciation_record（进步曲线的数据来源）。
 */
export async function checkPronunciation(
  userId: string,
  lang: string,
  targetText: string,
  recognizedText: string
): Promise<CheckPronunciationOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const target = String(targetText || '').trim().slice(0, 1000);
  const recognized = String(recognizedText || '').trim().slice(0, 1000);
  if (!userId) return invalidInput('未登录，不能做发音练习。');
  if (!target) return invalidInput('目标文本不能为空。');

  const targetTokens = tokenize(target);
  const recognizedNorms = tokenize(recognized).map(normalizeTokenForMatch).filter(Boolean);
  const recognizedSet = new Set(recognizedNorms);
  const heardNothing = recognizedNorms.length === 0;

  let hits = 0;
  const tokens: PronunciationTokenResult[] = targetTokens.map((raw) => {
    const norm = normalizeTokenForMatch(raw);
    const matched = Boolean(norm && recognizedSet.has(norm));
    if (matched) hits += 1;
    return { raw, matched };
  });
  const matchScore = heardNothing ? 0 : Math.round((hits / Math.max(1, targetTokens.length)) * 100);
  const missingWords = tokens.filter((t) => !t.matched).map((t) => t.raw);
  const targetNormSet = new Set(targetTokens.map(normalizeTokenForMatch).filter(Boolean));
  const extraWords = tokenize(recognized).filter((w) => {
    const norm = normalizeTokenForMatch(w);
    return norm && !targetNormSet.has(norm);
  });

  const tipsZh = targetLang === 'ar' ? pickArabicTips(target) : [];
  const suggestionZh = heardNothing
    ? '没听清你刚才说的，这次不算分。靠近一点、声音大一点，先听一遍示范音，再跟读一次。'
    : matchScore >= 90
      ? '识别匹配度很高。继续听示范音跟读，稳住长短元音和词尾。'
      : matchScore >= 60
        ? '大部分词识别到了。把没匹配上的词单独听示范音慢读几遍，再整句跟读。'
        : '匹配上的词比较少。先逐词听示范音跟读，读稳了再连成整句；识别不准也可能是环境噪声，换个安静地方再试。';

  const feedback = {
    honestyNote: PRONUNCIATION_HONESTY_NOTE,
    heardNothing,
    tokens,
    missingWords,
    extraWords,
    tipsZh,
    suggestionZh,
  };

  const recordId = newLangId('pron');
  // 2026-12-11 AI 全开放：游客不写库，只返回检查结果。
  if (!isGuestSubject(userId)) {
    const db = getLanguageDb();
    db.prepare(
      `INSERT INTO lang_pronunciation_record (id, user_id, target_lang, target_text, recognized_text, match_score, feedback_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(recordId, userId, targetLang, target, recognized, matchScore, JSON.stringify(feedback), nowIso());
  }

  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'pronunciation_check',
      refId: recordId,
      summary: heardNothing ? '发音练习：没听清，未计分' : `发音练习：识别匹配度 ${matchScore}%`,
    })
  );
  // 没听清不算分，也不更新技能分（与跟读实验室诚实口径一致）
  if (!heardNothing) {
    await safeProfileWrite(() => updateSkillScores(userId, targetLang, { pronunciation: matchScore }));
  }

  return {
    ok: true,
    recordId,
    lang: targetLang,
    targetText: target,
    recognizedText: recognized,
    matchScore,
    honestyNote: PRONUNCIATION_HONESTY_NOTE,
    heardNothing,
    tokens,
    missingWords,
    extraWords,
    tipsZh,
    suggestionZh,
  };
}

export interface PronunciationProgress {
  ok: true;
  lang: SupportedStudyLang;
  honestyNote: string;
  totalCount: number;
  /** 进步曲线数据点（按时间升序，只含真正计分的记录；at 为 ISO 时间字符串） */
  points: Array<{ at: string; matchScore: number; targetText: string }>;
  average: number;
  best: number;
  /** 趋势：后半段平均 - 前半段平均（百分点），记录不足 4 条时为 0 */
  trend: number;
}

/** 发音进步曲线：读 lang_pronunciation_record（带 user_id 隔离），没听清的记录不计入曲线 */
export function getPronunciationProgress(userId: string, lang: string, limit = 100): PronunciationProgress {
  const targetLang = normalizeStudyLang(lang);
  const cap = Math.max(1, Math.min(300, Math.round(Number(limit) || 100)));
  const db = getLanguageDb();
  const rows = db
    .prepare(
      `SELECT target_text, match_score, created_at FROM lang_pronunciation_record
       WHERE user_id = ? AND target_lang = ? AND recognized_text <> ''
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(userId, targetLang, cap) as Array<{ target_text: string; match_score: number; created_at: string }>;
  const points = rows
    .map((r) => ({ at: String(r.created_at || ''), matchScore: Number(r.match_score) || 0, targetText: String(r.target_text || '') }))
    .reverse();
  const totalCount = points.length;
  const average = totalCount ? Math.round(points.reduce((s, p) => s + p.matchScore, 0) / totalCount) : 0;
  const best = totalCount ? Math.max(...points.map((p) => p.matchScore)) : 0;
  let trend = 0;
  if (totalCount >= 4) {
    const half = Math.floor(totalCount / 2);
    const firstAvg = points.slice(0, half).reduce((s, p) => s + p.matchScore, 0) / half;
    const secondAvg = points.slice(half).reduce((s, p) => s + p.matchScore, 0) / (totalCount - half);
    trend = Math.round(secondAvg - firstAvg);
  }
  return { ok: true, lang: targetLang, honestyNote: PRONUNCIATION_HONESTY_NOTE, totalCount, points, average, best, trend };
}
