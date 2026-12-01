/**
 * 事实门测试（2026-12-01 驯服）：事实类问题必须先调工具真查，查完才开口，绝不编造。
 * 覆盖：问句分类、快道排除、事实断言交付门、声称核对新说法、guardVpsReply 服务端真读背书、
 * 直答守卫、提示词锁注入（人设+主提示词+陪练）。
 * 运行：npx tsx scripts/test-fact-gate.ts
 */
import {
  classifyFactPrompt,
  containsFactAssertion,
  detectUnbackedFactAssertion,
  guardFactReply,
  FACT_GATE_PROMPT,
  FACT_GATE_PROMPT_EN,
} from '../server/ai/factGate.ts';
import { isPlainConversationalTurn } from '../server/ai/plainChatFastLane.ts';
import {
  detectUnbackedCompletionClaim,
  guardUnbackedClaimsInDirectReply,
  guardVpsReply,
  type StepCheck,
} from '../server/ai/resultVerifier.ts';
import { COMPANION_PERSONAS } from '../server/ai/companionPersona.ts';
import { composeHumanSystemPrompt } from '../server/ai/contextOrchestrator.ts';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`);
  }
}

console.log('— 事实类问句分类 —');
check('裸问天气 → weather', classifyFactPrompt('安曼天气') === 'weather');
check('裸问价格 → price', classifyFactPrompt('比特币多少钱') === 'price');
check('书名号+作者 → book', classifyFactPrompt('《量子驼队编年史》这本书的作者是谁？') === 'book');
check('用户数据 → userdata', classifyFactPrompt('我读了多少页了') === 'userdata');
check('日期 → datetime', classifyFactPrompt('今天是几号星期几') === 'datetime');
check('记忆回忆 → memory_recall', classifyFactPrompt('你还记得我上次说过什么吗') === 'memory_recall');
check('闲聊 → null', classifyFactPrompt('你好，今天心情怎么样') === null);
check('常识问答 → null', classifyFactPrompt('水的化学式是什么') === null);

console.log('— 快道排除（事实类不走快道） —');
check('安曼天气 不走快道', !isPlainConversationalTurn({ prompt: '安曼天气' }));
check('比特币多少钱 不走快道', !isPlainConversationalTurn({ prompt: '比特币多少钱' }));
check('书作者问 不走快道', !isPlainConversationalTurn({ prompt: '《量子驼队编年史》这本书的作者是谁？' }));
check('普通闲聊仍走快道', isPlainConversationalTurn({ prompt: '你好，今天心情怎么样' }));
check('简单问答仍走快道', isPlainConversationalTurn({ prompt: '水的化学式是什么' }));

console.log('— 事实断言交付门 —');
check('天气断言无背书 → 替换', guardFactReply('安曼今天25度，晴天。', [], '安曼天气').replaced);
check(
  '天气断言有 get_weather 背书 → 放行',
  !guardFactReply('安曼今天25度，晴天。', [{ tool: 'get_weather', ok: true }], '安曼天气').replaced
);
check(
  '天气断言工具失败 → 替换',
  guardFactReply('安曼今天25度，晴天。', [{ tool: 'get_weather', ok: false }], '安曼天气').replaced
);
check('如实说没查到 → 不替换', !guardFactReply('这个我还没查到，不敢瞎报。', [], '安曼天气').replaced);
check('价格断言无背书 → 替换', guardFactReply('比特币现在大约 97000 美元。', [], '比特币多少钱').replaced);
check(
  '价格断言有 web_research 背书 → 放行',
  !guardFactReply('比特币现在大约 97000 美元。', [{ tool: 'web_research', ok: true }], '比特币多少钱').replaced
);
check(
  '书作者断言无背书 → 替换',
  guardFactReply('这本书的作者是张三。', [], '《量子驼队编年史》这本书的作者是谁？').replaced
);
check(
  '书的一般介绍（无引文标记）→ 不替换',
  !guardFactReply('这本书讲的是信仰与日常生活的故事，读起来很温暖。', [], '《古兰经》这本书主要讲了什么？').replaced
);
check('用户数据断言无背书 → 替换', guardFactReply('你已经读了120页了。', [], '我读了多少页了').replaced);
check(
  '用户数据断言有 library_progress 背书 → 放行',
  !guardFactReply('你已经读了120页了。', [{ tool: 'library_progress', ok: true }], '我读了多少页了').replaced
);
check('常识答复 → 不替换', !guardFactReply('水的化学式是 H2O。', [], '水的化学式是什么').replaced);
check('泛泛天气讨论 → 不替换', !guardFactReply('安曼的夏天比较干燥。', [], '安曼天气').replaced);
check('detect 命中天气断言', containsFactAssertion('明天有雨，最高18度', 'weather'));
check(
  'detectUnbackedFactAssertion 返回差距',
  detectUnbackedFactAssertion('今天25度', [], '安曼天气') !== null
);

console.log('— 声称核对新说法 —');
const noChecks: StepCheck[] = [];
check('查好了 无背书 → 命中', detectUnbackedCompletionClaim('查好了，是这样的', noChecks) !== null);
check('帮你查了 无背书 → 命中', detectUnbackedCompletionClaim('帮你查了，没问题', noChecks) !== null);
check('刚查了 无背书 → 命中', detectUnbackedCompletionClaim('刚查了，结果如下', noChecks) !== null);
check(
  '查好了 有 fetch_page_text 背书 → 不命中',
  detectUnbackedCompletionClaim('查好了，是这样的', [
    { step: 1, tool: 'fetch_page_text', pass: true, evidence: 'ok' },
  ]) === null
);

console.log('— guardVpsReply 服务端真读背书（ipify 门不放松） —');
check(
  '页面标题断言 + fetch_page_text 通过 → 放行',
  !guardVpsReply('页面标题是 Example Domain', [
    { tool: 'fetch_page_text', ok: true, resultSummary: '标题 Example Domain' },
  ], '读一下这个链接讲了什么').replaced
);
check(
  'IP 断言 + fetch_page_text 通过 → 仍替换（IP 只认 vps）',
  guardVpsReply('你的公网 IP 是 1.2.3.4', [
    { tool: 'fetch_page_text', ok: true, resultSummary: '读到了页面' },
  ], '看看我的 IP 是多少').replaced
);
check(
  '页面标题断言 + 零步骤 + 云端动作问句 → 替换',
  guardVpsReply('页面标题是 Example Domain', [], '打开 example.com 把标题告诉我').replaced
);

console.log('— 直答守卫（无工具步骤） —');
check(
  '直答天气编造 → 换诚实收尾',
  guardUnbackedClaimsInDirectReply('今天安曼28度，晴天。', '安曼天气').includes('还没真正查到')
);
check('直答正常闲聊 → 原样', guardUnbackedClaimsInDirectReply('你好呀，今天想学点什么？', '你好') === '你好呀，今天想学点什么？');

console.log('— 提示词锁注入 —');
for (const [id, persona] of Object.entries(COMPANION_PERSONAS)) {
  check(`人设 ${id} 带事实门`, persona.includes(FACT_GATE_PROMPT));
}
const mainPrompt = composeHumanSystemPrompt({
  mode: 'general',
  session: { constraints: [], decisions: [] } as any,
  intent: { complexity: 'simple' } as any,
  recalledMemories: [],
});
check('主提示词带事实门', mainPrompt.includes(FACT_GATE_PROMPT));
const tutorPrompt = composeHumanSystemPrompt({
  mode: 'tutor',
  session: { constraints: [], decisions: [] } as any,
  intent: { complexity: 'simple' } as any,
  recalledMemories: [],
});
check('陪练提示词带事实门（英文）', tutorPrompt.includes(FACT_GATE_PROMPT_EN));
check('事实门提示词含拒绝假装', FACT_GATE_PROMPT.includes('不许假装查过'));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
