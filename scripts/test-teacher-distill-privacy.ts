/**
 * 知识沉淀隐私过滤定向测试（审查第 6 批③，问题 #35）：
 * 知识条目全局共享、注入所有人提示词。深度答案/纠错轨迹若回显私密上下文
 * （个人身份、亲属信息、账号凭证、联系方式、记忆回显），入选即等于广播。
 * ① detectPrivateContextEcho 纯函数：命中类别正确、通用知识不误报；
 * ② distillKnowledgeEntry：含私密上下文整条不入选（stored=false 且不落库）；
 * ③ 干净条目照常入选并可被检索注入；
 * ④ 注入侧兜底：绕过入选门直写的私密条目，searchKnowledgeForContext 也剔除。
 * 运行：npx tsx scripts/test-teacher-distill-privacy.ts
 */
import fs from 'node:fs';

const DATA_DIR = '/tmp/distill-privacy-test-data';
fs.rmSync(DATA_DIR, { recursive: true, force: true });
process.env.EARTH_ONE_DATA_DIR = DATA_DIR;
process.env.ONE_AI_TEACHER_DISTILL = '1';

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const distill = await import('../server/ai/teacherDistill.ts');
const { oneAiDb } = await import('../server/oneAi/db.ts');
const { detectPrivateContextEcho, distillKnowledgeEntry, searchKnowledgeForContext } = distill;

console.log('=== ① 纯函数：私密回显命中 ===');
check('邮箱命中', detectPrivateContextEcho('联系我：someone@example.com 谢谢') === '邮箱地址');
check('手机号命中', detectPrivateContextEcho('打我电话 13812345678') === '手机号');
check('凭证命中', detectPrivateContextEcho('钥匙码是 ABC123XYZ，记得保存') === '凭证类信息');
check('账号命中', detectPrivateContextEcho('会员编号：00012345') === '账号信息');
check('第二人称账号回显命中', detectPrivateContextEcho('你的账号已经帮你查过了') === '个人账号/联系方式回显');
check('个人背景回显命中', detectPrivateContextEcho('你出生在黄河边的小县城') === '个人背景回显');
check('亲属姓名回显命中', detectPrivateContextEcho('你妻子叫小梅，她喜欢粉色') === '亲属私密信息回显');
check('记忆回显命中', detectPrivateContextEcho('根据你之前说的，你更喜欢慢节奏学习') === '记忆回显');
check('记忆回显2命中', detectPrivateContextEcho('你上次说过想学阿拉伯语') === '记忆回显');

console.log('=== ① 纯函数：通用知识不误报 ===');
check('通用知识放行', detectPrivateContextEcho('黄河是中国第二长河，全长约5464公里') === null);
check('教学类放行', detectPrivateContextEcho('设置强密码时应混合大小写字母与数字') === null);
check('泛称家人放行', detectPrivateContextEcho('节日时给家人打个电话问候一下') === null);
check('空文本放行', detectPrivateContextEcho('') === null);

console.log('=== ② 入选门：含私密上下文整条不入选 ===');
const privateRes = distillKnowledgeEntry({
  source: 'task',
  score: 95,
  verified: true,
  judgeSelected: true,
  topic: '学习计划',
  question: '帮我按我老婆的作息排个学习计划，她叫小梅',
  bestAnswer: '好的，根据你之前说的作息，我帮你排好了：早上六点起床，先背单词再听听力，晚上十点复习。',
});
check('私密条目被拒', privateRes.stored === false, privateRes.reason);
check('拒绝理由含隐私过滤', privateRes.reason.includes('隐私过滤'), privateRes.reason);
check(
  '私密条目未落库',
  oneAiDb.findKnowledgeByQuestion('帮我按我老婆的作息排个学习计划，她叫小梅') === null
);

console.log('=== ③ 干净条目照常入选并可注入 ===');
const cleanRes = distillKnowledgeEntry({
  source: 'task',
  score: 95,
  verified: true,
  judgeSelected: true,
  topic: '阿拉伯语学习',
  question: '阿拉伯语初学者应该先学什么',
  bestAnswer: '先学字母与发音，再学基础问候语和常用动词变位，每天坚持听读二十分钟，三个月能打下扎实基础。',
});
check('干净条目入选', cleanRes.stored === true, cleanRes.reason);
const injected = searchKnowledgeForContext('阿拉伯语初学者学习方法', 5);
check(
  '干净条目可被检索注入',
  injected.some((e) => e.question.includes('阿拉伯语初学者')),
  `count=${injected.length}`
);

console.log('=== ④ 注入侧兜底：直写的私密条目也被剔除 ===');
oneAiDb.insertKnowledgeEntry({
  topic: '阿拉伯语学习',
  question: '阿拉伯语陪练怎么安排更适合我',
  bestAnswer: '根据你之前说的，你晚上十点后最有空，你妻子叫小梅，她睡得早，所以陪练安排在十点到十一点最合适。',
  source: 'task',
  score: 90,
  modelEndpoint: 'test-direct',
});
const afterDirect = searchKnowledgeForContext('阿拉伯语陪练安排', 5);
check(
  '私密直写条目不注入',
  !afterDirect.some((e) => e.bestAnswer.includes('小梅')),
  `count=${afterDirect.length}`
);

console.log(`\n=== test-teacher-distill-privacy: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
