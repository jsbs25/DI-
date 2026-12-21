/**
 * ONE UNIVERSAL LANGUAGE INTELLIGENCE (ONE-ULI)
 * Comprehensive Automated Verification, Regression & Benchmark Runner
 *
 * Run: npx tsx scripts/test-one-uli.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OneUniversalLanguageIntelligence } from '../server/one-language-intelligence/index.ts';
import { AudioPerceptionPipeline } from '../server/one-language-intelligence/perception/audioPerception.ts';
import { AudioBackpressureRingBuffer } from '../server/one-language-intelligence/audio-stream/ringBuffer.ts';
import { analyzeArabicSentenceMorphology, arabicToG2P } from '../server/one-language-intelligence/arabic-lab/morphologyEngine.ts';
import { normalizeJordanianLevantineToMsa } from '../server/one-language-intelligence/arabic-lab/jordanianNormalizer.ts';
import { classifyArabicDialect } from '../server/one-language-intelligence/dialect-engine/dialectClassifier.ts';
import { checkSemanticFidelity } from '../server/one-language-intelligence/semantic-engine/fidelityChecker.ts';
import { TranslationStabilityController } from '../server/one-language-intelligence/translation-engine/stabilityController.ts';
import { prepareTextForSpeechSynthesis } from '../server/one-language-intelligence/speech-generation/speechOrchestrator.ts';
import { redactSensitiveText } from '../server/one-language-intelligence/security/securityBoundary.ts';
import { RESEARCH_ONLY_NLLB_DESCRIPTOR } from '../server/one-language-intelligence/adapters/builtinAdapters.ts';
import { evaluateTranslationOutput } from '../server/one-language-intelligence/evaluation/metrics.ts';
import {
  compareBenchmarkReports,
  runOneTranslationBenchmark,
} from '../server/one-language-intelligence/benchmarks/runner.ts';
import { generateCalibratedPcm16Waveform } from '../server/one-language-intelligence/benchmarks/datasets.ts';
import { UliError, withTimeoutAndAbort } from '../server/one-language-intelligence/types.ts';

let passed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function main() {
  console.log('\n[ONE-ULI Comprehensive Verification & Benchmark Suite]\n');

  const uli = new OneUniversalLanguageIntelligence();

  // 1. Timeout & Cancellation Protocol
  await test('Unified timeout & cancellation protocol aborts stalled calls cleanly', async () => {
    let threwTimeout = false;
    try {
      await withTimeoutAndAbort(
        (sig) =>
          new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 2000);
            sig.addEventListener('abort', () => {
              clearTimeout(t);
              reject(new Error('aborted'));
            });
          }),
        { timeoutMs: 60, label: 'unit-timeout-check' },
      );
    } catch (err) {
      threwTimeout = err instanceof UliError && err.code === 'TIMEOUT';
    }
    assert.equal(threwTimeout, true);
  });

  // 2. Audio Perception & Backpressure Ring Buffer
  await test('Audio Perception normalizes DC offset, grades SNR, detects low-volume speech & hangover', () => {
    const p = new AudioPerceptionPipeline({ vadHangoverMs: 250 });
    const quietSpeech = generateCalibratedPcm16Waveform({
      durationMs: 40,
      fundamentalHz: 210,
      amplitude: 0.025,
      dcOffset: 0.08,
      seed: 1,
    });
    const res = p.processFrame(quietSpeech, 16000, 1, 1000);
    assert.equal(res.vadActive, true);
    assert.ok(Math.abs(res.quality.dcOffset) < 0.005, 'DC offset should be removed');

    const silence = Buffer.alloc(1280);
    const hang = p.processFrame(silence, 16000, 1, 1150);
    const settled = p.processFrame(silence, 16000, 1, 1400);
    assert.equal(hang.inHangover, true);
    assert.equal(settled.vadActive, false);
  });

  await test('Backpressure Ring Buffer enforces max frame cap, TTL eviction, and reconnect purge', () => {
    const ring = new AudioBackpressureRingBuffer({ maxFrames: 3, frameTtlMs: 1000, reconnectPurgeMs: 250 });
    const frame = Buffer.alloc(640);
    ring.push({ seq: 1, capturedAtMs: 1000, receivedAtMs: 1000, sampleRate: 16000, channels: 1, pcm16: frame }, 1000);
    ring.push({ seq: 2, capturedAtMs: 1500, receivedAtMs: 1500, sampleRate: 16000, channels: 1, pcm16: frame }, 1500);
    ring.push({ seq: 3, capturedAtMs: 1850, receivedAtMs: 1850, sampleRate: 16000, channels: 1, pcm16: frame }, 1850);
    const purged = ring.purgeStaleOnReconnect(2000);
    assert.equal(purged, 2, 'Frames older than 250ms must be purged on reconnect');
    const remaining = ring.drainFresh(2000);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].seq, 3);
  });

  // 3. Arabic-Chinese Language Laboratory: Morphology, Root, Dialect, Normalizer, G2P
  await test('Arabic Morphology Engine extracts triliteral roots, Forms I-X patterns, circumfix negation & dialect G2P', () => {
    const morph = analyzeArabicSentenceMorphology('استكتب المعلم في مكتبتهم وما فهمتش', 'ar-JO-urban');
    const istaktaba = morph.find((m) => m.normalized === 'استكتب');
    const maktaba = morph.find((m) => m.surface === 'مكتبتهم');
    const negVerb = morph.find((m) => m.surface === 'فهمتش');

    assert.equal(istaktaba?.root, 'ك-ت-ب');
    assert.ok(istaktaba?.patternWazn?.includes('Form X'));
    assert.equal(maktaba?.enclitics[0], 'هم');
    assert.equal(negVerb?.negated, true);

    assert.equal(arabicToG2P('قال', 'ar-MSA'), '/qaːl/');
    assert.equal(arabicToG2P('قال', 'ar-JO-urban'), '/ʔaːl/');
    assert.equal(arabicToG2P('قال', 'ar-JO-rural'), '/ɡaːl/');
  });

  await test('Dialect Classifier separates MSA, Jordanian Urban/Rural, Palestinian, Lebanese & Mixed Code-Switching', () => {
    assert.equal(classifyArabicDialect('تعد دراسة النحو والصرف أساسية.').dialect, 'ar-MSA');
    assert.equal(classifyArabicDialect('هسا بدنا نبلش بالدرس عشان هيك ركزوا معي').dialect, 'ar-JO-urban');
    assert.equal(classifyArabicDialect('هاظ الكتاب مليح وگال موجود غاد').dialect, 'ar-JO-rural');
    assert.equal(classifyArabicDialect('هلقيت إيمتى الامتحان؟ ما فيش إشي واضح').dialect, 'ar-PS');
    assert.equal(classifyArabicDialect('كرمال هيدا الموضوع لازم ندرس كتير').dialect, 'ar-LB');
    assert.equal(classifyArabicDialect('هسا خلينا نراجع 语法规则').dialect, 'mixed');
  });

  await test('Jordanian/Levantine Normalizer generates accurate MSA parallels for contrastive analysis', () => {
    const res = normalizeJordanianLevantineToMsa('هسا بدنا نبلش عشان هيك ما فهمتش إشي');
    assert.equal(res.changed, true);
    assert.ok(res.msaNormalizedText.includes('الآن'));
    assert.ok(res.msaNormalizedText.includes('نريد'));
    assert.ok(res.msaNormalizedText.includes('لذلك'));
    assert.ok(res.msaNormalizedText.includes('لم أفهم'));
  });

  // 4. Universal Semantic Layer (USIR) & Fidelity Checker
  await test('USIR resolves negation, double negation, homograph ambiguity, and multimodal whiteboard grounding', () => {
    const singleNeg = uli.semanticEngine.analyzeSync({ text: 'أنا ما فهمتش المثال' });
    assert.equal(singleNeg.negation.hasNegation, true);
    assert.equal(singleNeg.negation.isDoubleNegation, false);
    assert.equal(singleNeg.negation.effectivePolarity, 'negative');

    const doubleNeg = uli.semanticEngine.analyzeSync({ text: 'ما فش إشي مستحيل في التعلم' });
    assert.equal(doubleNeg.negation.isDoubleNegation, true);
    assert.equal(doubleNeg.negation.effectivePolarity, 'affirmative');

    const homograph = uli.semanticEngine.analyzeSync({ text: 'درس علم جديد' });
    assert.ok(homograph.uncertaintyMarkers.some((u) => u.reason === 'arabic_homograph_ambiguity'));

    const fidelityFail = checkSemanticFidelity({
      usir: singleNeg,
      translatedText: '我完全听懂了这个例子。',
      targetLanguage: 'zh',
    });
    assert.equal(fidelityFail.negationPreserved, false);
    assert.equal(fidelityFail.passed, false);

    const fidelityPass = checkSemanticFidelity({
      usir: singleNeg,
      translatedText: '我没听懂这个例子。',
      targetLanguage: 'zh',
    });
    assert.equal(fidelityPass.negationPreserved, true);
    assert.equal(fidelityPass.passed, true);
  });

  // 5. Translation Stability Controller (4-state + READ/WRITE + Revision Budget + Polarity Override)
  await test('Stability Controller waits on incomplete clause, freezes cosmetic flicker, but overrides on polarity flip', () => {
    const ctrl = new TranslationStabilityController({ maxCosmeticRevisions: 0, maxWaitBeforeForceWriteMs: 1200 });
    const inc = uli.semanticEngine.analyzeSync({ text: 'هسا بدنا نبلش عشان' });
    const rw = ctrl.decideReadWrite({ segmentId: 'seg1', usir: inc, isFinalAsr: false, elapsedSinceStartMs: 300 });
    assert.equal(rw.action, 'READ_WAIT');

    const uPos = uli.semanticEngine.analyzeSync({ text: 'هسا بدنا نبلش بالدرس' });
    ctrl.applyTranslationUpdate({ segmentId: 'seg1', candidateTranslation: '现在我们要开始', usir: uPos, isFinal: false });
    ctrl.applyTranslationUpdate({ segmentId: 'seg1', candidateTranslation: '现在我们要开始上课', usir: uPos, isFinal: false });
    const frozen = ctrl.applyTranslationUpdate({
      segmentId: 'seg1',
      candidateTranslation: '此刻咱们准备上课啦',
      usir: uPos,
      isFinal: false,
    });
    assert.equal(frozen.prefixFrozenApplied, true);

    const uNeg = uli.semanticEngine.analyzeSync({ text: 'هسا مش بدنا نبلش بالدرس' });
    const overridden = ctrl.applyTranslationUpdate({
      segmentId: 'seg1',
      candidateTranslation: '现在我们不准备开始上课',
      usir: uNeg,
      isFinal: false,
    });
    assert.equal(overridden.semanticPolarityOverride, true);
  });

  // 6. Adaptive Model Router: Commercial License Gate & Benchmark-Driven Selection
  await test('Adaptive Model Router blocks CC-BY-NC-4.0 in production and routes by ONE benchmark score', () => {
    const decision = uli.router.route({
      kind: 'translation',
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      dialect: 'ar-JO-urban',
      taskType: 'classroom_lecture',
      allowExternalCloud: false,
      allowNonCommercialResearch: false,
    });
    const ncEntry = decision.candidates.find((c) => c.modelId === RESEARCH_ONLY_NLLB_DESCRIPTOR.id);
    assert.equal(ncEntry?.eligible, false);
    assert.ok(ncEntry?.disqualificationReason?.includes('license_blocked'));
    assert.notEqual(decision.selectedModelId, RESEARCH_ONLY_NLLB_DESCRIPTOR.id);
  });

  // 7. Security Boundary: Couple 001/002 Isolation, Log Redaction, Training Consent Gate
  await test('Security Boundary enforces 001/002 privacy isolation, redacts secrets/PII, and blocks unconsented training', () => {
    const wifeCtx = { requestId: 'r1', userId: 'user_002', sessionId: 's_002', memberNumber: '00002', allowExternalCloud: false };
    const otherCtx = { requestId: 'r2', userId: 'user_999', sessionId: 's_002', isBoss: true, allowExternalCloud: false };

    uli.memory.rememberPreference(wifeCtx, {
      courseOrDomain: 'private_study',
      sourceTerm: 'المبتدأ',
      preferredTarget: '起语',
      confirmedByUser: true,
    });

    // Wife reads her own memory cleanly
    const own = uli.memory.recallGlossaryForUser(wifeCtx, 'user_002');
    assert.equal(own.length, 1);

    // Even another user with boss flag CANNOT cross couple 00002 boundary
    let blocked = false;
    try {
      uli.memory.recallGlossaryForUser(otherCtx, 'user_002');
    } catch (err) {
      blocked = err instanceof UliError && err.code === 'PRIVACY_BOUNDARY_VIOLATION';
    }
    assert.equal(blocked, true);

    // PII & API key redaction
    const redacted = redactSensitiveText('Key AIzaSyDummySecretKey1234567890 email test@example.com phone +962791234567');
    assert.ok(!redacted.includes('AIzaSy'));
    assert.ok(!redacted.includes('test@example.com'));
    assert.ok(redacted.includes('[REDACTED_SECRET]'));
    assert.ok(redacted.includes('[REDACTED_EMAIL]'));

    // Training consent defaults strictly to false
    let consentBlocked = false;
    try {
      uli.improvementPipeline.collectAuthorizedCorrection({
        userId: 'user_no_consent',
        sessionId: 'sess_1',
        sourceText: 'هسا بدي أدرس',
        previousOutput: '错误',
        correctedOutput: '现在我想学习',
        sourceLanguage: 'ar',
        targetLanguage: 'zh',
        dialect: 'ar-JO-urban',
        errorCategory: 'dialect_mistranslation',
        provenance: 'user_correction',
        license: 'USER-OPT-IN',
      });
    } catch (err) {
      consentBlocked = err instanceof UliError && err.code === 'CONSENT_REQUIRED';
    }
    assert.equal(consentBlocked, true);
  });

  // 8. Language Knowledge Store (Dedupe, Conflict Detection, Human Approval, Rollback)
  await test('Knowledge Store enforces staging approval gate, detects conflicts, and rolls back cleanly', async () => {
    const snapBefore = uli.knowledgeStore.createSnapshot('pre_test_proposal');
    const p1 = await uli.knowledgeStore.propose({
      kind: 'domain_term',
      sourceTerm: 'التعدية',
      targetTerm: '及物使动变式',
      language: 'ar',
      targetLanguage: 'zh',
      dialect: 'ar-MSA',
      domain: 'arabic_linguistics',
      sourceProvenance: 'test_reviewer',
      license: 'ONE-INTERNAL',
      qualityScore: 0.9,
      ownerScope: 'global_curated',
    });
    assert.equal(p1.accepted, true);
    assert.ok((p1.conflictWithIds?.length ?? 0) >= 1, 'Should flag conflict with existing seeded التعدية entry');

    // Unapproved record must NOT appear in default approved lookup
    const beforeApprove = await uli.knowledgeStore.lookup({ queryText: 'التعدية', onlyApproved: true });
    assert.ok(!beforeApprove.some((r) => r.id === p1.recordId));

    const approved = uli.knowledgeStore.approveRecord(p1.recordId!, 'human_linguist_1', false);
    assert.equal(approved.ok, true);
    const afterApprove = await uli.knowledgeStore.lookup({ queryText: 'التعدية', onlyApproved: true });
    assert.ok(afterApprove.some((r) => r.id === p1.recordId));

    const rb = uli.knowledgeStore.rollbackToSnapshot(snapBefore.snapshotVersion);
    assert.equal(rb.ok, true);
    const afterRb = await uli.knowledgeStore.lookup({ queryText: 'التعدية', onlyApproved: true });
    assert.ok(!afterRb.some((r) => r.id === p1.recordId));
  });

  // 9. 12-Stage Continuous Improvement Pipeline (Consented -> Review -> Offline Eval -> Approval -> Canary -> Rollback)
  await test('Continuous Language Improvement Pipeline enforces human approval, non-regression, canary & rollback', () => {
    uli.security.setTrainingConsent('user_consented', true, 'anonymized_corrections_only');
    const sample = uli.improvementPipeline.collectAuthorizedCorrection({
      userId: 'user_consented',
      sessionId: 'sess_ok',
      sourceText: 'هسا بدي أراجع الصرف email: student@ju.edu.jo',
      previousOutput: '现在去形态',
      correctedOutput: '现在我想复习形态学',
      msaEquivalent: 'الآن أريد أن أراجع الصرف',
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      dialect: 'ar-JO-urban',
      errorCategory: 'dialect_mistranslation',
      provenance: 'consented_classroom_feedback',
      license: 'USER-OPT-IN-ANONYMIZED',
    });
    assert.ok(!sample.sourceText.includes('student@ju.edu.jo'), 'PII must be anonymized before review');

    const rev = uli.improvementPipeline.reviewAndGenerateSample(sample.id, 'linguist_reviewer', true);
    assert.equal(rev.ok, true);
    assert.ok(rev.trainingJsonlRow);

    const cand = uli.improvementPipeline.registerEvaluatedCandidate({
      targetModelVersion: 'one-uli-core-1.1.0-ar-jo',
      sampleIds: [sample.id],
      potentialRegressionAreas: ['ar-EG informal idioms'],
      benchmarkDatasetId: 'one-uli-benchmark-v1.0',
      metricsBefore: { chrF: 52.1, semanticFidelity: 0.88, dialectAccuracy: 0.91 },
      metricsAfter: { chrF: 58.4, semanticFidelity: 0.94, dialectAccuracy: 0.97 },
    });

    // Cannot release before human approval
    const premature = uli.improvementPipeline.verifyCanaryAndRelease(cand.candidateId, 0.99);
    assert.equal(premature.ok, false);

    assert.equal(uli.improvementPipeline.approveCandidate(cand.candidateId, 'lead_architect').ok, true);
    assert.equal(uli.improvementPipeline.verifyCanaryAndRelease(cand.candidateId, 0.98).ok, true);
    assert.equal(uli.improvementPipeline.getActiveModelVersion(), 'one-uli-core-1.1.0-ar-jo');

    const rb = uli.improvementPipeline.rollbackCandidate(cand.candidateId, 'canary_latency_spike');
    assert.equal(rb.ok, true);
    assert.equal(uli.improvementPipeline.getActiveModelVersion(), 'one-uli-core-1.0.0');
  });

  // 10. Multimodal Classroom Grounding + Offline End-to-End Translation + Contrastive Analysis
  await test('Multimodal whiteboard grounding links deictic Arabic speech and returns contrastive Arabic->MSA->Chinese triple', async () => {
    const ctx = { requestId: 'r_mm', userId: 'student_1', sessionId: 'class_jo_1', allowExternalCloud: false };
    uli.multimodal.ingestVisualOrDocumentContext(ctx, {
      sourceType: 'whiteboard_ocr',
      text: 'الوزن فَعَّلَ يفيد التعدية في علم الصرف',
    });

    const out = await uli.translationEngine.translate({
      text: 'شوفوا هون، هاد الوزن بيفيد التعدية في الصرف',
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      taskType: 'classroom_lecture',
      includeContrastiveAnalysis: true,
      preferOffline: true,
      context: ctx,
    });

    assert.equal(out.detectedDialect, 'ar-JO-urban');
    assert.ok(out.usir.coreferenceLinks.some((c) => c.source === 'multimodal_grounding'));
    assert.ok(out.contrastiveTriple?.modernStandardArabic.includes('انظروا هنا'));
    assert.ok(out.translatedText.includes('使动') || out.translatedText.includes('形态学'));
  });

  // 11. Speech Generation Preconditioning & Self-Evaluation Calibration Guard
  await test('Speech preconditioning adds Arabic diacritics & G2P; Self-Evaluator blocks uncalibrated heuristic trust', () => {
    const prep = prepareTextForSpeechSynthesis('هسا بدنا نبلش', 'ar', 'ar-JO-urban', 1.05);
    assert.ok(prep.phoneticG2P.length > 0);
    const uncal = evaluateTranslationOutput({
      hypothesisTranslation: '现在我们要开始',
      semanticFidelityScore: 0.95,
      negationPreserved: true,
      glossaryComplianceRate: 1,
    });
    assert.equal(uncal.calibrationStatus, 'uncalibrated_heuristic');
    assert.equal(uncal.overallTrustedForRelease, false);
    assert.equal(uncal.cometStatus, 'not_installed_locally');
  });

  // 12. Full ONE Translation Benchmark Suite (including live local Ollama check if running!)
  console.log('\n[Running ONE Translation Benchmark Suite (Fixed + Holdout + Real PCM Signal + Optional Live Local Ollama)]\n');
  const report = await runOneTranslationBenchmark({
    runLiveOllamaIfAvailable: true,
    maxLiveSamples: 4,
  });

  assert.equal(report.realPcmSignalEval.lowVolumeDetected, true);
  assert.ok(report.realPcmSignalEval.cleanSnrDb > report.realPcmSignalEval.noisySnrDb);
  assert.equal(report.realPcmSignalEval.reverbHangoverSettled, true);
  assert.equal(report.realPcmSignalEval.speakerShiftDetected, true);
  assert.equal(report.realPcmSignalEval.ringBufferTtlDropped, 2);
  assert.ok(report.realPcmSignalEval.fixedChunkEmissions >= 1);
  assert.ok(report.realPcmSignalEval.dynamicChunkEmissions >= 1);

  assert.equal(report.deterministicEngineEval.dialectAccuracyFixed, 1);
  assert.equal(report.deterministicEngineEval.dialectAccuracyHidden, 1);
  assert.equal(report.deterministicEngineEval.negationPolarityAccuracy, 1);
  assert.equal(report.deterministicEngineEval.doubleNegationDetectedRate, 1);
  assert.equal(report.deterministicEngineEval.uncertaintyFlagAccuracy, 1);
  assert.equal(report.deterministicEngineEval.multimodalCoreferenceResolved, true);
  assert.equal(report.deterministicEngineEval.arabicRootExtractionVerified, true);
  assert.equal(report.deterministicEngineEval.commercialLicenseGateBlockedNc, true);
  assert.equal(report.deterministicEngineEval.streamingStability.budgetFreezeWorked, true);
  assert.equal(report.deterministicEngineEval.streamingStability.polarityOverrideWorked, true);
  assert.equal(report.realHumanAudioEval.status, 'NOT_RUN');

  const diffCheck = compareBenchmarkReports(report, report);
  assert.equal(diffCheck.regressionDetected, false);

  const outPath = path.resolve(process.cwd(), 'research', 'translation', 'benchmark-results.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`  ✓ All ${passed} ONE-ULI unit & integration assertions passed!`);
  console.log(`  ✓ Fixed 16-scenario dialect accuracy: ${(report.deterministicEngineEval.dialectAccuracyFixed * 100).toFixed(1)}%`);
  console.log(`  ✓ Hidden holdout dialect accuracy:    ${(report.deterministicEngineEval.dialectAccuracyHidden * 100).toFixed(1)}%`);
  console.log(`  ✓ Negation/Double-negation accuracy:  ${(report.deterministicEngineEval.negationPolarityAccuracy * 100).toFixed(1)}%`);
  console.log(`  ✓ Semantic latency P50/P95/P99:       ${report.deterministicEngineEval.semanticLatency.p50Ms}ms / ${report.deterministicEngineEval.semanticLatency.p95Ms}ms / ${report.deterministicEngineEval.semanticLatency.p99Ms}ms`);
  console.log(`  ✓ Live local Ollama eval status:      ${report.liveLocalModelEval.status} (${report.liveLocalModelEval.reason})`);
  if (report.liveLocalModelEval.status === 'EXECUTED') {
    console.log(`    -> Samples: ${report.liveLocalModelEval.samplesEvaluated}, chrF: ${report.liveLocalModelEval.meanChrF}, BLEU: ${report.liveLocalModelEval.meanBleu}, Fidelity: ${report.liveLocalModelEval.meanSemanticFidelity}`);
  }
  console.log(`  ✓ Real human audio eval status:       ${report.realHumanAudioEval.status}`);
  console.log(`  ✓ Full JSON benchmark written to:     ${outPath}\n`);
}

main().catch((err) => {
  console.error('\n[ONE-ULI Test Suite FAILED]', err);
  process.exit(1);
});
