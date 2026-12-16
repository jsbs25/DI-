/**
 * 语义记忆（第二阶段）定向测试（本地，无网络）：
 * 1) 语义召回：同义改写问句召回原记忆（开关开） vs 关键词（开关关对比）
 * 2) 画像生成与注入
 * 3) 身份冒充被拒（伪造令牌/无令牌自报 profileKey）
 * 4) 知识条目语义检索
 * 5) 回滚：开关关时召回与改动前一致（semantic 未传 == 旧路径）
 * 运行：ONE_AI_SEMANTIC_MEMORY=1 npx tsx scripts/test_semantic_memory.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-semantic-'));
process.env.EARTH_ONE_DATA_DIR = tmp;
process.env.EARTH_ONE_AI_MEMORY_DB_FILE = path.join(tmp, 'ai_memory.db');
process.env.EARTH_ONE_AI_DB_FILE = path.join(tmp, 'one_ai.db');
process.env.ONE_AI_SEMANTIC_MEMORY = '1';
process.env.ONE_AI_TEACHER_DISTILL = '1';
// This test asserts the no-embedding-provider fallback; isolate it from the
// production-default mem0 feature flag and any CI-provided endpoint settings.
process.env.ONE_AI_MEM0 = '0';
delete process.env.ONE_AI_EMBEDDING_URL;
delete process.env.ONE_AI_EMBEDDING_MODEL;
delete process.env.ONE_AI_EMBEDDING_KEY;

const { AIMemoryDatabase } = await import('../server/ai/memoryStore.ts');
const { OneAiDatabase } = await import('../server/oneAi/db.ts');
const {
  issueMemoryIdentityToken,
  verifyMemoryIdentityToken,
  resolveSemanticMemoryOwnerId,
  getEmbeddingProvider,
  semanticLexicalScore,
} = await import('../server/ai/semanticMemory.ts');
const { composeHumanSystemPrompt, prepareDialogueContextWithPersistentMemory } = await import('../server/ai/contextOrchestrator.ts');
const { createPersistentFact } = await import('../server/agentMemory/persistentMemory.ts');
const { analyzeDialogueTurn } = await import('../server/ai/intentAnalyzer.ts');

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; console.log(`FAIL ${name} ${detail}`); }
}

const mem = new AIMemoryDatabase(path.join(tmp, 'mem.db'));
const uid = 'test_user_semantic';

// 预置记忆
mem.upsertMemory({ userId: uid, category: 'relationship', summary: '用户的妻子是马晓梅', canonicalKey: 'rel:wife', keywords: '妻子 马晓梅', confidence: 0.95, importance: 9 });
mem.upsertMemory({ userId: uid, category: 'preference', summary: '用户喜欢喝咖啡不加糖', canonicalKey: 'pref:coffee', keywords: '咖啡', confidence: 0.9, importance: 8 });
mem.upsertMemory({ userId: uid, category: 'project', summary: '用户正在开发独一学习庭院网站', canonicalKey: 'proj:site', keywords: '网站 开发', confidence: 0.9, importance: 9 });
mem.upsertMemory({ userId: uid, category: 'habit', summary: '用户每天早上六点起床学习阿拉伯语', canonicalKey: 'habit:morning', keywords: '早起 阿拉伯语', confidence: 0.85, importance: 7 });

// 1) 语义召回：同义改写「我老婆叫什么」应召回妻子记忆
const sem = mem.recallMemories(uid, '我老婆叫什么名字', { limit: 6, semantic: true, bumpRecallStats: false });
check('semantic recall wife synonym', sem.some((m) => m.summary.includes('马晓梅')), JSON.stringify(sem.map((m) => m.summary)));
const sem2 = mem.recallMemories(uid, '我爱喝什么', { limit: 6, semantic: true, bumpRecallStats: false });
check('semantic recall coffee synonym', sem2.some((m) => m.summary.includes('咖啡')), JSON.stringify(sem2.map((m) => m.summary)));
check('semanticLexicalScore synonym > 0', semanticLexicalScore('我老婆是谁', '用户的妻子是马晓梅') > 0.05);
check('embedding provider null without explicit endpoint and mem0 disabled', getEmbeddingProvider() === null);

// 5) 回滚：semantic 未传走旧路径，结果确定性一致（两次调用相同顺序）
const old1 = mem.recallMemories(uid, '咖啡', { limit: 6, bumpRecallStats: false }).map((m) => m.id).join(',');
const old2 = mem.recallMemories(uid, '咖啡', { limit: 6, bumpRecallStats: false }).map((m) => m.id).join(',');
check('rollback old path deterministic', old1 === old2 && old1.length > 0);

// 2) 画像
const profile = mem.distillUserProfile(uid);
check('profile distilled', Boolean(profile && profile.summaryText.includes('马晓梅')), JSON.stringify(profile));
const session = mem.getOrCreateSession(uid, undefined, 'hub');
const intent = analyzeDialogueTurn('你好', session, 0);
const prompt = composeHumanSystemPrompt({
  mode: 'general', session, intent, recalledMemories: [], profileSummary: profile?.summaryText || '',
});
check('profile injected into prompt', prompt.includes('用户画像摘要') && prompt.includes('马晓梅'));
const promptNoProfile = composeHumanSystemPrompt({ mode: 'general', session, intent, recalledMemories: [] });
check('no profile => no profile section', !promptNoProfile.includes('用户画像摘要'));
check('profile delete', mem.deleteUserProfile(uid) && mem.getUserProfile(uid) === null);

// 3) 身份
const token = issueMemoryIdentityToken('anon_legit123');
check('token verify ok', verifyMemoryIdentityToken(token)?.uid === 'anon_legit123');
check('forged token rejected', verifyMemoryIdentityToken(token.slice(0, -3) + 'xxx') === null);
check('no token => guest (impersonation denied)', resolveSemanticMemoryOwnerId({ authUserId: '', memoryToken: '' }) === 'guest');
check('auth user wins', resolveSemanticMemoryOwnerId({ authUserId: 'user_42', memoryToken: 'garbage' }) === 'user_42');
check('valid token uid used', resolveSemanticMemoryOwnerId({ authUserId: '', memoryToken: token }) === 'anon_legit123');

// 4) 知识语义检索
const db = new OneAiDatabase(path.join(tmp, 'one.db'));
db.insertKnowledgeEntry({ topic: '阿拉伯语学习', question: '阿拉伯语怎么学最快', bestAnswer: '每天坚持听说读写，结合语境练习效果最好，坚持三个月可见效。', source: 'eval', score: 100 });
const kSem = db.searchKnowledgeEntriesSemantic('阿语学习方法', 3);
check('knowledge semantic search', kSem.length > 0, JSON.stringify(kSem.map((e) => e.topic)));

// 5) 共享 guest 桶隔离（审查第6批①）：语义记忆开时无身份不得写/读共享桶
const guestWrite = mem.upsertMemory({ userId: 'guest', category: 'fact', summary: '访客甲的私密事实不应进入共享记忆桶', confidence: 0.9, importance: 7 });
check('guest write rejected when semantic on', guestWrite.action === 'rejected', guestWrite.action);
check('guest recall empty when semantic on', mem.recallMemories('guest', '私密事实', { semantic: true }).length === 0);
check('guest list empty when semantic on', mem.listMemories('guest').length === 0);
check('anon token user unaffected', mem.upsertMemory({ userId: 'anon_legit123', category: 'fact', summary: '匿名令牌用户自己的记忆可以正常写入保存', confidence: 0.9, importance: 7 }).action !== 'rejected');


/* 6) Unified context recalls the new persistent fact store without crossing users. */
await createPersistentFact({
  userId: uid,
  content: '用户的妻子最喜欢读历史小说',
  category: 'profile',
  source: 'test',
  confidence: 0.98,
  skipVector: true,
});
await createPersistentFact({
  userId: 'test_user_beta',
  content: '另一个用户的秘密代号是 ZETA-ONLY-DO-NOT-LEAK',
  category: 'note',
  source: 'test',
  confidence: 0.99,
  skipVector: true,
});
const persistentCtx = await prepareDialogueContextWithPersistentMemory({
  userId: uid,
  prompt: '我妻子最喜欢读哪类书？',
  mode: 'general',
  channel: 'hub',
  clientHistory: [],
});
check(
  'primary chat context recalls a persistent fact',
  Boolean(persistentCtx.persistentMemoryHits?.some((hit) => hit.fact.content.includes('历史小说'))) &&
    persistentCtx.systemPrompt.includes('历史小说'),
  JSON.stringify(persistentCtx.persistentMemoryHits?.map((hit) => hit.fact.content)),
);
check(
  'persistent memory context never contains another user’s private fact',
  !persistentCtx.systemPrompt.includes('ZETA-ONLY-DO-NOT-LEAK'),
);
const guestPersistentCtx = await prepareDialogueContextWithPersistentMemory({
  userId: 'guest',
  prompt: '历史小说',
  mode: 'general',
  channel: 'hub',
  clientHistory: [],
});
check(
  'guest chat never reads persistent memory',
  !guestPersistentCtx.systemPrompt.includes('历史小说') &&
    (guestPersistentCtx.persistentMemoryHits || []).length === 0,
);

console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail > 0 ? 1 : 0);
