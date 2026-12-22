import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAdaptiveLanguage,
  buildAdaptiveContextHint,
  resolveAdaptiveTurnDirection,
} from './adaptiveLanguageEngine.ts';
import { RealtimeTtsQueue, resolveBcp47VoiceLang } from './realtimeTtsQueue.ts';
import {
  classifyConnectionHealth,
  translateOfflineLocal,
} from './offlineReliabilityEngine.ts';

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
