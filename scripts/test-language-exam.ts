/**
 * 语言中心考试模式本地测试：组卷（题库降级）+ 判分 + 校验 + 成绩存储
 * 运行：npx tsx scripts/test-language-exam.ts
 */
import assert from 'node:assert';
import {
  buildExamPaper,
  gradeExamPaper,
  validateExamQuestion,
  normalizeAnswerText,
  saveExamRecord,
  listExamRecords,
  shuffleQuestionOptions,
  type ExamLevel,
} from '../server/languageExam.ts';

async function main() {
  // 1) 校验器：好题通过、坏题拒绝
  assert.equal(validateExamQuestion({
    section: 'vocab_grammar', type: 'choice', promptZh: '测试', options: ['a', 'b', 'c', 'd'],
    answerIndex: 1, explanationZh: '解析',
  }), true);
  assert.equal(validateExamQuestion({
    section: 'vocab_grammar', type: 'choice', promptZh: '测试', options: ['a', 'b'],
    answerIndex: 5, explanationZh: '解析',
  }), false, 'answerIndex 越界应拒绝');
  assert.equal(validateExamQuestion({
    section: 'listening', type: 'choice', promptZh: '测试', options: ['a', 'b'],
    answerIndex: 0, explanationZh: '解析',
  }), false, '听力题缺 audioTextAr 应拒绝');
  assert.equal(validateExamQuestion({
    section: 'vocab_grammar', type: 'choice', promptZh: '测试',
    promptAr: 'هذاكتابجديدجدا', options: ['a', 'b'], answerIndex: 0, explanationZh: '解析',
  }), false, '阿拉伯语整段粘连无空格应拒绝');
  console.log('✓ 校验器');

  // 2) 答案规范化
  assert.equal(normalizeAnswerText('أدرسُ في الجامعةِ'), normalizeAnswerText('ادرس في الجامعه'));
  console.log('✓ 答案规范化');

  // 3) 三个级别组卷（本地无免费模型密钥时应降级题库，source=bank）
  for (const level of ['beginner', 'intermediate', 'advanced'] as ExamLevel[]) {
    const paper = await buildExamPaper('ar', level);
    assert.ok(paper.questions.length >= 15, `${level} 题量不足: ${paper.questions.length}`);
    assert.equal(paper.totalPoints, 100, `${level} 总分应为 100，实际 ${paper.totalPoints}`);
    const sections = new Set(paper.questions.map((q) => q.section));
    assert.deepEqual([...sections].sort(), ['listening', 'reading', 'vocab_grammar', 'writing']);
    for (const q of paper.questions) assert.ok(validateExamQuestion(q), `${level} 有题未通过校验: ${q.promptZh}`);
    console.log(`✓ ${level} 组卷：${paper.questions.length} 题，总分 ${paper.totalPoints}，来源 ${paper.source}，限时 ${paper.timeLimitSec}s`);
  }

  // 4) 随机性：两次组卷题目顺序/组合应不同
  const p1 = await buildExamPaper('ar', 'beginner');
  const p2 = await buildExamPaper('ar', 'beginner');
  const key = (p: typeof p1) => p.questions.map((q) => q.promptZh).join('|');
  assert.notEqual(key(p1), key(p2), '两次组卷不应完全相同');
  console.log('✓ 随机组卷');

  // 5) 判分：全对得满分（写作题用参考答案走文本匹配路径）
  const paper = await buildExamPaper('ar', 'beginner');
  const allRight: Record<string, string> = {};
  for (const q of paper.questions) {
    if (q.type === 'choice' || q.type === 'true_false') allRight[q.id] = String(q.answerIndex);
    else if (q.type === 'essay') allRight[q.id] = 'اسمي أحمد. أنا من الصين وأسكن في عمّان. أدرس اللغة العربية في الجامعة. أحب القراءة والموسيقى.';
    else allRight[q.id] = q.answerText || '';
  }
  const gradedRight = await gradeExamPaper(paper, allRight);
  console.log(`  全对作答得分：${gradedRight.score}/${paper.totalPoints}（写作 AI 批改本地不可用时按完整度估分）`);
  assert.ok(gradedRight.score >= 85, `全对作答得分过低: ${gradedRight.score}`);

  const allWrong: Record<string, string> = {};
  for (const q of paper.questions) allWrong[q.id] = q.type === 'choice' || q.type === 'true_false' ? String(((q.answerIndex ?? 0) + 1) % (q.options?.length || 2)) : '不知道';
  const gradedWrong = await gradeExamPaper(paper, allWrong);
  assert.ok(gradedWrong.score <= 15, `全错作答得分过高: ${gradedWrong.score}`);
  assert.equal(gradedWrong.wrong.length, paper.questions.length, '全错时每题都应进错题');
  console.log(`✓ 判分（全对 ${gradedRight.score}，全错 ${gradedWrong.score}）`);

  // 6) 成绩存储按账号隔离
  const testUser = `test-user-${Date.now()}`;
  saveExamRecord({
    id: 'exam_test_1', userId: testUser, language: 'ar', level: 'beginner',
    score: 88, total: 100,
    sectionScores: { listening: { got: 20, max: 20 }, reading: { got: 20, max: 25 }, vocab_grammar: { got: 27, max: 30 }, writing: { got: 21, max: 25 } },
    durationSec: 600, createdAt: Date.now(), wrong: gradedWrong.wrong.slice(0, 2),
  });
  const mine = listExamRecords(testUser);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].score, 88);
  assert.equal(listExamRecords('someone-else').filter((r) => r.id === 'exam_test_1').length, 0);
  console.log('✓ 成绩存储按账号隔离');

  // 7) 选项打乱（审查 #9）：重映射后正确答案文本不变，位置分布散开，全选 A 不再高分
  {
    const base = { options: ['正确答案', '干扰一', '干扰二', '干扰三'], answerIndex: 0 };
    const seenPositions = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const s = shuffleQuestionOptions(base);
      assert.equal(s.options![s.answerIndex!], '正确答案', '打乱后 answerIndex 必须仍指向正确答案');
      assert.deepEqual([...s.options!].sort(), [...base.options].sort(), '打乱不得增删选项');
      seenPositions.add(s.answerIndex!);
    }
    assert.ok(seenPositions.size >= 3, `答案位置应散开，实际只出现 ${[...seenPositions].join(',')}`);
    console.log('✓ 选项打乱重映射正确、位置散开');
  }
  {
    // 多卷统计：正确答案落在 A(0) 的比例应接近 1/4（题库原始 59/63 在 A）
    let choiceTotal = 0;
    let atZero = 0;
    let allAScoreSum = 0;
    const PAPERS = 10;
    for (let i = 0; i < PAPERS; i++) {
      const p = await buildExamPaper('ar', 'beginner');
      const allA: Record<string, string> = {};
      for (const q of p.questions) {
        if (q.type === 'choice' || q.type === 'true_false') {
          choiceTotal += 1;
          if (q.answerIndex === 0) atZero += 1;
          allA[q.id] = '0';
        } else {
          allA[q.id] = '';
        }
      }
      const g = await gradeExamPaper(p, allA);
      allAScoreSum += g.score;
    }
    const ratio = atZero / choiceTotal;
    assert.ok(ratio < 0.45, `正确答案在 A 的比例过高: ${ratio.toFixed(2)}（${atZero}/${choiceTotal}）`);
    const avgAllA = allAScoreSum / PAPERS;
    assert.ok(avgAllA < 35, `全选 A 平均分过高: ${avgAllA.toFixed(1)}`);
    console.log(`✓ 选项分布：A 位占比 ${(ratio * 100).toFixed(0)}%，全选 A 平均 ${avgAllA.toFixed(1)} 分（满分 100）`);
  }

  console.log('\n全部测试通过');
}

main().catch((err) => {
  console.error('测试失败:', err);
  process.exit(1);
});
