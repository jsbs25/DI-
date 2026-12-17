import { LANG_LABEL, runStructuredJsonInteraction, type FlagshipLang } from './geminiLanguageEngine.ts';

export interface MorphologyTokenAnalysis {
  token: string;
  vocalized: string;
  unvocalized: string;
  transliteration: string;
  pos: string;
  root: string;
  pattern: string;
  syntaxRole: string;
  meaningZh: string;
  meaningEn: string;
  collocations: string[];
  dialectNote?: string;
}

export interface MorphologyAnalysisResult {
  lang: FlagshipLang;
  originalText: string;
  vocalizedText: string;
  unvocalizedText: string;
  grammarSummaryZh: string;
  syntaxStructureZh: string;
  tokens: MorphologyTokenAnalysis[];
  provider: 'gemini' | 'heuristic';
}

export function stripArabicTashkeel(input: string): string {
  return input
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '');
}

const KNOWN_ARABIC_LEXICON: Record<
  string,
  {
    vocalized: string;
    translit: string;
    pos: string;
    root: string;
    pattern: string;
    syntax: string;
    zh: string;
    en: string;
    collocations: string[];
  }
> = {
  العلم: {
    vocalized: 'الْعِلْمُ',
    translit: "al-'ilm",
    pos: '名词 · معرفة',
    root: 'ع-ل-م',
    pattern: 'الْفِعْل',
    syntax: '主格起语 (مبتدأ مرفوع بالضمة)',
    zh: '知识、学识、科学',
    en: 'knowledge, science',
    collocations: ['طلب العلم', 'أهل العلم', 'نور العلم'],
  },
  نور: {
    vocalized: 'نُورٌ',
    translit: 'nūr',
    pos: '名词 · نكرة',
    root: 'ن-و-ر',
    pattern: 'فُعْل',
    syntax: '主格述语 (خبر مرفوع بتنوين الضم)',
    zh: '光明、光亮',
    en: 'light, illumination',
    collocations: ['نور الهدى', 'نور الحق', 'ضوء ونور'],
  },
  يهدي: {
    vocalized: 'يَهْدِي',
    translit: 'yahdī',
    pos: '现在式动词',
    root: 'ه-د-ي',
    pattern: 'يَفْعِل',
    syntax: '定语动词句主语谓语 (فعل مضارع مرفوع بضمة مقدرة)',
    zh: '引导、指引方向',
    en: 'guides, directs',
    collocations: ['يهدي إلى الحق', 'يهدي السبيل'],
  },
  البلاغة: {
    vocalized: 'الْبَلَاغَةُ',
    translit: 'al-balāgha',
    pos: '名词 · مصدر',
    root: 'ب-ل-غ',
    pattern: 'الْفَعَالَة',
    syntax: '名词性起语 (مبتدأ مرفوع)',
    zh: '修辞学、雄辩表达',
    en: 'eloquence, rhetoric',
    collocations: ['علم البلاغة', 'ذروة البلاغة', 'فصاحة وبلاغة'],
  },
  الإنسان: {
    vocalized: 'الْإِنْسَانَ',
    translit: 'al-insān',
    pos: '名词 · مفرد',
    root: 'أ-ن-س',
    pattern: 'الْإِفْعَال',
    syntax: '直接宾语 (مفعول به منصوب بالفتحة)',
    zh: '人、人类',
    en: 'human being, mankind',
    collocations: ['حقوق الإنسان', 'كرامة الإنسان'],
  },
  الإعراب: {
    vocalized: 'الْإِعْرَابُ',
    translit: "al-i'rāb",
    pos: '名词 · مصدر باب أفعل',
    root: 'ع-ر-ب',
    pattern: 'الْإِفْعَال',
    syntax: '名词句起语 (مبتدأ مرفوع)',
    zh: '句法词尾变化、显明语法关系',
    en: 'grammatical inflection (case endings)',
    collocations: ['علامات الإعراب', 'محل من الإعراب'],
  },
  الكتاب: {
    vocalized: 'الْكِتَابُ',
    translit: 'al-kitāb',
    pos: '名词',
    root: 'ك-ت-ب',
    pattern: 'الْفِعَال',
    syntax: '名词 (اسم معرفة)',
    zh: '书、经典',
    en: 'the book',
    collocations: ['أم الكتاب', 'قراءة الكتاب', 'فصول الكتاب'],
  },
};

function normalizeArKey(word: string): string {
  return stripArabicTashkeel(word)
    .replace(/[أإآ]/g, 'ا')
    .replace(/[.,!?;:"'،؛؟]/g, '')
    .trim();
}

function buildHeuristicMorphology(text: string, lang: FlagshipLang): MorphologyAnalysisResult {
  const rawTokens = text.trim().split(/\s+/).filter(Boolean).slice(0, 36);
  const tokens: MorphologyTokenAnalysis[] = rawTokens.map((tok) => {
    const clean = normalizeArKey(tok);
    if (lang === 'ar') {
      const hit = KNOWN_ARABIC_LEXICON[clean];
      if (hit) {
        return {
          token: tok,
          vocalized: hit.vocalized,
          unvocalized: stripArabicTashkeel(hit.vocalized),
          transliteration: hit.translit,
          pos: hit.pos,
          root: hit.root,
          pattern: hit.pattern,
          syntaxRole: hit.syntax,
          meaningZh: hit.zh,
          meaningEn: hit.en,
          collocations: hit.collocations,
          dialectNote: '标准语 (فصحى) 核心书面/正式表达，在埃及、黎凡特及海湾方言中多保留词根干音。',
        };
      }

      const bare = stripArabicTashkeel(tok).replace(/[.,!?;:،؛؟]/g, '');
      const hasAl = bare.startsWith('ال') && bare.length > 4;
      const stem = hasAl ? bare.slice(2) : bare;
      const rootChars = stem.replace(/[اويتم]/g, '').slice(0, 3).split('');
      const root = rootChars.length >= 2 ? rootChars.join('-') : bare.slice(0, 3).split('').join('-');

      return {
        token: tok,
        vocalized: tok,
        unvocalized: stripArabicTashkeel(tok),
        transliteration: '—',
        pos: hasAl ? '名词 (معرفة بالـ)' : '实词 / 虚词',
        root: root || '—',
        pattern: hasAl ? 'الـ + اسم' : 'صيغة أصلية',
        syntaxRole: '按句首起语/动宾位置参与句法搭配',
        meaningZh: '词典与语法剖析条目',
        meaningEn: 'Contextual lexical token',
        collocations: [`في سياق: ${bare}`],
      };
    }

    return {
      token: tok,
      vocalized: tok,
      unvocalized: tok,
      transliteration: '',
      pos: 'Lexical Token',
      root: tok.toLowerCase().replace(/[^a-z]/g, '').slice(0, 6) || '—',
      pattern: 'Base Form',
      syntaxRole: 'Syntactic constituent',
      meaningZh: '上下文语义单元',
      meaningEn: 'Contextual token',
      collocations: [],
    };
  });

  const vocalizedText = tokens.map((t) => t.vocalized).join(' ');
  const unvocalizedText = tokens.map((t) => t.unvocalized).join(' ');

  return {
    lang,
    originalText: text,
    vocalizedText,
    unvocalizedText,
    grammarSummaryZh:
      lang === 'ar'
        ? '已按阿拉伯语词根（الجذر الثلاثي）与词形模板（الميزان الصرفي）完成拆解，支持切换“全音符标音 / 无音符裸文”对比精读。'
        : '已完成词形词素与句法成分拆解，点击上方任意词汇即可加入 FSRS 5.0 记忆队列。',
    syntaxStructureZh:
      lang === 'ar'
        ? '阿拉伯语句法核心在于区分「名词句（جملة اسمية：起语+述语）」与「动词句（جملة فعلية：动词+主语+宾语）」及其格位音符（رفع / نصب / جر）。'
        : '按主谓宾语序与修饰短语展开层级句法分析。',
    tokens,
    provider: 'heuristic',
  };
}

export async function analyzeMorphologyAndSyntax(params: {
  text: string;
  lang: FlagshipLang;
  wordFocus?: string;
}): Promise<MorphologyAnalysisResult> {
  const cleanText = params.text.trim().slice(0, 1400);
  if (!cleanText) {
    return buildHeuristicMorphology('', params.lang);
  }

  const schema = {
    type: 'object',
    properties: {
      vocalizedText: { type: 'string' },
      unvocalizedText: { type: 'string' },
      grammarSummaryZh: { type: 'string' },
      syntaxStructureZh: { type: 'string' },
      tokens: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            token: { type: 'string' },
            vocalized: { type: 'string' },
            unvocalized: { type: 'string' },
            transliteration: { type: 'string' },
            pos: { type: 'string' },
            root: { type: 'string' },
            pattern: { type: 'string' },
            syntaxRole: { type: 'string' },
            meaningZh: { type: 'string' },
            meaningEn: { type: 'string' },
            collocations: { type: 'array', items: { type: 'string' } },
            dialectNote: { type: 'string' },
          },
          required: [
            'token',
            'vocalized',
            'unvocalized',
            'transliteration',
            'pos',
            'root',
            'pattern',
            'syntaxRole',
            'meaningZh',
            'meaningEn',
            'collocations',
          ],
        },
      },
    },
    required: ['vocalizedText', 'unvocalizedText', 'grammarSummaryZh', 'syntaxStructureZh', 'tokens'],
  };

  const prompt = `Analyze the following ${LANG_LABEL[params.lang]} passage word by word${
    params.wordFocus ? ` with special depth on "${params.wordFocus}"` : ''
  }.

Passage:
"""
${cleanText}
"""

Requirements:
1. For Arabic: add complete accurate Tashkeel (vowel & shadda diacritics) in vocalizedText and each token's vocalized field, and provide unvocalized stripped text alongside it. Give exact triconsonantal root (e.g., ك-ت-ب), morphological weight/pattern (الوزن الصرفي like فَعَلَ / مُفْتَعِل), syntactic case/role (الإعراب), 2-3 high-frequency collocations, and an MSA vs regional dialect note where relevant.
2. For non-Arabic languages: provide IPA/transliteration, etymological/stem root, morphological class, syntactic function, Chinese meaning, English meaning, and 2-3 natural collocations.
3. Explain grammarSummaryZh and syntaxStructureZh concisely in natural Chinese.`;

  const res = await runStructuredJsonInteraction<Omit<MorphologyAnalysisResult, 'lang' | 'originalText' | 'provider'>>({
    prompt,
    systemInstruction:
      'You are a world-class computational linguist specializing in Arabic Sarf/Nahw (الصرف والنحو) and comparative syntax.',
    schema,
    thinkingLevel: 'low',
  });

  if (res.data && Array.isArray(res.data.tokens) && res.data.tokens.length > 0) {
    return {
      lang: params.lang,
      originalText: cleanText,
      vocalizedText: res.data.vocalizedText || cleanText,
      unvocalizedText:
        res.data.unvocalizedText ||
        (params.lang === 'ar' ? stripArabicTashkeel(res.data.vocalizedText || cleanText) : cleanText),
      grammarSummaryZh: res.data.grammarSummaryZh,
      syntaxStructureZh: res.data.syntaxStructureZh,
      tokens: res.data.tokens.slice(0, 40),
      provider: 'gemini',
    };
  }

  return buildHeuristicMorphology(cleanText, params.lang);
}
