/**
 * 里程碑⑤ 纯函数/定向测试（不启完整服务）：
 * - 入选门 shouldDistillKnowledge（普通聊天不入选、验证通过才入选）
 * - 双答触发 shouldUseDualAnswer / isOrdinaryChat / roleMode / heuristicAnswerScore
 * - 新工具登记（toolRegistry）+ 参数校验 + workspace_files 删除确认门（requiresConfirmFor）
 * - 文字侧工具清单开关门（ONE_AI_TEACHER_DISTILL 关时新工具不出现）
 * - 知识条目 CRUD + 关键词检索 + 质量分回写（临时 DB）
 * - distillKnowledgeEntry 开关门（关时只读不写）
 * - contextOrchestrator 知识注入（开时有注入段、关时与无条目逐字一致）
 * - 工具 handler 直测：workspace_files 增删改查、memory_search、github_read 无 token 公开 API 冒烟
 * - Boss 知识接口 HTTP 层（mini express + 假管理员）：列表/删除/退役
 * 运行：npx tsx scripts/test-m5-pure.ts
 */
import fs from 'node:fs';
import path from 'node:path';

process.env.EARTH_ONE_DATA_DIR = '/tmp/m5-pure-data';
fs.rmSync('/tmp/m5-pure-data', { recursive: true, force: true });

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const td = await import('../server/ai/teacherDistill.ts');
const reg = await import('../server/ai/toolRegistry.ts');
const re = await import('../server/ai/reasoningEngine.ts');
const { OneAiDatabase, oneAiDb } = await import('../server/oneAi/db.ts');
const { aiMemoryStore } = await import('../server/ai/memoryStore.ts');
const { executeVoiceServerTool } = await import('../server/ai/toolExecutor.ts');
const ctxMod = await import('../server/ai/contextOrchestrator.ts');

// ---------- 入选门 ----------
console.log('[入选门]');
check('普通聊天不入选', td.shouldDistillKnowledge({ source: 'task', isOrdinaryChat: true, judgeSelected: true, verified: true, score: 100 }).eligible === false);
check('评测满分入选', td.shouldDistillKnowledge({ source: 'eval', score: 100 }).eligible === true);
check('评测未满分不入选', td.shouldDistillKnowledge({ source: 'eval', score: 80 }).eligible === false);
check('裁判选优+验证通过入选', td.shouldDistillKnowledge({ source: 'task', judgeSelected: true, verified: true }).eligible === true);
check('裁判选优但验证未过不入选', td.shouldDistillKnowledge({ source: 'task', judgeSelected: true, verified: false }).eligible === false);
check('验证通过但未经裁判不入选', td.shouldDistillKnowledge({ source: 'task', judgeSelected: false, verified: true }).eligible === false);
check('纠错成功+验证通过入选', td.shouldDistillKnowledge({ source: 'correction', correctionSuccess: true, verified: true }).eligible === true);
check('纠错未成功不入选', td.shouldDistillKnowledge({ source: 'correction', correctionSuccess: false, verified: true }).eligible === false);

// ---------- 双答触发 / 角色分工 ----------
console.log('[双答触发与角色分工]');
check('闲聊不触发双答', td.shouldUseDualAnswer({ prompt: '你好，今天心情不错' }) === false);
check('超短句不触发双答', td.shouldUseDualAnswer({ prompt: '在吗' }) === false);
check('深度分析触发双答', td.shouldUseDualAnswer({ prompt: '深度分析一下：学习阿拉伯语对在约旦生活有什么帮助？请分点说明' }) === true);
check('intentComplexity=deep 触发双答', td.shouldUseDualAnswer({ prompt: '帮我看看这个方案怎么样，利弊都说说', intentComplexity: 'deep' }) === true);
check('普通问题不触发双答', td.shouldUseDualAnswer({ prompt: '约旦的首都是哪里' }) === false);
check('roleMode plan=agent-plan', td.roleMode('plan') === 'agent-plan');
check('roleMode execute=agent', td.roleMode('execute') === 'agent');
check('roleMode verify=agent-verify', td.roleMode('verify') === 'agent-verify');
check('roleMode judge=agent-judge', td.roleMode('judge') === 'agent-judge');
check('heuristic 空文本=0', td.heuristicAnswerScore('') === 0);
check('heuristic 长结构文本更高', td.heuristicAnswerScore('1. 第一点说明 https://example.com ' + '内容'.repeat(80)) > td.heuristicAnswerScore('好的'));

// ---------- 工具登记与校验 ----------
console.log('[工具登记]');
for (const name of ['github_read', 'workspace_files', 'memory_search']) {
  const def = reg.getToolDef(name);
  check(`${name} 已登记`, Boolean(def), def ? `executor=${def.executor} channels=${def.channels.join('/')}` : '');
  check(`${name} 仅文字侧`, Boolean(def && def.channels.includes('text') && !def.channels.includes('voice')));
}
check('github_read 参数校验缺 repo 失败', reg.validateToolCallByName('github_read', {}).ok === false);
check('github_read 参数校验合法通过', reg.validateToolCallByName('github_read', { repo: 'jsbs25/DI-', action: 'commits' }).ok === true);
check('workspace_files 参数校验缺 action 失败', reg.validateToolCallByName('workspace_files', {}).ok === false);
check('memory_search 参数校验合法通过', reg.validateToolCallByName('memory_search', { query: '颜色' }).ok === true);
const wsDef = reg.getToolDef('workspace_files');
check('workspace_files delete 走确认门', wsDef?.requiresConfirmFor?.({ action: 'delete' }) === true);
check('workspace_files list 不走确认门', wsDef?.requiresConfirmFor?.({ action: 'list' }) === false);
check('workspace_files write 不走确认门', wsDef?.requiresConfirmFor?.({ action: 'write' }) === false);
check('github_read 只读分级', reg.getToolDef('github_read')?.sideEffect === 'read');
check('memory_search 只读分级', reg.getToolDef('memory_search')?.sideEffect === 'read');

// 文字侧清单开关门
process.env.ONE_AI_TEACHER_DISTILL = '0';
const offNames = re.listTextAgentTools().map((d) => d.name);
check('开关关时新工具不进清单', !offNames.includes('github_read') && !offNames.includes('workspace_files') && !offNames.includes('memory_search'), `tools=${offNames.length}`);
check('开关关时旧工具仍在', offNames.includes('web_research') && offNames.includes('create_file'));
process.env.ONE_AI_TEACHER_DISTILL = '1';
const onNames = re.listTextAgentTools().map((d) => d.name);
check('开关开时新工具进清单', onNames.includes('github_read') && onNames.includes('workspace_files') && onNames.includes('memory_search'));
check('语音声明不含新工具', !reg.toGeminiDeclarations('voice').some((d: any) => ['github_read', 'workspace_files', 'memory_search'].includes(d.name)));

// ---------- 知识条目 CRUD + 检索 + 质量回写（临时 DB） ----------
console.log('[知识条目 DB]');
const tmpDb = new OneAiDatabase('/tmp/m5-pure-data/test_knowledge.db');
const e1 = tmpDb.insertKnowledgeEntry({ topic: '阿拉伯语学习', question: '学习阿拉伯语对在约旦生活有什么帮助', bestAnswer: '帮助很大：日常沟通、办事、交朋友都用得上。', source: 'task', score: 88, modelEndpoint: 'ep_test_a' });
check('插入条目', Boolean(e1.id) && e1.status === 'active' && e1.score === 88);
const e2 = tmpDb.insertKnowledgeEntry({ topic: '安曼景点', question: '安曼有哪些主要景点', bestAnswer: '城堡山、罗马剧场、彩虹街。', source: 'eval', score: 100, modelEndpoint: 'eval-suite' });
check('插入第二条', Boolean(e2.id));
check('列表可查', tmpDb.listKnowledgeEntries({ status: 'active' }).length === 2);
check('按关键词过滤', tmpDb.listKnowledgeEntries({ query: '阿拉伯语' }).length === 1);
const hits = tmpDb.searchKnowledgeEntries('在约旦学阿拉伯语有用吗', 3);
check('关键词检索命中', hits.length >= 1 && hits[0].id === e1.id, `hits=${hits.map((h) => h.topic).join(',')}`);
check('无关词不命中', tmpDb.searchKnowledgeEntries('量子计算机超导电路', 3).length === 0);
check('同题查找', tmpDb.findKnowledgeByQuestion('学习阿拉伯语对在约旦生活有什么帮助')?.id === e1.id);
check('退役生效', tmpDb.retireKnowledgeEntry(e1.id) === true && tmpDb.getKnowledgeEntry(e1.id)?.status === 'retired');
check('退役后不参与检索', !tmpDb.searchKnowledgeEntries('在约旦学阿拉伯语有用吗', 3).some((h) => h.id === e1.id));
check('删除生效', tmpDb.deleteKnowledgeEntry(e2.id) === true && tmpDb.getKnowledgeEntry(e2.id) === null);
check('删不存在返回 false', tmpDb.deleteKnowledgeEntry('know_nope') === false);

// 质量分回写（种子端点）
const seedEp = tmpDb.getEndpoint('ep_kilo_auto_free');
check('种子端点存在', Boolean(seedEp), seedEp ? `quality=${seedEp.qualityScore}` : '');
if (seedEp) {
  const before = seedEp.qualityScore;
  const after = tmpDb.adjustEndpointQualityScore('ep_kilo_auto_free', 2);
  check('裁判胜者 +2 回写', after !== null && Math.abs(after - Math.min(98, before + 2)) < 0.01, `${before} -> ${after}`);
  tmpDb.recordUsageLedger({
    requestId: 'm5_test_ledger_1', idempotencyKey: null, userId: 'test', userTier: 'free', taskType: 'B', privacyMode: 'standard',
    selectedEndpointId: 'ep_kilo_auto_free', fallbackChainJson: '[]', failoverCount: 0, inputTokens: 10, outputTokens: 10,
    estimatedCostUsd: 0, ttftMs: 100, totalMs: 200, status: 'success', errorCategory: null, createdAt: new Date().toISOString(),
  });
  const updated = tmpDb.writebackSystemEvalQuality(new Date(Date.now() - 60_000).toISOString(), 90);
  check('系统评测回写覆盖窗口端点', updated >= 1, `updated=${updated}`);
}

// ---------- distillKnowledgeEntry 开关门（走单例 oneAiDb，临时数据目录） ----------
console.log('[沉淀开关门]');
process.env.ONE_AI_TEACHER_DISTILL = '0';
const offRes = td.distillKnowledgeEntry({ source: 'eval', score: 100, question: '开关关测试问题是什么', bestAnswer: '这是一个足够长的测试答案，用来验证开关关闭时不会写入知识表。' });
check('开关关时不写入', offRes.stored === false && oneAiDb.listKnowledgeEntries({ status: 'all', query: '开关关测试' }).length === 0, offRes.reason);
process.env.ONE_AI_TEACHER_DISTILL = '1';
const chatRes = td.distillKnowledgeEntry({ source: 'task', isOrdinaryChat: true, judgeSelected: true, verified: true, score: 95, question: '普通聊天测试问题', bestAnswer: '这是一个足够长的测试答案，普通聊天不应该被沉淀进知识库里。' });
check('开关开时普通聊天仍不入选', chatRes.stored === false, chatRes.reason);
const okRes = td.distillKnowledgeEntry({ source: 'task', judgeSelected: true, verified: true, score: 91, question: '里程碑五沉淀测试：深度题的答案是什么', bestAnswer: '这是经过裁判选优且验证通过的深度题答案，内容足够长可以沉淀。', modelEndpoint: 'ep_test_a' });
check('裁判选优+验证通过可沉淀', okRes.stored === true && Boolean(okRes.entry?.id), okRes.reason);
const dupRes = td.distillKnowledgeEntry({ source: 'task', judgeSelected: true, verified: true, score: 80, question: '里程碑五沉淀测试：深度题的答案是什么', bestAnswer: '这是分数更低的重复答案，不应该覆盖已有更高分条目才对。', modelEndpoint: 'ep_test_b' });
check('同题低分不覆盖', dupRes.stored === false, dupRes.reason);
if (okRes.entry) oneAiDb.deleteKnowledgeEntry(okRes.entry.id);

// ---------- contextOrchestrator 注入 ----------
console.log('[知识注入]');
process.env.ONE_AI_TEACHER_DISTILL = '1';
const injEntry = oneAiDb.insertKnowledgeEntry({ topic: '注入测试', question: '注入测试专用问题词', bestAnswer: '注入测试专用答案内容，足够长。', source: 'eval', score: 100, modelEndpoint: 'eval-suite' });
const ctxOn = ctxMod.prepareDialogueContext({ userId: 'm5-inject-user', prompt: '注入测试专用问题词怎么回事', mode: 'general', channel: 'hub', clientHistory: [] });
check('开关开时注入段出现', ctxOn.systemPrompt.includes('ONE 自有知识库沉淀') && ctxOn.knowledgeEntries.length >= 1, `entries=${ctxOn.knowledgeEntries.length}`);
process.env.ONE_AI_TEACHER_DISTILL = '0';
const ctxOff = ctxMod.prepareDialogueContext({ userId: 'm5-inject-user', prompt: '注入测试专用问题词怎么回事', mode: 'general', channel: 'hub', clientHistory: [] });
check('开关关时注入停止', !ctxOff.systemPrompt.includes('ONE 自有知识库沉淀') && ctxOff.knowledgeEntries.length === 0);
oneAiDb.deleteKnowledgeEntry(injEntry.id);

// ---------- 工具 handler 直测 ----------
console.log('[工具 handler]');
const toolCtx: any = { uid: 'm5-tool-user', lang: 'zh', urlProfileKey: 'm5tooluser01', sessionId: 'm5-sess', confirmed: true, sendToClient: () => {} };
const w1 = await executeVoiceServerTool('workspace_files', { action: 'write', name: 'm5-note.txt', content: '里程碑五工作区测试内容' }, toolCtx);
check('workspace_files write', w1?.ok === true && w1.fileName === 'm5-note.txt', JSON.stringify(w1).slice(0, 120));
const w2 = await executeVoiceServerTool('workspace_files', { action: 'list' }, toolCtx);
check('workspace_files list 含新文件', w2?.ok === true && Array.isArray(w2.files) && w2.files.some((f: any) => f.name === 'm5-note.txt'));
const w3 = await executeVoiceServerTool('workspace_files', { action: 'read', name: 'm5-note.txt' }, toolCtx);
check('workspace_files read 内容对', w3?.ok === true && String(w3.content || '').includes('里程碑五'));
const w4 = await executeVoiceServerTool('workspace_files', { action: 'write', name: 'm5-note.txt', content: '改过的内容' }, toolCtx);
const w5 = await executeVoiceServerTool('workspace_files', { action: 'read', name: 'm5-note.txt' }, toolCtx);
check('workspace_files 改文件生效', w4?.ok === true && String(w5?.content || '') === '改过的内容');
const w6 = await executeVoiceServerTool('workspace_files', { action: 'delete', name: 'm5-note.txt' }, toolCtx);
const w7 = await executeVoiceServerTool('workspace_files', { action: 'read', name: 'm5-note.txt' }, toolCtx);
check('workspace_files delete 后读不到', w6?.ok === true && w7?.ok === false);
const audit = oneAiDb.listToolAudit(20).filter((a: any) => a.tool_name === 'workspace_files');
check('workspace_files 审计有记录', audit.length >= 4, `auditRows=${audit.length}`);

// memory_search
aiMemoryStore.upsertMemory({ userId: 'm5-tool-user', category: 'preference', summary: '用户最喜欢的颜色是墨绿色', keywords: '颜色 墨绿色', confidence: 0.98, importance: 9, canonicalKey: 'pref:color', replacesConflictingKey: true });
const m1 = await executeVoiceServerTool('memory_search', { query: '我最喜欢的颜色是什么' }, toolCtx);
check('memory_search 召回', m1?.ok === true && Array.isArray(m1.memories) && m1.memories.some((m: any) => String(m.summary).includes('墨绿色')), JSON.stringify(m1).slice(0, 160));
const m2 = await executeVoiceServerTool('memory_search', { query: '颜色', mode: 'semantic' }, toolCtx);
check('memory_search semantic 预留注明', m2?.ok === true && String(m2.note || '').includes('预留'));

// github_read 无 token 公开 API 冒烟（沙箱网络可能受限，如实记录不硬失败）
const g1 = await executeVoiceServerTool('github_read', { repo: 'jsbs25/DI-', action: 'repo' }, toolCtx);
const gText = JSON.stringify(g1 || {});
check('github_read 不崩溃且不泄露 token', Boolean(g1) && !/ghp_|github_pat_|Bearer\s+[A-Za-z0-9]/.test(gText), gText.slice(0, 160));
if (g1?.ok === true) {
  check('github_read 公开 API 冒烟成功', String(g1.fullName || '').toLowerCase().includes('di-') && String(g1.note || '').includes('公开 API'), `fullName=${g1.fullName}`);
} else {
  console.log(`  .. github_read 冒烟未成功（沙箱网络受限，如实记录）: ${String(g1?.error || '')}`);
  check('github_read 失败有诚实错误', typeof g1?.error === 'string' && g1.error.length > 0);
}
const gBad = await executeVoiceServerTool('github_read', { repo: '不是仓库名', action: 'repo' }, toolCtx);
check('github_read 坏仓库名被拒', gBad?.ok === false);

// ---------- Boss 知识接口 HTTP 层 ----------
console.log('[Boss 知识接口]');
const express = (await import('express')).default;
const { createOneAiAdminRouter } = await import('../server/oneAi/adminRoutes.ts');
process.env.ONE_AI_TEACHER_DISTILL = '1';
const httpEntry = oneAiDb.insertKnowledgeEntry({ topic: '接口测试', question: '接口测试问题', bestAnswer: '接口测试答案，足够长。', source: 'eval', score: 100, modelEndpoint: 'eval-suite' });
const app = express();
app.use(express.json());
app.use('/api/admin/ai', createOneAiAdminRouter(() => ({ id: 'user_cn_1', role: 'admin' }) as any));
const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const port = (server.address() as any).port;
try {
  const listRes = await fetch(`http://127.0.0.1:${port}/api/admin/ai/knowledge-entries?status=all`);
  const listData: any = await listRes.json().catch(() => ({}));
  check('知识列表接口 200', listRes.status === 200 && listData.success === true && Array.isArray(listData.entries), `status=${listRes.status}`);
  check('列表带来源与分数', listData.entries?.some((e: any) => e.id === httpEntry.id && e.source === 'eval' && e.score === 100));
  const retireRes = await fetch(`http://127.0.0.1:${port}/api/admin/ai/knowledge-entries/${httpEntry.id}/retire`, { method: 'POST' });
  check('退役接口 200', retireRes.status === 200);
  const delRes = await fetch(`http://127.0.0.1:${port}/api/admin/ai/knowledge-entries/${httpEntry.id}`, { method: 'DELETE' });
  const delData: any = await delRes.json().catch(() => ({}));
  check('删除接口 200', delRes.status === 200 && delData.success === true && oneAiDb.getKnowledgeEntry(httpEntry.id) === null);
  const del404 = await fetch(`http://127.0.0.1:${port}/api/admin/ai/knowledge-entries/know_nope`, { method: 'DELETE' });
  check('删不存在 404', del404.status === 404);
} finally {
  server.close();
}

// 清理工作区测试目录
try { fs.rmSync(path.resolve(process.cwd(), 'data', 'ai-files', 'anon_m5tooluser01'), { recursive: true, force: true }); } catch {}

console.log(`\nM5 PURE TESTS: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
