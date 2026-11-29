/**
 * ONE READING ENGINE · 回归与功能测试（§7 十二项映射）
 *
 * 1 现有 AI 阅读功能仍可用 → libraryIntel askBook/summarizeChapter 直调 + 既有测试套件另行回归
 * 2 AI 讲解用真实选中文字 → explain 已核验选段引用回查 + 未核验选段不编造页码
 * 3 翻译可用 → translate 结构校验 + 习语过滤（不在原文的习语丢弃）
 * 4 阿拉伯语语法分析 → arabicAnalyze 结构校验 + 非阿拉伯语拒绝
 * 5 AI 对话保留上下文 → ask 两轮落库 + 第二轮提示词含历史
 * 6 流式响应可用 → 代码存在性检查（SSE 端点与 unifiedAiCore onDelta 流式路径未被本轮改动；真机流式待 Boss 环境）
 * 7 provider 兜底 → 代码存在性检查（unifiedAiCore 冷却/兜底导出未动）
 * 8 AI 笔记保存正确 → reading_knowledge 存/确认/删 + 双用户隔离
 * 9 阅读位置与 AI 上下文同步 → buildReadingContext 读 lib_progress + 位置入上下文
 * 10 TTS 可用 → sentenceSplit 中/英/阿切分 + speakExpressively 导出存在（真机音频待 Boss 设备）
 * 11 现有 AI 权限完好 → HTTP 层 401/404 + 开关关 404 disabled
 * 12 现有用户数据完好 → 操作前后既有批注/进度/知识行不变
 *
 * 真实性标注：模型为确定性 STUB（沙箱无免费模型凭据），检索为真实表关键词替身；
 * 只验证管线、引用纪律与数据行为，不冒充真实模型质量。EPUB/PDF 真文件入库走既有
 * libraryIntel 测试套件（test-library-intel-core / test_library_epub_security）回归。
 *
 * 运行：npx tsx scripts/test-reading-engine.ts（退出码 0 全过 / 1 有失败）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  closeLibraryDb,
  getLibraryDb,
  newLibId,
  nowIso,
  type LibChunk,
} from '../server/libraryIntel/db.ts';
import {
  createReadingAi,
  type HybridHit,
  type HybridSearchFn,
  type ModelFn,
} from '../server/libraryIntel/readingAi.ts';
import { createReadingEngineServices } from '../server/readingEngine/index.ts';
import { registerReadingEngineRoutes } from '../server/readingEngine/routes.ts';
import { buildReadingContext } from '../server/readingEngine/context.ts';
import { isOneAiSwitchOn } from '../server/ai/oneAiSwitches.ts';
import { splitSentences, isWordSelection } from '../src/utils/sentenceSplit.ts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed += 1;
    console.log(`  PASS ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

/* ---------------- 模型 STUB（记录提示词） ---------------- */

const seenPrompts: string[] = [];
function firstChunkId(prompt: string): string {
  const m = /\[chunk:([^\]]+)\]/.exec(prompt);
  return m ? m[1] : 'chunk_missing';
}

const stubModel: ModelFn = async (req) => {
  const p = req.prompt;
  seenPrompts.push(p);
  const cid = firstChunkId(p);
  if (p.includes('"translation":"译文"')) {
    return {
      success: true,
      content: JSON.stringify({
        translation: 'STUB 译文：知识是照亮人心的光。',
        alternative: 'STUB 备选译文：学问如灯，照亮人心。',
        idioms: [
          { phrase: '证据优先', explanation: 'STUB 习语解释（在原文中）。' },
          { phrase: '不在原文的习语', explanation: '应被过滤。' },
        ],
      }),
    };
  }
  if (p.includes('"register"')) {
    return {
      success: true,
      content: JSON.stringify({
        register: 'msa',
        registerNote: 'STUB 依据',
        words: [
          { word: 'العلم', root: 'ع-ل-م', morphology: 'STUB 词法', conjugation: '', nounForm: 'STUB 名词形式', meaning: '知识' },
          { word: 'يهدي', root: 'ه-د-ي', morphology: 'STUB', conjugation: 'STUB 现在时第三人称阳性单数', nounForm: '', meaning: '引导' },
        ],
        irab: 'STUB إعراب：العلم مبتدأ مرفوع',
        sentenceStructure: 'STUB 名词句',
        vocab: [{ word: 'نور', meaning: '光' }],
        examples: [{ ar: 'العلم نور.', translation: '知识是光。' }],
      }),
    };
  }
  if (p.includes('"items"')) {
    return {
      success: true,
      content: JSON.stringify({
        items: [
          { word: '证据优先', meaning: 'STUB 词义', example: '核心概念是证据优先。' },
          { word: '不存在的词', meaning: '应被过滤', example: '无' },
        ],
      }),
    };
  }
  if (p.includes('"questions"')) {
    return {
      success: true,
      content: JSON.stringify({
        questions: [
          { q: 'STUB 理解题？', type: 'choice', choices: ['甲', '乙'], answer: '甲', explanation: 'STUB 解析', chunkId: cid },
          { q: 'STUB 坏题？', type: 'short', choices: [], answer: 'x', explanation: 'y', chunkId: 'chunk_fake' },
        ],
      }),
    };
  }
  if (p.includes('"concepts"')) {
    return {
      success: true,
      content: JSON.stringify({
        concepts: [{ title: '证据优先', body: 'STUB 概念。', chunkId: cid }],
        claims: [{ title: '论点须回原文核查', body: 'STUB 论点。', chunkId: cid }],
      }),
    };
  }
  return { success: true, content: 'STUB 回答：依据原文 [1]，结论如上。' };
};

/* ---------------- 检索替身（真实表关键词版，与 test-library-intel-ai 同法） ---------------- */

function makeFakeSearch(db: DatabaseSync): HybridSearchFn {
  return (userId, query, opts) => {
    const raw = String(query);
    const terms = new Set<string>(
      raw.split(/[\s，。、；：,.!?！？]+/).map((t) => t.trim()).filter((t) => t.length >= 2),
    );
    const cjk = raw.replace(/[^\u4e00-\u9fff]/g, '');
    for (let i = 0; i + 1 < cjk.length; i++) terms.add(cjk.slice(i, i + 2));
    const termList = [...terms];
    const rows = db
      .prepare(
        `SELECT c.*, d.title AS doc_title, ch.title AS chapter_title
         FROM lib_chunks c
         JOIN lib_documents d ON d.id = c.doc_id
         LEFT JOIN lib_chapters ch ON ch.id = c.chapter_id
         WHERE (d.owner_id = ? OR d.visibility IN ('shared','public')) AND d.status = 'ready'`,
      )
      .all(userId) as unknown as Array<LibChunk & { doc_title: string; chapter_title: string | null }>;
    const scored = rows
      .filter((r) => !opts?.docIds || opts.docIds.includes(r.doc_id))
      .filter((r) => !opts?.chapterId || r.chapter_id === opts.chapterId)
      .map((r) => {
        let score = 0;
        for (const t of termList) if (r.text.includes(t)) score += 1;
        return { r, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, opts?.limit ?? 8);
    const hits: HybridHit[] = scored.map(({ r, score }) => ({
      chunk: r,
      score,
      citation: {
        docId: r.doc_id,
        docTitle: r.doc_title,
        chapterId: r.chapter_id,
        chapterTitle: r.chapter_title || '',
        page: r.page,
        chunkId: r.id,
        quote: r.text.slice(0, 120),
      },
    }));
    return hits;
  };
}

/* ---------------- 造数据 ---------------- */

function seedBook(
  db: DatabaseSync,
  ownerId: string,
  title: string,
  visibility: 'private' | 'shared' | 'public',
  chapters: Array<{ title: string; chunks: string[] }>,
): { docId: string; chapterIds: string[]; chunkIds: string[] } {
  const docId = newLibId('doc');
  const now = nowIso();
  db.prepare(
    `INSERT INTO lib_documents (id, owner_id, title, author, format, source, visibility, file_ref, sha256, status, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'txt', 'test', ?, ?, ?, 'ready', NULL, ?, ?)`,
  ).run(docId, ownerId, title, '测试作者', visibility, `test/${docId}.txt`, `sha-${docId}`, now, now);
  const chapterIds: string[] = [];
  const chunkIds: string[] = [];
  let chunkIdx = 0;
  chapters.forEach((ch, ci) => {
    const chapterId = newLibId('chap');
    chapterIds.push(chapterId);
    db.prepare(
      'INSERT INTO lib_chapters (id, doc_id, idx, title, page_start, page_end, char_start, char_end) VALUES (?, ?, ?, ?, ?, ?, 0, 0)',
    ).run(chapterId, docId, ci, ch.title, ci * 10 + 1, ci * 10 + 9);
    ch.chunks.forEach((text, pi) => {
      const chunkId = newLibId('chunk');
      chunkIds.push(chunkId);
      db.prepare(
        'INSERT INTO lib_chunks (id, doc_id, chapter_id, idx, text, page, char_start, char_end, ocr_confidence) VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)',
      ).run(chunkId, docId, chapterId, chunkIdx, text, ci * 10 + pi + 1, text.length);
      chunkIdx += 1;
    });
  });
  return { docId, chapterIds, chunkIds };
}

/* ---------------- 主流程 ---------------- */

async function main(): Promise<void> {
  console.log('ONE READING ENGINE · 测试（模型=STUB，检索=真实表替身）');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-reading-engine-test-'));
  const db = await getLibraryDb(path.join(tmpDir, 'library.db'));
  const userA = 'user_a';
  const userB = 'user_b';

  const bookZh = seedBook(db, userA, '甲书', 'private', [
    {
      title: '第一章 起源',
      chunks: [
        '甲书说：知识的起源在于观察与记录，核心概念是证据优先。',
        '甲书进一步说：论点必须能回到原文核查，否则只是猜测。',
      ],
    },
    { title: '第二章 方法', chunks: ['甲书的方法是先检索后回答，关键词甲与关键词乙是判定依据。'] },
  ]);
  const bookAr = seedBook(db, userA, 'كتاب النور', 'private', [
    { title: 'الفصل الأول', chunks: ['العلم نور يهدي الإنسان إلى الحق، والكتاب خير جليس في الزمان.'] },
  ]);
  const bookShared = seedBook(db, userA, '丙书', 'shared', [
    { title: '第一章 综述', chunks: ['丙书综述：观察与提问都重要，证据优先与问题优先可以并行。'] },
  ]);

  // 既有用户数据（§7-12 前后对比）
  db.prepare(
    'INSERT INTO lib_annotations (id, user_id, doc_id, chapter_id, locator_json, quote, note, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(newLibId('anno'), userA, bookZh.docId, bookZh.chapterIds[0], '{}', '证据优先', '旧笔记', 'yellow', nowIso());
  db.prepare(
    'INSERT INTO lib_progress (user_id, doc_id, locator_json, percent, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(userA, bookZh.docId, '{"chapterIndex":0}', 42, nowIso());
  const countBefore = (db.prepare('SELECT COUNT(*) AS c FROM lib_annotations').get() as { c: number }).c;

  const search = makeFakeSearch(db);
  const { core, memory } = await createReadingEngineServices({ db, search, runModel: stubModel });
  const readingAi = createReadingAi({ db, search, runModel: stubModel });

  /* ---------- §7-1 现有 AI 阅读功能仍可用 ---------- */
  console.log('\n[§7-1] 现有 AI 阅读功能');
  const askOld = await readingAi.askBook(userA, bookZh.docId, '核心概念是什么？');
  check('libraryIntel askBook 仍可用', askOld.ok && askOld.value.grounded, askOld.ok ? '' : askOld.error);
  const sumOld = await readingAi.summarizeChapter(userA, bookZh.docId, bookZh.chapterIds[0]);
  check('libraryIntel summarizeChapter 仍可用', sumOld.ok && sumOld.value.grounded, sumOld.ok ? '' : sumOld.error);

  /* ---------- §7-2 讲解用真实选中文字 ---------- */
  console.log('\n[§7-2] 讲解依据真实选中文字');
  const ex = await core.explain(userA, bookZh.docId, {
    selection: '核心概念是证据优先',
    mode: 'detailed',
    position: { chapterId: bookZh.chapterIds[0] },
  });
  check('explain 已核验选段 grounded', ex.ok && ex.value.grounded && ex.value.selectionVerified, ex.ok ? '' : ex.error);
  check(
    'explain 引用 chunk 真含选中文字',
    ex.ok && ex.value.citations.some((c) => {
      const row = db.prepare('SELECT text FROM lib_chunks WHERE id = ?').get(c.chunkId) as { text: string } | undefined;
      return row?.text.includes('证据优先');
    }),
  );
  const exFake = await core.explain(userA, bookZh.docId, { selection: '这段话在书里根本不存在xyz', mode: 'simple' });
  check('explain 未核验选段 selectionVerified=false', exFake.ok && exFake.value.selectionVerified === false);
  check(
    'explain 未核验时不编造页码（引用只来自真实 chunk）',
    exFake.ok && exFake.value.citations.every((c) => {
      const row = db.prepare('SELECT page FROM lib_chunks WHERE id = ?').get(c.chunkId) as { page: number | null } | undefined;
      return row !== undefined && row.page === c.page;
    }),
  );

  /* ---------- §7-3 翻译 ---------- */
  console.log('\n[§7-3] 翻译');
  const tr = await core.translate(userA, { text: '核心概念是证据优先', targetLang: 'en', compare: true });
  check('translate 返回译文+备选', tr.ok && Boolean(tr.value.translation) && Boolean(tr.value.alternative), tr.ok ? '' : tr.error);
  check('translate 习语过滤不在原文者', tr.ok && tr.value.idioms.length === 1 && tr.value.idioms[0].phrase === '证据优先');
  check('translate 保留原文', tr.ok && tr.value.original === '核心概念是证据优先');

  /* ---------- §7-4 阿拉伯语分析 ---------- */
  console.log('\n[§7-4] 阿拉伯语语法分析');
  const ar = await core.arabicAnalyze(userA, { text: 'العلم نور يهدي الإنسان إلى الحق', docId: bookAr.docId });
  check('arabicAnalyze 返回词根/إعراب', ar.ok && ar.value.words.length > 0 && Boolean(ar.value.words[0].root) && Boolean(ar.value.irab), ar.ok ? '' : ar.error);
  const arBad = await core.arabicAnalyze(userA, { text: 'this is english only' });
  check('arabicAnalyze 非阿拉伯语拒绝', !arBad.ok && arBad.status === 400);

  /* ---------- §7-5 对话上下文 ---------- */
  console.log('\n[§7-5] 对话上下文持久化');
  const promptsBefore = seenPrompts.length;
  const q1 = await core.ask(userA, bookZh.docId, { question: '核心概念是什么？' });
  const q2 = await core.ask(userA, bookZh.docId, { question: '刚才说的概念和观察有什么关系？' });
  check('ask 两轮均有依据', q1.ok && q1.value.grounded && q2.ok && q2.value.grounded);
  const conv = memory.getConversation(userA, bookZh.docId, 6);
  check('对话落库 4 条', conv.length === 4, `实际 ${conv.length}`);
  const secondPrompt = seenPrompts[promptsBefore + 1] || '';
  check('第二轮提示词含此前对话', secondPrompt.includes('此前对话') && secondPrompt.includes('核心概念是什么'));

  /* ---------- §7-6/7 流式与兜底（代码存在性） ---------- */
  console.log('\n[§7-6/7] 流式与 provider 兜底（代码存在性检查）');
  const noorSrc = fs.readFileSync(new URL('../server/noorIslamicPdfService.ts', import.meta.url), 'utf8');
  check('SSE 流式端点仍在（text/event-stream）', noorSrc.includes('text/event-stream'));
  const coreSrc = fs.readFileSync(new URL('../server/ai/unifiedAiCore.ts', import.meta.url), 'utf8');
  check('unifiedAiCore 流式路径仍在（generateContentStream/onDelta）', coreSrc.includes('generateContentStream') && coreSrc.includes('onDelta'));
  check('provider 冷却兜底导出仍在', coreSrc.includes('isGeminiModelInCooldown') && coreSrc.includes('recordGeminiModelFailure'));

  /* ---------- §7-8 笔记保存 + 隔离 ---------- */
  console.log('\n[§7-8] 阅读知识保存与隔离');
  const saved = memory.saveKnowledge(userA, {
    sourceType: 'ai_explanation',
    title: '证据优先讲解',
    body: 'STUB 讲解正文',
    docId: bookZh.docId,
    quote: '核心概念是证据优先',
  });
  check('saveKnowledge 落库', saved.ok && saved.value.source_type === 'ai_explanation');
  const confirmed = saved.ok ? memory.confirmKnowledge(userA, saved.value.id) : saved;
  check('confirm 转 user_confirmed', confirmed.ok && confirmed.value.source_type === 'user_confirmed');
  const listB = memory.listKnowledge(userB, {});
  check('B 看不到 A 的阅读知识', listB.total === 0);
  const delB = saved.ok ? memory.deleteKnowledge(userB, saved.value.id) : saved;
  check('B 删不掉 A 的阅读知识（404）', !delB.ok && delB.status === 404);
  const cross = await memory.searchAcrossBooks(userA, '证据优先');
  check('跨书检索命中两本书', cross.ok && cross.value.byBook.length >= 2, cross.ok ? `实际 ${cross.value.byBook.length}` : cross.error);

  /* ---------- §7-9 位置同步 ---------- */
  console.log('\n[§7-9] 阅读位置与上下文同步');
  const ctxRes = buildReadingContext(db, userA, bookZh.docId, { selection: '核心概念是证据优先' });
  check('上下文读到 lib_progress 42%', ctxRes.ok && ctxRes.value.position.percent === 42);
  check('上下文带旧笔记', ctxRes.ok && ctxRes.value.recentNotes.some((n) => n.note === '旧笔记'));
  check('上下文选中已核验+周边段落', ctxRes.ok && ctxRes.value.selectionVerified && ctxRes.value.surrounding.length > 0);

  /* ---------- §7-10 TTS 逐句切分 ---------- */
  console.log('\n[§7-10] TTS 逐句切分与发音链路');
  const zhSentences = splitSentences('知识的起源在于观察。论点必须能核查！否则只是猜测？');
  check('中文逐句切分 3 句', zhSentences.length === 3, zhSentences.join('|'));
  const arSentences = splitSentences('العلم نور. الكتاب خير جليس؟');
  check('阿拉伯语逐句切分 2 句', arSentences.length === 2, arSentences.join('|'));
  check('选词判定：单词为词级', isWordSelection('العلم') && isWordSelection('证据') && !isWordSelection('核心概念是证据优先'));
  const speechSrc = fs.readFileSync(new URL('../src/utils/expressiveSpeech.ts', import.meta.url), 'utf8');
  check('speakExpressively 仍导出（谷歌声音链路未动）', speechSrc.includes('export async function speakExpressively'));

  /* ---------- §7-11 权限（HTTP 层） + 开关 ---------- */
  console.log('\n[§7-11] 权限与开关');
  delete process.env.ONE_READING_ENGINE;
  check('ONE_READING_ENGINE 默认开（Boss 批准上线，env=0 可回滚）', isOneAiSwitchOn('ONE_READING_ENGINE') === true);

  const app = express();
  app.use(express.json());
  registerReadingEngineRoutes(app, {
    getSessionUser: (req) => {
      const id = req.header('x-test-user');
      return id ? { id } : null;
    },
    core,
    memory,
  });
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 开关关（env=0 强关回滚）→ 业务接口 404 disabled；status 可查
    process.env.ONE_READING_ENGINE = '0';
    const st = await (await fetch(`${base}/api/reading-engine/status`)).json() as { enabled?: boolean };
    check('status 返回 enabled=false（env=0 强关）', st.enabled === false);
    const offRes = await fetch(`${base}/api/reading-engine/documents/${bookZh.docId}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': userA },
      body: JSON.stringify({ selection: '证据优先' }),
    });
    check('开关关时 explain 404', offRes.status === 404);

    // 临时开开关测权限（env 覆盖）
    process.env.ONE_READING_ENGINE = '1';
    const noUser = await fetch(`${base}/api/reading-engine/documents/${bookZh.docId}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selection: '证据优先' }),
    });
    check('未登录 401', noUser.status === 401);
    const otherUser = await fetch(`${base}/api/reading-engine/documents/${bookZh.docId}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': userB },
      body: JSON.stringify({ selection: '证据优先' }),
    });
    check('他人私密书 404（不泄露存在性）', otherUser.status === 404);
    const ownerOk = await fetch(`${base}/api/reading-engine/documents/${bookZh.docId}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': userA },
      body: JSON.stringify({ selection: '核心概念是证据优先', mode: 'simple' }),
    });
    check('本人讲解 200', ownerOk.status === 200, `实际 ${ownerOk.status}`);
    const sharedOk = await fetch(`${base}/api/reading-engine/documents/${bookShared.docId}/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': userB },
      body: JSON.stringify({ selection: '证据优先与问题优先可以并行' }),
    });
    check('shared 书他人可读 200', sharedOk.status === 200, `实际 ${sharedOk.status}`);
  } finally {
    delete process.env.ONE_READING_ENGINE;
    server.close();
  }

  /* ---------- §7-12 用户数据完好 ---------- */
  console.log('\n[§7-12] 既有用户数据完好');
  const countAfter = (db.prepare('SELECT COUNT(*) AS c FROM lib_annotations').get() as { c: number }).c;
  check('既有批注行数不变', countAfter === countBefore, `${countBefore} -> ${countAfter}`);
  const prog = db.prepare('SELECT percent FROM lib_progress WHERE user_id = ? AND doc_id = ?').get(userA, bookZh.docId) as { percent: number };
  check('既有进度不变（42）', prog.percent === 42);

  /* ---------- §3F/§3G 附加功能 ---------- */
  console.log('\n[§3F/G] 生词/学习题/缺口/下一步');
  const vocab = await core.extractVocab(userA, bookZh.docId, { selection: '核心概念是证据优先。论点必须能回到原文核查。' });
  check('生词提取过滤不在原文者', vocab.ok && vocab.value.items.length === 1 && vocab.value.items[0].word === '证据优先');
  const lq = await core.learnQuestions(userA, bookZh.docId, { chapterId: bookZh.chapterIds[0] });
  check('学习题来源校验丢弃坏题', lq.ok && lq.value.questions.length === 1 && lq.value.citations.length === 1);
  const gaps = core.gapAnalysis(userA, bookZh.docId);
  check('缺口分析无数据如实说', gaps.ok && gaps.value.notice.includes('还没有'));
  const sumArgs = await core.summarize(userA, bookZh.docId, { scope: 'arguments' });
  check('摘要 arguments 型可用', sumArgs.ok && sumArgs.value.answer.includes('核心概念'));
  const sumPage = await core.summarize(userA, bookZh.docId, { scope: 'page', page: 1 });
  check('摘要 page 型可用', sumPage.ok && sumPage.value.grounded);

  await closeLibraryDb();
  console.log(`\n结果：${passed} 通过，${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('测试异常：', err);
  process.exit(1);
});
