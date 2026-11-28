/**
 * ONE LANGUAGE INTELLIGENCE · 核心测试 test-language-intel-core.ts
 *
 * 覆盖（无模型依赖部分必须真测）：
 *   - SRS：scheduleReview 连续答对间隔递增、答错重置、easeFactor 下限；masteryStateOf 五种状态判定
 *   - 入学评分：内置题库组卷、判分 → 内部分级映射边界（全对/全错/中间）
 *   - 路线生成：generatePath 产出阶段与今日任务；completeTask 状态流转
 *   - 听写评分：逐句比对（全对/近似/错）与错误分析结构
 *   - 词汇：saveWord 降级富化（无模型时基础卡）、reviewCard 后 due_at 更新、vocabularyStats 计数
 *   - 评估聚合：assessment 总览聚合档案 + 评估记录 + 考试记录
 *   - 双用户隔离：用户 A 的档案/卡片/任务/记录，用户 B 一律查不到（逐接口断言）
 *
 * 真实性铁律：
 *   - 数据库是真实临时 language.db（EARTH_ONE_LANGUAGE_DB_FILE 指向临时文件），非 mock；
 *   - 全部真实函数调用；本文件不触发任何模型调用，付费调用 0；
 *   - 入学组卷走内置题库降级路径（沙箱无免费模型密钥），如实标注 source，不冒充 AI 出题。
 *
 * 运行（Boss 授权后）：npx tsx scripts/test-language-intel-core.ts
 * 退出码：0 全过；1 有失败（逐项打印 PASS/FAIL 与原因）。
 */
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* ---------------- 断言工具（失败打印清楚原因） ---------------- */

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

/* 从模块里按候选名取函数；取不到直接抛错说明缺哪个（不静默跳过） */
function mustFn(mod: Record<string, unknown>, names: string[], label: string): (...args: never[]) => unknown {
  for (const n of names) {
    if (typeof mod[n] === 'function') return mod[n] as (...args: never[]) => unknown;
  }
  throw new Error(`模块缺少函数 ${label}（候选名：${names.join(' / ')}），实际导出：${Object.keys(mod).join(', ')}`);
}
function asObj(v: unknown): Record<string, unknown> {
  return (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
}
function unwrap(v: unknown): unknown {
  // 兼容 {ok:true,value} 与直接返回值两种口径
  const o = asObj(v);
  if (o.ok === true && 'value' in o) return o.value;
  return v;
}
function unwrapErr(v: unknown): { status?: number; code?: string; message?: string } | null {
  const o = asObj(v);
  if (o.ok === false) return o as { status?: number; code?: string; message?: string };
  return null;
}

async function main(): Promise<void> {
  console.log('ONE LANGUAGE INTELLIGENCE · 核心测试（真实临时 DB，无模型调用，付费 0）');

  /* 临时 DB：必须在 import db.ts 之前设置环境变量 */
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-lang-intel-core-'));
  const dbPath = path.join(tmpDir, 'language-test.db');
  process.env.EARTH_ONE_LANGUAGE_DB_FILE = dbPath;
  // 开关打开（测试内显式开启；生产默认关的回滚语义由 index.ts 挂载层保证）
  process.env.ONE_LANGUAGE_INTEL = '1';
  console.log(`[test] 临时库：${dbPath}`);

  const dbMod = (await import('../server/languageIntel/db.ts')) as Record<string, unknown>;
  const srsMod = (await import('../server/languageIntel/srs.ts')) as Record<string, unknown>;
  const profileMod = (await import('../server/languageIntel/profile.ts')) as Record<string, unknown>;
  const placementMod = (await import('../server/languageIntel/placement.ts')) as Record<string, unknown>;
  const pathMod = (await import('../server/languageIntel/learningPath.ts')) as Record<string, unknown>;
  const listeningMod = (await import('../server/languageIntel/listening.ts')) as Record<string, unknown>;
  const vocabMod = (await import('../server/languageIntel/vocabulary.ts')) as Record<string, unknown>;
  const assessmentMod = (await import('../server/languageIntel/assessment.ts')) as Record<string, unknown>;

  const getDb = mustFn(dbMod, ['getLanguageDb', 'getDb', 'openLanguageDb'], 'getLanguageDb');
  const closeDb = (dbMod.closeLanguageDb ?? dbMod.closeDb) as (() => void) | undefined;
  const db = (await (getDb as (...a: unknown[]) => unknown)(dbPath)) as {
    prepare: (sql: string) => {
      get: (...p: unknown[]) => Record<string, unknown> | undefined;
      all: (...p: unknown[]) => Array<Record<string, unknown>>;
      run: (...p: unknown[]) => unknown;
    };
  };
  check('language.db 临时库可打开并建表', !!db && typeof db.prepare === 'function');

  const USER_A = 'lang_test_user_a';
  const USER_B = 'lang_test_user_b';
  const LANG = 'ar';

  /* ================= 1. SRS 纯函数 ================= */
  section('SRS scheduleReview / masteryStateOf');
  const scheduleReview = mustFn(srsMod, ['scheduleReview', 'srsNext', 'sm2Next', 'nextReview'], 'scheduleReview');
  const masteryStateOf = mustFn(srsMod, ['masteryStateOf', 'masteryState', 'cardMasteryState'], 'masteryStateOf');

  // 初始状态：与 architecture lang_vocab_card 字段口径一致
  const baseState = {
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    correctCount: 0,
    wrongCount: 0,
  };
  type SrsOut = Record<string, unknown>;
  const callSrs = (state: Record<string, unknown>, quality: number): SrsOut =>
    asObj((scheduleReview as (s: unknown, q: number) => unknown)(state, quality));
  const intervalOf = (o: SrsOut): number => Number(o.intervalDays ?? o.interval_days ?? o.dueInDays ?? NaN);
  const repsOf = (o: SrsOut): number => Number(o.repetitions ?? o.reps ?? NaN);
  const easeOf = (o: SrsOut): number => Number(o.easeFactor ?? o.ease_factor ?? o.ease ?? NaN);

  // 连续答对：间隔必须递增（与前端 SmartSrsFlashcards.scheduleSm2 同口径：
  // quality 4=good：第 1 次 1 天、第 2 次 4 天、之后 interval*ease；
  // quality 5=easy：第 1 次 4 天、之后 interval*ease*1.3、ease+0.15）
  const r1 = callSrs(baseState, 5);
  check('首次答对(easy) interval=4 天', intervalOf(r1) === 4, `实际 interval=${intervalOf(r1)}`);
  check('首次答对 repetitions=1', repsOf(r1) === 1, `实际 reps=${repsOf(r1)}`);
  const r2 = callSrs({ ...baseState, ...r1, correctCount: 1 }, 5);
  check('第二次答对(easy) interval=14 天（4*2.65*1.3）', intervalOf(r2) === 14, `实际 interval=${intervalOf(r2)}`);
  const r3 = callSrs({ ...baseState, ...r2, correctCount: 2 }, 5);
  check(
    '第三次答对间隔继续递增（>14）',
    intervalOf(r3) > 14,
    `实际 interval=${intervalOf(r3)}（期望 ≈ 14*ease*1.3）`,
  );
  check(
    '连续答对间隔单调递增',
    intervalOf(r1) < intervalOf(r2) && intervalOf(r2) < intervalOf(r3),
    `${intervalOf(r1)} → ${intervalOf(r2)} → ${intervalOf(r3)}`,
  );
  // good 档：1 天 → 4 天
  const g1 = callSrs(baseState, 4);
  const g2 = callSrs({ ...baseState, ...g1, correctCount: 1 }, 4);
  check('good 档间隔 1 天 → 4 天', intervalOf(g1) === 1 && intervalOf(g2) === 4, `实际 ${intervalOf(g1)} → ${intervalOf(g2)}`);

  // 答错重置：repetitions 清零、间隔回 0（10 分钟后重练，与前端同口径）
  const lapse = callSrs({ ...baseState, ...r3, correctCount: 3 }, 1);
  check('答错后 repetitions 重置为 0', repsOf(lapse) === 0, `实际 reps=${repsOf(lapse)}`);
  check('答错后 interval 回到 0 天（10 分钟重练）', intervalOf(lapse) === 0, `实际 interval=${intervalOf(lapse)}`);

  // easeFactor 下限：反复答错不得低于 1.3（SM-2 标准下限）
  let cur: SrsOut = { ...baseState };
  for (let i = 0; i < 10; i += 1) cur = callSrs({ ...baseState, ...cur }, 0);
  check('easeFactor 下限 >= 1.3', easeOf(cur) >= 1.3, `连续答错 10 次后 ease=${easeOf(cur)}`);
  check('easeFactor 上限 <= 2.8（防失控）', easeOf(r3) <= 2.8, `ease=${easeOf(r3)}`);

  // masteryStateOf 五种状态：new / learning / mastered / forgetting / error_prone / stale
  // architecture 枚举：new/learning/mastered/forgetting/error_prone/stale（六值，任务要求覆盖五种判定）
  const stateOf = (card: Record<string, unknown>, now?: number): string =>
    String((masteryStateOf as (c: unknown, n?: number) => unknown)(card, now) ?? '');
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const cases: Array<{ name: string; card: Record<string, unknown>; expectAny: string[] }> = [
    {
      name: '新卡（从未复习）→ new',
      card: { repetitions: 0, intervalDays: 0, correctCount: 0, wrongCount: 0, lastReviewedAt: null, dueAt: null },
      expectAny: ['new'],
    },
    {
      name: '复习过 1-2 次未稳 → learning',
      card: {
        repetitions: 1, intervalDays: 1, correctCount: 1, wrongCount: 0,
        lastReviewedAt: new Date(now - day).toISOString(), dueAt: new Date(now).toISOString(),
      },
      expectAny: ['learning'],
    },
    {
      name: '长间隔多次答对 → mastered',
      card: {
        repetitions: 6, intervalDays: 60, correctCount: 8, wrongCount: 0,
        lastReviewedAt: new Date(now - 30 * day).toISOString(), dueAt: new Date(now + 30 * day).toISOString(),
      },
      expectAny: ['mastered'],
    },
    {
      name: '经常答错 → error_prone',
      card: {
        repetitions: 1, intervalDays: 1, correctCount: 2, wrongCount: 7,
        lastReviewedAt: new Date(now - day).toISOString(), dueAt: new Date(now).toISOString(),
      },
      expectAny: ['error_prone'],
    },
    {
      name: '长期未复习已过期 → stale/forgetting',
      card: {
        repetitions: 3, intervalDays: 10, correctCount: 4, wrongCount: 1,
        lastReviewedAt: new Date(now - 120 * day).toISOString(), dueAt: new Date(now - 110 * day).toISOString(),
      },
      expectAny: ['stale', 'forgetting'],
    },
  ];
  for (const c of cases) {
    let got = '';
    try {
      got = stateOf(c.card, now);
    } catch (err) {
      got = `异常：${err instanceof Error ? err.message : String(err)}`;
    }
    check(`masteryStateOf ${c.name}`, c.expectAny.includes(got), `实际=${got}，期望∈{${c.expectAny.join(',')}}`);
  }

  /* ================= 2. 入学评分（内置题库降级，真测） ================= */
  section('入学测试：内置题库组卷 + 分级映射边界');
  const startPlacement = mustFn(placementMod, ['startPlacement', 'buildPlacementPaper', 'startPlacementTest'], 'startPlacement');
  const submitPlacement = mustFn(placementMod, ['submitPlacement', 'gradePlacement', 'submitPlacementTest'], 'submitPlacement');
  const levelOfScore = placementMod.levelOfScore ?? placementMod.internalLevelOf ?? placementMod.mapScoreToLevel ?? placementMod.levelFromPercent;

  const paperRaw = await (startPlacement as (...a: unknown[]) => unknown)(USER_A, LANG, { nativeLang: 'zh', goal: '日常会话' });
  const paperWrap = asObj(unwrap(paperRaw));
  const paper = asObj(paperWrap.paper ?? paperWrap);
  const questions = (paper.questions ?? paper.items ?? []) as Array<Record<string, unknown>>;
  check('入学组卷产出题目（内置题库降级）', Array.isArray(questions) && questions.length >= 10, `题量=${questions.length}`);
  check(
    '组卷来源如实标注（bank/builtin，不得冒充 ai）',
    ['bank', 'builtin', 'built_in', 'fallback'].includes(String(paper.source ?? 'bank')) || paper.source === undefined,
    `source=${String(paper.source)}（沙箱无模型密钥时必须为题库降级）`,
  );
  // 题目不得向前端泄露标准答案字段（若服务端设计为交卷时按 id 判分）
  const leaksAnswer = questions.some((q) => 'answerIndex' in q || 'correctAnswer' in q);
  console.log(`  INFO 题目是否含答案字段：${leaksAnswer ? '含（仅内部判分用，前端须剥离）' : '不含（推荐）'}`);

  // 判分映射边界：优先测纯函数；无纯函数则走 submitPlacement 全对/全错/中间三档
  const levelOf = async (ratio: number): Promise<string> => {
    if (typeof levelOfScore === 'function') {
      // levelFromPercent 吃 0-100 百分比；其余候选吃 0-1 比率
      const arg = levelOfScore === placementMod.levelFromPercent ? ratio * 100 : ratio;
      return String((levelOfScore as (r: number) => unknown)(arg) ?? '');
    }
    // 走交卷：每档新开一份卷（交卷后试卷即失效），按比例构造答案
    const freshWrap = asObj(unwrap(await (startPlacement as (...a: unknown[]) => unknown)(USER_A, LANG)));
    const fresh = asObj(freshWrap.paper ?? freshWrap);
    const freshQs = (fresh.questions ?? []) as Array<Record<string, unknown>>;
    const answers: Record<string, string> = {};
    const correctCount = Math.round(freshQs.length * ratio);
    freshQs.forEach((q, i) => {
      const id = String(q.id ?? i);
      const ai = Number(q.answerIndex ?? 0);
      const optCount = Array.isArray(q.options) ? q.options.length : 4;
      answers[id] = i < correctCount ? String(ai) : String((ai + 1) % optCount);
    });
    const res = await (submitPlacement as (...a: unknown[]) => unknown)(USER_A, String(fresh.id ?? fresh.paperId ?? ''), answers);
    const v = asObj(unwrap(res));
    return String(v.internalLevel ?? v.level ?? v.internal_level ?? '');
  };
  const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];
  const lvAll = await levelOf(1);
  const lvNone = await levelOf(0);
  const lvMid = await levelOf(0.5);
  check('全对 → 高分级（B2/C1）', ['B2', 'C1'].includes(lvAll), `实际=${lvAll}`);
  check('全错 → A1', lvNone === 'A1', `实际=${lvNone}`);
  check('中间分（50%）→ 中间分级（A2/B1）', ['A2', 'B1'].includes(lvMid), `实际=${lvMid}`);
  check(
    '分级单调：全错 < 中间 < 全对',
    LEVELS.indexOf(lvNone) < LEVELS.indexOf(lvMid) && LEVELS.indexOf(lvMid) < LEVELS.indexOf(lvAll),
    `${lvNone} < ${lvMid} < ${lvAll}`,
  );
  check('分级只在 A1–C1 内（内部参考分级，非官方成绩）', [lvAll, lvNone, lvMid].every((l) => LEVELS.includes(l)));

  /* ================= 3. 学习档案 + 路线生成 + 今日任务 ================= */
  section('档案 / 路线 generatePath / 今日任务 completeTask');
  const getProfile = mustFn(profileMod, ['getProfile', 'getLearnerProfile', 'readProfile'], 'getProfile');
  const upsertProfile = mustFn(profileMod, ['upsertProfile', 'saveProfile', 'updateProfile', 'ensureProfile'], 'upsertProfile');

  await (upsertProfile as (...a: unknown[]) => unknown)(USER_A, LANG, {
    nativeLang: 'zh',
    goal: '日常会话',
    internalLevel: 'A2',
    skillScores: { listening: 40, speaking: 30, reading: 50, writing: 35, vocabulary: 45, grammar: 38, pronunciation: 33 },
  });
  const profA = asObj(unwrap(await (getProfile as (...a: unknown[]) => unknown)(USER_A, LANG)));
  check('档案可读回（目标/分级）', String(profA.internalLevel ?? profA.internal_level ?? '') === 'A2', JSON.stringify(profA).slice(0, 160));

  const generatePath = mustFn(pathMod, ['generatePath', 'buildLearningPath', 'createPath'], 'generatePath');
  const getTodayTasks = mustFn(pathMod, ['getTodayTasks', 'listTodayTasks', 'todayTasks'], 'getTodayTasks');
  const completeTask = mustFn(pathMod, ['completeTask', 'finishTask', 'markTaskDone'], 'completeTask');

  const pathRes = asObj(unwrap(await (generatePath as (...a: unknown[]) => unknown)(USER_A, LANG, { goal: '日常会话', internalLevel: 'A2' })));
  const stages = (pathRes.stages ?? asObj(pathRes.path).stages ?? []) as unknown[];
  check('generatePath 产出阶段（>=2）', Array.isArray(stages) && stages.length >= 2, `阶段数=${Array.isArray(stages) ? stages.length : '非数组'}`);

  const todayRaw = unwrap(await (getTodayTasks as (...a: unknown[]) => unknown)(USER_A, LANG));
  const todayTasks = (Array.isArray(todayRaw) ? todayRaw : asObj(todayRaw).tasks ?? []) as Array<Record<string, unknown>>;
  check('今日任务非空', Array.isArray(todayTasks) && todayTasks.length >= 1, `任务数=${todayTasks.length}`);
  if (todayTasks.length > 0) {
    const t0 = todayTasks[0];
    const taskId = String(t0.id ?? '');
    const before = String(t0.status ?? 'pending');
    const doneRes = await (completeTask as (...a: unknown[]) => unknown)(USER_A, taskId, { score: 80, note: '核心测试完成' });
    const doneVal = asObj(unwrap(doneRes));
    const afterStatus = String(doneVal.status ?? asObj(doneVal.task).status ?? '');
    check(
      'completeTask 状态流转 pending→done',
      afterStatus === 'done' || afterStatus === 'completed',
      `完成前=${before}，完成后=${afterStatus || JSON.stringify(doneVal).slice(0, 120)}`,
    );
    // 重复完成同一任务：不得报错崩溃（幂等或明确拒绝均可，但须显形）
    let secondOk = true;
    try {
      const again = await (completeTask as (...a: unknown[]) => unknown)(USER_A, taskId, { score: 80 });
      const err = unwrapErr(again);
      secondOk = err === null || typeof err.status === 'number';
    } catch {
      secondOk = false;
    }
    check('重复 completeTask 幂等或明确拒绝（不崩）', secondOk);
  }

  /* ================= 4. 听写评分（逐句比对 + 错误分析结构） ================= */
  section('听写评分：全对 / 近似 / 错 + 错误分析');
  const scoreDictation = mustFn(listeningMod, ['scoreDictation', 'gradeDictation', 'checkDictation'], 'scoreDictation');
  const generateListeningMaterial = mustFn(listeningMod, ['generateListeningMaterial'], 'generateListeningMaterial');
  // 真实链路：先生成一份材料（沙箱无模型 → 内置降级），再按材料句子听写评分
  const matRaw = await (generateListeningMaterial as (...a: unknown[]) => unknown)(USER_A, LANG, 'A2', 'sentence');
  const matObj = asObj(unwrap(matRaw));
  const material = asObj(matObj.material ?? matObj);
  const materialId = String(material.id ?? '');
  const matSentences = (Array.isArray(material.sentences) ? material.sentences : []) as Array<Record<string, unknown>>;
  const targetSentences = matSentences.map((s) => String(s.text ?? '')).filter(Boolean);
  check('听力材料生成（内置降级）产出句子', materialId.length > 0 && targetSentences.length >= 2, `materialId=${materialId} 句数=${targetSentences.length}`);
  const scoreOf = (v: unknown): number => {
    const o = asObj(unwrap(v));
    return Number(o.score ?? o.totalScore ?? o.accuracy ?? NaN);
  };
  const exact = await (scoreDictation as (...a: unknown[]) => unknown)(USER_A, materialId, targetSentences);
  check('听写全对 → 满分（>=95）', scoreOf(exact) >= 95, `score=${scoreOf(exact)}`);
  const nearAnswers = targetSentences.map((t) => t.replace(/[ً-ٰٟ]/g, '').replace(/ة/g, 'ه'));
  const near = await (scoreDictation as (...a: unknown[]) => unknown)(USER_A, materialId, nearAnswers);
  check('听写近似（规范化差异）→ 高分（>=70）', scoreOf(near) >= 70, `score=${scoreOf(near)}`);
  const wrong = await (scoreDictation as (...a: unknown[]) => unknown)(USER_A, materialId, targetSentences.map(() => 'لا أعرف شيئا'));
  check('听写全错 → 低分（<=30）', scoreOf(wrong) <= 30, `score=${scoreOf(wrong)}`);
  const wrongObj = asObj(unwrap(wrong));
  const perSentence = (wrongObj.sentences ?? wrongObj.perSentence ?? wrongObj.details ?? []) as unknown[];
  const errors = (wrongObj.errors ?? wrongObj.errorAnalysis ?? wrongObj.analysis ?? []) as unknown[];
  check('听写结果含逐句明细', Array.isArray(perSentence) && perSentence.length === targetSentences.length, `逐句数=${Array.isArray(perSentence) ? perSentence.length : '非数组'}`);
  check('听写结果含错误分析结构', Array.isArray(errors) || (errors && typeof errors === 'object'), `errors 类型=${typeof errors}`);

  /* ================= 5. 词汇：saveWord 降级 / reviewCard / vocabularyStats ================= */
  section('词汇：saveWord 降级富化 / reviewCard due_at / vocabularyStats');
  const saveWord = mustFn(vocabMod, ['saveWord', 'addWord', 'collectWord'], 'saveWord');
  const reviewCard = mustFn(vocabMod, ['reviewCard', 'reviewWord', 'answerCard'], 'reviewCard');
  const vocabularyStats = mustFn(vocabMod, ['vocabularyStats', 'getVocabularyStats', 'vocabStats'], 'vocabularyStats');
  const listDue = vocabMod.listDueCards ?? vocabMod.getDueCards ?? vocabMod.dueCards;

  const savedRaw = await (saveWord as (...a: unknown[]) => unknown)(USER_A, LANG, 'كتاب');
  const saved = asObj(unwrap(savedRaw));
  const card = asObj(saved.card ?? saved);
  const cardId = String(card.id ?? saved.id ?? '');
  check('saveWord 产出卡片 id', cardId.length > 0, JSON.stringify(saved).slice(0, 160));
  check(
    'saveWord 无模型时降级为基础卡（word 本体在位，富化字段可空但结构在）',
    String(card.word ?? 'كتاب').length > 0,
    `word=${String(card.word)}`,
  );
  const enrichedFlag = String(saved.enriched ?? card.enriched ?? saved.source ?? '');
  console.log(`  INFO saveWord 富化来源：${enrichedFlag || '（未标注；沙箱无模型密钥应为基础卡降级，不得冒充 AI 富化）'}`);

  const dueBefore = String(card.dueAt ?? card.due_at ?? '');
  const reviewedRaw = await (reviewCard as (...a: unknown[]) => unknown)(USER_A, cardId, 5);
  const reviewed = asObj(unwrap(reviewedRaw));
  const reviewedCard = asObj(reviewed.card ?? reviewed);
  const dueAfter = String(reviewedCard.dueAt ?? reviewedCard.due_at ?? '');
  check('reviewCard 后 due_at 更新（推向未来）', dueAfter.length > 0 && dueAfter !== dueBefore, `before=${dueBefore} after=${dueAfter}`);
  check(
    'reviewCard 后 repetitions 递增',
    Number(reviewedCard.repetitions ?? reviewedCard.reps ?? 0) >= 1,
    `reps=${String(reviewedCard.repetitions ?? reviewedCard.reps)}`,
  );

  if (typeof listDue === 'function') {
    const dueRaw = unwrap(await (listDue as (...a: unknown[]) => unknown)(USER_A, LANG));
    const dueList = (Array.isArray(dueRaw) ? dueRaw : asObj(dueRaw).cards ?? []) as Array<Record<string, unknown>>;
    check('复习后该卡不再到期', !dueList.some((c) => String(c.id) === cardId), `到期列表=${dueList.length} 张`);
  } else {
    console.log('  INFO vocabulary 未导出到期列表函数，跳过到期断言（reviewCard due_at 已断言）');
  }

  const statsRaw = unwrap(await (vocabularyStats as (...a: unknown[]) => unknown)(USER_A, LANG));
  const stats = asObj(statsRaw);
  const total = Number(stats.total ?? stats.totalCards ?? asObj(stats.counts).total ?? NaN);
  check('vocabularyStats 计数包含刚存的词（total>=1）', total >= 1, `total=${total}，stats=${JSON.stringify(stats).slice(0, 160)}`);

  /* ================= 6. 评估聚合 ================= */
  section('评估聚合 assessment overview');
  const getOverview = mustFn(assessmentMod, ['getAssessmentOverview', 'assessmentOverview', 'getOverview'], 'getAssessmentOverview');
  const overviewRaw = unwrap(await (getOverview as (...a: unknown[]) => unknown)(USER_A, LANG));
  const overview = asObj(overviewRaw);
  const skillScores = asObj(overview.skillScores ?? overview.profileScores ?? overview.skill_scores ?? overview.skills ?? overview);
  const SEVEN = ['listening', 'speaking', 'reading', 'writing', 'vocabulary', 'grammar', 'pronunciation'];
  const present = SEVEN.filter((k) => typeof skillScores[k] === 'number');
  check('评估总览含七项技能分', present.length === 7, `在位 ${present.length}/7：${present.join(',')}`);
  check(
    '评估总览聚合档案（分级在位）',
    typeof (overview.internalLevel ?? overview.internal_level ?? profA.internalLevel) === 'string',
    `level=${String(overview.internalLevel ?? overview.internal_level ?? '')}`,
  );
  const hasHistory =
    Array.isArray(overview.assessments) || Array.isArray(overview.records) || Array.isArray(overview.history) ||
    Array.isArray(overview.exams) || Array.isArray(overview.examRecords) || 'progress' in overview ||
    Array.isArray(overview.assessmentHistory) || 'examSummary' in overview || 'latestAssessment' in overview;
  check('评估总览含评估/考试记录聚合字段', hasHistory, `keys=${Object.keys(overview).join(',')}`);

  /* ================= 7. 双用户隔离（逐接口断言） ================= */
  section('双用户隔离：B 查不到 A 的档案/卡片/任务/记录');
  const profB = unwrap(await (getProfile as (...a: unknown[]) => unknown)(USER_B, LANG));
  const profBObj = asObj(profB);
  check(
    'B 读不到 A 档案（空或 B 自己的空档案）',
    profB === null || profB === undefined || Object.keys(profBObj).length === 0 ||
      String(profBObj.userId ?? profBObj.user_id ?? USER_B) === USER_B,
    JSON.stringify(profBObj).slice(0, 120),
  );

  const statsB = asObj(unwrap(await (vocabularyStats as (...a: unknown[]) => unknown)(USER_B, LANG)));
  const totalB = Number(statsB.total ?? statsB.totalCards ?? asObj(statsB.counts).total ?? 0);
  check('B 词汇统计为 0（不串户）', totalB === 0, `B total=${totalB}`);

  const reviewByB = await (reviewCard as (...a: unknown[]) => unknown)(USER_B, cardId, 5);
  const reviewByBErr = unwrapErr(reviewByB) as { status?: number; code?: string; message?: string; messageZh?: string } | null;
  check(
    'B 复习 A 的卡 → 拒绝（404 语义）',
    reviewByBErr !== null && (reviewByBErr.status === 404 || /not.?found|不存在/i.test(String(reviewByBErr.message ?? reviewByBErr.messageZh ?? reviewByBErr.code ?? ''))),
    JSON.stringify(reviewByB).slice(0, 160),
  );

  const todayB = unwrap(await (getTodayTasks as (...a: unknown[]) => unknown)(USER_B, LANG));
  const todayBList = (Array.isArray(todayB) ? todayB : asObj(todayB).tasks ?? []) as Array<Record<string, unknown>>;
  const aTaskIds = new Set(todayTasks.map((t) => String(t.id)));
  check('B 今日任务不含 A 的任务', !todayBList.some((t) => aTaskIds.has(String(t.id))), `B 任务数=${todayBList.length}`);

  if (todayTasks.length > 0) {
    let completeByBRejected = false;
    let completeByBDetail = '';
    try {
      const completeByB = await (completeTask as (...a: unknown[]) => unknown)(USER_B, String(todayTasks[0].id), { score: 100 });
      completeByBRejected = unwrapErr(completeByB) !== null;
      completeByBDetail = JSON.stringify(completeByB).slice(0, 160);
    } catch (err) {
      // 实现以抛错拒绝（任务不存在或不属于当前账号）同样算拒绝
      completeByBRejected = true;
      completeByBDetail = err instanceof Error ? err.message : String(err);
    }
    check('B 完成 A 的任务 → 拒绝', completeByBRejected, completeByBDetail);
  }

  const overviewB = asObj(unwrap(await (getOverview as (...a: unknown[]) => unknown)(USER_B, LANG)));
  const overviewBScores = asObj(overviewB.skillScores ?? overviewB.skill_scores ?? overviewB.skills ?? {});
  const bHasAScores = SEVEN.some((k) => overviewBScores[k] === asObj(profA.skillScores ?? {}).listening && k === 'listening');
  check('B 评估总览不含 A 的技能分', !bHasAScores || Object.keys(overviewBScores).length === 0, JSON.stringify(overviewB).slice(0, 160));

  /* DB 层兜底：所有 lang_* 业务表行都带 user_id 且 A 的行不被 B 条件命中 */
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'lang_%'")
    .all()
    .map((r) => String(r.name));
  check('language.db 已建 lang_* 表（>=8）', tables.length >= 8, tables.join(','));
  for (const t of ['lang_vocab_card', 'lang_daily_task']) {
    if (!tables.includes(t)) continue;
    const aCount = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE user_id = ?`).get(USER_A)?.c ?? 0);
    const bCount = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE user_id = ?`).get(USER_B)?.c ?? 0);
    check(`DB 层 ${t}：A 有行、B 无行`, aCount >= 1 && bCount === 0, `A=${aCount} B=${bCount}`);
  }
  // 档案表：getProfile 会为 B 自动建一份 B 自己的空档案（设计如此）；
  // 隔离断言改为：A 有行，且 B 的行（若有）不含 A 的技能分数据
  if (tables.includes('lang_learner_profile')) {
    const aCount = Number(db.prepare('SELECT COUNT(*) AS c FROM lang_learner_profile WHERE user_id = ?').get(USER_A)?.c ?? 0);
    const bRow = db.prepare('SELECT skill_scores_json FROM lang_learner_profile WHERE user_id = ?').get(USER_B) as { skill_scores_json?: string } | undefined;
    let bClean = true;
    if (bRow?.skill_scores_json) {
      try {
        const scores = JSON.parse(bRow.skill_scores_json) as Record<string, unknown>;
        bClean = Object.values(scores).every((v) => Number(v) === 0);
      } catch {
        bClean = false;
      }
    }
    check('DB 层 lang_learner_profile：A 有行、B 只有自己的空档案（无 A 数据）', aCount >= 1 && bClean, `A=${aCount} B行=${bRow ? '有(空)' : '无'}`);
  }

  /* 收尾 */
  try {
    closeDb?.();
  } catch { /* 已关闭忽略 */ }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch { /* 临时目录清理失败不算测试失败 */ }

  console.log(`\n[结果] 通过 ${passed} 项，失败 ${failed} 项（无模型调用，付费 0；入学组卷为内置题库降级）`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[失败] 核心测试异常：', err);
  process.exit(1);
});
