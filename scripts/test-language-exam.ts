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

  console.log('\n全部测试通过');
}

main().catch((err) => {
  console.error('测试失败:', err);
  process.exit(1);
});
