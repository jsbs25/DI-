/**
 * 共享 guest 桶隔离续集（审查第 6 批①续，每小时检查记忆深查 2026-11-30）：
 * 第 6 批只守卫了长期记忆的写/召回/列表；会话、用户画像、人格状态漏网——
 * 语义记忆开时，无令牌访客落 'guest' 共享桶，可枚举 guest 会话并读全文
 * （生产 /api/ai/sessions 无令牌实测可列 32 条）、共享画像与伙伴情绪。
 * 修复后（memoryStore.isGuestBlocked + personaState 同口径守卫）：
 *  ① 开关开：guest 会话不落库（临时对象）、列表/全文/删除/改状态一律空，
 *     历史 guest 数据读不到；画像不读不蒸馏；伙伴情绪不读不写；
 *  ② 有身份用户（anon_<id>/登录）各自空间不受影响，跨用户仍不可见；
 *  ③ 开关关（env=0）：旧行为原样保留（回滚演练依据），不误伤。
 * 运行：npx tsx scripts/test-guest-session-isolation-0028.ts
 */
import fs from 'node:fs';

const DB_FILE = '/tmp/guest-session-isolation-test.db';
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
const { PersonaStateStore } = await import('../server/ai/personaState.ts');

const store = new AIMemoryDatabase(DB_FILE);
const persona = new PersonaStateStore(DB_FILE);

const mem = (userId: string, category: string, summary: string, keywords: string) => ({
  userId,
  category: category as any,
  summary,
  keywords,
  confidence: 0.9,
  importance: 7,
});

console.log('=== ⓪ 旧行为基线（开关关 env=0：guest 会话/画像/情绪可写可读，修复前串话的来源） ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '0';
check('开关关判定', semantic.isSemanticMemoryEnabled() === false);
const legacySession = store.getOrCreateSession('guest', 'legacy-guest-session', 'hub');
store.appendMessage({ sessionId: legacySession.id, userId: 'guest', role: 'user', content: '访客甲的私密提问内容' });
store.appendMessage({ sessionId: legacySession.id, userId: 'guest', role: 'assistant', content: '给访客甲的回答内容' });
check('开关关：guest 会话可列', store.listSessions('guest').some((s) => s.id === 'legacy-guest-session'));
check(
  '开关关：guest 会话全文可读（旧行为）',
  store.getSessionMessages('guest', 'legacy-guest-session').length === 2
);
const legacyMem = store.upsertMemory(mem('guest', 'preference', '访客甲喜欢喝普洱茶和茉莉花茶', '茶 普洱茶'));
store.upsertMemory(mem('guest', 'goal', '访客甲打算今年考阿拉伯语证书', '阿拉伯语 考试'));
store.upsertMemory(mem('guest', 'relationship', '访客甲的妻子名叫测试小梅', '妻子'));
check('开关关：guest 画像可蒸馏', store.distillUserProfile('guest') !== null);
check('开关关：guest 伙伴情绪可写可读', persona.updateFromUserText('guest', 'chengcheng', '你真棒') !== null && persona.getState('guest', 'chengcheng') !== null);

console.log('=== ① 开关开（env=1）：guest 会话/画像/情绪禁读禁写 ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '1';
check('开关开判定', semantic.isSemanticMemoryEnabled() === true);
check('开关开：guest 会话列表为空', store.listSessions('guest').length === 0);
check('开关开：guest 历史会话读不到', store.getSession('guest', 'legacy-guest-session') === null);
check('开关开：guest 历史会话全文读不到', store.getSessionMessages('guest', 'legacy-guest-session').length === 0);
check('开关开：guest 删会话被拒', store.deleteSession('guest', 'legacy-guest-session') === false);
check(
  '开关开：guest 改会话状态被拒',
  store.updateSessionState('guest', 'legacy-guest-session', { title: '篡改标题' }) === null
);
const ephemeral = store.getOrCreateSession('guest', 'guest-ephemeral-1', 'hub');
check('开关开：guest 只拿到临时会话对象', ephemeral.id === 'guest-ephemeral-1' && ephemeral.turnCount === 0);
check('开关开：临时会话不落库', store.getSession('guest', 'guest-ephemeral-1') === null && store.listSessions('guest').length === 0);
const appended = store.appendMessage({ sessionId: ephemeral.id, userId: 'guest', role: 'user', content: '无身份访客的一句话' });
check('开关开：guest 消息只回对象不落库', appended.content === '无身份访客的一句话' && store.getSessionMessages('guest', ephemeral.id).length === 0);
check(
  '开关开：guest 改记忆被拒',
  legacyMem.memory ? store.updateMemory('guest', legacyMem.memory.id, { summary: '被篡改的记忆内容' }) === null : false
);
check(
  '开关开：guest 删记忆被拒',
  legacyMem.memory ? store.deleteMemory('guest', legacyMem.memory.id) === false : false
);
check('开关开：guest 画像读不到', store.getUserProfile('guest') === null);
check('开关开：guest 画像不刷新', store.getOrRefreshUserProfile('guest') === null);
check('开关开：guest 画像不蒸馏', store.distillUserProfile('guest') === null);
check('开关开：guest 伙伴情绪读不到', persona.getState('guest', 'chengcheng') === null);
check('开关开：guest 伙伴情绪不写', persona.updateFromUserText('guest', 'chengcheng', '你真棒') === null);
check(
  '开关开：Boss 后台仍能列出历史 guest 情绪行（可清理，不受影响）',
  persona.listStates(10, 'guest').length >= 1
);

console.log('=== ② 有身份用户不受影响，跨用户仍不可见 ===');
const sessionA = store.getOrCreateSession('anon_user_a', 'session-a-1', 'hub');
store.appendMessage({ sessionId: sessionA.id, userId: 'anon_user_a', role: 'user', content: '甲用户的问题' });
check('A 会话可列可读', store.listSessions('anon_user_a').length === 1 && store.getSessionMessages('anon_user_a', 'session-a-1').length === 1);
check('B 读不到 A 的会话', store.getSession('anon_user_b', 'session-a-1') === null && store.getSessionMessages('anon_user_b', 'session-a-1').length === 0);
store.upsertMemory(mem('anon_user_a', 'preference', '甲用户喜欢喝龙井茶', '茶 龙井'));
store.upsertMemory(mem('anon_user_a', 'goal', '甲用户打算学法语口语', '法语'));
store.upsertMemory(mem('anon_user_a', 'habit', '甲用户每天早起晨练', '早起 晨练'));
check('A 画像可蒸馏', store.distillUserProfile('anon_user_a') !== null);
check('A 伙伴情绪可写', persona.updateFromUserText('anon_user_a', 'chengcheng', '你真棒') !== null);

console.log('=== ③ 回滚形态（开关再关 env=0）：旧行为恢复，不误伤 ===');
process.env.ONE_AI_SEMANTIC_MEMORY = '0';
check(
  '开关关：guest 历史会话恢复可读',
  store.listSessions('guest').some((s) => s.id === 'legacy-guest-session') &&
    store.getSessionMessages('guest', 'legacy-guest-session').length === 2
);
check(
  '开关关：被拒删的 guest 记忆仍在',
  store.listMemories('guest').some((m) => m.summary.includes('普洱茶'))
);
check('开关关：guest 画像恢复可读', store.getUserProfile('guest') !== null);
check('开关关：guest 伙伴情绪恢复可读', persona.getState('guest', 'chengcheng') !== null);

persona.close();
console.log(`\n=== test-guest-session-isolation-0028: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
