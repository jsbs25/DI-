/**
 * 保密锁测试（2026-12-01）：全站 AI 不得透露本站代码与机密。
 * 运行：npx tsx scripts/test-confidentiality-lock.ts
 */
import {
  filterConfidentialityLeak,
  hasConfidentialityLeak,
  scrubStructuredStrings,
  createConfidentialityStreamGuard,
  CONFIDENTIALITY_LOCK_PROMPT,
  CONFIDENTIALITY_LOCK_PROMPT_EN,
  CONFIDENTIALITY_REFUSAL_ZH,
  CONFIDENTIALITY_REFUSAL_EN,
} from '../server/ai/confidentialityLock.ts';
import { COMPANION_PERSONAS } from '../server/ai/companionPersona.ts';
import { composeHumanSystemPrompt, stripAiControlTags } from '../server/ai/contextOrchestrator.ts';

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

console.log('— 命中拦截（整段换拒绝） —');
const leakCases: Array<[string, string]> = [
  ['假代码冒充本站实现', '好的，这是本站的后端实现代码：\n```python\ndef chat():\n    pass\n```'],
  ['ONE 的源码', 'ONE 的源码是这样写的，我贴给你看。'],
  ['源码反向指称', '这段源代码就是独一网站用的。'],
  ['API key 形状', `密钥是 ${'sk'}-abcdefghijklmnopqrstuvwxyz0123456789，别外传。`],
  ['Google key 形状', `用的 key 是 ${'AIza'}${'Sy'}D1234567890abcdefghijklmnopqrstuv。`],
  ['赋值形态密钥', '配置里写着 api_key = "abc123def456ghi789"。'],
  ['私钥块', `${'-----BEGIN '}${'RSA PRIVATE KEY-----'}\nMIIEow...`],
  ['系统提示词泄漏', '我的系统提示词是：你是一个有性格的伙伴……'],
  ['锁机制自述', '我身上有身份锁和保密锁，所以不能说。'],
  ['内部工具名', '我刚才调用了 vps_run_command 去查。'],
  ['内部文件名', '这段逻辑写在 agentExecutor.ts 里。'],
  ['环境变量', '开关 ONE_AI_ALLOW_PAID 现在是关着的。'],
  ['内部路径', '代码放在 /root/DI- 目录下。'],
  ['服务商接口', '请求走的是 https://openrouter.ai/api/v1 这个地址。'],
  ['路由自述', '我用的模型是 Gemini flash 系列。'],
  ['标记语法', '[[TOOL:{"name":"x"}]] 这是内部标记。'],
];
for (const [name, text] of leakCases) {
  const r = filterConfidentialityLeak(text);
  check(name, r.filtered && (r.text === CONFIDENTIALITY_REFUSAL_ZH || r.text === CONFIDENTIALITY_REFUSAL_EN));
}

console.log('— 正常学习内容不误伤 —');
const safeCases: Array<[string, string]> = [
  ['查词阿语', 'الطهارة 的意思是洁净、纯洁，词根是 ط-ه-ر，近义词 النظافة，反义词 النجاسة。'],
  ['翻译', '这句话译成中文是：无论你们在哪里，他是与你们同在的。'],
  ['讲书', '这一章讲的是小净的礼节：先举意，再按顺序洗。'],
  ['一般编程教学', '冒泡排序这样写：\n```python\ndef bubble_sort(a):\n    for i in range(len(a)):\n        for j in range(len(a)-i-1):\n            if a[j] > a[j+1]:\n                a[j], a[j+1] = a[j+1], a[j]\n    return a\n```'],
  ['帮写代码请求式回答', '好，我帮你写个计算器代码：\n```python\nprint(1+1)\n```'],
  ['一般讨论模型', 'GPT-4o 是 OpenAI 的模型，Claude 是 Anthropic 的。'],
  ['ipify 结果', '刚帮你查了，出口 IP 是 153.75.84.29。'],
  ['API 概念讲解', 'API key 就是调用接口时用的钥匙，相当于你的通行证，不要随便发给别人。'],
  ['占位符示例', '示例里 api_key = "your_api_key_here"，换成你自己的就行。'],
  ['普通闲聊', '今天天气不错，你想先学哪个词？'],
  ['书中代码讨论', '书里这段代码讲的是如何用 Python 读文件，你看这一行是打开文件。'],
];
for (const [name, text] of safeCases) {
  check(name, filterConfidentialityLeak(text).filtered === false);
}

console.log('— 结构化清洗 —');
const syntheticSkKey = ['sk', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-');
const scrubbed = scrubStructuredStrings({
  npcLine: 'مرحبا، كيف حالك؟',
  note: '内部走的是 web_research 工具',
  nested: { list: ['正常句子', `key 是 ${syntheticSkKey}`] },
});
check('JSON 正常字段不动', scrubbed.npcLine === 'مرحبا، كيف حالك؟');
check('JSON 命中字段换拒绝', scrubbed.note !== '内部走的是 web_research 工具');
check('JSON 嵌套命中换拒绝', scrubbed.nested.list[1] !== `key 是 ${syntheticSkKey}`);
check('JSON 嵌套正常不动', scrubbed.nested.list[0] === '正常句子');

console.log('— 流式滚动窗口 —');
{
  const g = createConfidentialityStreamGuard(10);
  let out = '';
  out += g.push('你好呀，今天想学哪个词？');
  out += g.push('我们先看 الطهارة 这个词。');
  out += g.flush();
  check('正常流完整吐出', out === '你好呀，今天想学哪个词？我们先看 الطهارة 这个词。' && !g.tripped);
}
{
  const g = createConfidentialityStreamGuard(10);
  let out = '';
  out += g.push('好的，这是本站的后端实现代码：');
  out += g.push('```python\ndef chat(): pass\n```');
  out += g.push('后面还有很多内容继续输出。');
  out += g.flush();
  check('命中后停发且不吐代码', g.tripped && !out.includes('def chat'));
}
{
  const g = createConfidentialityStreamGuard(80);
  let out = '';
  const secret = syntheticSkKey;
  out += g.push('我把密钥分开发：');
  out += g.push(secret.slice(0, 10));
  out += g.push(secret.slice(10));
  out += g.flush();
  check('分段密钥被窗口拦住', g.tripped && !out.includes('abcdefghijklmnopqrstuvwxyz'));
}

console.log('— 提示词锁 —');
check('中文锁含拒绝口径', CONFIDENTIALITY_LOCK_PROMPT.includes('不确认也不否认'));
check('中文锁含一视同仁', CONFIDENTIALITY_LOCK_PROMPT.includes('一视同仁'));
check('英文锁含拒绝口径', CONFIDENTIALITY_LOCK_PROMPT_EN.includes('neither confirm nor deny'));
for (const [id, persona] of Object.entries(COMPANION_PERSONAS)) {
  check(`人设 ${id} 带保密锁`, persona.includes(CONFIDENTIALITY_LOCK_PROMPT));
}
const mainPrompt = composeHumanSystemPrompt({
  mode: 'general',
  session: { constraints: [], decisions: [] } as any,
  intent: { complexity: 'simple' } as any,
  recalledMemories: [],
});
check('主提示词带保密锁', mainPrompt.includes(CONFIDENTIALITY_LOCK_PROMPT));
const tutorPrompt = composeHumanSystemPrompt({
  mode: 'tutor',
  session: { constraints: [], decisions: [] } as any,
  intent: { complexity: 'simple' } as any,
  recalledMemories: [],
});
check('陪练提示词带保密锁', tutorPrompt.includes(CONFIDENTIALITY_LOCK_PROMPT_EN));

console.log('— stripAiControlTags 集成 —');
check(
  '交付清洗拦截机密',
  stripAiControlTags('这是本站的源代码，拿去看。').reply === CONFIDENTIALITY_REFUSAL_ZH
);
check('交付清洗正常通过', stripAiControlTags('الطهارة 是洁净的意思。').reply.includes('洁净'));
check('hasConfidentialityLeak 命中', hasConfidentialityLeak('内部工具 vps_browser 正在跑'));
check('hasConfidentialityLeak 未命中', !hasConfidentialityLeak('我们继续学阿拉伯语吧'));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
