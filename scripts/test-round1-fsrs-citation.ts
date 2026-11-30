/**
 * Round 1B 测试：FSRS 复习队列 + 书内问答引用溯源
 * 覆盖：
 *  - FSRS 纯函数：四档预览顺序、间隔增长、again 重置、quality 映射、SM-2→FSRS 迁移保 due
 *  - 生词集成（真实临时 language.db）：saveWord 落 FSRS、reviewCard 走 FSRS 并同步旧列、
 *    旧 SM-2 卡首次复习自动迁移、getDueCards 带预览、双用户隔离
 *  - 错题队列：logError 后进今日队列、reviewErrorItem 排期、成熟后自动标已解决
 *  - 引用守卫纯函数：verbatim 通过/编造引文剔除/覆盖率 pass·partial·fail·refusal/阿拉伯语去变音匹配
 *  - 守卫生成（STUB 模型）：无引用→重试→通过；始终无引用→诚实拒答；编造引文句剔除
 *  - askBook 集成（真实临时 library.db + 检索替身）：无引用回答被拒答、带引用回答带覆盖率
 *
 * 运行：npx tsx scripts/test-round1-fsrs-citation.ts（付费调用 0，模型全 STUB）
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelFn, HybridSearchFn } from '../server/libraryIntel/readingAi.ts';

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
function section(title: string): void {
  console.log(`\n[${title}]`);
}

async function main(): Promise<void> {
  console.log('Round 1B · FSRS + 引用溯源测试（真实临时 DB，模型 STUB，付费 0）');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-round1b-'));
  process.env.EARTH_ONE_LANGUAGE_DB_FILE = path.join(tmpDir, 'language.db');
  process.env.ONE_LANGUAGE_INTEL = '1';
  process.env.ONE_FSRS_SCHEDULER = '1';
  process.env.ONE_CITATION_GUARD = '1';

  const fsrsMod = await import('../server/languageIntel/fsrs.ts');
  const vocabMod = await import('../server/languageIntel/vocabulary.ts');
  const queueMod = await import('../server/languageIntel/reviewQueue.ts');
  const profileMod = await import('../server/languageIntel/profile.ts');
  const langDbMod = await import('../server/languageIntel/db.ts');
  const guardMod = await import('../server/libraryIntel/citationGuard.ts');
  const readingAiMod = await import('../server/libraryIntel/readingAi.ts');
  const libDbMod = await import('../server/libraryIntel/db.ts');

  /* ---------------- FSRS 纯函数 ---------------- */
  section('FSRS 纯函数');
  const t0 = new Date('2026-11-30T08:00:00.000Z');
  const fresh = fsrsMod.newFsrsState(t0);
  check('新卡立即到期', fresh.dueAt === t0.toISOString() && fresh.state === 0);
  const preview = fsrsMod.previewFsrs(fresh, t0);
  const dueMs = (g: keyof typeof preview) => Date.parse(preview[g].dueAt);
  check(
    '四档预览到期顺序 again<hard<good<easy',
    dueMs('again') < dueMs('hard') && dueMs('hard') <= dueMs('good') && dueMs('good') < dueMs('easy'),
    JSON.stringify(preview),
  );
  check('预览带中文标签', preview.easy.label.includes('天') && preview.again.label.includes('分钟'));
  check(
    'quality 映射 0-2 again / 3 hard / 4 good / 5 easy',
    fsrsMod.gradeFromQuality(0) === 'again' &&
      fsrsMod.gradeFromQuality(2) === 'again' &&
      fsrsMod.gradeFromQuality(3) === 'hard' &&
      fsrsMod.gradeFromQuality(4) === 'good' &&
      fsrsMod.gradeFromQuality(5) === 'easy',
  );

  let st = fresh;
  let r = fsrsMod.scheduleFsrs(st, 4, t0);
  st = r.state;
  check('首次 good 进入学习步（间隔 0 天、10 分钟后）', r.intervalDays === 0 && Date.parse(r.dueAt) - t0.getTime() === 10 * 60000);
  const t1 = new Date(t0.getTime() + 10 * 60000);
  r = fsrsMod.scheduleFsrs(st, 4, t1);
  st = r.state;
  check('毕业后间隔 >= 1 天', r.intervalDays >= 1, `interval=${r.intervalDays}`);
  const firstInterval = r.intervalDays;
  const t2 = new Date(Date.parse(r.dueAt));
  r = fsrsMod.scheduleFsrs(st, 4, t2);
  st = r.state;
  check('连续 good 间隔增长', r.intervalDays > firstInterval, `${firstInterval} -> ${r.intervalDays}`);
  const t3 = new Date(Date.parse(r.dueAt));
  r = fsrsMod.scheduleFsrs(st, 1, t3);
  check('again 后 lapses+1 且回到短间隔', r.state.lapses === 1 && r.intervalDays === 0 && r.correct === false);

  const migrated = fsrsMod.fsrsFromSm2(
    {
      repetitions: 3,
      intervalDays: 12,
      easeFactor: 2.5,
      dueAt: '2026-12-05T00:00:00.000Z',
      lastReviewedAt: '2026-11-23T00:00:00.000Z',
      wrongCount: 1,
    },
    t0,
  );
  check(
    'SM-2→FSRS 迁移保留 due_at 与计数',
    migrated.dueAt === '2026-12-05T00:00:00.000Z' && migrated.reps === 3 && migrated.lapses === 1 && migrated.state === 2,
  );
  check('迁移 stability 取旧间隔', migrated.stability === 12);
  const roundtrip = fsrsMod.parseFsrsState(fsrsMod.serializeFsrsState(migrated));
  check('序列化往返一致', JSON.stringify(roundtrip) === JSON.stringify(migrated));
  check('非法 fsrs_json 解析为 null', fsrsMod.parseFsrsState('not-json') === null && fsrsMod.parseFsrsState('') === null);
  const newFromSm2 = fsrsMod.fsrsFromSm2(
    { repetitions: 0, intervalDays: 0, easeFactor: 2.5, dueAt: t0.toISOString(), lastReviewedAt: null },
    t0,
  );
  check('未复习旧卡迁移为新卡', newFromSm2.state === 0 && newFromSm2.reps === 0);

  /* ---------------- 生词集成 ---------------- */
  section('生词 FSRS 集成（真实临时 DB）');
  const userA = 'user_a';
  const userB = 'user_b';
  const saved = await vocabMod.saveWord(userA, 'ar', 'كتاب', { definition: '书（测试释义）' });
  assert(saved.ok);
  check('saveWord 新卡 scheduler=fsrs 且有 FSRS 状态', saved.card.scheduler === 'fsrs' && saved.card.fsrs !== null);
  check('saveWord 返回四档预览', saved.card.preview !== null && typeof saved.card.preview.easy.label === 'string');
  const cardId = saved.card.id;

  const reviewed = await vocabMod.reviewCard(userA, cardId, 4);
  assert(reviewed.ok);
  check('reviewCard 后 due_at 前移', Date.parse(reviewed.card.dueAt) > Date.now() - 60000);
  check('reviewCard 后 scheduler=fsrs', reviewed.card.scheduler === 'fsrs');
  const db = langDbMod.getLanguageDb();
  const rowAfter = db.prepare('SELECT * FROM lang_vocab_card WHERE id = ?').get(cardId) as Record<string, unknown>;
  check('fsrs_json 已落库', typeof rowAfter.fsrs_json === 'string' && String(rowAfter.fsrs_json).length > 10);
  check('旧列同步（repetitions 与 FSRS reps 一致）', Number(rowAfter.repetitions) === reviewed.card.repetitions);
  check('correct_count +1', reviewed.card.correctCount === 1 && reviewed.card.wrongCount === 0);

  const reviewedWrong = await vocabMod.reviewCard(userA, cardId, 1);
  assert(reviewedWrong.ok);
  check('答错后 wrong_count +1', reviewedWrong.card.wrongCount === 1);

  // 旧 SM-2 卡（手工插行，scheduler=sm2、fsrs_json 空）首次复习自动迁移
  const legacyId = 'voc_legacy_test';
  const legacyNow = new Date().toISOString();
  db.prepare(
    `INSERT INTO lang_vocab_card
     (id, user_id, target_lang, word, pos, definition, pronunciation, examples_json, synonyms_json, antonyms_json, root, forms_json, collocations_json,
      repetitions, interval_days, ease_factor, due_at, mastery_state, correct_count, wrong_count, last_reviewed_at, created_at)
     VALUES (?, ?, 'ar', 'قديم', '', '旧的（测试）', '', '[]', '[]', '[]', '', '[]', '[]', 3, 12, 2.5, ?, 'learning', 3, 1, ?, ?)`,
  ).run(legacyId, userA, legacyNow, legacyNow, legacyNow);
  const legacyReviewed = await vocabMod.reviewCard(userA, legacyId, 4);
  assert(legacyReviewed.ok);
  check('旧 SM-2 卡首次复习自动迁移 FSRS', legacyReviewed.card.scheduler === 'fsrs' && legacyReviewed.card.fsrs !== null);
  check('迁移卡 reps 沿用旧计数并 +1', legacyReviewed.card.repetitions >= 4, `reps=${legacyReviewed.card.repetitions}`);

  const dueCards = vocabMod.getDueCards(userB, 'ar', 10);
  check('双用户隔离：B 查不到 A 的到期卡', dueCards.length === 0);

  /* ---------------- 错题队列 ---------------- */
  section('错题 FSRS 队列');
  const errRow = profileMod.logError({
    userId: userA,
    targetLang: 'ar',
    skill: 'writing',
    original: 'انا يذهب الى المدرسة',
    corrected: 'أنا أذهب إلى المدرسة',
    explanation: '动词人称要与主语一致（测试）',
    category: 'verb_conjugation',
  });
  const queue1 = queueMod.getTodayReviewQueue(userA, 'ar', 50);
  check('今日队列含新错题', queue1.errors.some((e) => e.id === errRow.id), JSON.stringify(queue1.counts));
  check('队列 scheduler=fsrs', queue1.scheduler === 'fsrs');
  const counts = queueMod.todayReviewCounts(userA, 'ar');
  check('计数与队列一致', counts.errorDue >= 1 && counts.total === counts.vocabDue + counts.errorDue);

  const errReviewed = await queueMod.reviewErrorItem(userA, errRow.id, 4);
  assert(errReviewed.ok);
  check('错题复习后排期到未来', Date.parse(errReviewed.item.dueAt) > Date.now() - 60000);
  check('错题复习后 fsrs 状态落库', errReviewed.item.fsrs !== null);
  const queue2 = queueMod.getTodayReviewQueue(userA, 'ar', 50);
  check('已排期错题离开今日队列', !queue2.errors.some((e) => e.id === errRow.id));

  // 成熟错题：手工写入高 stability 状态，再评 easy → 间隔 >=21 天自动已解决
  const mature = fsrsMod.scheduleFsrs(fsrsMod.newFsrsState(new Date()), 5, new Date()).state;
  db.prepare('UPDATE lang_error_log SET fsrs_json = ?, due_at = ? WHERE id = ?').run(
    fsrsMod.serializeFsrsState({ ...mature, stability: 60, scheduledDays: 60, state: 2, reps: 6 }),
    new Date().toISOString(),
    errRow.id,
  );
  const errMastered = await queueMod.reviewErrorItem(userA, errRow.id, 5);
  assert(errMastered.ok);
  check('成熟错题复习后自动标已解决', errMastered.item.resolved === true, `dueAt=${errMastered.item.dueAt}`);

  const errOther = await queueMod.reviewErrorItem(userB, errRow.id, 4);
  check('错题复习双用户隔离', errOther.ok === false);

  /* ---------------- 引用守卫纯函数 ---------------- */
  section('引用守卫纯函数');
  const mkHit = (text: string, idx: number) => ({
    chunk: {
      id: `chunk_${idx}`,
      doc_id: 'doc_1',
      chapter_id: 'chap_1',
      idx,
      text,
      page: idx + 1,
      char_start: 0,
      char_end: text.length,
      ocr_confidence: null,
    },
    score: 1,
    citation: {
      docId: 'doc_1',
      docTitle: '测试书',
      chapterId: 'chap_1',
      chapterTitle: '第一章',
      page: idx + 1,
      chunkId: `chunk_${idx}`,
      quote: text.slice(0, 240),
    },
  });
  const hits = [
    mkHit('知识的起源在于观察与记录，核心概念是证据优先。论点必须能回到原文核查。', 0),
    mkHit('方法是先检索后回答，判定依据来自原文段落。', 1),
  ] as never[];

  const good = guardMod.verifyCitedAnswer(
    '书中说「知识的起源在于观察与记录」[1]。方法是先检索后回答[2]。',
    hits,
  );
  check('逐字引文 + 逐句引用 → pass', good.verdict === 'pass' && good.coverage === 1, JSON.stringify(good));
  check('引文核验计数 = 1', good.verifiedQuotes === 1);

  const fabricated = guardMod.verifyCitedAnswer(
    '书中说「知识源于天启与直觉」[1]。方法是先检索后回答[2]。',
    hits,
  );
  check('编造引文句被剔除', fabricated.droppedQuotes === 1 && fabricated.droppedSentences === 1);
  check('剔除后保留好句', fabricated.cleanedAnswer.includes('先检索后回答') && !fabricated.cleanedAnswer.includes('天启'));

  const uncited = guardMod.verifyCitedAnswer('这本书主要讲知识的起源和研究方法，内容非常丰富。', hits);
  check('无引用事实句 → fail', uncited.verdict === 'fail' && uncited.coverage === 0);

  const partial = guardMod.verifyCitedAnswer(
    '方法是先检索后回答[2]。作者还谈到了很多别的方面。这本书值得反复阅读和思考。',
    hits,
  );
  check('部分引用 → partial', partial.verdict === 'partial' && partial.coverage > 0 && partial.coverage < 0.6, `coverage=${partial.coverage}`);

  const refusal = guardMod.verifyCitedAnswer('书里没有找到依据，我没法回答这个问题。', hits);
  check('诚实拒答 → refusal', refusal.verdict === 'refusal');

  const arHits = [mkHit('العِلْمُ نُورٌ يُضِيءُ الطَّرِيقَ إِلَى الْحَقِيقَةِ', 0)] as never[];
  const arQuote = guardMod.verifyCitedAnswer('原文说「العلم نور يضيء الطريق」[1]。', arHits);
  check('阿拉伯语引文去变音符号后可核验', arQuote.verifiedQuotes === 1 && arQuote.verdict === 'pass', JSON.stringify(arQuote));

  /* ---------------- 守卫生成（STUB 模型） ---------------- */
  section('守卫生成（STUB 模型）');
  const stubRetry: ModelFn = async (req) => {
    if (req.prompt.includes('上一版回答没有通过引用校验')) {
      return { success: true, content: '书中说「知识的起源在于观察与记录」[1]。' };
    }
    return { success: true, content: '这本书讲的是知识的起源，内容很深刻。' };
  };
  const retried = await readingAiMod.generateGuardedAnswer(stubRetry, hits as never, '问题：起源？', 'sys');
  assert(retried.ok);
  check('无引用首答触发重试并通过', retried.value.grounded === true && retried.value.citationCoverage === 1);
  check('重试通过后 citations 非空', retried.value.citations.length === 1);

  const stubNever: ModelFn = async () => ({
    success: true,
    content: '这本书讲的是知识的起源，内容很深刻。',
  });
  const refused = await readingAiMod.generateGuardedAnswer(stubNever, hits as never, '问题：起源？', 'sys');
  assert(refused.ok);
  check('始终无引用 → 诚实拒答', refused.value.grounded === false && refused.value.answer === guardMod.CITATION_REFUSAL_ANSWER);
  check('拒答不带引用', refused.value.citations.length === 0);

  const stubFabricated: ModelFn = async () => ({
    success: true,
    content: '书中说「知识源于天启与直觉」[1]。方法是先检索后回答[2]。',
  });
  const cleaned = await readingAiMod.generateGuardedAnswer(stubFabricated, hits as never, '问题：方法？', 'sys');
  assert(cleaned.ok);
  check('编造引文句在生成层被剔除', !cleaned.value.answer.includes('天启') && cleaned.value.droppedQuotes === 1);

  /* ---------------- askBook 集成 ---------------- */
  section('askBook 集成（真实临时 library.db）');
  const libDb = await libDbMod.getLibraryDb(path.join(tmpDir, 'library.db'));
  const docId = libDbMod.newLibId('doc');
  const chapId = libDbMod.newLibId('chap');
  const chunkId = libDbMod.newLibId('chunk');
  const now = libDbMod.nowIso();
  libDb
    .prepare(
      `INSERT INTO lib_documents (id, owner_id, title, author, format, source, visibility, file_ref, sha256, status, error, created_at, updated_at)
       VALUES (?, ?, '测试书', '测试作者', 'txt', 'test', 'private', 'test/x.txt', 'sha-x', 'ready', NULL, ?, ?)`,
    )
    .run(docId, userA, now, now);
  libDb
    .prepare('INSERT INTO lib_chapters (id, doc_id, idx, title, page_start, page_end, char_start, char_end) VALUES (?, ?, 0, ?, 1, 9, 0, 0)')
    .run(chapId, docId, '第一章');
  libDb
    .prepare(
      'INSERT INTO lib_chunks (id, doc_id, chapter_id, idx, text, page, char_start, char_end, ocr_confidence) VALUES (?, ?, ?, 0, ?, 1, 0, 40, NULL)',
    )
    .run(chunkId, docId, chapId, '知识的起源在于观察与记录，核心概念是证据优先。');
  const fakeSearch: HybridSearchFn = () => [
    {
      chunk: {
        id: chunkId,
        doc_id: docId,
        chapter_id: chapId,
        idx: 0,
        text: '知识的起源在于观察与记录，核心概念是证据优先。',
        page: 1,
        char_start: 0,
        char_end: 40,
        ocr_confidence: null,
      },
      score: 1,
      citation: {
        docId,
        docTitle: '测试书',
        chapterId: chapId,
        chapterTitle: '第一章',
        page: 1,
        chunkId,
        quote: '知识的起源在于观察与记录，核心概念是证据优先。',
      },
    },
  ];
  const stubCited: ModelFn = async () => ({
    success: true,
    content: '书中说「知识的起源在于观察与记录」[1]。',
  });
  const aiCited = readingAiMod.createReadingAi({ db: libDb, search: fakeSearch, runModel: stubCited });
  const askOk = await aiCited.askBook(userA, docId, '知识的起源是什么？');
  assert(askOk.ok);
  check('askBook 带引用回答 grounded 且带覆盖率', askOk.value.grounded === true && askOk.value.citationCoverage === 1);
  check('askBook 引文核验计数透出', askOk.value.verifiedQuotes === 1);
  check('askBook 引用可溯源（chunkId 对得上）', askOk.value.citations[0]?.chunkId === chunkId);

  const aiUncited = readingAiMod.createReadingAi({ db: libDb, search: fakeSearch, runModel: stubNever });
  const askRefused = await aiUncited.askBook(userA, docId, '知识的起源是什么？');
  assert(askRefused.ok);
  check('askBook 无引用回答被拒答', askRefused.value.grounded === false && askRefused.value.citations.length === 0);

  console.log(`\nRound 1B 测试完成：PASS ${passed} / FAIL ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('测试异常：', err);
  process.exit(1);
});
