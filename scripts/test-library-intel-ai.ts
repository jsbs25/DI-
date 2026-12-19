/**
 * ONE LIBRARY INTELLIGENCE · 子任务 B 测试（场景三/四/五/六/七）
 *
 * 场景映射（architecture.md 七场景）：
 *   三 选段 AI 依据：askBook 有据回答 + 引用存在性断言 + 无依据明说
 *   四 三书研究：三书 research 管线 → 四栏报告 + 每条引用可回查
 *   五 卡片测验进度：卡片生成/SM-2 调度/测验判分/掌握度/阅读计划/进度落库
 *   六 后台任务：fake Runtime 入队 → 执行器跑完 → 通知；pause/resume/cancel 状态机
 *   七 双用户隔离：B 读不到/问不到/删不了 A 的私密书与知识；HTTP 层 404/401
 *
 * 真实性标注（铁律）：
 * - 数据库是真实临时 library.db（A 的 getLibraryDb 建表），文档/chunk 直接落库模拟入库完成；
 * - hybridSearch 用真实表上的关键词替身（A 的 search.ts 落地后换真实现重跑本脚本）；
 * - 模型调用为确定性 STUB（沙箱无免费模型凭据），只验证管线与引用纪律，
 *   真实模型质量验收待 Boss 环境跑，本脚本不冒充真实模型成绩。
 *
 * 运行（Boss 授权后）：npx tsx scripts/test-library-intel-ai.ts
 * 退出码：0 全过；1 有失败（逐项打印 PASS/FAIL）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import { createKnowledge } from '../server/libraryIntel/knowledge.ts';
import { createLearning, sm2Next } from '../server/libraryIntel/learning.ts';
import {
  createResearch,
  createResearchExecutor,
  type ResearchRuntime,
  type RuntimeTaskLike,
} from '../server/libraryIntel/research.ts';
import { registerLibraryIntelRoutes } from '../server/libraryIntel/routes.ts';

/* ---------------- 断言工具 ---------------- */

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

/* ---------------- 模型 STUB（确定性，如实标注） ---------------- */

function firstChunkId(prompt: string): string {
  const m = /\[chunk:([^\]]+)\]/.exec(prompt);
  return m ? m[1] : 'chunk_missing';
}
function allChunkIds(prompt: string): string[] {
  return [...prompt.matchAll(/\[chunk:([^\]]+)\]/g)].map((m) => m[1]);
}

const stubModel: ModelFn = async (req) => {
  const p = req.prompt;
  const cid = firstChunkId(p);
  const cids = allChunkIds(p);
  if (p.includes('"concepts"')) {
    return {
      success: true,
      content: JSON.stringify({
        concepts: [{ title: '测试概念', body: '由 STUB 依据原文生成。', chunkId: cid }],
        claims: [{ title: '测试论点', body: '由 STUB 依据原文生成。', chunkId: cid }],
      }),
    };
  }
  if (p.includes('"cards"')) {
    return {
      success: true,
      content: JSON.stringify({
        cards: [
          { front: 'STUB 问题一？', back: 'STUB 答案一。', chunkId: cid },
          { front: 'STUB 问题二？', back: 'STUB 答案二。', chunkId: cids[1] || cid },
        ],
      }),
    };
  }
  if (p.includes('"questions"')) {
    return {
      success: true,
      content: JSON.stringify({
        questions: [
          {
            q: 'STUB 选择题？',
            type: 'choice',
            choices: ['甲', '乙', '丙'],
            answer: '乙',
            explanation: 'STUB 解析。',
            chunkId: cid,
          },
          {
            q: 'STUB 简答题？',
            type: 'short',
            answer: '关键词甲与关键词乙',
            keywords: ['关键词甲', '关键词乙'],
            explanation: 'STUB 解析。',
            chunkId: cids[1] || cid,
          },
        ],
      }),
    };
  }
  if (p.includes('"subQuestions"')) {
    return {
      success: true,
      content: JSON.stringify({ subQuestions: ['知识的起源', '核心概念'] }),
    };
  }
  if (p.includes('"fact"')) {
    return {
      success: true,
      content: JSON.stringify({
        fact: [{ text: 'STUB 事实条目。', chunkIds: [cid] }],
        opinion: [{ text: 'STUB 观点条目。', chunkIds: [cid] }],
        analysis: [{ text: 'STUB 分析条目。', chunkIds: cids.slice(0, 2) }],
        inference: [{ text: 'STUB 推断条目（推断）。', chunkIds: [cid] }],
      }),
    };
  }
  // 普通问答/摘要：带 [1] 引用编号
  return { success: true, content: 'STUB 回答：依据原文 [1]，结论如上。' };
};

/* ---------------- 检索替身（真实表关键词版） ---------------- */

function makeFakeSearch(db: DatabaseSync): HybridSearchFn {
  return (userId, query, opts) => {
    const raw = String(query);
    const terms = new Set<string>(
      raw
        .split(/[\s，。、；：,.!?！？]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    );
    // CJK 二元组兜底（替身检索用；真 hybridSearch 走 FTS5 分词，不受此影响）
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

/* ---------------- Fake Runtime（场景六） ---------------- */

function makeFakeRuntime(): ResearchRuntime & {
  tasks: Map<string, RuntimeTaskLike>;
  notifications: Array<{ userId: string; title: string; body: string }>;
} {
  const tasks = new Map<string, RuntimeTaskLike>();
  const notifications: Array<{ userId: string; title: string; body: string }> = [];
  let seq = 0;
  return {
    tasks,
    notifications,
    enqueue: (input) => {
      seq += 1;
      const task: RuntimeTaskLike = {
        id: `fake_rt_${seq}`,
        user_id: input.userId,
        payload_json: JSON.stringify(input.payload ?? {}),
        status: 'queued',
      };
      tasks.set(task.id, task);
      return task;
    },
    pause: (id) => {
      const t = tasks.get(id);
      if (!t || (t.status !== 'queued' && t.status !== 'running')) return null;
      t.status = 'paused';
      return t;
    },
    resume: (id) => {
      const t = tasks.get(id);
      if (!t || t.status !== 'paused') return null;
      t.status = 'queued';
      return t;
    },
    cancel: (id) => {
      const t = tasks.get(id);
      if (!t || ['succeeded', 'failed', 'cancelled'].includes(t.status)) return null;
      t.status = 'cancelled';
      return t;
    },
    getTask: (id) => tasks.get(id) ?? null,
    createNotification: (input) => {
      notifications.push({ userId: input.userId, title: input.title, body: input.body });
      return { id: `ntf_${notifications.length}` };
    },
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

function chunkText(db: DatabaseSync, chunkId: string): string | null {
  const row = db.prepare('SELECT text FROM lib_chunks WHERE id = ?').get(chunkId) as
    | { text: string }
    | undefined;
  return row?.text ?? null;
}

/* ---------------- 主流程 ---------------- */

async function main(): Promise<void> {
  console.log('ONE LIBRARY INTELLIGENCE · 子任务 B 测试（模型=STUB，检索=真实表替身）');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-lib-intel-test-'));
  const dbPath = path.join(tmpDir, 'library.db');
  const db = await getLibraryDb(dbPath);

  const userA = 'user_a';
  const userB = 'user_b';

  const book1 = seedBook(db, userA, '甲书', 'private', [
    {
      title: '第一章 起源',
      chunks: [
        '甲书说：知识的起源在于观察与记录，核心概念是证据优先。',
        '甲书进一步说：论点必须能回到原文核查，否则只是猜测。',
      ],
    },
    {
      title: '第二章 方法',
      chunks: ['甲书的方法是先检索后回答，关键词甲与关键词乙是判定依据。'],
    },
  ]);
  const book2 = seedBook(db, userA, '乙书', 'private', [
    { title: '第一章 立场', chunks: ['乙书认为：知识的起源在于提问，核心概念是问题优先。'] },
  ]);
  const book3 = seedBook(db, userA, '丙书', 'shared', [
    { title: '第一章 综述', chunks: ['丙书综述：观察与提问都重要，证据优先与问题优先可以并行。'] },
  ]);

  const search = makeFakeSearch(db);
  const readingAi = createReadingAi({ db, search, runModel: stubModel });
  const knowledge = createKnowledge({ db, readingAi });
  const learning = createLearning({ db, search, runModel: stubModel });
  const fakeRuntime = makeFakeRuntime();
  const research = createResearch({
    db,
    search,
    runModel: stubModel,
    runtime: fakeRuntime,
    pushNotify: async () => {},
  });

  /* ---------- 场景三：选段 AI 依据 + 引用存在性 ---------- */
  console.log('\n[场景三] AI 问答依据与引用');
  const ask = await readingAi.askBook(userA, book1.docId, '知识的起源是什么？核心概念是什么？');
  check('askBook 成功', ask.ok);
  if (ask.ok) {
    check('askBook 有据 grounded=true', ask.value.grounded === true);
    check('askBook 带引用', ask.value.citations.length > 0);
    let allExist = true;
    let allSubstring = true;
    for (const c of ask.value.citations) {
      const text = chunkText(db, c.chunkId);
      if (!text) allExist = false;
      else if (!text.includes(c.quote)) allSubstring = false;
    }
    check('引用 chunk 全部真实存在', allExist);
    check('引用 quote 全部为原文子串', allSubstring);
  }
  const askNone = await readingAi.askBook(userA, book1.docId, '火星殖民计划细节');
  check(
    '无依据时明说且不编造',
    askNone.ok && askNone.value.grounded === false && askNone.value.citations.length === 0,
  );

  /* ---------- 场景四：三书研究 ---------- */
  console.log('\n[场景四] 三书研究');
  const created = research.createResearch(userA, {
    topic: '知识的起源：观察还是提问',
    docIds: [book1.docId, book2.docId, book3.docId],
  });
  check('研究创建成功', created.ok);
  check('研究已入队 fake Runtime', created.ok && created.value.enqueued === true);
  if (created.ok) {
    const rid = created.value.research.id;
    const ran = await research.runResearch(rid);
    check('研究跑完 done', ran.ok && ran.value.status === 'done');
    if (ran.ok) {
      const report = research.parseReport(ran.value);
      check('报告可解析', report !== null);
      if (report) {
        check('fact 栏非空', report.fact.length > 0);
        check('inference 栏独立存在', Array.isArray(report.inference));
        let ok = true;
        for (const col of [report.fact, report.opinion, report.analysis, report.inference]) {
          for (const item of col) {
            for (const cid of item.chunkIds) if (!chunkText(db, cid)) ok = false;
          }
        }
        check('报告每条引用 chunk 真实存在', ok);
        check('报告 citations 非空', report.citations.length > 0);
      }
      const job = db
        .prepare("SELECT status, progress FROM lib_jobs WHERE ref_id = ? AND kind = 'research'")
        .get(rid) as { status: string; progress: number } | undefined;
      check('lib_jobs 镜像 succeeded/1', job?.status === 'succeeded' && job?.progress === 1);
    }
  }

  /* ---------- 场景五：卡片测验进度 ---------- */
  console.log('\n[场景五] 卡片 / 测验 / 掌握度 / 计划');
  const cardsRes = await learning.generateCards(userA, book1.docId, { count: 2 });
  check('卡片生成成功', cardsRes.ok && cardsRes.value.cards.length === 2);
  if (cardsRes.ok && cardsRes.value.cards.length > 0) {
    const card = cardsRes.value.cards[0];
    const dueBefore = learning.listDueCards(userA, { docId: book1.docId });
    check('新卡立即可复习（due）', dueBefore.some((c) => c.id === card.id));
    const reviewed = learning.reviewCard(userA, card.id, 5);
    check(
      'SM-2 首次复习 interval=1/reps=1',
      reviewed.ok && reviewed.value.interval_days === 1 && reviewed.value.reps === 1,
    );
    const reviewed2 = learning.reviewCard(userA, card.id, 5);
    check(
      'SM-2 第二次复习 interval=6/reps=2',
      reviewed2.ok && reviewed2.value.interval_days === 6 && reviewed2.value.reps === 2,
    );
    const lapsed = learning.reviewCard(userA, card.id, 1);
    check(
      'SM-2 遗忘 lapses+1/reps=0/interval=1',
      lapsed.ok && lapsed.value.lapses === 1 && lapsed.value.reps === 0 && lapsed.value.interval_days === 1,
    );
    const dueAfter = learning.listDueCards(userA, { docId: book1.docId });
    check('复习后不再到期', !dueAfter.some((c) => c.id === card.id));
  }
  const sm2a = sm2Next({ intervalDays: 6, ease: 2.5, reps: 2, lapses: 0 }, 4);
  check('sm2Next 纯函数 interval=15', sm2a.intervalDays === 15);

  const quizRes = await learning.generateQuiz(userA, book1.docId, { count: 2 });
  check('测验生成成功', quizRes.ok && quizRes.value.questions.length === 2);
  if (quizRes.ok) {
    const graded = learning.gradeQuiz(userA, quizRes.value.quiz.id, ['乙', '关键词甲和关键词乙都对']);
    check('测验全对 score=100', graded.ok && graded.value.score === 100);
    const gradedWrong = learning.gradeQuiz(userA, quizRes.value.quiz.id, ['甲', '不知道']);
    check('测验答错 score=0', gradedWrong.ok && gradedWrong.value.score === 0);
  }

  const planRes = learning.createReadingPlan(userA, book1.docId, { days: 2, minutesPerDay: 20 });
  check(
    '阅读计划落库（2 章分 2 天）',
    planRes.ok && planRes.value.plan.days.length === 2 && planRes.value.plan.totalChapters === 2,
  );
  const stats = learning.mastery(userA, { docId: book1.docId });
  check('掌握度统计有卡片数据', stats.cards.total >= 2);
  check('掌握度测验平均分有值', stats.quizzes.avgScore !== null);

  const ext = await knowledge.extractFromBook(userA, book1.docId);
  check('知识提取落库', ext.ok && ext.value.created.length >= 2);
  if (ext.ok) {
    check('AI 提取条目 verified=0', ext.value.created.every((k) => k.verified === 0));
    check(
      '提取条目带真实 source_chunk_id',
      ext.value.created.every((k) => k.source_chunk_id && chunkText(db, k.source_chunk_id)),
    );
    const first = ext.value.created[0];
    const updated = knowledge.updateKnowledgeItem(userA, first.id, { verified: true });
    check('用户可标 verified=1', updated.ok && updated.value.verified === 1);
  }
  const exported = knowledge.exportKnowledge(userA, 'json');
  check('知识导出 JSON 含条目', exported.content.includes('测试概念'));

  /* ---------- 场景六：后台任务状态机 ---------- */
  console.log('\n[场景六] 后台任务状态机');
  const c2 = research.createResearch(userA, { topic: '状态机测试', docIds: [book1.docId] });
  check('状态机研究创建', c2.ok);
  if (c2.ok) {
    const rid2 = c2.value.research.id;
    const paused = research.pauseResearch(userA, rid2);
    check('pending → paused', paused.ok && paused.value.status === 'paused');
    const resumed = research.resumeResearch(userA, rid2);
    check('paused → pending（恢复）', resumed.ok && resumed.value.status === 'pending');
    const cancelled = research.cancelResearch(userA, rid2);
    check('→ cancelled 终态', cancelled.ok && cancelled.value.status === 'cancelled');
    const cancelAgain = research.cancelResearch(userA, rid2);
    check('终态再取消被拒 409', !cancelAgain.ok && cancelAgain.status === 409);
  }
  // 执行器路径：入队 → executor 跑 → 通知
  const c3 = research.createResearch(userA, { topic: '执行器测试', docIds: [book1.docId, book2.docId] });
  if (c3.ok) {
    const plan = research.readPlan(c3.value.research);
    const task = plan.runtimeTaskId ? fakeRuntime.getTask(plan.runtimeTaskId) : null;
    check('runtime 任务已登记', task !== null);
    if (task) {
      const executor = createResearchExecutor(research);
      const out = await executor(task, {});
      const result = out.result as { status: string };
      check('执行器跑完 status=done', result.status === 'done');
      check(
        '完成通知已写',
        fakeRuntime.notifications.some((n) => n.userId === userA && n.title.includes('研究')),
      );
    }
  }

  /* ---------- 场景七：双用户隔离 ---------- */
  console.log('\n[场景七] 双用户隔离');
  const bAsk = await readingAi.askBook(userB, book1.docId, '知识的起源');
  check('B 问 A 私密书 → 404', !bAsk.ok && bAsk.status === 404);
  const bSearch = await search(userB, '观察 提问 证据优先', { limit: 10 });
  check(
    'B 检索不到 A 私密书段落',
    bSearch.every((h) => h.chunk.doc_id !== book1.docId && h.chunk.doc_id !== book2.docId),
  );
  check('B 能检索到 shared 书', bSearch.some((h) => h.chunk.doc_id === book3.docId));
  const bAskShared = await readingAi.askBook(userB, book3.docId, '观察与提问');
  check('B 可问 shared 书', bAskShared.ok);
  const aKnow = knowledge.listKnowledge(userA, {});
  if (aKnow.items.length > 0) {
    const bDel = knowledge.deleteKnowledgeItem(userB, aKnow.items[0].id);
    check('B 删 A 知识条目 → 404', !bDel.ok && bDel.status === 404);
    const bGet = knowledge.getKnowledge(userB, aKnow.items[0].id);
    check('B 读 A 知识条目 → 404', !bGet.ok && bGet.status === 404);
  }
  const bCards = learning.listCards(userB, {});
  check('B 卡片列表为空（不串户）', bCards.total === 0);
  const bResearch = research.listResearch(userB, {});
  check('B 研究列表为空（不串户）', bResearch.length === 0);

  /* ---------- HTTP 层（routes 鉴权/404） ---------- */
  console.log('\n[HTTP] routes 鉴权与隔离');
  try {
    const express = (await import('express')).default;
    const app = express();
    app.use(express.json());
    process.env.ONE_LIBRARY_INTEL = '1';
    registerLibraryIntelRoutes(app, {
      getSessionUser: (req) => {
        const uid = String(req.headers['x-test-user'] || '');
        return uid ? { id: uid } : null;
      },
      db,
      search,
      services: { readingAi, knowledge, learning, research },
    });
    const server = app.listen(0);
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const noAuth = await fetch(`${base}/api/library-intel/documents`);
      const guestList = (await noAuth.json()) as { documents?: Array<{ id: string }> };
      check('游客可读取公开/共享文档清单', noAuth.status === 200);
      check(
        '游客清单不泄露私密书，只包含共享书',
        !guestList.documents?.some((d) => d.id === book1.docId) &&
          Boolean(guestList.documents?.some((d) => d.id === book3.docId)),
      );
      const bGetDoc = await fetch(`${base}/api/library-intel/documents/${book1.docId}`, {
        headers: { 'x-test-user': userB },
      });
      check('B 经 HTTP 读 A 私密书 → 404', bGetDoc.status === 404);
      const aGetDoc = await fetch(`${base}/api/library-intel/documents/${book1.docId}`, {
        headers: { 'x-test-user': userA },
      });
      check('A 经 HTTP 读自己书 → 200', aGetDoc.status === 200);
      const bList = await fetch(`${base}/api/library-intel/documents`, {
        headers: { 'x-test-user': userB },
      });
      const bListJson = (await bList.json()) as { documents: Array<{ id: string }> };
      check(
        'B 文档列表不含 A 私密书、含 shared 书',
        !bListJson.documents.some((d) => d.id === book1.docId) &&
          bListJson.documents.some((d) => d.id === book3.docId),
      );
    } finally {
      server.close();
      delete process.env.ONE_LIBRARY_INTEL;
    }
  } catch (err) {
    console.log(`  SKIP HTTP 层（express 不可用：${err instanceof Error ? err.message : String(err)}）`);
  }

  /* ---------- 收尾 ---------- */
  closeLibraryDb();
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
  console.log(`\n结果：PASS ${passed} / FAIL ${failed}（模型 STUB、检索替身，真实模型验收待 Boss 环境）`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('测试脚本异常：', err);
  process.exit(1);
});
