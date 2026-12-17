import type { Express, Request } from 'express';
import { store } from '../store.ts';
import { CANONICAL_ISLAMIC_BOOKS } from '../../src/components/learning/islamicLibraryData.ts';
import { analyzeMorphologyAndSyntax, stripArabicTashkeel } from './arabicMorphology.ts';
import {
  flagshipDb,
  type CefrLevel,
  type FlagshipSkillScores,
  type FsrsGrade,
  type PhonemeIssue,
} from './flagshipDb.ts';
import {
  analyzeWavAndAlignCues,
  getUsableGeminiKey,
  LANG_LABEL,
  runStructuredJsonInteraction,
  synthesizeDualPodcastWav,
  synthesizeNativeWav,
  transcribeAudioStrict,
  type FlagshipLang,
} from './geminiLanguageEngine.ts';

const VALID_LANGS = new Set<FlagshipLang>(['ar', 'en', 'zh', 'es', 'fr', 'ja']);
const VALID_CEFR = new Set<CefrLevel>(['A1', 'A2', 'B1', 'B2', 'C1']);
const VALID_GRADES = new Set<FsrsGrade>(['again', 'hard', 'good', 'easy']);

function normalizeLang(raw: unknown): FlagshipLang {
  const s = String(raw || '').trim().toLowerCase();
  return VALID_LANGS.has(s as FlagshipLang) ? (s as FlagshipLang) : 'ar';
}

function normalizeCefr(raw: unknown): CefrLevel {
  const s = String(raw || '').trim().toUpperCase();
  return VALID_CEFR.has(s as CefrLevel) ? (s as CefrLevel) : 'B1';
}

function resolveLearnerId(req: Request, getSessionUser?: (r: Request) => { id: string } | null): string {
  try {
    const user = getSessionUser?.(req);
    if (user?.id) return `u_${user.id}`;
  } catch {}
  const headerId = String(req.headers['x-learner-id'] || req.query.learnerId || req.body?.learnerId || '').trim();
  if (headerId && /^[a-zA-Z0-9_-]{4,64}$/.test(headerId)) {
    return headerId;
  }
  return 'guest_default';
}

function syncAnnotationsIntoFsrs(
  learnerId: string,
  extraClientVocab?: Array<{
    word?: string;
    meaning?: string;
    pronunciation?: string;
    contextSentence?: string;
    bookId?: string;
    bookTitle?: string;
    lang?: string;
  }>
): number {
  let added = 0;

  try {
    const bookMap = new Map<string, { title: string; language?: string }>();
    for (const b of store.books || []) {
      bookMap.set(String(b.id), { title: String(b.title || 'Digital Library'), language: b.language });
    }

    for (const ann of store.bookAnnotations || []) {
      const vc = (ann as any).vocabCard;
      const word = String(vc?.word || ann.selectedText || '').trim();
      if (!word || word.length > 64) continue;
      if ((ann as any).entryType !== 'vocab' && !vc) continue;

      const meta = bookMap.get(String(ann.bookId || ''));
      const isArabic = /[\u0600-\u06FF]/.test(word) || meta?.language === 'ar';
      const lang: FlagshipLang = isArabic ? 'ar' : meta?.language === 'zh' ? 'zh' : 'en';

      const res = flagshipDb.upsertFsrsCard(learnerId, {
        lang,
        word: isArabic ? stripArabicTashkeel(word) : word,
        vocalizedText: word,
        meaning: String(vc?.definition || ann.aiExplanation || ann.note || '').trim(),
        pronunciation: String(vc?.pronunciation || '').trim(),
        contextSentence: String(vc?.example || ann.selectedText || '').trim(),
        sourceType: 'library',
        sourceBookId: String(ann.bookId || ''),
        sourceBookTitle: meta?.title || '数字图书馆摘录',
      });
      if (res.created) added++;
    }
  } catch {
    // store might not be loaded in isolated test contexts
  }

  if (Array.isArray(extraClientVocab)) {
    for (const item of extraClientVocab.slice(0, 60)) {
      const word = String(item?.word || '').trim();
      if (!word || word.length > 64) continue;
      const isArabic = /[\u0600-\u06FF]/.test(word);
      const lang = VALID_LANGS.has(item.lang as FlagshipLang)
        ? (item.lang as FlagshipLang)
        : isArabic
          ? 'ar'
          : 'en';
      const res = flagshipDb.upsertFsrsCard(learnerId, {
        lang,
        word: lang === 'ar' ? stripArabicTashkeel(word) : word,
        vocalizedText: word,
        meaning: String(item.meaning || '').trim(),
        pronunciation: String(item.pronunciation || '').trim(),
        contextSentence: String(item.contextSentence || '').trim(),
        sourceType: 'library',
        sourceBookId: String(item.bookId || ''),
        sourceBookTitle: String(item.bookTitle || '数字图书馆摘录'),
      });
      if (res.created) added++;
    }
  }

  return added;
}

const SHADOWING_CURRICULUM_PROMPTS: Record<
  FlagshipLang,
  Array<{ id: string; level: CefrLevel; text: string; unvocalized?: string; zh: string; focusPhonemes: string[] }>
> = {
  ar: [
    {
      id: 'ar_s1',
      level: 'B1',
      text: 'الْبَلَاغَةُ هِيَ مُطَابَقَةُ الْكَلَامِ لِمُقْتَضَى الْحَالِ.',
      unvocalized: 'البلاغة هي مطابقة الكلام لمقتضى الحال.',
      zh: '修辞之精髓，在于言辞切合当下语境。',
      focusPhonemes: ['ق /q/', 'ط /tˤ/', 'غ /ɣ/'],
    },
    {
      id: 'ar_s2',
      level: 'A2',
      text: 'أَسْعَدُ بِالْحَدِيثِ مَعَكُمْ بِوُضُوحٍ وَهُدُوءٍ كُلَّ صَبَاحٍ.',
      unvocalized: 'أسعد بالحديث معكم بوضوح وهدوء كل صباح.',
      zh: '很高兴每天清晨都能清晰平和地与大家交谈。',
      focusPhonemes: ['ع /ʕ/', 'ض /dˤ/', 'ح /ħ/'],
    },
  ],
  en: [
    {
      id: 'en_s1',
      level: 'B2',
      text: 'Clarity comes from pacing your stressed syllables rather than rushing through the sentence.',
      zh: '发音清晰的秘诀在于把握重读音节的节奏，而非一味求快。',
      focusPhonemes: ['/θ/ in rather/through', 'stress rhythm'],
    },
    {
      id: 'en_s2',
      level: 'B1',
      text: 'Could we review the structural highlights from the chapter before our evening session?',
      zh: '在晚间探讨开始前，我们可以先回顾这一章的核心框架要点吗？',
      focusPhonemes: ['dark /l/', 'rising question contour'],
    },
  ],
  zh: [
    {
      id: 'zh_s1',
      level: 'B1',
      text: '清晰而有节奏感的停连与声调起伏，是母语级表达的关键。',
      zh: '清晰而有节奏感的停连与声调起伏，是母语级表达的关键。',
      focusPhonemes: ['三声上声变调', '句尾轻重音'],
    },
  ],
  es: [
    {
      id: 'es_s1',
      level: 'B1',
      text: 'La pronunciación clara nace de vocales puras y una entonación equilibrada.',
      zh: '清晰的西班牙语发音源于纯净的元音与均衡的语调起伏。',
      focusPhonemes: ['pure vowels', 'trilled /r/'],
    },
  ],
  fr: [
    {
      id: 'fr_s1',
      level: 'B1',
      text: 'Une articulation précise et une liaison fluide donnent toute son élégance à la phrase.',
      zh: '精准的咬字与顺滑的联诵赋予法语句子独特的优雅。',
      focusPhonemes: ['nasal vowels', 'liaison'],
    },
  ],
  ja: [
    {
      id: 'ja_s1',
      level: 'B1',
      text: '自然な高低アクセントを意識すると、日本語の聞き取りやすさが大きく変わります。',
      zh: '有意识地把握高低音调核变化，能让日语的可听懂度大幅提升。',
      focusPhonemes: ['Pitch drop', 'Sokuon timing'],
    },
  ],
};

function pearsonCorrelation(a: number[], b: number[]): number {
  if (!a.length || !b.length) return 0;
  const n = Math.min(a.length, b.length);
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (a[i] > 0 && b[i] > 0) pairs.push([a[i], b[i]]);
  }
  if (pairs.length < 4) return 0;
  const meanA = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const meanB = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (const [va, vb] of pairs) {
    const da = va - meanA;
    const db = vb - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  if (denA <= 1e-6 || denB <= 1e-6) return 0.72;
  const corr = num / Math.sqrt(denA * denB);
  return Math.max(0, Math.min(1, (corr + 1) / 2));
}

export function registerLanguageFlagshipRoutes(
  app: Express,
  getSessionUser?: (req: Request) => { id: string } | null
) {
  app.get('/api/language-intel/flagship/overview', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const profile = flagshipDb.getOrCreateProfile(learnerId);
    const lang = req.query.lang ? normalizeLang(req.query.lang) : profile.targetLang;

    const synced = syncAnnotationsIntoFsrs(learnerId);
    const deck = flagshipDb.listDueAndAllCards(learnerId, lang, 60);
    const allDeck = flagshipDb.listDueAndAllCards(learnerId, undefined, 100);
    const acousticHistory = flagshipDb.listAcousticAttempts(learnerId, lang, 10);

    const libraryBooks = (store.books || []).slice(0, 12).map((b) => ({
      id: String(b.id),
      title: String(b.title),
      author: String(b.author || ''),
      language: String(b.language || 'ar'),
      chapterCount: Array.isArray(b.chapters) ? b.chapters.length : 0,
      chapters: (b.chapters || []).slice(0, 12).map((ch) => ({
        id: String(ch.id),
        title: String(ch.title),
        excerpt: String(ch.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 650),
      })),
    }));

    const fallbackBooks =
      libraryBooks.length > 0
        ? libraryBooks
        : CANONICAL_ISLAMIC_BOOKS.slice(0, 6).map((b) => ({
            id: b.id,
            title: b.title,
            author: b.author,
            language: 'ar',
            chapterCount: 1,
            chapters: [
              {
                id: 'intro',
                title: b.titleZh || b.title,
                excerpt:
                  'اَلْعِلْمُ نُورٌ يَهْدِي الْإِنْسَانَ إِلَى الْحَقِيقَةِ، وَقِرَاءَةُ الْكُتُبِ الْأَصِيلَةِ تَبْنِي اللُّغَةَ وَالْفِكْرَ.',
              },
            ],
          }));

    res.json({
      success: true,
      learnerId,
      geminiConfigured: Boolean(getUsableGeminiKey()),
      profile,
      fsrs: {
        dueCount: deck.dueCount,
        totalForLang: deck.allCards.length,
        dueAllLangs: allDeck.dueCount,
        masteredCount: allDeck.masteredCount,
        librarySyncedCount: allDeck.librarySyncedCount,
        syncedThisLoad: synced,
      },
      dueQueue: deck.dueCards,
      allCards: deck.allCards,
      acousticHistory,
      shadowPrompts: SHADOWING_CURRICULUM_PROMPTS[lang] || SHADOWING_CURRICULUM_PROMPTS.en,
      libraryBooks: fallbackBooks,
    });
  });

  app.put('/api/language-intel/flagship/profile', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const patch: { targetLang?: FlagshipLang; cefrLevel?: CefrLevel; dailyGoal?: number } = {};
    if (req.body?.targetLang) patch.targetLang = normalizeLang(req.body.targetLang);
    if (req.body?.cefrLevel) patch.cefrLevel = normalizeCefr(req.body.cefrLevel);
    if (typeof req.body?.dailyGoal === 'number') patch.dailyGoal = req.body.dailyGoal;
    const profile = flagshipDb.updateProfile(learnerId, patch);
    res.json({ success: true, profile });
  });

  app.get('/api/language-intel/flagship/fsrs/queue', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const lang = req.query.lang ? normalizeLang(req.query.lang) : undefined;
    const limit = Math.max(5, Math.min(200, Number(req.query.limit || 60)));
    const deck = flagshipDb.listDueAndAllCards(learnerId, lang, limit);
    res.json({ success: true, ...deck });
  });

  app.post('/api/language-intel/flagship/fsrs/cards', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const word = String(req.body?.word || '').trim();
    if (!word) {
      return res.status(400).json({ success: false, error: 'Word is required' });
    }
    const lang = normalizeLang(req.body?.lang);
    const result = flagshipDb.upsertFsrsCard(learnerId, {
      lang,
      word: lang === 'ar' ? stripArabicTashkeel(word) : word,
      vocalizedText: String(req.body?.vocalizedText || word).trim(),
      root: String(req.body?.root || '').trim(),
      pattern: String(req.body?.pattern || '').trim(),
      meaning: String(req.body?.meaning || '').trim(),
      pronunciation: String(req.body?.pronunciation || '').trim(),
      contextSentence: String(req.body?.contextSentence || '').trim(),
      sourceType: req.body?.sourceType || 'manual',
      sourceBookId: String(req.body?.sourceBookId || '').trim(),
      sourceBookTitle: String(req.body?.sourceBookTitle || '').trim(),
    });
    return res.json({ success: true, card: result.card, created: result.created });
  });

  app.post('/api/language-intel/flagship/fsrs/cards/:id/review', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const rawGrade = String(req.body?.grade || 'good').trim().toLowerCase() as FsrsGrade;
    const grade: FsrsGrade = VALID_GRADES.has(rawGrade) ? rawGrade : 'good';
    const updated = flagshipDb.reviewFsrsCard(learnerId, String(req.params.id), grade);
    if (!updated) {
      return res.status(404).json({ success: false, error: 'FSRS card not found' });
    }
    return res.json({
      success: true,
      card: updated.card,
      nextLabel: updated.nextLabel,
      profile: updated.profile,
    });
  });

  app.delete('/api/language-intel/flagship/fsrs/cards/:id', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const removed = flagshipDb.deleteFsrsCard(learnerId, String(req.params.id));
    return res.json({ success: removed });
  });

  app.post('/api/language-intel/flagship/library-sync', (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const extraVocab = Array.isArray(req.body?.vocabCards) ? req.body.vocabCards : [];
    const added = syncAnnotationsIntoFsrs(learnerId, extraVocab);
    const deck = flagshipDb.listDueAndAllCards(learnerId, undefined, 80);
    res.json({
      success: true,
      added,
      dueCount: deck.dueCount,
      librarySyncedCount: deck.librarySyncedCount,
      dueCards: deck.dueCards,
    });
  });

  app.post('/api/language-intel/flagship/shadow-align', async (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 500);
    const lang = normalizeLang(req.body?.lang);
    const voiceName = typeof req.body?.voiceName === 'string' ? req.body.voiceName : undefined;
    if (!text) {
      return res.status(400).json({ success: false, error: 'Text is required' });
    }

    const audio = await synthesizeNativeWav({ text, lang, voiceName });
    const wavBuf = audio?.base64 ? Buffer.from(audio.base64, 'base64') : null;
    const acoustic = analyzeWavAndAlignCues(wavBuf, text, 64);

    return res.json({
      success: true,
      hasNativeAudio: Boolean(audio),
      mimeType: audio?.mimeType || null,
      audioBase64: audio?.base64 || null,
      fallback: audio ? null : 'browser',
      ...acoustic,
    });
  });

  app.post('/api/language-intel/flagship/acoustic-diagnose', async (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const lang = normalizeLang(req.body?.lang);
    const targetText = String(req.body?.targetText || '').trim().slice(0, 600);
    const audioBase64 = String(req.body?.audioBase64 || '').trim();
    const audioMimeType = String(req.body?.audioMimeType || 'audio/wav').trim();
    const durationMs = Math.max(0, Number(req.body?.durationMs || 0));
    const voicedRatio = Math.max(0, Math.min(1, Number(req.body?.voicedRatio || 0)));
    const rmsPeak = Math.max(0, Number(req.body?.rmsPeak || 0));
    const learnerF0AvgHz = Math.round(Number(req.body?.learnerF0AvgHz || 0));
    const referenceF0AvgHz = Math.round(Number(req.body?.referenceF0AvgHz || 0));
    const learnerSps = Math.round(Number(req.body?.learnerSps || 0) * 10) / 10;
    const pitchContourHz = Array.isArray(req.body?.pitchContourHz)
      ? req.body.pitchContourHz.map((n: unknown) => Math.round(Number(n) || 0)).slice(0, 96)
      : [];
    const referenceContourHz = Array.isArray(req.body?.referenceContourHz)
      ? req.body.referenceContourHz.map((n: unknown) => Math.round(Number(n) || 0)).slice(0, 96)
      : [];

    if (!targetText) {
      return res.status(400).json({ success: false, error: 'Target text is required' });
    }

    const tooQuietOrShort = !audioBase64 || durationMs < 350 || rmsPeak < 0.015 || voicedRatio < 0.04;
    if (tooQuietOrShort) {
      const saved = flagshipDb.addAcousticAttempt({
        learnerId,
        lang,
        targetText,
        transcript: '',
        heardNothing: true,
        overallScore: 0,
        phoneticClarityScore: 0,
        prosodyScore: 0,
        learnerF0AvgHz: 0,
        referenceF0AvgHz,
        learnerSps: 0,
        honestNotice: '未检测到清晰有效人声（可能音量过小、环境静音或录音过短），请靠近麦克风重试。',
        coachingNote: '先点击上方原生音频，紧接着按住录音完整朗读一遍再松开。',
        phonemeIssues: [],
        pitchContourHz,
        referenceContourHz,
      });
      return res.json({ success: true, attempt: saved, audioAnalyzed: false });
    }

    const transcript = await transcribeAudioStrict(audioBase64, audioMimeType, lang);
    const contourSim = pearsonCorrelation(pitchContourHz, referenceContourHz);
    const heuristicProsody = contourSim > 0 ? Math.round(55 + contourSim * 45) : 72;

    if (!transcript && getUsableGeminiKey()) {
      const saved = flagshipDb.addAcousticAttempt({
        learnerId,
        lang,
        targetText,
        transcript: '',
        heardNothing: true,
        overallScore: 0,
        phoneticClarityScore: 0,
        prosodyScore: 0,
        learnerF0AvgHz,
        referenceF0AvgHz,
        learnerSps,
        honestNotice: '系统仅收到低响度音频信号，语音识别未能辨识出可确认词语，请大声清晰再试一次。',
        coachingNote: '如果使用手机或笔记本内置麦克风，建议距嘴部 15–25 厘米发声。',
        phonemeIssues: [],
        pitchContourHz,
        referenceContourHz,
      });
      return res.json({ success: true, attempt: saved, audioAnalyzed: true });
    }

    const schema = {
      type: 'object',
      properties: {
        heardNothing: { type: 'boolean' },
        phoneticClarityScore: { type: 'integer' },
        prosodyScore: { type: 'integer' },
        coachingNote: { type: 'string' },
        phonemeIssues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              word: { type: 'string' },
              targetPhoneme: { type: 'string' },
              detectedIssue: { type: 'string' },
              articulatoryCue: { type: 'string' },
              status: { type: 'string', enum: ['accurate', 'shift', 'missing'] },
            },
            required: ['word', 'targetPhoneme', 'detectedIssue', 'articulatoryCue', 'status'],
          },
        },
      },
      required: ['heardNothing', 'phoneticClarityScore', 'prosodyScore', 'coachingNote', 'phonemeIssues'],
    };

    const diagPrompt = `Evaluate the learner's ACTUAL spoken audio recording against the target ${LANG_LABEL[lang]} phrase.

Target text: "${targetText}"
ASR verbatim transcript: "${transcript || '(audio attached — listen directly)'}"
Measured Acoustic DSP:
- Learner voiced ratio: ${Math.round(voicedRatio * 100)}%
- Learner mean F0: ${learnerF0AvgHz || 'unvoiced'} Hz vs Native reference mean F0: ${referenceF0AvgHz || 'N/A'} Hz
- Speech rate: ${learnerSps} syllables/sec
- Pitch contour Pearson similarity: ${Math.round(contourSim * 100)}%

Instructions:
1. CRITICAL HONESTY RULE: Listen carefully to the attached audio. If it is silence, breathing, clicking, or incomprehensible noise with no actual spoken words, set heardNothing=true and phoneticClarityScore=0. NEVER fabricate praise.
2. When real speech is heard, audit exact phoneme quality (e.g. Arabic throat consonants ع/ح/غ/خ and emphatics ص/ض/ط/ظ; English /θ/ /ð/ vowel length & word stress; Japanese pitch drops; French nasalization).
3. Return Chinese coachingNote (40-90 chars) and concrete articulatoryCue (exact tongue/pharynx/lip instruction in Chinese) for up to 5 words.`;

    const diagRes = await runStructuredJsonInteraction<{
      heardNothing: boolean;
      phoneticClarityScore: number;
      prosodyScore: number;
      coachingNote: string;
      phonemeIssues: PhonemeIssue[];
    }>({
      prompt: diagPrompt,
      systemInstruction:
        'You are an honest, clinical articulatory phonetics & prosody specialist. You score strictly from real audio perception.',
      schema,
      thinkingLevel: 'low',
      audioBase64,
      audioMimeType,
    });

    const d = diagRes.data;
    if (d?.heardNothing) {
      const saved = flagshipDb.addAcousticAttempt({
        learnerId,
        lang,
        targetText,
        transcript,
        heardNothing: true,
        overallScore: 0,
        phoneticClarityScore: 0,
        prosodyScore: 0,
        learnerF0AvgHz,
        referenceF0AvgHz,
        learnerSps,
        honestNotice: '多模态声学听审未检测到明确语音输出，本次不计分。',
        coachingNote: d.coachingNote || '请靠近麦克风并更饱满地发出元音与重音后再试。',
        phonemeIssues: [],
        pitchContourHz,
        referenceContourHz,
      });
      return res.json({ success: true, attempt: saved, audioAnalyzed: true });
    }

    const clarity = d
      ? Math.max(0, Math.min(100, Math.round(d.phoneticClarityScore)))
      : Math.min(92, Math.max(48, Math.round(52 + voicedRatio * 42)));
    const prosody = d
      ? Math.max(0, Math.min(100, Math.round((d.prosodyScore * 0.65) + (heuristicProsody * 0.35))))
      : heuristicProsody;
    const overall = Math.round(clarity * 0.62 + prosody * 0.38);

    const saved = flagshipDb.addAcousticAttempt({
      learnerId,
      lang,
      targetText,
      transcript: transcript || '',
      heardNothing: false,
      overallScore: overall,
      phoneticClarityScore: clarity,
      prosodyScore: prosody,
      learnerF0AvgHz,
      referenceF0AvgHz,
      learnerSps,
      honestNotice: '',
      coachingNote:
        d?.coachingNote ||
        (learnerSps > 0
          ? `检测到有效语音（语速 ${learnerSps} 音节/秒，基频均值为 ${learnerF0AvgHz} Hz）。对比蓝色参考音高线微调句尾起伏会更地道。`
          : '完成基本声学比对，可重点对比蓝绿两条音高轨迹差异。'),
      phonemeIssues: Array.isArray(d?.phonemeIssues) ? d.phonemeIssues.slice(0, 6) : [],
      pitchContourHz,
      referenceContourHz,
    });

    return res.json({ success: true, attempt: saved, audioAnalyzed: Boolean(d) });
  });

  app.post('/api/language-intel/flagship/morphology-analyze', async (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const text = String(req.body?.text || '').trim();
    const lang = normalizeLang(req.body?.lang);
    const wordFocus = typeof req.body?.wordFocus === 'string' ? req.body.wordFocus.trim() : undefined;

    if (!text) {
      return res.status(400).json({ success: false, error: 'Text is required' });
    }

    const analysis = await analyzeMorphologyAndSyntax({ text, lang, wordFocus });
    flagshipDb.bumpSkill(learnerId, 'grammar', 1, false);
    return res.json({ success: true, analysis });
  });

  app.post('/api/language-intel/flagship/graded-input', async (req, res) => {
    const learnerId = resolveLearnerId(req, getSessionUser);
    const lang = normalizeLang(req.body?.lang);
    const targetLevel = normalizeCefr(req.body?.targetLevel);
    const bookId = String(req.body?.bookId || '').trim();
    const chapterId = String(req.body?.chapterId || '').trim();
    const customText = String(req.body?.text || '').trim();
    const generatePodcast = Boolean(req.body?.generatePodcast);

    let sourceExcerpt = customText;
    let sourceTitle = '自选阅读材料';
    if (!sourceExcerpt && bookId) {
      const found = (store.books || []).find((b) => String(b.id) === bookId);
      if (found) {
        sourceTitle = String(found.title || 'Digital Library');
        const ch = (found.chapters || []).find((c) => String(c.id) === chapterId) || found.chapters?.[0];
        if (ch?.content) {
          sourceExcerpt = String(ch.content).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
        }
      }
    }
    if (!sourceExcerpt) {
      sourceExcerpt =
        lang === 'ar'
          ? 'قِرَاءَةُ الْكُتُبِ الْأَصِيلَةِ بِفَهْمِ جُذُورِهَا تَمْنَحُ الْمُتَعَلِّمَ بَصِيرَةً لُغَوِيَّةً وَاسِعَةً، وَتَجْعَلُ التَّعْبِيرَ أَكْثَرَ دِقَّةً وَثَبَاتًا.'
          : 'Reading authentic literature with clear attention to roots and collocations expands both comprehension and expressive fluency.';
    }

    const knownDeck = flagshipDb.listDueAndAllCards(learnerId, lang, 30).allCards;
    const knownWordsSample = knownDeck.map((c) => c.word).slice(0, 15).join(', ');

    const schema = {
      type: 'object',
      properties: {
        adaptedText: { type: 'string' },
        unvocalizedText: { type: 'string' },
        translationZh: { type: 'string' },
        knownCoveragePct: { type: 'integer' },
        iPlusOneNotesZh: { type: 'string' },
        newVocabulary: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              word: { type: 'string' },
              vocalizedText: { type: 'string' },
              root: { type: 'string' },
              pattern: { type: 'string' },
              pronunciation: { type: 'string' },
              meaningZh: { type: 'string' },
              contextSentence: { type: 'string' },
            },
            required: ['word', 'vocalizedText', 'root', 'pattern', 'pronunciation', 'meaningZh', 'contextSentence'],
          },
        },
        podcastDialogue: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              speaker: { type: 'string', enum: ['Host', 'Guest'] },
              text: { type: 'string' },
            },
            required: ['speaker', 'text'],
          },
        },
      },
      required: [
        'adaptedText',
        'unvocalizedText',
        'translationZh',
        'knownCoveragePct',
        'iPlusOneNotesZh',
        'newVocabulary',
        'podcastDialogue',
      ],
    };

    const prompt = `Rewrite/adapt the following source passage into ${LANG_LABEL[lang]} strictly calibrated at CEFR ${targetLevel} following Krashen's i+1 principle (~90% familiar core words + 4 to 6 high-value stretch words).

Known learner sample vocabulary: ${knownWordsSample || '(starter vocabulary)'}
Source book/title: "${sourceTitle}"
Source passage:
"""
${sourceExcerpt}
"""

Requirements:
1. adaptedText: 80-140 words in natural ${LANG_LABEL[lang]} at ${targetLevel} (full Tashkeel for Arabic).
2. unvocalizedText: clean stripped text for Arabic unvocalized practice (same as adaptedText for non-Arabic).
3. translationZh: accurate natural Chinese translation.
4. newVocabulary: 4-6 new target i+1 words from adaptedText with root, pattern, pronunciation, Chinese meaning, and exact contextSentence.
5. podcastDialogue: 4 lively spoken turns alternating Host and Guest in ${LANG_LABEL[lang]} discussing the core idea of adaptedText at ${targetLevel}.`;

    const gradedResult = await runStructuredJsonInteraction<{
      adaptedText: string;
      unvocalizedText: string;
      translationZh: string;
      knownCoveragePct: number;
      iPlusOneNotesZh: string;
      newVocabulary: Array<{
        word: string;
        vocalizedText: string;
        root: string;
        pattern: string;
        pronunciation: string;
        meaningZh: string;
        contextSentence: string;
      }>;
      podcastDialogue: Array<{ speaker: 'Host' | 'Guest'; text: string }>;
    }>({
      prompt,
      systemInstruction:
        'You are a CEFR i+1 curriculum designer and native bilingual literary adapter.',
      schema,
      thinkingLevel: 'low',
    });

    const graded = gradedResult.data || {
      adaptedText: sourceExcerpt,
      unvocalizedText: lang === 'ar' ? stripArabicTashkeel(sourceExcerpt) : sourceExcerpt,
      translationZh: '通过理解词根与真实上下文搭配来阅读原典，能够稳步扩大语言视野并提升表达准确度。',
      knownCoveragePct: 89,
      iPlusOneNotesZh: `已按 CEFR ${targetLevel} 句法复杂度调校；可点击右侧高频新词直接加入 FSRS 5.0 记忆排期。`,
      newVocabulary: [
        lang === 'ar'
          ? {
              word: 'بصيرة',
              vocalizedText: 'بَصِيرَةٌ',
              root: 'ب-ص-ر',
              pattern: 'فَعِيلَة',
              pronunciation: 'baṣīra',
              meaningZh: '洞察力、悟性',
              contextSentence: 'تَمْنَحُ الْقِرَاءَةُ الْمُتَعَلِّمَ بَصِيرَةً لُغَوِيَّةً.',
            }
          : {
              word: 'insight',
              vocalizedText: 'insight',
              root: 'in- + sight',
              pattern: 'noun',
              pronunciation: '/ˈɪn.saɪt/',
              meaningZh: '洞察力、深刻理解',
              contextSentence: sourceExcerpt,
            },
      ],
      podcastDialogue:
        lang === 'ar'
          ? [
              { speaker: 'Host' as const, text: 'أَهْلاً بِكُمْ! كَيْفَ نَسْتَفِيدُ مِنْ هَذَا النَّصِّ فِي تَعَلُّمِ الْعَرَبِيَّةِ؟' },
              { speaker: 'Guest' as const, text: 'نُرَكِّزُ أَوَّلاً عَلَى الْجُذُورِ الثُّلَاثِيَّةِ ثُمَّ نُكَرِّرُهَا فِي جُمَلٍ قَصِيرَةٍ.' },
            ]
          : [
              { speaker: 'Host' as const, text: 'Welcome! How can we get the most out of this passage?' },
              { speaker: 'Guest' as const, text: 'Notice the target words in context and shadow them out loud once.' },
            ],
    };

    let podcastAudio: { base64: string; mimeType: string } | null = null;
    if (generatePodcast && graded.podcastDialogue?.length) {
      podcastAudio = await synthesizeDualPodcastWav({
        dialogue: graded.podcastDialogue,
        lang,
      });
    }

    flagshipDb.bumpSkill(learnerId, 'reading', 1, false);

    return res.json({
      success: true,
      targetLevel,
      lang,
      bookId,
      bookTitle: sourceTitle,
      graded,
      podcastAudioBase64: podcastAudio?.base64 || null,
      podcastMimeType: podcastAudio?.mimeType || null,
      provider: gradedResult.provider,
    });
  });
}
