/**
 * 共享 guest 记忆桶隔离复现用例（审查第 6 批①，问题 #15）：
 * 语义记忆开时，无有效身份（未登录 + 无签名令牌）落 'guest' 共享桶——
 * 修复前：任意访客的记忆写进同一桶、又能互相召回（本地评测 M3 已实证串话）。
 * 修复后（memoryStore 守卫 + memoryAdmin 守卫）：
 *  ① 开关开：guest 写被拒、召回/列表/管理面一律空，历史 guest 数据读不到；
 *  ② 有签名令牌的匿名用户走各自 anon_<id> 空间，互不可见；
 *  ③ 开关关（env=0）：旧行为原样保留（回滚演练依据），不误伤。
 * 运行：npx tsx scripts/test-guest-memory-isolation.ts
 */
import fs from 'node:fs';

const DB_FILE = '/tmp/guest-isolation-test.db';
fs.rmSync(DB_FILE, { force: true });
fs.rmSync(`${DB_FILE}-wal`, { force: true });
fs.rmSync(`${DB_FILE}-shm`, { force: true });

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const { AIMemoryDatabase } = await import('../server/ai/memoryStore.ts');
const semantic = await import('../server/ai/semanticMemory.ts');
const { createMemoryAdmin } = await import('../server/agentMemory/memoryAdmin.ts');

const store = new AIMemoryDatabase(DB_FILE);
const admin = createMemoryAdmin({ store, dbPath: DB_FILE });

const teaMemory = (userId: string, summary: string) => ({
  userId,
  category: 'preference' as const,
  summary,
  keywords: '茶 喝茶',
  confidence: 0.9,
  importance: 6,
});

console.log('=== ⓪ 旧行为基线（开关关 env=0：guest 桶可写可读，修复前串话的来源） ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '0';
check('开关关判定', semantic.isSemanticMemoryEnabled() === false);
const legacyWrite = store.upsertMemory(teaMemory('guest', '访客甲喜欢喝普洱茶'));
check('开关关：guest 写入成功（旧行为）', legacyWrite.action === 'inserted', `action=${legacyWrite.action}`);
check(
  '开关关：guest 能召回共享桶（旧行为）',
  store.recallMemories('guest', '喝茶').some((m) => m.summary.includes('普洱茶'))
);

console.log('=== ① 开关开（env=1）：guest 禁写禁读，不再串话 ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '1';
check('开关开判定', semantic.isSemanticMemoryEnabled() === true);
const blockedWrite = store.upsertMemory(teaMemory('guest', '访客乙喜欢喝龙井茶'));
check('开关开：guest 新写入被拒', blockedWrite.action === 'rejected', `action=${blockedWrite.action}`);
check(
  '开关开：guest 召回为空（历史共享桶也读不到）',
  store.recallMemories('guest', '喝茶').length === 0
);
check('开关开：guest 列表为空', store.listMemories('guest').length === 0);
check(
  '开关开：空 userId 同样按 guest 拦截',
  store.upsertMemory(teaMemory('', '无身份访客喜欢喝乌龙茶')).action === 'rejected' &&
    store.recallMemories('', '喝茶').length === 0
);

console.log('=== ② 有令牌的匿名用户：各自空间互不可见 ===');
const tokenA = semantic.issueMemoryIdentityToken('anon_user_a');
const tokenB = semantic.issueMemoryIdentityToken('anon_user_b');
check('令牌解析出各自 uid', semantic.resolveSemanticMemoryOwnerId({ memoryToken: tokenA }) === 'anon_user_a');
check('无令牌 → guest', semantic.resolveSemanticMemoryOwnerId({}) === 'guest');
check('伪造令牌 → guest', semantic.resolveSemanticMemoryOwnerId({ memoryToken: 'v1.forged.sig' }) === 'guest');
check(
  '登录会话优先于令牌',
  semantic.resolveSemanticMemoryOwnerId({ authUserId: 'user-9', memoryToken: tokenA }) === 'user-9'
);
store.upsertMemory(teaMemory('anon_user_a', '甲用户喜欢喝普洱茶'));
store.upsertMemory(teaMemory('anon_user_b', '乙用户喜欢喝龙井茶'));
const recallA = store.recallMemories('anon_user_a', '喝茶');
const recallB = store.recallMemories('anon_user_b', '喝茶');
check(
  'A 只召回自己的',
  recallA.some((m) => m.summary.includes('普洱茶')) && !recallA.some((m) => m.summary.includes('龙井茶')),
  recallA.map((m) => m.summary).join('|')
);
check(
  'B 只召回自己的',
  recallB.some((m) => m.summary.includes('龙井茶')) && !recallB.some((m) => m.summary.includes('普洱茶')),
  recallB.map((m) => m.summary).join('|')
);
check(
  'A/B 都看不到历史 guest 桶的「访客甲」条目',
  ![...recallA, ...recallB].some((m) => m.summary.includes('访客甲'))
);

console.log('=== ③ 管理面（memoryAdmin 直查 SQL）同口径守卫 ===');
check('开关开：admin list guest 为空', admin.listMemories('guest').total === 0);
check('开关开：admin export guest 为空', admin.exportMemories('guest').count === 0);
check('开关开：admin stats guest 为零', admin.getStats('guest').total === 0);
check(
  '开关开：admin list anon_user_a 可见自己',
  admin.listMemories('anon_user_a').items.some((m) => m.summary.includes('普洱茶'))
);

console.log('=== ④ 回滚形态（开关再关 env=0）：旧行为恢复，不误伤 ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '0';
check(
  '开关关：guest 召回恢复旧行为',
  store.recallMemories('guest', '喝茶').some((m) => m.summary.includes('访客甲'))
);
check('开关关：admin list guest 恢复旧行为', admin.listMemories('guest').total >= 1);

admin.close();
console.log(`\n=== test-guest-memory-isolation: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
