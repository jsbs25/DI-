import test from 'node:test';
import assert from 'node:assert/strict';
import { companionRoomHub } from '../companionRoomHub.ts';
import { interpreterDb, type InterpreterSessionRow, type InterpreterTranscriptSegmentRow } from '../db.ts';
import { generateBilingualPdf, renderBilingualDocumentHtml } from '../pdfEngine.ts';
import {
  buildMarkdownTranscript,
  buildPlainTextTranscript,
  buildSrtSubtitles,
} from '../../../src/services/interpreter/exportFormats.ts';
import type { InterpreterSegment, InterpreterSession } from '../../../src/services/interpreter/types.ts';
import { advanceLocalAgreement } from '../../../src/services/interpreter/localAgreement.ts';

test('companionRoomHub switches room modes and tracks presence cleanly', () => {
  const sid = `test_room_${Date.now()}`;
  assert.equal(companionRoomHub.getRoomMode(sid), 'pair_bidirectional');
  assert.deepEqual(companionRoomHub.getRoomPresence(sid), {
    roomMode: 'pair_bidirectional',
    guestCount: 0,
    languages: [],
  });

  companionRoomHub.setRoomMode(sid, 'broadcast_multilingual');
  assert.equal(companionRoomHub.getRoomMode(sid), 'broadcast_multilingual');
  assert.equal(companionRoomHub.getRoomPresence(sid).roomMode, 'broadcast_multilingual');

  companionRoomHub.updateRoomPreferences(sid, {
    tone: 'formal',
    glossary: [{ source: 'Kubernetes', target: 'K8s 集群' }],
    contextSummary: '分布式系统架构评审会',
  });

  companionRoomHub.setRoomMode(sid, 'pair_bidirectional');
  assert.equal(companionRoomHub.getRoomMode(sid), 'pair_bidirectional');
});

test('interpreterDb bookmarks CRUD works end-to-end on guest sessions', () => {
  const owner = `guest:test_${Date.now()}`;
  const session = interpreterDb.createSession({
    ownerUserId: owner,
    title: '测试书签场次',
    mode: 'classroom',
    myLanguage: 'zh',
    otherLanguage: 'en',
    targetLanguage: 'en',
    provider: 'gemini',
    modelId: 'gemini-2.5-flash',
    isFallbackProvider: false,
  });

  try {
    const bm1 = interpreterDb.addBookmark({
      sessionId: session.id,
      segmentId: null,
      timestampMs: 12_500,
      kind: 'highlight',
      note: '核心公式推导',
    });
    const bm2 = interpreterDb.addBookmark({
      sessionId: session.id,
      segmentId: null,
      timestampMs: 45_000,
      kind: 'action',
      note: '下周三前提交实验报告',
    });

    const listed = interpreterDb.listBookmarks(session.id);
    assert.equal(listed.length, 2);
    assert.equal(listed[0].id, bm1.id);
    assert.equal(listed[0].kind, 'highlight');
    assert.equal(listed[1].id, bm2.id);
    assert.equal(listed[1].kind, 'action');

    const deleted = interpreterDb.deleteBookmark(session.id, bm1.id);
    assert.equal(deleted, true);
    const afterDelete = interpreterDb.listBookmarks(session.id);
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, bm2.id);
  } finally {
    interpreterDb.deleteSession(session.id);
  }
});

test('6-template PDF engine generates valid executive_minutes & clean_transcript vector PDFs with ZH/EN/AR and bookmarks', async () => {
  const nowIso = new Date().toISOString();
  const session: InterpreterSessionRow = {
    id: 'sess_pdf_flagship_test',
    ownerUserId: 'guest:pdf_test',
    title: '旗舰跨语言研讨会 · Multilingual Summit',
    folderName: '学术课堂',
    mode: 'meeting',
    myLanguage: 'zh',
    otherLanguage: 'en',
    sourceLanguage: 'auto',
    targetLanguage: 'zh',
    bidirectional: true,
    provider: 'gemini',
    modelId: 'gemini-2.5-flash',
    isFallbackProvider: false,
    status: 'ended',
    durationSec: 185,
    audioMinutes: 3.1,
    estimatedCostUsd: 0.03,
    recordingConsentConfirmed: true,
    livekitRoomName: null,
    startedAt: nowIso,
    endedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const segments: InterpreterTranscriptSegmentRow[] = [
    {
      id: 'seg_1',
      sessionId: session.id,
      seq: 1,
      direction: 'A',
      speakerId: 'spk_a',
      speakerLabel: '主讲人',
      speakerUncertain: false,
      sourceLanguage: 'en',
      targetLanguage: 'zh',
      sourceText: 'We will deploy the distributed inference cluster before Friday.',
      translatedText: '我们将在周五之前部署分布式推理集群。',
      startMs: 1_000,
      endMs: 5_200,
      status: 'finalized',
      confidence: 0.98,
      provider: 'gemini',
      recordingId: null,
      createdAt: nowIso,
    },
    {
      id: 'seg_2',
      sessionId: session.id,
      seq: 2,
      direction: 'B',
      speakerId: 'spk_b',
      speakerLabel: '嘉宾',
      speakerUncertain: false,
      sourceLanguage: 'ar',
      targetLanguage: 'zh',
      sourceText: 'مرحبا بكم جميعا في هذا المؤتمر الدولي',
      translatedText: '欢迎各位参加本次国际会议。',
      startMs: 6_000,
      endMs: 10_500,
      status: 'finalized',
      confidence: 0.96,
      provider: 'gemini',
      recordingId: null,
      createdAt: nowIso,
    },
  ];

  const bookmarks = [
    {
      id: 'bm_1',
      sessionId: session.id,
      segmentId: 'seg_1',
      timestampMs: 1_000,
      kind: 'action' as const,
      note: '周五前完成集群部署',
      createdAt: nowIso,
    },
  ];

  const html = renderBilingualDocumentHtml({
    session,
    segments,
    bookmarks,
    layout: 'executive_minutes',
    includeAiSummary: true,
    includeVocabulary: true,
    includeGlossary: true,
  });
  assert.ok(html.includes('重点书签与待办索引'), 'HTML export should include bookmarks section');
  assert.ok(html.includes('周五前完成集群部署'), 'HTML export should include bookmark note');

  const execPdf = await generateBilingualPdf({
    session,
    segments,
    bookmarks,
    layout: 'executive_minutes',
  });
  assert.ok(execPdf.buffer.length > 1000, 'executive_minutes PDF buffer should be non-trivial');
  assert.equal(execPdf.buffer.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(execPdf.pageCount >= 1);

  const cleanPdf = await generateBilingualPdf({
    session,
    segments,
    bookmarks,
    layout: 'clean_transcript',
  });
  assert.ok(cleanPdf.buffer.length > 1000, 'clean_transcript PDF buffer should be non-trivial');
  assert.equal(cleanPdf.buffer.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(cleanPdf.pageCount >= 1);
});

test('Multi-format exporters (.md / .srt / .txt) and Local Agreement-2 work accurately', () => {
  const nowIso = new Date().toISOString();
  const session: InterpreterSession = {
    id: 'sess_exp_1',
    ownerUserId: 'guest:exp',
    title: '技术评审会',
    folderName: '工作会议',
    mode: 'meeting',
    myLanguage: 'zh',
    otherLanguage: 'en',
    sourceLanguage: 'auto',
    targetLanguage: 'zh',
    bidirectional: true,
    provider: 'gemini',
    modelId: 'gemini-2.5-flash',
    isFallbackProvider: false,
    status: 'ended',
    durationSec: 65,
    audioMinutes: 1.1,
    estimatedCostUsd: 0.01,
    recordingConsentConfirmed: true,
    livekitRoomName: null,
    startedAt: nowIso,
    endedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const segments: InterpreterSegment[] = [
    {
      id: 's1',
      sessionId: session.id,
      seq: 1,
      direction: 'A',
      speakerId: 'spk_a',
      speakerLabel: '我方',
      speakerUncertain: false,
      sourceLanguage: 'zh',
      targetLanguage: 'en',
      sourceText: '请确认交付时间。',
      translatedText: 'Please confirm the delivery schedule.',
      startMs: 1_500,
      endMs: 4_800,
      status: 'finalized',
      confidence: 0.99,
      provider: 'gemini',
      recordingId: null,
      createdAt: nowIso,
    },
  ];

  const md = buildMarkdownTranscript({ session, segments });
  assert.ok(md.includes('# 技术评审会'));
  assert.ok(md.includes('Please confirm the delivery schedule.'));

  const srt = buildSrtSubtitles(segments);
  assert.ok(srt.includes('00:00:01,500 --> 00:00:04,800'));
  assert.ok(srt.includes('请确认交付时间。'));

  const txt = buildPlainTextTranscript({ session, segments });
  assert.ok(txt.includes('[00:01] 我方'));

  // Local Agreement-2 stabilizes agreed prefix
  const step1 = advanceLocalAgreement('', '', '我们正在测试实时翻译', false);
  assert.equal(step1.full, '我们正在测试实时翻译');
  const step2 = advanceLocalAgreement(step1.full, step1.stable, '我们正在测试实时翻译引擎的稳定性', false);
  assert.equal(step2.stable, '我们正在测试实时翻译');
  assert.equal(step2.draft, '引擎的稳定性');
});
