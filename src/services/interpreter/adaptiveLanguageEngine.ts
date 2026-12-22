/**
 * ONE INTERPRETER — Adaptive Language Understanding & Bidirectional Turn Router
 *
 * Zero-dependency, 0ms client-side & server-compatible intelligence layer providing:
 *  1. Fast script + lexical language detection (zh, ar, en, ja, ko, ru, fr, es, de, tr, etc.)
 *  2. Arabic dialect classifier (Jordanian / Levantine / Gulf / Egyptian / MSA)
 *  3. Code-switching detection (e.g., Arabic + English or Chinese + English mixed speech)
 *  4. Seamless Bidirectional Auto-Routing: works even when `sourceLang === 'auto'`,
 *     automatically distinguishing Partner -> Me (Channel A) vs Me -> Partner (Channel B)
 *     and dynamically updating the partner language lock.
 *  5. Adaptive domain & acoustic context prompt synthesis.
 */

export type ArabicDialectProfile = 'msa' | 'jordanian' | 'levantine' | 'gulf' | 'egyptian';

export type DetectedDomain = 'general' | 'classroom' | 'business' | 'islamic_classical' | 'medical' | 'travel';

export interface AdaptiveLanguageAnalysis {
  language: string;
  confidence: number;
  arabicDialect?: ArabicDialectProfile;
  isCodeSwitched: boolean;
  secondaryLanguage?: string;
  domain: DetectedDomain;
}

export interface BidirectionalRouteDecision {
  direction: 'A' | 'B';
  sourceLanguage: string;
  targetLanguage: string;
  updatedPartnerLang: string;
  isReversed: boolean;
  analysis: AdaptiveLanguageAnalysis;
}

const JORDANIAN_MARKERS = /(?:^|\s)(هس[اأ]|هسّ[اأ]|شو|بدي|بدك|بده|بدنا|ليش|كيفك|يعطيك العافية|يسلمو|مش|مشان|عشان|قديش|وين|هون|هيك|يعني|يا زلمة|زلمة|إشي|اشي|فش|ما فيش|الله يعطيك|تمام التمام)(?=$|\s|[؟?!.,،])/u;
const LEVANTINE_MARKERS = /(?:^|\s)(كتير|شوي|هلأ|هلق|منيح|منيحة|إنت|انت|عنجد|عن جد|ما بعرف|بعرفش|تعا|تعال|روح|يلا|بصراحة|هاد|هاي|هيدا|هيدي|لسا|لسه)(?=$|\s|[؟?!.,،])/u;
const GULF_MARKERS = /(?:^|\s)(وش|ايش|إيش|أبي|ابغى|أبغى|زين|واجد|مرة|الحين|شلون|شلونك|يعني|ما ادري|ترا|ترى|عساك|الله يحييك|يا طويل العمر)(?=$|\s|[؟?!.,،])/u;
const EGYPTIAN_MARKERS = /(?:^|\s)(إزيك|ازيك|عامل إيه|ايه|إيه|عايز|عايزة|كده|كدة|دلوقتي|مفيش|علشان|أوي|اوي|بتاع|بتاعة|خلاص|يعني|مش عارف|فين|ليه)(?=$|\s|[؟?!.,،])/u;

const CLASSICAL_AR_MARKERS = /(?:قال تعالى|رضي الله|صلى الله|الحديث|الإسناد|الفقه|التفسير|الإجماع|القياس|السنة|القرآن|الشريعة|أهل العلم|المذهب|الاجتهاد)/u;
const CLASSROOM_MARKERS = /\b(lecture|professor|exam|syllabus|chapter|homework|assignment|theorem|definition|hypothesis|university)\b|(?:教授|老师|作业|考试|公式|定理|论文|课程|章节|课件|محاضرة|أستاذ|امتحان|جامعة|بحث)/iu;
const BUSINESS_MARKERS = /\b(quarter|revenue|budget|roadmap|contract|stakeholder|deliverable|kpi|deadline|milestone|invoice)\b|(?:合同|预算|季度|汇报|项目|里程碑|客户|方案|报价|عقد|ميزانية|مشروع|اجتماع|شركة)/iu;
const MEDICAL_MARKERS = /\b(doctor|hospital|symptom|allergy|prescription|medicine|fever|pain|emergency|clinic)\b|(?:医院|医生|发烧|过敏|药方|诊所|急救|症状|طبيب|مستشفى|دواء|ألم|حساسية)/iu;
const TRAVEL_MARKERS = /\b(airport|flight|hotel|passport|taxi|station|ticket|luggage|check-in|visa)\b|(?:机场|航班|酒店|护照|签证|打车|地铁|行李|登机|مطار|فندق|جواز|تذكرة|تكسي)/iu;

const FRENCH_HINT = /\b(bonjour|merci|comment|avec|pour|dans|très|suis|vous|nous|c'est|est-ce|qu'il|aujourd'hui)\b/i;
const SPANISH_HINT = /\b(hola|gracias|buenos|días|cómo|estás|por favor|donde|dónde|quiero|necesito|para|pero|también)\b/i;
const GERMAN_HINT = /\b(hallo|danke|bitte|wie geht|ich bin|nicht|und|oder|aber|können|möchte|sprechen|verstehen)\b/i;
const TURKISH_HINT = /[ğışöüçĞİŞÖÜÇ]|\b(merhaba|teşekkür|nasılsın|lütfen|evet|hayır|tamam)\b/i;

export function normalizeBaseLang(code?: string | null): string {
  const raw = String(code || '').trim().toLowerCase();
  if (!raw || raw === 'auto') return 'auto';
  if (raw.startsWith('zh')) return 'zh';
  if (raw.startsWith('ar')) return 'ar';
  if (raw.startsWith('en')) return 'en';
  if (raw.startsWith('ja')) return 'ja';
  if (raw.startsWith('ko')) return 'ko';
  if (raw.startsWith('fr')) return 'fr';
  if (raw.startsWith('es')) return 'es';
  if (raw.startsWith('de')) return 'de';
  if (raw.startsWith('ru')) return 'ru';
  if (raw.startsWith('pt')) return 'pt';
  if (raw.startsWith('it')) return 'it';
  if (raw.startsWith('tr')) return 'tr';
  return raw.split(/[-_]/)[0] || 'auto';
}

export function detectArabicDialect(text: string): ArabicDialectProfile {
  const cleaned = text.trim();
  if (!cleaned) return 'msa';
  if (JORDANIAN_MARKERS.test(cleaned)) return 'jordanian';
  if (EGYPTIAN_MARKERS.test(cleaned)) return 'egyptian';
  if (GULF_MARKERS.test(cleaned)) return 'gulf';
  if (LEVANTINE_MARKERS.test(cleaned)) return 'levantine';
  return 'msa';
}

export function detectDomain(text: string): DetectedDomain {
  if (!text || text.length < 2) return 'general';
  if (CLASSICAL_AR_MARKERS.test(text)) return 'islamic_classical';
  if (CLASSROOM_MARKERS.test(text)) return 'classroom';
  if (BUSINESS_MARKERS.test(text)) return 'business';
  if (MEDICAL_MARKERS.test(text)) return 'medical';
  if (TRAVEL_MARKERS.test(text)) return 'travel';
  return 'general';
}

/**
 * Fast, 0ms adaptive language + Arabic dialect + code-switching analyzer.
 */
export function analyzeAdaptiveLanguage(text: string, fallbackHint = 'auto'): AdaptiveLanguageAnalysis {
  const cleaned = String(text || '').trim();
  const domain = detectDomain(cleaned);
  if (!cleaned) {
    return {
      language: normalizeBaseLang(fallbackHint),
      confidence: 0,
      isCodeSwitched: false,
      domain,
    };
  }

  let arCount = 0;
  let zhCount = 0;
  let jaKanaCount = 0;
  let koCount = 0;
  let cyrillicCount = 0;
  let latinCount = 0;

  for (const ch of cleaned) {
    const cp = ch.codePointAt(0) || 0;
    if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff)) {
      arCount++;
    } else if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) {
      jaKanaCount++;
    } else if ((cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0x1100 && cp <= 0x11ff)) {
      koCount++;
    } else if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
      zhCount++;
    } else if (cp >= 0x0400 && cp <= 0x04ff) {
      cyrillicCount++;
    } else if ((cp >= 0x0041 && cp <= 0x005a) || (cp >= 0x0061 && cp <= 0x007a) || (cp >= 0x00c0 && cp <= 0x024f)) {
      latinCount++;
    }
  }

  const totalLetters = arCount + zhCount + jaKanaCount + koCount + cyrillicCount + latinCount;
  if (totalLetters === 0) {
    return {
      language: normalizeBaseLang(fallbackHint),
      confidence: 0.1,
      isCodeSwitched: false,
      domain,
    };
  }

  // Weight CJK characters higher because 1 Hanzi carries ~3-4 Latin letters of information
  const scores: Array<{ lang: string; weight: number }> = [
    { lang: 'ar', weight: arCount * 1.15 },
    { lang: 'ja', weight: jaKanaCount * 2.8 + (jaKanaCount > 0 ? zhCount * 1.4 : 0) },
    { lang: 'ko', weight: koCount * 2.2 },
    { lang: 'zh', weight: jaKanaCount === 0 ? zhCount * 2.6 : 0 },
    { lang: 'ru', weight: cyrillicCount * 1.1 },
    { lang: 'latin', weight: latinCount * 1.0 },
  ].filter((s) => s.weight > 0);

  scores.sort((a, b) => b.weight - a.weight);
  const top = scores[0];
  const second = scores[1];
  const sumWeight = scores.reduce((acc, s) => acc + s.weight, 0);

  let primaryLang = top.lang;
  if (primaryLang === 'latin') {
    if (TURKISH_HINT.test(cleaned)) primaryLang = 'tr';
    else if (FRENCH_HINT.test(cleaned)) primaryLang = 'fr';
    else if (SPANISH_HINT.test(cleaned)) primaryLang = 'es';
    else if (GERMAN_HINT.test(cleaned)) primaryLang = 'de';
    else primaryLang = 'en';
  }

  const secondRatio = second ? second.weight / Math.max(1, sumWeight) : 0;
  const isCodeSwitched = Boolean(second && secondRatio >= 0.18 && top.weight >= 3 && second.weight >= 3);
  const secondaryLanguage = isCodeSwitched
    ? second.lang === 'latin'
      ? 'en'
      : second.lang
    : undefined;

  const confidence = Math.min(0.99, Math.max(0.45, top.weight / Math.max(1, sumWeight)));
  const arabicDialect = primaryLang === 'ar' || secondaryLanguage === 'ar'
    ? detectArabicDialect(cleaned)
    : undefined;

  return {
    language: primaryLang,
    confidence,
    arabicDialect,
    isCodeSwitched,
    secondaryLanguage,
    domain,
  };
}

/**
 * Resolves bidirectional turn direction even when `configuredSourceLang === 'auto'`.
 *
 * - Channel A = Partner -> Me (translates foreign speech into `myLang`)
 * - Channel B = Me -> Partner (translates `myLang` into `partnerLang`)
 */
export function resolveAdaptiveTurnDirection(opts: {
  text: string;
  configuredSourceLang: string;
  myLang: string;
  lastDetectedPartnerLang: string;
  bidirectionalEnabled: boolean;
  defaultPartnerFallback?: string;
}): BidirectionalRouteDecision {
  const myLang = normalizeBaseLang(opts.myLang) === 'auto' ? 'zh' : normalizeBaseLang(opts.myLang);
  const configuredSrc = normalizeBaseLang(opts.configuredSourceLang);
  const fallbackPartner =
    normalizeBaseLang(opts.defaultPartnerFallback) !== 'auto' &&
    normalizeBaseLang(opts.defaultPartnerFallback) !== myLang
      ? normalizeBaseLang(opts.defaultPartnerFallback)
      : myLang === 'zh'
        ? 'en'
        : 'zh';

  const currentPartner =
    configuredSrc !== 'auto' && configuredSrc !== myLang
      ? configuredSrc
      : normalizeBaseLang(opts.lastDetectedPartnerLang) !== 'auto' &&
          normalizeBaseLang(opts.lastDetectedPartnerLang) !== myLang
        ? normalizeBaseLang(opts.lastDetectedPartnerLang)
        : fallbackPartner;

  const analysis = analyzeAdaptiveLanguage(opts.text, configuredSrc);
  const detected = analysis.language;

  if (!opts.bidirectionalEnabled) {
    const src = detected !== 'auto' ? detected : configuredSrc !== 'auto' ? configuredSrc : 'auto';
    const tgt = src === myLang ? currentPartner : myLang;
    return {
      direction: 'A',
      sourceLanguage: src,
      targetLanguage: tgt,
      updatedPartnerLang: src !== 'auto' && src !== myLang ? src : currentPartner,
      isReversed: src === myLang,
      analysis,
    };
  }

  // Bidirectional AUTO routing:
  // 1. User spoke in their own language (`myLang`) -> Channel B: myLang -> currentPartner
  if (detected === myLang && analysis.confidence >= 0.55) {
    return {
      direction: 'B',
      sourceLanguage: myLang,
      targetLanguage: currentPartner,
      updatedPartnerLang: currentPartner,
      isReversed: true,
      analysis,
    };
  }

  // 2. Partner spoke in another language -> Channel A: detected -> myLang, and remember partner language!
  if (detected !== 'auto' && detected !== myLang) {
    return {
      direction: 'A',
      sourceLanguage: detected,
      targetLanguage: myLang,
      updatedPartnerLang: detected,
      isReversed: false,
      analysis,
    };
  }

  // 3. Undetermined (e.g. numbers / punctuation): keep Channel A -> myLang
  return {
    direction: 'A',
    sourceLanguage: configuredSrc !== 'auto' ? configuredSrc : currentPartner,
    targetLanguage: myLang,
    updatedPartnerLang: currentPartner,
    isReversed: false,
    analysis,
  };
}

/**
 * Builds an adaptive dialect + domain + code-switching context prompt fragment for live interpretation.
 */
export function buildAdaptiveContextHint(opts: {
  arabicDialect: ArabicDialectProfile;
  detectedDomain?: DetectedDomain;
  isCodeSwitched?: boolean;
  secondaryLanguage?: string;
  topicHint?: string;
  rollingSummary?: string;
}): string {
  const parts: string[] = [];

  switch (opts.arabicDialect) {
    case 'jordanian':
      parts.push('Arabic profile: Jordanian/Ammani colloquial + MSA mixed (preserve Jordanian expressions like هسّا/شو/بدي/يعطيك العافية naturally).');
      break;
    case 'levantine':
      parts.push('Arabic profile: Levantine colloquial + MSA mixed (Syria/Lebanon/Jordan/Palestine natural speech).');
      break;
    case 'gulf':
      parts.push('Arabic profile: Gulf/Khaleeji colloquial + MSA mixed (preserve Gulf idioms like وش/الحين/أبغى/زين naturally).');
      break;
    case 'egyptian':
      parts.push('Arabic profile: Egyptian colloquial + MSA mixed (preserve Egyptian idioms like إزيك/عايز/دلوقتي/كده naturally).');
      break;
    case 'msa':
    default:
      parts.push('Arabic profile: Modern Standard Arabic (MSA / الفصحى).');
      break;
  }

  if (opts.detectedDomain && opts.detectedDomain !== 'general') {
    const domainPrompts: Record<Exclude<DetectedDomain, 'general'>, string> = {
      classroom: 'Domain: Academic lecture/classroom — preserve terminology, definitions, and theorem names accurately.',
      business: 'Domain: Business & executive meeting — keep metrics, contracts, dates, and action items crisp and formal.',
      islamic_classical: 'Domain: Classical Arabic & Islamic scholarship — preserve canonical technical terms, chains, and nuanced classical meanings.',
      medical: 'Domain: Medical/clinical — prioritize safety-critical symptom, dosage, and allergy accuracy.',
      travel: 'Domain: Travel & hospitality — prioritize clear, concise, actionable phrasing.',
    };
    parts.push(domainPrompts[opts.detectedDomain]);
  }

  if (opts.isCodeSwitched) {
    parts.push(
      `Code-switching active${opts.secondaryLanguage ? ` (mixed with ${opts.secondaryLanguage})` : ''}: interpret mixed-language clauses seamlessly into a single natural target-language sentence without dropping borrowed terms.`,
    );
  }

  if (opts.topicHint?.trim()) parts.push(`Topic: ${opts.topicHint.trim()}`);
  if (opts.rollingSummary?.trim()) parts.push(`Context: ${opts.rollingSummary.trim()}`);

  return parts.join(' | ').slice(0, 1000);
}

export function formatDialectLabelZh(dialect?: ArabicDialectProfile | string): string {
  switch (dialect) {
    case 'jordanian':
      return '约旦口语';
    case 'levantine':
      return '黎凡特口语';
    case 'gulf':
      return '海湾口语';
    case 'egyptian':
      return '埃及口语';
    case 'msa':
      return '标准阿语';
    default:
      return '';
  }
}

export function formatDomainLabelZh(domain?: DetectedDomain): string {
  switch (domain) {
    case 'classroom':
      return '学术课堂';
    case 'business':
      return '商务会议';
    case 'islamic_classical':
      return '古典文献';
    case 'medical':
      return '医疗健康';
    case 'travel':
      return '出行交流';
    default:
      return '通用对话';
  }
}
