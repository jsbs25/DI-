/**
 * ONE LIVE TRANSLATION v2 — 14 Required Multilingual Acceptance Scenarios (Phases 5 & 8)
 *
 * Covers all 12 mandated scenarios with realistic streaming timings, pauses, breaths,
 * ASR revisions, overlapping deltas, background noise bursts, speaker interruptions,
 * packet loss / out-of-order deliveries, and Arabic / English / Chinese language pairs:
 *
 *  1. Short conversational sentences (EN -> ZH)
 *  2. Long continuous speech / monologue (EN -> ZH)
 *  3. Natural pauses & mid-sentence breaths (AR -> ZH)
 *  4. Rapid speech (ZH -> EN)
 *  5. Arabic conversation — MSA + Levantine dialect (AR <-> ZH)
 *  6. English conversation with hesitations (EN -> AR)
 *  7. Chinese conversation with discourse connectors (ZH -> EN)
 *  8. Mixed-language code-switching speech (ZH+EN+AR -> ZH/EN)
 *  9. Background noise & false-start bursts (AR -> EN)
 * 10. Speaker interruptions & turn handoffs (AR <-> ZH)
 * 11. Network instability — packet loss, jitter & out-of-order WS delivery (EN -> ZH)
 * 12. Corrections to provisional & post-final transcripts (AR -> ZH)
 * 13. Jordanian colloquial speech with an intra-sentence pause (AR-JO -> ZH)
 * 14. MSA Arabic with names and numbers (AR-MSA -> ZH)
 */

export interface ScenarioEvent {
  /** Simulated timeline offset in ms from scenario start. */
  atMs: number;
  kind:
    | 'audio'
    | 'asr_partial'
    | 'asr_final'
    | 'asr_correction'
    | 'browser_speculative'
    | 'late_partial_after_final'
    | 'packet_drop'
    | 'turn_complete';
  channel?: 'A' | 'B';
  providerSegmentId?: string;
  targetSegmentIndex?: number;
  text?: string;
  isDelta?: boolean;
  speakerId?: string;
  speakerLabel?: string;
  sourceLanguage?: string;
  rms?: number;
  confidence?: number;
  /** Number of dropped frames to simulate on packet_drop events. */
  droppedFrames?: number;
  /** Simulated out-of-order network delay (ms) for testing frontend/ledger resilience. */
  networkJitterMs?: number;
}

export interface AcceptanceScenario {
  id: number;
  slug: string;
  title: string;
  languagePair: string;
  targetLanguageA: string;
  targetLanguageB: string;
  glossary: Record<string, string>;
  expectedTargetTerms: string[];
  expectedSentenceCount: number;
  referenceSource: string;
  referenceTranslation: string;
  events: ScenarioEvent[];
  endMs: number;
}

export const ACCEPTANCE_SCENARIOS: AcceptanceScenario[] = [
  // 1. Short conversational sentences (EN -> ZH)
  {
    id: 1,
    slug: 'short-conversational',
    title: 'Short conversational sentences (EN→ZH)',
    languagePair: 'EN→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'en',
    glossary: { 'Al-Noor Clinic': '努尔诊所' },
    expectedTargetTerms: ['努尔诊所'],
    expectedSentenceCount: 2,
    referenceSource: 'Good morning, how are you? Let us meet at Al-Noor Clinic at nine.',
    referenceTranslation: '早上好，你好吗？我们九点在努尔诊所见面吧。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 120, kind: 'browser_speculative', channel: 'A', text: 'Good morn', sourceLanguage: 'en' },
      { atMs: 200, kind: 'asr_partial', channel: 'A', providerSegmentId: 'u1', text: 'Good morning,', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Me', sourceLanguage: 'en', confidence: 0.91 },
      { atMs: 420, kind: 'asr_partial', channel: 'A', providerSegmentId: 'u1', text: 'how are you?', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Me', sourceLanguage: 'en', confidence: 0.95 },
      { atMs: 460, kind: 'audio', channel: 'A', rms: 0.004 },
      { atMs: 1350, kind: 'turn_complete', channel: 'A' },
      { atMs: 1900, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 2100, kind: 'asr_partial', channel: 'A', providerSegmentId: 'u2', text: 'Let us meet at', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Me', sourceLanguage: 'en', confidence: 0.9 },
      { atMs: 2450, kind: 'asr_partial', channel: 'A', providerSegmentId: 'u2', text: 'Al-Noor Clinic at nine.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Me', sourceLanguage: 'en', confidence: 0.96 },
      { atMs: 2500, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 3400, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 4200,
  },

  // 2. Long continuous speech / monologue (EN -> ZH)
  {
    id: 2,
    slug: 'long-continuous-speech',
    title: 'Long continuous speech with clause streaming (EN→ZH)',
    languagePair: 'EN→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'en',
    glossary: { 'Meridian Protocol': '子午线协议' },
    expectedTargetTerms: ['子午线协议'],
    expectedSentenceCount: 2,
    referenceSource:
      'When we review the Meridian Protocol in this quarter, we must verify every latency metric carefully, and we should also keep all historical transcripts intact without losing speaker attribution.',
    referenceTranslation:
      '我们在本季度审查子午线协议时，必须仔细核实每一项延迟指标，并且还应当完整保留所有历史记录而不丢失发言人归属。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 500, kind: 'asr_partial', channel: 'A', providerSegmentId: 'm1', text: 'When we review the Meridian Protocol', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'en', confidence: 0.92 },
      { atMs: 1200, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 1800, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 2200, kind: 'asr_partial', channel: 'A', providerSegmentId: 'm1', text: 'in this quarter,', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'en', confidence: 0.93 },
      { atMs: 2800, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 3500, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 4200, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 4600, kind: 'asr_partial', channel: 'A', providerSegmentId: 'm1', text: 'we must verify every latency metric carefully,', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'en', confidence: 0.94 },
      { atMs: 5400, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 6200, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 7000, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 7900, kind: 'audio', channel: 'A', rms: 0.082 },
      { atMs: 8800, kind: 'asr_partial', channel: 'A', providerSegmentId: 'm1', text: 'and we should also keep all historical transcripts intact', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'en', confidence: 0.95 },
      { atMs: 9600, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 10500, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 11200, kind: 'asr_partial', channel: 'A', providerSegmentId: 'm1', text: 'without losing speaker attribution.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'en', confidence: 0.96 },
      { atMs: 11400, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 12600, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 13500,
  },

  // 3. Natural pauses & mid-sentence breaths (AR -> ZH)
  {
    id: 3,
    slug: 'natural-pauses-arabic',
    title: 'Natural pauses & mid-sentence breaths (AR→ZH)',
    languagePair: 'AR→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'مستشفى الأمل': '希望医院' },
    expectedTargetTerms: ['希望医院'],
    expectedSentenceCount: 1,
    referenceSource: 'سأذهب غداً إلى مستشفى الأمل ولكن قبل ذلك سأتصل بالطبيب.',
    referenceTranslation: '我明天要去希望医院，但在此之前我会先给医生打电话。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 300, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar1', text: 'سأذهب غداً إلى مستشفى الأمل', isDelta: true, speakerId: 'spk_a', speakerLabel: 'المتحدث', sourceLanguage: 'ar', confidence: 0.9 },
      // 320ms natural breath pause — legacy 150ms VAD cuts here! v2 AR profile waits cleanly.
      { atMs: 350, kind: 'audio', channel: 'A', rms: 0.004 },
      { atMs: 680, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 750, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar1', text: 'ولكن', isDelta: true, speakerId: 'spk_a', speakerLabel: 'المتحدث', sourceLanguage: 'ar', confidence: 0.89 },
      // 520ms thinking pause right after trailing connector "ولكن" (but) — must NOT finalize!
      { atMs: 800, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1320, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 1450, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar1', text: 'قبل ذلك سأتصل بالطبيب.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'المتحدث', sourceLanguage: 'ar', confidence: 0.95 },
      { atMs: 1500, kind: 'audio', channel: 'A', rms: 0.002 },
      { atMs: 2800, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 3600,
  },

  // 4. Rapid speech (ZH -> EN)
  {
    id: 4,
    slug: 'rapid-speech-chinese',
    title: 'Rapid speech with overlapping ASR chunks (ZH→EN)',
    languagePair: 'ZH→EN',
    targetLanguageA: 'en',
    targetLanguageB: 'zh',
    glossary: { '实时翻译引擎': 'live translation engine' },
    expectedTargetTerms: ['live translation engine'],
    expectedSentenceCount: 1,
    referenceSource: '我们需要在今晚之前把实时翻译引擎的断句准确度全部验证完毕。',
    referenceTranslation: 'We need to finish verifying the segmentation accuracy of the live translation engine before tonight.',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.1 },
      { atMs: 90, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zh1', text: '我们需要在今晚', isDelta: true, speakerId: 'spk_a', speakerLabel: '我方', sourceLanguage: 'zh', confidence: 0.88 },
      // Overlapping suffix-prefix replay chunk ("今晚" repeated)
      { atMs: 180, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zh1', text: '今晚之前把实时翻译引擎', isDelta: true, speakerId: 'spk_a', speakerLabel: '我方', sourceLanguage: 'zh', confidence: 0.92 },
      // Exact short duplicate token ("引擎") that legacy (<6 chars) blindly appended!
      { atMs: 220, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zh1', text: '引擎', isDelta: true, speakerId: 'spk_a', speakerLabel: '我方', sourceLanguage: 'zh', confidence: 0.92 },
      { atMs: 320, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zh1', text: '的断句准确度全部验证完毕。', isDelta: true, speakerId: 'spk_a', speakerLabel: '我方', sourceLanguage: 'zh', confidence: 0.96 },
      { atMs: 360, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1200, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 2100,
  },

  // 5. Arabic conversation — MSA + Levantine dialect (AR <-> ZH)
  {
    id: 5,
    slug: 'arabic-conversation-dialect',
    title: 'Arabic conversation MSA + Levantine dialect (AR↔ZH)',
    languagePair: 'AR↔ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'عمان': '安曼' },
    expectedTargetTerms: ['安曼'],
    expectedSentenceCount: 2,
    referenceSource: 'مرحباً، شو أخبار الاجتماع في عمان؟ ممتاز، سنبدأ العرض بعد عشر دقائق.',
    referenceTranslation: '你好，安曼的会议情况怎么样？太好了，我们十分钟后开始演示。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 200, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar_d1', text: 'مرحباً، شو أخبار الاجتماع', isDelta: true, speakerId: 'spk_a', speakerLabel: 'أحمد', sourceLanguage: 'ar', confidence: 0.89 },
      { atMs: 600, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar_d1', text: 'في عمان؟', isDelta: true, speakerId: 'spk_a', speakerLabel: 'أحمد', sourceLanguage: 'ar', confidence: 0.94 },
      { atMs: 650, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 2000, kind: 'turn_complete', channel: 'A' },
      { atMs: 2600, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 2900, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar_d2', text: 'ممتاز، سنبدأ العرض', isDelta: true, speakerId: 'spk_b', speakerLabel: 'ليلى', sourceLanguage: 'ar', confidence: 0.93 },
      { atMs: 3350, kind: 'asr_partial', channel: 'A', providerSegmentId: 'ar_d2', text: 'بعد عشر دقائق.', isDelta: true, speakerId: 'spk_b', speakerLabel: 'ليلى', sourceLanguage: 'ar', confidence: 0.96 },
      { atMs: 3400, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 4700, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 5600,
  },

  // 6. English conversation with hesitations (EN -> AR)
  {
    id: 6,
    slug: 'english-conversation-en-ar',
    title: 'English conversation with hesitations (EN→AR)',
    languagePair: 'EN→AR',
    targetLanguageA: 'ar',
    targetLanguageB: 'en',
    glossary: { 'contract addendum': 'ملحق العقد' },
    expectedTargetTerms: ['ملحق العقد'],
    expectedSentenceCount: 1,
    referenceSource: 'We reviewed the contract addendum and we are ready to sign it today.',
    referenceTranslation: 'لقد راجعنا ملحق العقد ونحن مستعدون لتوقيعه اليوم.',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.075 },
      { atMs: 220, kind: 'asr_partial', channel: 'A', providerSegmentId: 'en1', text: 'We reviewed the contract addendum and', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Sarah', sourceLanguage: 'en', confidence: 0.87 },
      // 460ms hesitation after "and"
      { atMs: 260, kind: 'audio', channel: 'A', rms: 0.004 },
      { atMs: 720, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 850, kind: 'asr_partial', channel: 'A', providerSegmentId: 'en1', text: 'we are ready to sign it today.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Sarah', sourceLanguage: 'en', confidence: 0.96 },
      { atMs: 900, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1850, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 2700,
  },

  // 7. Chinese conversation with discourse connectors (ZH -> EN)
  {
    id: 7,
    slug: 'chinese-conversation-connectors',
    title: 'Chinese conversation with discourse connectors (ZH→EN)',
    languagePair: 'ZH→EN',
    targetLanguageA: 'en',
    targetLanguageB: 'zh',
    glossary: { '图书馆': 'library' },
    expectedTargetTerms: ['library'],
    expectedSentenceCount: 1,
    referenceSource: '虽然今天下雨但是我们还是按计划去了图书馆。',
    referenceTranslation: 'Although it rained today, we still went to the library as planned.',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.08 },
      { atMs: 250, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zhc1', text: '虽然今天下雨但是', isDelta: true, speakerId: 'spk_a', speakerLabel: '林老师', sourceLanguage: 'zh', confidence: 0.91 },
      // 450ms natural pause right after "但是" (but)
      { atMs: 290, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 740, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 860, kind: 'asr_partial', channel: 'A', providerSegmentId: 'zhc1', text: '我们还是按计划去了图书馆。', isDelta: true, speakerId: 'spk_a', speakerLabel: '林老师', sourceLanguage: 'zh', confidence: 0.96 },
      { atMs: 900, kind: 'audio', channel: 'A', rms: 0.002 },
      { atMs: 1800, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 2700,
  },

  // 8. Mixed-language code-switching speech (ZH + EN)
  {
    id: 8,
    slug: 'mixed-language-codeswitch',
    title: 'Mixed-language code-switching speech (ZH+EN→AR)',
    languagePair: 'MIXED→AR',
    targetLanguageA: 'ar',
    targetLanguageB: 'zh',
    glossary: { WebSocket: 'WebSocket', 'Latency Budget': 'ميزانية التأخير' },
    expectedTargetTerms: ['WebSocket', 'ميزانية التأخير'],
    expectedSentenceCount: 1,
    referenceSource: '请把 WebSocket 的 Latency Budget 控制在八百毫秒以内。',
    referenceTranslation: 'يرجى إبقاء ميزانية التأخير لـ WebSocket ضمن 800 مللي ثانية.',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 220, kind: 'asr_partial', channel: 'A', providerSegmentId: 'mx1', text: '请把 WebSocket 的', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Engineer', sourceLanguage: 'auto', confidence: 0.9 },
      { atMs: 520, kind: 'asr_partial', channel: 'A', providerSegmentId: 'mx1', text: 'Latency Budget 控制在八百毫秒以内。', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Engineer', sourceLanguage: 'auto', confidence: 0.95 },
      { atMs: 560, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1450, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 2400,
  },

  // 9. Background noise & false-start bursts (AR -> EN)
  {
    id: 9,
    slug: 'background-noise-resilience',
    title: 'Background noise & low-confidence noise tokens (AR→EN)',
    languagePair: 'AR→EN',
    targetLanguageA: 'en',
    targetLanguageB: 'ar',
    glossary: { 'المطار الدولي': 'international airport' },
    expectedTargetTerms: ['international airport'],
    expectedSentenceCount: 1,
    referenceSource: 'وصلت الطائرة إلى المطار الدولي في الموعد المحدد.',
    referenceTranslation: 'The plane arrived at the international airport on schedule.',
    events: [
      // Ambient cafe noise baseline + noise tokens
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.022 },
      { atMs: 100, kind: 'asr_partial', channel: 'A', providerSegmentId: 'bg0', text: '[noise] (music)', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Caller', sourceLanguage: 'ar', confidence: 0.2 },
      { atMs: 400, kind: 'audio', channel: 'A', rms: 0.021 },
      // Real speech rises clearly above adaptive floor
      { atMs: 700, kind: 'audio', channel: 'A', rms: 0.11 },
      { atMs: 900, kind: 'asr_partial', channel: 'A', providerSegmentId: 'bg1', text: 'وصلت الطائرة إلى المطار الدولي', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Caller', sourceLanguage: 'ar', confidence: 0.91 },
      { atMs: 1300, kind: 'asr_partial', channel: 'A', providerSegmentId: 'bg1', text: 'في الموعد المحدد.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Caller', sourceLanguage: 'ar', confidence: 0.95 },
      { atMs: 1360, kind: 'audio', channel: 'A', rms: 0.02 },
      { atMs: 2700, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 3600,
  },

  // 10. Speaker interruptions & turn handoffs (AR <-> ZH)
  {
    id: 10,
    slug: 'speaker-interruptions',
    title: 'Speaker interruptions & bidirectional handoff (AR↔ZH)',
    languagePair: 'AR↔ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'التقرير المالي': '财务报告' },
    expectedTargetTerms: ['财务报告'],
    expectedSentenceCount: 2,
    referenceSource: 'هل أرسلت التقرير المالي؟ نعم، أرسلته للتو عبر البريد.',
    referenceTranslation: '你发送财务报告了吗？是的，我刚刚通过邮件发过去了。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 250, kind: 'asr_partial', channel: 'A', providerSegmentId: 'int1', text: 'هل أرسلت التقرير المالي؟', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'ar', confidence: 0.94 },
      // Speaker B interrupts rapidly on same channel before long silence completes!
      { atMs: 650, kind: 'audio', channel: 'A', rms: 0.1 },
      { atMs: 750, kind: 'asr_partial', channel: 'A', providerSegmentId: 'int2', text: 'نعم، أرسلته للتو عبر البريد.', isDelta: true, speakerId: 'spk_b', speakerLabel: 'Speaker B', sourceLanguage: 'ar', confidence: 0.95 },
      { atMs: 800, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 2100, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 3000,
  },

  // 11. Network instability — packet loss, jitter & late partials after final (EN -> ZH)
  {
    id: 11,
    slug: 'network-instability',
    title: 'Network instability, packet drops & late partial resilience (EN→ZH)',
    languagePair: 'EN→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'en',
    glossary: { 'backup server': '备用服务器' },
    expectedTargetTerms: ['备用服务器'],
    expectedSentenceCount: 1,
    referenceSource: 'The connection switched smoothly to the backup server without dropping transcripts.',
    referenceTranslation: '连接已平滑切换至备用服务器，没有丢失任何转录内容。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 180, kind: 'asr_partial', channel: 'A', providerSegmentId: 'net1', text: 'The connection switched smoothly', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Ops', sourceLanguage: 'en', confidence: 0.9 },
      // Simulate 3 dropped uplink audio frames mid-burst
      { atMs: 320, kind: 'packet_drop', channel: 'A', droppedFrames: 3 },
      { atMs: 520, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 620, kind: 'asr_partial', channel: 'A', providerSegmentId: 'net1', text: 'to the backup server without dropping transcripts.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Ops', sourceLanguage: 'en', confidence: 0.95 },
      { atMs: 660, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1650, kind: 'turn_complete', channel: 'A' },
      // Stale delayed partial arrives 200ms AFTER finalization (legacy resurrects phantom duplicate row!)
      { atMs: 1850, kind: 'late_partial_after_final', channel: 'A', providerSegmentId: 'net1', text: 'The connection switched smoothly to the backup', speakerId: 'spk_a', speakerLabel: 'Ops', sourceLanguage: 'en' },
    ],
    endMs: 2600,
  },

  // 12. Corrections to provisional & post-final transcripts (AR -> ZH)
  {
    id: 12,
    slug: 'provisional-and-final-corrections',
    title: 'Provisional ASR self-correction & post-final revision (AR→ZH)',
    languagePair: 'AR→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'جامعة اليرموك': '雅尔穆克大学' },
    expectedTargetTerms: ['雅尔穆克大学'],
    expectedSentenceCount: 1,
    referenceSource: 'تخرجت من جامعة اليرموك في قسم الهندسة.',
    referenceTranslation: '我毕业于雅尔穆克大学工程系。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.085 },
      // Unstable misrecognized provisional hypothesis ("اليموك" typo)
      { atMs: 180, kind: 'asr_partial', channel: 'A', providerSegmentId: 'cor1', text: 'تخرجت من جامعة اليموك', isDelta: false, speakerId: 'spk_a', speakerLabel: 'طالب', sourceLanguage: 'ar', confidence: 0.62 },
      // ASR revises provisional hypothesis to correct entity ("اليرموك") before finishing
      { atMs: 520, kind: 'asr_partial', channel: 'A', providerSegmentId: 'cor1', text: 'تخرجت من جامعة اليرموك في قسم الحاسوب.', isDelta: false, speakerId: 'spk_a', speakerLabel: 'طالب', sourceLanguage: 'ar', confidence: 0.89 },
      { atMs: 560, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 1950, kind: 'turn_complete', channel: 'A' },
      // Post-final refinement updates "الحاسوب" -> "الهندسة" in place (must NOT duplicate segment!)
      { atMs: 2300, kind: 'asr_correction', channel: 'A', providerSegmentId: 'cor1', text: 'تخرجت من جامعة اليرموك في قسم الهندسة.', speakerId: 'spk_a', speakerLabel: 'طالب', sourceLanguage: 'ar', confidence: 0.97 },
    ],
    endMs: 3100,
  },

  // 13. Jordanian colloquial Arabic (AR-JO -> ZH)
  {
    id: 13,
    slug: 'jordanian-colloquial-arabic',
    title: 'Jordanian colloquial speech with an intra-sentence pause (AR-JO→ZH)',
    languagePair: 'AR-JO→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'الجامعة': '大学' },
    expectedTargetTerms: ['大学'],
    expectedSentenceCount: 1,
    referenceSource: 'بدي أروح هسا على الجامعة، بس قبل هيك لازم أتصل بالدكتور.',
    referenceTranslation: '我现在想去大学，不过在那之前我得先给医生打电话。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.09 },
      { atMs: 220, kind: 'asr_partial', channel: 'A', providerSegmentId: 'jo1', text: 'بدي أروح هسا على الجامعة،', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'ar', confidence: 0.91 },
      // Natural pause after the location phrase must not lose the Jordanian context.
      { atMs: 270, kind: 'audio', channel: 'A', rms: 0.003 },
      { atMs: 820, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 940, kind: 'asr_partial', channel: 'A', providerSegmentId: 'jo1', text: 'بس قبل هيك لازم أتصل بالدكتور.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'ar', confidence: 0.95 },
      { atMs: 980, kind: 'audio', channel: 'A', rms: 0.002 },
      { atMs: 2250, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 3150,
  },

  // 14. Modern Standard Arabic with a named institution and a time expression (AR-MSA -> ZH)
  {
    id: 14,
    slug: 'arabic-msa-numbers-proper-nouns',
    title: 'Modern Standard Arabic with names and numbers (AR-MSA→ZH)',
    languagePair: 'AR-MSA→ZH',
    targetLanguageA: 'zh',
    targetLanguageB: 'ar',
    glossary: { 'جامعة الأردن': '约旦大学' },
    expectedTargetTerms: ['约旦大学', '九点'],
    expectedSentenceCount: 1,
    referenceSource: 'ستبدأ المحاضرة في جامعة الأردن الساعة التاسعة صباحاً، ويجب على الطلاب إحضار بطاقاتهم.',
    referenceTranslation: '讲座将于上午九点在约旦大学开始，学生必须携带证件。',
    events: [
      { atMs: 0, kind: 'audio', channel: 'A', rms: 0.085 },
      { atMs: 260, kind: 'asr_partial', channel: 'A', providerSegmentId: 'msa1', text: 'ستبدأ المحاضرة في جامعة الأردن الساعة التاسعة صباحاً،', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'ar', confidence: 0.94 },
      { atMs: 720, kind: 'asr_partial', channel: 'A', providerSegmentId: 'msa1', text: 'ويجب على الطلاب إحضار بطاقاتهم.', isDelta: true, speakerId: 'spk_a', speakerLabel: 'Speaker A', sourceLanguage: 'ar', confidence: 0.97 },
      { atMs: 780, kind: 'audio', channel: 'A', rms: 0.002 },
      { atMs: 1900, kind: 'turn_complete', channel: 'A' },
    ],
    endMs: 2750,
  },
];
