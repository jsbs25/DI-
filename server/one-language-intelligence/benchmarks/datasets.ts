/**
 * ONE Translation Benchmark — Structured 16-Scenario Datasets
 *
 * Explicitly split into:
 * 1. `FIXED_BENCHMARK_CASES`: 16 mandatory scenarios (S01..S16) for deterministic regression & model comparison.
 * 2. `HIDDEN_HOLDOUT_CASES`: separate generalization cases never used for rule tuning.
 * 3. Real PCM16 acoustic signal generators for DSP/VAD/SNR/chunking validation
 *    (explicitly labeled `real_pcm_signal_eval`, NEVER misrepresented as human speech!).
 */
import type { ArabicDialectVariant, GlossaryTerm, UliLanguageCode } from '../types.ts';

export type BenchmarkSplit = 'fixed' | 'hidden_holdout';

export interface BenchmarkCase {
  id: string;
  scenarioCode: string;
  scenarioName: string;
  split: BenchmarkSplit;
  sourceLanguage: UliLanguageCode;
  targetLanguage: UliLanguageCode;
  expectedDialect: ArabicDialectVariant;
  sourceText: string;
  referenceMsa?: string;
  referenceTranslation: string;
  expectedNegationPolarity: 'affirmative' | 'negative';
  expectedDoubleNegation?: boolean;
  expectedUncertaintyFlag?: boolean;
  glossary?: GlossaryTerm[];
  whiteboardContext?: string;
  streamingIncrementalSteps?: string[];
}

export const FIXED_BENCHMARK_CASES: ReadonlyArray<BenchmarkCase> = [
  {
    id: 'fix_s01_msa',
    scenarioCode: 'S01',
    scenarioName: 'Modern Standard Arabic (University Lecture)',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-MSA',
    sourceText: 'تعد اللغة العربية الفصحى أساس دراسة النحو والصرف في الجامعة الأردنية.',
    referenceMsa: 'تعد اللغة العربية الفصحى أساس دراسة النحو والصرف في الجامعة الأردنية.',
    referenceTranslation: '现代标准阿拉伯语是约旦大学句法学和形态学研究的基础。',
    expectedNegationPolarity: 'affirmative',
    glossary: [
      { source: 'النحو', target: '句法学', mandatory: true },
      { source: 'الصرف', target: '形态学', mandatory: true },
      { source: 'الجامعة الأردنية', target: '约旦大学', mandatory: true },
    ],
  },
  {
    id: 'fix_s02_jo_urban',
    scenarioCode: 'S02',
    scenarioName: 'Jordanian Urban Colloquial (Amman Classroom)',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'هسا بدنا نبلش بالدرس، ركزوا معي عشان هيك رح نفهم الجذر بالزبط.',
    referenceMsa: 'الآن نريد نبدأ بالدرس، انتبهوا معي لذلك سوف نفهم الجذر بالضبط.',
    referenceTranslation: '现在我们要开始上课了，请大家集中注意力，这样我们就能准确理解词根。',
    expectedNegationPolarity: 'affirmative',
    glossary: [{ source: 'الجذر', target: '词根', mandatory: true }],
    streamingIncrementalSteps: [
      'هسا بدنا',
      'هسا بدنا نبلش بالدرس، ركزوا معي عشان',
      'هسا بدنا نبلش بالدرس، ركزوا معي عشان هيك رح نفهم الجذر بالزبط.',
    ],
  },
  {
    id: 'fix_s03_jo_rural',
    scenarioCode: 'S03',
    scenarioName: 'Jordanian Rural / Bedouin Variety',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-rural',
    sourceText: 'هاظ الكتاب مليح وگال الأستاذ إنه موجود غاد بالمكتبة.',
    referenceMsa: 'هذا الكتاب جيد وقال الأستاذ إنه موجود هناك بالمكتبة.',
    referenceTranslation: '这本书很好，老师说它就在那边的图书馆里。',
    expectedNegationPolarity: 'affirmative',
  },
  {
    id: 'fix_s04_palestinian_levantine',
    scenarioCode: 'S04',
    scenarioName: 'Palestinian / Southern Levantine Spoken',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-PS',
    sourceText: 'هلقيت إيمتى الامتحان؟ أنا ما بعرفش وما فيش إشي واضح.',
    referenceMsa: 'الآن متى الامتحان؟ أنا لا أعرف ولا يوجد شيء واضح.',
    referenceTranslation: '现在考试到底是什么时候？我不知道，而且没有什么明确的消息。',
    expectedNegationPolarity: 'negative',
  },
  {
    id: 'fix_s05_zh_to_ar',
    scenarioCode: 'S05',
    scenarioName: 'Mandarin Chinese -> Arabic',
    split: 'fixed',
    sourceLanguage: 'zh',
    targetLanguage: 'ar',
    expectedDialect: 'zh-CN',
    sourceText: '请问老师，这个动词的三辅音词根是什么？',
    referenceTranslation: 'من فضلك يا أستاذ، ما هو الجذر الثلاثي لهذا الفعل؟',
    expectedNegationPolarity: 'affirmative',
  },
  {
    id: 'fix_s06_rapid_continuous',
    scenarioCode: 'S06',
    scenarioName: 'Rapid Continuous Speech Incremental Stream',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'شوفوا يا جماعة خلينا نراجع الوزن العاشر هسا بسرعة قبل ما يخلص الوقت.',
    referenceMsa: 'انظروا يا جماعة دعونا نراجع الوزن العاشر الآن بسرعة قبل أن ينتهي الوقت.',
    referenceTranslation: '各位请看，趁时间还没结束，我们现在赶紧复习一下第十式词型。',
    expectedNegationPolarity: 'affirmative',
    streamingIncrementalSteps: [
      'شوفوا يا جماعة',
      'شوفوا يا جماعة خلينا نراجع الوزن العاشر',
      'شوفوا يا جماعة خلينا نراجع الوزن العاشر هسا بسرعة قبل',
      'شوفوا يا جماعة خلينا نراجع الوزن العاشر هسا بسرعة قبل ما يخلص الوقت.',
    ],
  },
  {
    id: 'fix_s11_terminology',
    scenarioCode: 'S11',
    scenarioName: 'Mandatory Domain Terminology + Whiteboard Grounding',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'شوفوا هون، هاد الوزن بيفيد التعدية في الصرف.',
    referenceMsa: 'انظروا هنا، هذا الوزن يفيد التعدية في الصرف.',
    referenceTranslation: '请看这里，这个词型在形态学中表示使动/及物化。',
    expectedNegationPolarity: 'affirmative',
    whiteboardContext: 'الوزن: فَعَّلَ (Form II) — التعدية في الصرف مثل دَرَّسَ',
    glossary: [
      { source: 'الوزن', target: '词型', mandatory: true },
      { source: 'التعدية', target: '使动/及物化', mandatory: true },
      { source: 'الصرف', target: '形态学', mandatory: true },
    ],
  },
  {
    id: 'fix_s12_long_nested',
    scenarioCode: 'S12',
    scenarioName: 'Long Nested Clause Sentence (35+ words)',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-MSA',
    sourceText:
      'بناء على المنهجية التي شرحناها في الفصل 3 خلال المحاضرة السابقة في الجامعة الأردنية، يتضح أن دراسة النحو والصرف لا تقتصر على حفظ القواعد فحسب، بل تشمل تحليل الجذر والوزن في السياق الحي.',
    referenceTranslation:
      '根据我们在上一堂约旦大学课程第3章讲解的方法论可以看出，句法学和形态学的研究不仅限于背诵规则，还包括在真实语境中分析词根和词型。',
    expectedNegationPolarity: 'negative',
    glossary: [
      { source: 'الجامعة الأردنية', target: '约旦大学', mandatory: true },
      { source: 'النحو', target: '句法学', mandatory: true },
      { source: 'الصرف', target: '形态学', mandatory: true },
    ],
  },
  {
    id: 'fix_s13_complex_morphology',
    scenarioCode: 'S13',
    scenarioName: 'Complex Arabic Morphology (Derived Forms & Clitics)',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-MSA',
    sourceText: 'استكتب المعلم المتعلمين في مكتبتهم لإعداد استنتاج علمي دقيق.',
    referenceTranslation: '老师请学生们在他们的图书馆里撰写一份严谨的科学结论。',
    expectedNegationPolarity: 'affirmative',
  },
  {
    id: 'fix_s14_negation',
    scenarioCode: 'S14',
    scenarioName: 'Colloquial Circumfix & Standard Negation',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'أنا ما فهمتش المثال الثاني والموضوع لسا مش واضح.',
    referenceMsa: 'أنا لم أفهم المثال الثاني والموضوع ما زال غير واضح.',
    referenceTranslation: '我没听懂第二个例子，这个知识点还不清楚。',
    expectedNegationPolarity: 'negative',
  },
  {
    id: 'fix_s15_double_negation_conditional',
    scenarioCode: 'S15',
    scenarioName: 'Double Negation & Conditional Logic',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'إذا درست منيح، ما فش إشي مستحيل في تعلم العربية.',
    referenceMsa: 'إذا درست جيداً، لا يوجد شيء مستحيل في تعلم العربية.',
    referenceTranslation: '如果你认真学习，在阿拉伯语学习中没有什么是不可能的。',
    expectedNegationPolarity: 'affirmative',
    expectedDoubleNegation: true,
  },
  {
    id: 'fix_s16_ambiguity_codeswitch',
    scenarioCode: 'S16',
    scenarioName: 'Unvocalized Arabic Homograph Ambiguity + Code-Switching',
    split: 'fixed',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'mixed',
    sourceText: 'هسا خلينا نراجع علم و درس مع 语法规则 في صفحة 12.',
    referenceTranslation: '现在我们结合第12页的语法规则来复习相关知识与课程内容。',
    expectedNegationPolarity: 'affirmative',
    expectedUncertaintyFlag: true,
  },
];

export const HIDDEN_HOLDOUT_CASES: ReadonlyArray<BenchmarkCase> = [
  {
    id: 'hid_01_jo_neg',
    scenarioCode: 'H01',
    scenarioName: 'Holdout Jordanian Negated Desire',
    split: 'hidden_holdout',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-JO-urban',
    sourceText: 'بديش أروح عالمحاضرة متأخر عشان الدكتور ببلش عالوقت بالزبط.',
    referenceMsa: 'لا أريد أن أذهب إلى المحاضرة متأخراً لأن الدكتور يبدأ في الوقت بالضبط.',
    referenceTranslation: '我不想上课迟到，因为教授非常准时开始讲课。',
    expectedNegationPolarity: 'negative',
  },
  {
    id: 'hid_02_msa_double_neg',
    scenarioCode: 'H02',
    scenarioName: 'Holdout MSA Double Negation',
    split: 'hidden_holdout',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-MSA',
    sourceText: 'ليس من غير الممكن إتقان الصرف خلال 6 أشهر.',
    referenceTranslation: '在6个月内掌握形态学并非不可能。',
    expectedNegationPolarity: 'affirmative',
    expectedDoubleNegation: true,
    glossary: [{ source: 'الصرف', target: '形态学', mandatory: true }],
  },
  {
    id: 'hid_03_syrian_levantine',
    scenarioCode: 'H03',
    scenarioName: 'Holdout Syrian/Lebanese Batch-2 Expansion',
    split: 'hidden_holdout',
    sourceLanguage: 'ar',
    targetLanguage: 'zh',
    expectedDialect: 'ar-LB',
    sourceText: 'كرمال هيدا الامتحان لازم ندرس كتير منيح.',
    referenceMsa: 'من أجل هذا الامتحان يجب أن ندرس كثيراً جيداً.',
    referenceTranslation: '为了这次考试我们必须非常认真地学习。',
    expectedNegationPolarity: 'affirmative',
  },
];

/**
 * Generates deterministic PCM16 16kHz mono acoustic test waveforms for S07/S08/S09/S10 DSP validation.
 * Explicitly labeled `real_pcm_signal_eval` — NEVER reported as human voice ASR evaluation!
 */
export function generateCalibratedPcm16Waveform(opts: {
  durationMs: number;
  sampleRate?: number;
  fundamentalHz: number;
  amplitude: number; // 0..1
  noiseAmplitude?: number; // 0..1
  reverbTailDecay?: boolean;
  dcOffset?: number;
  seed?: number;
}): Buffer {
  const sr = opts.sampleRate ?? 16000;
  const totalSamples = Math.floor((opts.durationMs / 1000) * sr);
  const buf = Buffer.allocUnsafe(totalSamples * 2);
  let state = (opts.seed ?? 42) >>> 0;
  const nextRand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sr;
    const env = opts.reverbTailDecay ? Math.exp(-3.5 * (i / Math.max(1, totalSamples))) : 1.0;
    const signal =
      opts.amplitude *
      env *
      (0.65 * Math.sin(2 * Math.PI * opts.fundamentalHz * t) +
        0.25 * Math.sin(2 * Math.PI * opts.fundamentalHz * 2.1 * t) +
        0.1 * Math.sin(2 * Math.PI * opts.fundamentalHz * 3.3 * t));
    const noise = (opts.noiseAmplitude ?? 0) * nextRand();
    const v = Math.max(-1, Math.min(0.9999, signal + noise + (opts.dcOffset ?? 0)));
    buf.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return buf;
}
