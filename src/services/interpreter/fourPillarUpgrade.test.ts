import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAdaptiveLanguage,
  buildAdaptiveContextHint,
  resolveAdaptiveTurnDirection,
} from './adaptiveLanguageEngine.ts';
import { RealtimeTtsQueue, resolveBcp47VoiceLang, sanitizeAndGuardInterpreterTts } from './realtimeTtsQueue.ts';
import {
  classifyConnectionHealth,
  translateOfflineLocal,
} from './offlineReliabilityEngine.ts';
import { AdaptiveQuietSpeechController, IDLE_STANDBY_GAIN } from '../audio/adaptiveSpeechFrontEnd.ts';
import {
  formatForHumanSpeech,
  resolveQuickPlatformVoiceIntent,
} from '../../utils/humanSpeechFormatter.ts';

test('Pillar 1 — Adaptive Language Understanding: detects languages, Arabic dialects, domains & code-switching', () => {
  const jo = analyzeAdaptiveLanguage('هسّا بدي أشرح شو رح نعمل بالمحاضرة اليوم');
  assert.equal(jo.language, 'ar');
  assert.equal(jo.arabicDialect, 'jordanian');
  assert.equal(jo.domain, 'classroom');

  const eg = analyzeAdaptiveLanguage('إزيك يا باشا عايز أعرف المشروع فين دلوقتي');
  assert.equal(eg.language, 'ar');
  assert.equal(eg.arabicDialect, 'egyptian');

  const mixed = analyzeAdaptiveLanguage('今天的 revenue roadmap 和 milestone 必须在周五前确认');
  assert.equal(mixed.isCodeSwitched, true);
  assert.equal(mixed.domain, 'business');

  const ctx = buildAdaptiveContextHint({
    arabicDialect: 'jordanian',
    detectedDomain: 'classroom',
    isCodeSwitched: true,
    secondaryLanguage: 'en',
    topicHint: 'Arabic Linguistics',
  });
  assert.match(ctx, /Jordanian/i);
  assert.match(ctx, /Academic lecture/i);
  assert.match(ctx, /Code-switching active/i);
});

test('Pillar 2 — Bidirectional Real-Time Routing: seamless auto-detect A<->B turns even when sourceLang is auto', () => {
  // Turn 1: Partner speaks Arabic while sourceLang is 'auto', myLang is 'zh'
  const turn1 = resolveAdaptiveTurnDirection({
    text: 'مرحباً، كيف حالك اليوم؟',
    configuredSourceLang: 'auto',
    myLang: 'zh',
    lastDetectedPartnerLang: 'en',
    bidirectionalEnabled: true,
  });
  assert.equal(turn1.direction, 'A');
  assert.equal(turn1.sourceLanguage, 'ar');
  assert.equal(turn1.targetLanguage, 'zh');
  assert.equal(turn1.updatedPartnerLang, 'ar');
  assert.equal(turn1.isReversed, false);

  // Turn 2: User replies in Chinese -> automatically routes Channel B (zh -> ar) using locked partner language!
  const turn2 = resolveAdaptiveTurnDirection({
    text: '我很好，谢谢，我们现在开始会议吧。',
    configuredSourceLang: 'auto',
    myLang: 'zh',
    lastDetectedPartnerLang: turn1.updatedPartnerLang,
    bidirectionalEnabled: true,
  });
  assert.equal(turn2.direction, 'B');
  assert.equal(turn2.sourceLanguage, 'zh');
  assert.equal(turn2.targetLanguage, 'ar');
  assert.equal(turn2.isReversed, true);

  // Turn 3: Unidirectional mode keeps direction 'A'
  const uni = resolveAdaptiveTurnDirection({
    text: 'Hello everyone',
    configuredSourceLang: 'auto',
    myLang: 'zh',
    lastDetectedPartnerLang: 'ar',
    bidirectionalEnabled: false,
  });
  assert.equal(uni.direction, 'A');
  assert.equal(uni.targetLanguage, 'zh');
});

test('Pillar 3 — Real-Time TTS Queue: deduplicates streamed audio, honors offline mode, and maps BCP-47 locales', async () => {
  assert.equal(resolveBcp47VoiceLang('zh'), 'zh-CN');
  assert.equal(resolveBcp47VoiceLang('ar'), 'ar-SA');
  assert.equal(resolveBcp47VoiceLang('en'), 'en-US');

  const fetchCalls: string[] = [];
  const playedIds: string[] = [];

  const queue = new RealtimeTtsQueue({
    fetchNeuralTts: async (text) => {
      fetchCalls.push(text);
      return { audioBase64: 'AAAA', mimeType: 'audio/wav' };
    },
    playNeuralViaEngine: async (_b64, _mime, segId) => {
      playedIds.push(segId);
    },
  });

  // Segment already received live PCM stream -> must NOT synthesize again
  queue.markStreamAudioReceived('seg_streamed');
  queue.enqueue({
    segmentId: 'seg_streamed',
    text: '你好世界',
    language: 'zh',
    channel: 'A',
    rate: 1.0,
    volume: 1.0,
  });

  // Segment without stream audio -> synthesizes via neural TTS
  queue.enqueue({
    segmentId: 'seg_fallback',
    text: 'Welcome aboard',
    language: 'en',
    channel: 'B',
    rate: 1.08,
    volume: 1.0,
  });

  // Offline segment -> must NOT attempt network fetch
  queue.enqueue({
    segmentId: 'seg_offline',
    text: '离线播报测试',
    language: 'zh',
    channel: 'A',
    rate: 1.0,
    volume: 1.0,
    preferOffline: true,
  });

  await new Promise((r) => setTimeout(r, 30));

  assert.deepEqual(fetchCalls, ['Welcome aboard']);
  assert.deepEqual(playedIds, ['seg_fallback']);
  queue.dispose();
});

test('Pillar 4 — High Reliability & Offline Capability: glossary, trilingual phrasebook, morphological lexicon & health states', () => {
  // 1. Glossary priority
  const gHit = translateOfflineLocal({
    text: 'ONE-ULI',
    targetLang: 'zh',
    glossary: [{ source: 'ONE-ULI', target: '独一通用语言智能' }],
  });
  assert.equal(gHit.strategy, 'glossary');
  assert.equal(gHit.translatedText, '独一通用语言智能');

  // 2. Built-in trilingual phrasebook (zh <-> ar <-> en)
  const pHitAr = translateOfflineLocal({ text: '谢谢', targetLang: 'ar' });
  assert.equal(pHitAr.strategy, 'phrasebook');
  assert.match(pHitAr.translatedText, /شكر/);

  const pHitZh = translateOfflineLocal({ text: 'Please speak more slowly', targetLang: 'zh' });
  assert.equal(pHitZh.strategy, 'phrasebook');
  assert.equal(pHitZh.translatedText, '请说慢一点');

  // 3. Morphological Arabic offline core lexicon glossing
  const lexHit = translateOfflineLocal({ text: 'والعلم رحمة', targetLang: 'zh' });
  assert.equal(lexHit.strategy, 'lexicon_gloss');
  assert.ok(lexHit.matchedTerms >= 1);

  // 4. Connection health classification
  assert.equal(
    classifyConnectionHealth({ browserOnline: false, forceOffline: false, engineStatus: 'live' }),
    'offline_local',
  );
  assert.equal(
    classifyConnectionHealth({ browserOnline: true, forceOffline: true, engineStatus: 'live' }),
    'offline_local',
  );
  assert.equal(
    classifyConnectionHealth({ browserOnline: true, forceOffline: false, engineStatus: 'reconnecting' }),
    'reconnecting',
  );
  assert.equal(
    classifyConnectionHealth({ browserOnline: true, forceOffline: false, engineStatus: 'live', isFallback: true }),
    'online_fallback',
  );
  assert.equal(
    classifyConnectionHealth({ browserOnline: true, forceOffline: false, engineStatus: 'live', isFallback: false }),
    'online_flagship',
  );
});

test('Upgrade A — Ultra-Quiet Whisper Pickup & Ambient Denoise: catches soft whispers immediately without pumping silence', () => {
  const ctrl = new AdaptiveQuietSpeechController();
  let now = 1000;
  // Steady low room noise stays calm
  for (let i = 0; i < 15; i++) {
    ctrl.stepFromPostGainRms(0.0014 * ctrl.getCurrentGain(), now);
    now += 25;
  }
  assert.ok(ctrl.getCurrentGain() <= IDLE_STANDBY_GAIN + 0.25);

  // Ultra-quiet whisper (0.0032 raw RMS) wakes speechActive on the very first frame and ramps upward cleanly!
  const firstFrame = ctrl.stepFromPostGainRms(0.0032 * ctrl.getCurrentGain(), now);
  assert.equal(firstFrame.telemetry.speechActive, true);
  for (let i = 0; i < 8; i++) {
    now += 25;
    ctrl.stepFromPostGainRms(0.0032 * ctrl.getCurrentGain(), now);
  }
  assert.ok(ctrl.getCurrentGain() > IDLE_STANDBY_GAIN * 3, 'Whisper gain should lift sharply for ASR pickup');
});

test('Upgrade B — Strict Interpreter TTS Quality Guard: blocks placeholders, hallucinations, source mirrors & duplicates', async () => {
  assert.equal(sanitizeAndGuardInterpreterTts({ text: '正在同步语义缝合…' }).ok, false);
  assert.equal(sanitizeAndGuardInterpreterTts({ text: 'Thank you for watching and please subscribe!' }).ok, false);
  assert.equal(sanitizeAndGuardInterpreterTts({ text: '请不吝点赞订阅转发' }).ok, false);
  assert.equal(sanitizeAndGuardInterpreterTts({ text: '啊啊啊啊啊啊啊' }).ok, false);
  assert.equal(
    sanitizeAndGuardInterpreterTts({
      text: 'Hello everyone',
      targetLanguage: 'zh',
      sourceText: 'Hello everyone',
      sourceLanguage: 'en',
    }).ok,
    false,
  );

  const good = sanitizeAndGuardInterpreterTts({
    text: '大家好，欢迎来到今天的会议。',
    targetLanguage: 'zh',
    sourceText: 'Hello everyone, welcome to today meeting.',
    sourceLanguage: 'en',
  });
  assert.equal(good.ok, true);

  // Deduplication prevents repeating the same sentence twice within 15s
  const spoken: string[] = [];
  const q = new RealtimeTtsQueue({
    fetchNeuralTts: async (t) => {
      spoken.push(t);
      return { audioBase64: 'AAAA', mimeType: 'audio/wav' };
    },
    playNeuralViaEngine: async () => {},
  });
  q.enqueue({ segmentId: 's1', text: '今天天气不错。', language: 'zh', channel: 'A', rate: 1, volume: 1 });
  q.enqueue({ segmentId: 's2', text: '今天天气不错', language: 'zh', channel: 'A', rate: 1, volume: 1 });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(spoken.length, 1);
  q.dispose();
});

test('Upgrade C — Human-Like AI Center Speech Formatter: removes AI clichés & Markdown and detects actual language', () => {
  const formattedZh = formatForHumanSpeech(
    '当然！以下是为您整理的要点：\n### 1. **核心结论** [1]\n- 降噪已经升级\n```ts\nconst x = 1;\n```\n详情见 https://example.com ✨',
    'zh',
  );
  assert.equal(formattedZh.lang, 'zh');
  assert.doesNotMatch(formattedZh.text, /当然！以下是|###|\*\*|\[1\]|https:\/\/|```|✨/);
  assert.match(formattedZh.text, /核心结论/);
  assert.match(formattedZh.text, /降噪已经升级/);

  const formattedAr = formatForHumanSpeech('مرحباً بك في المركز الذكي، كيف يمكنني مساعدتك اليوم؟', 'zh');
  assert.equal(formattedAr.lang, 'ar');
  assert.equal(formattedAr.locale, 'ar-SA');
});

test('Upgrade D — AI Center Full-Platform Voice Connectivity: routes commands to Interpreter, Library, Language, Messages & Theme', () => {
  const interp = resolveQuickPlatformVoiceIntent('打开实时同传开启耳机模式和双向翻译', true);
  assert.ok(interp);
  assert.equal(interp.action.type, 'open_interpreter');
  assert.equal(interp.action.earbudMode, true);
  assert.equal(interp.action.bidirectional, true);

  const lib = resolveQuickPlatformVoiceIntent('去书库找论语', true);
  assert.ok(lib);
  assert.equal(lib.action.type, 'open_book');
  assert.equal(lib.action.query, '论语');

  const lang = resolveQuickPlatformVoiceIntent('打开语言中心学阿语', true);
  assert.ok(lang);
  assert.equal(lang.action.type, 'open_language_lesson');
  assert.equal(lang.action.language, 'ar');

  const msg = resolveQuickPlatformVoiceIntent('打开通讯中心', true);
  assert.ok(msg);
  assert.equal(msg.action.type, 'open_messages');

  const theme = resolveQuickPlatformVoiceIntent('切换深色模式', true);
  assert.ok(theme);
  assert.equal(theme.action.type, 'set_theme');
  assert.equal(theme.action.theme, 'dark');

  // Regular question passes through to AI Hub ReAct engine
  assert.equal(resolveQuickPlatformVoiceIntent('帮我分析一下量子计算和经典计算的本质区别', true), null);
});
