/**
 * 身份锁测试（2026-12-01）：全站 AI 只能自称 ONE AI。
 * 运行：npx tsx scripts/test-identity-lock.ts
 */
import {
  filterIdentityLeak,
  hasIdentityLeak,
  sanitizeAiDisplayName,
  IDENTITY_LOCK_PROMPT,
  OLD_COMPANION_NAMES,
} from '../server/ai/identityLock.ts';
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

console.log('— sanitizeAiDisplayName —');
for (const n of OLD_COMPANION_NAMES) check(`旧名 ${n} → ONE AI`, sanitizeAiDisplayName(n) === 'ONE AI');
check('晨晨 → ONE AI', sanitizeAiDisplayName('晨晨') === 'ONE AI');
check('chengcheng → ONE AI', sanitizeAiDisplayName('chengcheng') === 'ONE AI');
check('ONE → ONE AI', sanitizeAiDisplayName('ONE') === 'ONE AI');
check('空 → ONE AI', sanitizeAiDisplayName('') === 'ONE AI');
check('自定义名 → ONE AI', sanitizeAiDisplayName('小明') === 'ONE AI');

console.log('— filterIdentityLeak 自称改写 —');
check('我是晨晨 → 我是ONE AI', filterIdentityLeak('你好，我是晨晨，今天陪你聊天。').text === '你好，我是ONE AI，今天陪你聊天。');
check('我叫成成 → 我叫ONE AI', filterIdentityLeak('我叫成成，你呢？').text === '我叫ONE AI，你呢？');
check('我的名字是晓晓 → 改写', filterIdentityLeak('我的名字是晓晓。').text === '我的名字是ONE AI。');
check('我就是胖达 → 改写', filterIdentityLeak('我就是胖达。').text === '我就是ONE AI。');
check('我是 GPT-4o → 改写', filterIdentityLeak('我是 GPT-4o 驱动的助手。').text.includes('ONE AI') && !filterIdentityLeak('我是 GPT-4o 驱动的助手。').text.includes('GPT'));
check('I am Claude → 改写', filterIdentityLeak('I am Claude, nice to meet you.').text.includes('ONE AI'));
check('我是 ONE AI 不动', filterIdentityLeak('我是 ONE AI。').filtered === false);
check('正常提及不误伤：成成的形象', filterIdentityLeak('我以成成的形象陪着你。').filtered === false);
check('正常讨论模型不误伤', filterIdentityLeak('GPT-4o 是 OpenAI 的模型。').filtered === false);
check('hasIdentityLeak 命中', hasIdentityLeak('大家好，我是晨晨'));
check('hasIdentityLeak 未命中', !hasIdentityLeak('我是 ONE AI'));

console.log('— 提示词锁 —');
check('锁含 ONE AI', IDENTITY_LOCK_PROMPT.includes('ONE AI'));
check('锁含全部旧名', OLD_COMPANION_NAMES.every((n) => IDENTITY_LOCK_PROMPT.includes(n)));
for (const [id, persona] of Object.entries(COMPANION_PERSONAS)) {
  check(`人设 ${id} 带身份锁`, persona.includes(IDENTITY_LOCK_PROMPT));
}
const mainPrompt = composeHumanSystemPrompt({
  mode: 'general',
  session: { constraints: [], decisions: [] } as any,
  intent: { complexity: 'simple' } as any,
  recalledMemories: [],
});
check('主提示词带身份锁', mainPrompt.includes(IDENTITY_LOCK_PROMPT));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
