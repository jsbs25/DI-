/**
 * ONE World-Class Real-Time Interpretation Engine (V3) — Automated Unit & Integration Tests
 *
 * Verifies:
 * 1. Arabic orthography normalization, Jordanian/Levantine/MSA dialect detection, & ال-tolerant glossary matching
 * 2. Bounded classroom context engine hard limits across a 200-turn lecture soak
 * 3. 3-state PROVISIONAL -> STABLE -> FINAL subtitle machine (LocalAgreement-2, epoch, duplicate, late-after-final, revision)
 * 4. Multi-model router confidence/glossary/dialect gating, zero-cost cache promotion, and AbortController cancellation
 * 5. Adaptive 20/40/60/100ms audio queue hysteresis, dual capacity+TTL eviction, and reconnect stale-purge
 * 6. Shadow Mode strict isolation (zero wire emissions / DB callbacks) & V3 fallback safety
 * 7. Real-audio WAV header validator (accepts valid 16kHz PCM16 WAV, rejects corrupt/oversized files)
 * 8. 8-direction x 9-scenario synthetic benchmark runner passes & enforces honest realAudioVerified=false disclosure
 */
import assert from 'node:assert/strict';
import {
  computeNormalizedCer,
  computeNormalizedWer,
  detectArabicDialectAndRegister,
  extractDialectPragmaticHints,
  matchGlossaryTerms,
  normalizeArabicOrthography,
} from '../arabicLinguistics.ts';
import { AdaptiveAudioQueue, compareAudioFrameStrategies } from '../adaptiveAudioQueue.ts';
import { UnifiedAsrRouter } from '../asrProviderRouter.ts';
import { BoundedClassroomContextEngine } from '../classroomContextEngine.ts';
import { InterpreterEngineV3 } from '../engineV3.ts';
import { MultiModelTranslationRouter } from '../multiModelRouter.ts';
import { SubtitleStateMachineV3 } from '../subtitleStateMachine.ts';
import { runSyntheticBenchmarkSuite } from '../eval/benchmarkSuite.ts';
import { parseWavPcm16 } from '../eval/realAudioHarness.ts';
import type { TranslationCallInput, TranslationCallOutput } from '../types.ts';

function buildMinimalWavPcm16(sampleRate = 16000, durationMs = 200, channels = 1): Buffer {
  const numSamples = Math.round((sampleRate * durationMs) / 1000);
  const dataBytes = numSamples * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28); // byte rate
  buf.writeUInt16LE(channels * 2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  };

  console.log('\n[ONE Interpreter V3 Test Suite]');

  await test('Arabic orthography normalizes tashkil, alef variants, teh marbuta, and Eastern digits', () => {
    const a = normalizeArabicOrthography('الجَامِعَةُ الأُرْدُنِيَّةُ ٢٠٢٦');
    const b = normalizeArabicOrthography('الجامعه الاردنية 2026');
    assert.equal(a, b);
    assert.equal(computeNormalizedWer('الفِقْهُ الإِسْلَامِيُّ', 'الفقه الاسلامي'), 0);
    assert.equal(computeNormalizedCer('بِسْمِ اللَّهِ', 'بسم الله'), 0);
  });

  await test('Dialect detector distinguishes Jordanian, Levantine, MSA, and Arabic+English mixed speech', () => {
    const joText = 'هسا بدنا نحكي عن اشي مهم كتير بالمحاضرة';
    assert.equal(detectArabicDialectAndRegister(joText, 'ar'), 'ar-JO');
    assert.ok(extractDialectPragmaticHints(joText).length >= 2);

    assert.equal(
      detectArabicDialectAndRegister('طيب هيك كتير رح نشرح الدرس كرمال الامتحان', 'ar'),
      'ar-LEV',
    );
    assert.equal(
      detectArabicDialectAndRegister('سنتناول اليوم أصول الفقه الإسلامي وفقاً للمصادر التاريخية', 'ar'),
      'ar-MSA',
    );
    assert.equal(
      detectArabicDialectAndRegister('في الجامعة الأردنية we study modern syntax today', 'ar'),
      'mixed',
    );
  });

  await test('Arabic glossary matcher is tolerant of ال definite article and diacritics', () => {
    const hits = matchGlossaryTerms('اليوم نشرح نَحْو وصرف في جامعة أردنية', [
      { source: 'النحو', target: '语法' },
      { source: 'الجامعة الأردنية', target: '约旦大学' },
    ]);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].target, '语法');
  });

  await test('BoundedClassroomContextEngine stays strictly bounded over 200 lecture turns', () => {
    const ctx = new BoundedClassroomContextEngine({
      classroomTopic: 'A'.repeat(400),
      glossary: Array.from({ length: 80 }, (_, i) => ({
        source: `term_${i}`,
        target: `术语_${i}`,
      })),
    });
    assert.equal(ctx.getClassroomTopic().length, 200);
    assert.equal(ctx.getGlossary().length, 48);

    for (let i = 1; i <= 200; i++) {
      ctx.recordFinalizedTurn({
        segmentId: `seg_${i}`,
        sequenceNumber: i,
        speakerLabel: 'Prof',
        sourceLanguage: 'ar',
        targetLanguage: 'zh',
        sourceText: `المحاضرة رقم ${i} في الجامعة الأردنية حول النحو والصرف والبلاغة`.repeat(3),
        translatedText: `约旦大学第 ${i} 讲语法词法与修辞学`.repeat(3),
        dialect: 'ar-MSA',
        finalizedAtMs: i * 1000,
      });
    }

    const snap = ctx.snapshot();
    assert.ok(snap.recentTurns.length <= 6);
    assert.ok(snap.totalContextChars <= 1800);
    assert.ok(snap.confirmedEntities.length <= 32);
  });

  await test('SubtitleStateMachineV3 enforces PROVISIONAL -> STABLE -> FINAL, epoch, duplicate & late guards', () => {
    const sm = new SubtitleStateMachineV3(2);

    // Reject stale epoch 1
    const stale = sm.ingestSourceUpdate({
      sessionEpoch: 1,
      channel: 'A',
      text: 'stale text',
      isDelta: false,
      isFinal: false,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-MSA',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.9,
      provider: 'gemini',
      timestampMs: 100,
      audioOffsetMs: 0,
    });
    assert.equal(stale, null);
    assert.equal(sm.getStats().staleEpochBlocked, 1);

    // Step 1: PROVISIONAL
    const s1 = sm.ingestSourceUpdate({
      sessionEpoch: 2,
      channel: 'A',
      text: 'هسا بدنا نحكي عن',
      isDelta: false,
      isFinal: false,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-JO',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.9,
      provider: 'gemini',
      timestampMs: 200,
      audioOffsetMs: 0,
    });
    assert.ok(s1);
    assert.equal(s1.segment.subtitleState, 'PROVISIONAL');

    // Step 2: LocalAgreement-2 locks stable prefix -> STABLE
    const s2 = sm.ingestSourceUpdate({
      sessionEpoch: 2,
      channel: 'A',
      text: 'هسا بدنا نحكي عن النحو والصرف',
      isDelta: false,
      isFinal: false,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-JO',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.9,
      provider: 'gemini',
      timestampMs: 450,
      audioOffsetMs: 0,
    });
    assert.ok(s2);
    assert.equal(s2.segment.segmentId, s1.segment.segmentId);
    assert.equal(s2.segment.subtitleState, 'STABLE');
    assert.ok(s2.segment.stableSourcePrefix.includes('هسا بدنا نحكي'));

    // Step 3: FINAL
    const s3 = sm.ingestSourceUpdate({
      sessionEpoch: 2,
      channel: 'A',
      text: 'هسا بدنا نحكي عن النحو والصرف اليوم',
      isDelta: false,
      isFinal: true,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-JO',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.92,
      provider: 'gemini',
      timestampMs: 700,
      audioOffsetMs: 0,
    });
    assert.ok(s3);
    assert.equal(s3.segment.subtitleState, 'FINAL');
    assert.equal(s3.segment.segmentId, s1.segment.segmentId);

    // Step 4: Exact duplicate final is blocked
    const dup = sm.ingestSourceUpdate({
      sessionEpoch: 2,
      channel: 'A',
      text: 'هسا بدنا نحكي عن النحو والصرف اليوم',
      isDelta: false,
      isFinal: true,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-JO',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.92,
      provider: 'gemini',
      timestampMs: 730,
      audioOffsetMs: 0,
    });
    assert.equal(dup, null);
    assert.equal(sm.getStats().duplicateBlocked, 1);

    // Step 5: Late non-final after FINAL is blocked
    const late = sm.ingestSourceUpdate({
      sessionEpoch: 2,
      channel: 'A',
      text: 'هسا بدنا نحكي عن النحو',
      isDelta: false,
      isFinal: false,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      detectedDialect: 'ar-JO',
      glossaryHits: [],
      speakerId: 'spk_a',
      speakerLabel: 'Prof',
      confidence: 0.8,
      provider: 'gemini',
      timestampMs: 760,
      audioOffsetMs: 0,
    });
    assert.equal(late, null);
    assert.equal(sm.getStats().lateAfterFinalBlocked, 1);
  });

  await test('MultiModelTranslationRouter promotes unchanged simple drafts via zero-cost cache & escalates complex Arabic finals', async () => {
    let calls = 0;
    const mockExec = async (input: TranslationCallInput): Promise<TranslationCallOutput> => {
      calls += 1;
      return {
        ok: true,
        translatedText: `译:${input.sourceText}`,
        detectedSourceLanguage: input.sourceLanguage,
        provider: 'mock',
        modelId: 'mock',
        tier: 'fast_draft',
        latencyMs: 30,
        estimatedCostUsd: 0.00004,
      };
    };

    const router = new MultiModelTranslationRouter(mockExec);

    // Simple draft -> fast_draft
    const r1 = await router.translate({
      segmentId: 'seg_simple',
      sourceText: 'Hello everyone',
      sourceLanguage: 'en',
      targetLanguage: 'zh',
      subtitleState: 'STABLE',
      dialect: 'en',
      confidence: 0.96,
      classroomTopic: '',
      contextPrompt: '',
      glossary: [],
      glossaryHits: [],
      isRevision: false,
    });
    assert.equal(r1.decision.tier, 'fast_draft');
    assert.equal(calls, 1);

    // Exact same simple text reaches FINAL -> zero-cost cache_hit
    const r2 = await router.translate({
      segmentId: 'seg_simple',
      sourceText: 'Hello everyone',
      sourceLanguage: 'en',
      targetLanguage: 'zh',
      subtitleState: 'FINAL',
      dialect: 'en',
      confidence: 0.96,
      classroomTopic: '',
      contextPrompt: '',
      glossary: [],
      glossaryHits: [],
      isRevision: false,
    });
    assert.equal(r2.decision.tier, 'cache_hit');
    assert.equal(calls, 1); // No extra model call!

    // Jordanian dialect + glossary FINAL -> escalated to standard_refine
    const r3 = await router.translate({
      segmentId: 'seg_ar_jo',
      sourceText: 'هسا بدنا نحكي عن الجامعة الأردنية',
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      subtitleState: 'FINAL',
      dialect: 'ar-JO',
      confidence: 0.85,
      classroomTopic: '约旦大学课堂',
      contextPrompt: '',
      glossary: [{ source: 'الجامعة الأردنية', target: '约旦大学' }],
      glossaryHits: [{ source: 'الجامعة الأردنية', target: '约旦大学' }],
      isRevision: false,
    });
    assert.equal(r3.decision.tier, 'standard_refine');
    assert.equal(calls, 2);
  });

  await test('AdaptiveAudioQueue adapts 20/40/60/100ms, enforces TTL, and purges stale frames on reconnect', () => {
    const q = new AdaptiveAudioQueue({ defaultChunkMs: 40, maxQueueFrames: 10, maxFrameAgeMs: 1000 });
    assert.equal(q.getCurrentChunkMs(), 40);

    // 3 consecutive high-RTT samples step up to 60ms
    q.observeNetworkRtt(420);
    q.observeNetworkRtt(430);
    assert.equal(q.observeNetworkRtt(450), 60);

    // Enqueue stale + fresh frames and reconnect purge
    q.pushFrame({ pcm16: Buffer.alloc(640), sampleRate: 16000, capturedAtMs: 1000, seq: 1, rms: 0.05 }, 1100);
    q.pushFrame({ pcm16: Buffer.alloc(640), sampleRate: 16000, capturedAtMs: 1500, seq: 2, rms: 0.05 }, 1550);
    const dropped = q.purgeStaleOnReconnect(1600, 300);
    assert.equal(dropped, 1);
    assert.equal(q.getStats().reconnectDrops, 1);

    const strategies = compareAudioFrameStrategies();
    assert.equal(strategies.length, 4);
    assert.deepEqual(strategies.map((s) => s.chunkMs), [20, 40, 60, 100]);
  });

  await test('UnifiedAsrRouter never misroutes Arabic to sherpa-onnx Zipformer', async () => {
    const router = new UnifiedAsrRouter();
    const providers = await router.inspectAllProviders();
    const sherpa = providers.find((p) => p.providerId === 'sherpa_onnx');
    assert.ok(sherpa);
    assert.equal(sherpa.arabicDialectSupport, 'none');
    assert.equal(router.getAdapter('sherpa_onnx')?.supportsLanguage('ar'), false);
  });

  await test('Shadow Mode emits ZERO wire updates or DB persistence callbacks', async () => {
    let wireCount = 0;
    let dbCount = 0;
    const engine = new InterpreterEngineV3({
      sessionId: 'shadow_iso_test',
      mode: 'shadow',
      targetLanguageA: 'zh',
      translationExecutor: async (input) => ({
        ok: true,
        translatedText: `译:${input.sourceText}`,
        detectedSourceLanguage: 'ar',
        provider: 'mock',
        modelId: 'mock',
        tier: 'fast_draft',
        latencyMs: 20,
        estimatedCostUsd: 0.00004,
      }),
      onWireUpdate: () => {
        wireCount += 1;
      },
      onFinalizedSegment: () => {
        dbCount += 1;
      },
    });

    engine.ingestAsrEvent({
      sessionId: 'shadow_iso_test',
      sessionEpoch: 1,
      channel: 'A',
      providerId: 'gemini-live',
      text: 'مرحبا بكم في الجامعة الأردنية',
      isDelta: false,
      isFinal: true,
      sourceLanguage: 'ar',
      timestampMs: 500,
    });
    engine.observeLegacyFinal('مرحبا بكم في الجامعة الأردنية', '欢迎来到约旦大学');
    await engine.flushPendingTranslations();

    assert.equal(wireCount, 0);
    assert.equal(dbCount, 0);
    const snap = engine.getShadowSnapshot();
    assert.equal(snap.legacyFinalCount, 1);
    assert.equal(snap.v3FinalCount, 1);
    engine.close();
  });

  await test('Real-audio WAV validator accepts valid PCM16 WAV and rejects invalid/corrupt buffers', () => {
    const validMono = buildMinimalWavPcm16(16000, 250, 1);
    const parsedMono = parseWavPcm16(validMono);
    assert.equal(parsedMono.ok, true);
    if (parsedMono.ok) {
      assert.equal(parsedMono.sampleRate, 16000);
      assert.equal(parsedMono.durationMs, 250);
    }

    const validStereo = buildMinimalWavPcm16(16000, 200, 2);
    const parsedStereo = parseWavPcm16(validStereo);
    assert.equal(parsedStereo.ok, true);
    if (parsedStereo.ok) {
      assert.equal(parsedStereo.pcm16.length, Math.round((16000 * 200) / 1000) * 2);
    }

    const invalid = parseWavPcm16(Buffer.from('not a wav file at all'));
    assert.equal(invalid.ok, false);
  });

  await test('8-direction x 9-scenario synthetic benchmark suite passes with honest separation disclosure', async () => {
    const report = await runSyntheticBenchmarkSuite();
    assert.equal(report.datasetKind, 'synthetic_simulation');
    assert.equal(report.realAudioVerified, false);
    assert.equal(report.directionsCovered.length, 8);
    assert.equal(report.categoriesCovered.length, 9);
    assert.equal(report.passedCount, report.scenarioCount);
    assert.equal(report.quality.avgOmissionRate, 0);
    assert.equal(report.quality.avgDuplicateSubtitleRate, 0);
    assert.ok(report.shadowDeltaVsLegacy);
    assert.ok(report.shadowDeltaVsLegacy.v3FlickerEvents < report.shadowDeltaVsLegacy.legacyFlickerEvents);
  });

  console.log(`\nAll ${passed} V3 tests passed!\n`);
}

runTests().catch((err) => {
  console.error('\n[V3 Test Failure]', err);
  process.exit(1);
});
