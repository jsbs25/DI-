/**
 * ONE AUTONOMOUS INTELLIGENCE 子任务 F 测试：One Memory 管理 + One Developer 闭环
 * 全部离线：临时记忆 DB、stub modelFn / verification / fetchFn，绝不真调模型与 GitHub。
 * 运行：node --import tsx scripts/test_oai_memory_dev.ts（在仓库根目录）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

async function main() {
  const testDir = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-oai-f-test-'));
  const memDbPath = path.join(testDir, 'ai_memory.db');
  const devDbPath = path.join(testDir, 'one_ai.db');

  // 模块级存储路径必须在动态 import 前隔离
  process.env.EARTH_ONE_DATA_DIR = testDir;
  process.env.EARTH_ONE_DATA_FILE = path.join(testDir, 'server_data.json');
  process.env.EARTH_ONE_SELF_DEV_DB_FILE = path.join(testDir, 'self_dev.db');
  process.env.EARTH_ONE_AI_MEMORY_DB_FILE = memDbPath;
  process.env.EARTH_ONE_AI_DB_FILE = devDbPath;
  process.env.EARTH_ONE_SKIP_OLLAMA_DETECTION = 'true';
  // 开关默认已开（2026-11-28 Boss 下令），关状态用显式 env=0 模拟
  process.env.ONE_AGENT_MEMORY_ADMIN = '0';
  process.env.ONE_AGENT_DEVELOPER_GITHUB_WRITE = '0';
  delete process.env.ONE_AI_SEMANTIC_MEMORY;

  const { DatabaseSync } = await import('node:sqlite');
  const { AIMemoryDatabase } = await import('../server/ai/memoryStore.ts');
  const { createMemoryAdmin, memoryJaccardSimilarity } = await import('../server/agentMemory/memoryAdmin.ts');
  const { createDevService } = await import('../server/agentDeveloper/devService.ts');
  const { createBranchAndPr, getGithubToken, isGithubWriteEnabled } = await import('../server/agentDeveloper/githubFlow.ts');
  const { validateAndPreviewOperations } = await import('../server/oneAi/selfDevEngine.ts');
  const { registerAgentMemoryRoutes, isAgentMemoryAdminEnabled } = await import('../server/agentMemory/routes.ts');
  const { registerAgentDeveloperRoutes } = await import('../server/agentDeveloper/routes.ts');
  const express = (await import('express')).default;

  let passed = 0;
  function check(cond: unknown, label: string) {
    assert.ok(cond, label);
    passed += 1;
    console.log(`  ✓ ${label}`);
  }

  try {
    console.log('— One Memory 管理 —');
    const memDb = new AIMemoryDatabase(memDbPath);
    const admin = createMemoryAdmin({ store: memDb, dbPath: memDbPath });

    const a1 = memDb.upsertMemory({ userId: 'userA', category: 'habit', summary: '用户每天清晨喝手冲咖啡后开始背单词', confidence: 0.9, importance: 7 });
    const a2 = memDb.upsertMemory({ userId: 'userA', category: 'project', summary: '用户正在开发独一学习庭院网站并维护钥匙码系统', confidence: 0.9, importance: 8 });
    const b1 = memDb.upsertMemory({ userId: 'userB', category: 'preference', summary: '用户喜欢听轻音乐写作业时保持安静环境', confidence: 0.9, importance: 6 });
    check(a1.action !== 'rejected' && a1.memory, 'userA 记忆写入成功');
    check(b1.memory, 'userB 记忆写入成功');

    const listA = admin.listMemories('userA');
    check(listA.total === 2 && listA.items.every((m) => m.userId === 'userA'), '列表按 userId 隔离（A 只看到自己的）');
    const listB = admin.listMemories('userB');
    check(listB.total === 1 && listB.items[0].id === b1.memory!.id, 'B 看不到 A 的记忆');
    const listQ = admin.listMemories('userA', { q: '咖啡' });
    check(listQ.total === 1 && listQ.items[0].id === a1.memory!.id, 'q 关键词过滤');
    const listPage = admin.listMemories('userA', { page: 2, pageSize: 1 });
    check(listPage.total === 2 && listPage.items.length === 1, '分页 total 正确');

    const upd = admin.updateMemory('userA', a1.memory!.id, { importance: 9 });
    check(upd && upd.importance === 9, 'updateMemory 修改重要度');
    const updCross = admin.updateMemory('userB', a1.memory!.id, { importance: 1 });
    check(updCross === null, '跨用户修改被拒绝（隔离）');

    // 去重夹具：直写 SQL 绕过 upsert 合并，造一对近重复
    const raw = new DatabaseSync(memDbPath);
    const now = Date.now();
    const insertMem = raw.prepare(
      `INSERT INTO ai_memories (id, user_id, category, summary, canonical_key, keywords, confidence, importance, status, created_at, updated_at)
       VALUES (?, ?, 'habit', ?, '', '', 0.9, ?, 'active', ?, ?)`
    );
    insertMem.run('mem_dup_1', 'userA', '用户每天清晨六点起床背阿拉伯语单词', 8, now, now + 1000);
    insertMem.run('mem_dup_2', 'userA', '用户每天清晨六点起床背阿拉伯语单词和句子', 6, now, now);
    insertMem.run('mem_dup_b', 'userB', '用户每天清晨六点起床背阿拉伯语单词和句子', 6, now, now);
    raw.close();
    const sim = memoryJaccardSimilarity('用户每天清晨六点起床背阿拉伯语单词', '用户每天清晨六点起床背阿拉伯语单词和句子');
    check(sim > 0.5, `近重复相似度可测（${sim.toFixed(2)}）`);

    const dry = admin.dedupMemories('userA', { dryRun: true, threshold: 0.5 });
    check(dry.dryRun && dry.groups.length >= 1 && dry.supersededCount >= 1, 'dedup dryRun 只报告');
    const afterDry = admin.listMemories('userA', { q: '阿拉伯语单词' });
    check(afterDry.total === 2, 'dryRun 后数据未变（仍 2 条 active）');

    const real = admin.dedupMemories('userA', { dryRun: false, threshold: 0.5 });
    check(!real.dryRun && real.supersededCount >= 1, 'dedup 正式跑标记重复');
    const afterReal = admin.listMemories('userA', { q: '阿拉伯语单词' });
    check(afterReal.total === 1 && afterReal.items[0].id === 'mem_dup_1', '保留最高重要度一条（mem_dup_1）');
    const supersededList = admin.listMemories('userA', { status: 'superseded' });
    check(supersededList.items.some((m) => m.id === 'mem_dup_2' && m.supersededBy === 'mem_dup_1'), '重复条标 superseded 并指向保留条');
    const listBAfter = admin.listMemories('userB', { q: '阿拉伯语单词' });
    check(listBAfter.total === 1 && listBAfter.items[0].id === 'mem_dup_b', 'dedup 不触碰其他用户');

    const delOk = admin.deleteMemory('userA', a2.memory!.id);
    check(delOk, 'deleteMemory 软删成功');
    const archived = admin.listMemories('userA', { status: 'archived' });
    check(archived.items.some((m) => m.id === a2.memory!.id), '软删后状态为 archived（非硬删）');
    check(!admin.deleteMemory('userB', a1.memory!.id), '跨用户软删被拒绝');

    const exp = admin.exportMemories('userA');
    check(exp.userId === 'userA' && exp.count === exp.memories.length && exp.count >= 4 && typeof exp.exportedAt === 'string', '导出形状（userId/exportedAt/count/memories）');
    const stats = admin.getStats('userA');
    check(stats.total === exp.count && (stats.byStatus.archived || 0) >= 1, '统计条数与导出一致');
    admin.close();

    console.log('— One Developer 闭环 —');
    // 真实校验器冒烟：合法 create 通过、敏感路径拒绝（不落盘）
    const realValidate = validateAndPreviewOperations([
      { path: 'scripts/test_oai_fixture_never_written.ts', action: 'create', content: 'export const x = 1;\n', rationale: '夹具' },
    ]);
    check(realValidate.ok, '真实 validateAndPreviewOperations 接受合法 create');
    const badValidate = validateAndPreviewOperations([{ path: '.env', action: 'create', content: 'SECRET=1' }]);
    check(!badValidate.ok, '真实校验器拒绝 .env');

    const calls: string[] = [];
    const stubEngine: any = {
      scanRepository: () => ({ generatedAt: '', totalFiles: 3, totalLines: 30, byArea: { src: { files: 1, lines: 10 }, server: { files: 1, lines: 10 }, scripts: { files: 1, lines: 10 }, root: { files: 0, lines: 0 } }, largestFiles: [], apiRoutes: [], testScripts: [], allFiles: [] }),
      searchCodeInRepo: () => [],
      readRepoFileSlice: () => ({ ok: false, error: 'stub' }),
      validateAndPreviewOperations: (ops: any[]) => ({
        ok: true,
        operations: ops.map((o) => ({ ...o, diffPreview: 'stub diff', additions: 1, deletions: 0 })),
      }),
      createSnapshotForOperations: () => {
        calls.push('snapshot');
        return { snapshotId: 'snap_stub_1', runId: null, userId: 'u', summary: '', files: [], status: 'active', createdAt: '', restoredAt: null };
      },
      applyValidatedOperations: () => {
        calls.push('apply');
      },
      rollbackSnapshot: (id: string) => {
        calls.push(`rollback:${id}`);
        return { ok: true, restoredFiles: ['scripts/x.ts'] };
      },
      runVerificationSuite: async () => ({ passed: true, checks: [], ranAt: new Date().toISOString() }),
    };
    const goodModel = async () =>
      JSON.stringify({
        diagnosis: '夹具诊断',
        plan: ['新建夹具文件'],
        operations: [{ path: 'scripts/test_oai_fixture.ts', action: 'create', content: 'export const y = 2;\n', rationale: '夹具' }],
      });

    const svcOk = createDevService({
      dbPath: devDbPath,
      engine: stubEngine,
      verificationFn: async () => ({
        passed: true,
        checks: [{ name: 'stub tsc', command: 'tsc --noEmit', ok: true, exitCode: 0, durationMs: 1, output: '0 errors' }],
        ranAt: new Date().toISOString(),
      }),
    });
    const prop1 = await svcOk.devPropose({ goal: '新增一个夹具模块用于测试', userId: 'boss1', modelFn: goodModel });
    check(prop1.status === 'proposed' && prop1.operations.length === 1, 'devPropose 产出已校验提案');
    check(svcOk.getRun(prop1.runId)?.status === 'proposed', '提案已落库 agent_dev_runs');
    const applied1 = await svcOk.devApply(prop1.runId, { userId: 'boss1' });
    check(applied1.status === 'applied_verified' && applied1.snapshotId === 'snap_stub_1', '验证通过 → applied_verified');
    check(!calls.some((c) => c.startsWith('rollback')), '验证通过不回滚');
    const report1 = svcOk.devReport(prop1.runId) || '';
    check(report1.includes('改了什么') && report1.includes('测试结果') && report1.includes('风险') && report1.includes('ONE AI'), 'devReport Markdown 含改动/测试/风险');

    const svcFail = createDevService({
      dbPath: devDbPath,
      engine: stubEngine,
      verificationFn: async () => ({
        passed: false,
        checks: [{ name: 'stub tsc', command: 'tsc --noEmit', ok: false, exitCode: 2, durationMs: 1, output: 'error TS0000' }],
        ranAt: new Date().toISOString(),
      }),
    });
    const prop2 = await svcFail.devPropose({ goal: '再新增一个夹具模块用于回滚测试', userId: 'boss1', modelFn: goodModel });
    const applied2 = await svcFail.devApply(prop2.runId, { userId: 'boss1' });
    check(applied2.status === 'rolled_back', '验证失败 → 自动回滚状态');
    check(calls.includes('rollback:snap_stub_1'), '验证失败调用 rollbackSnapshot');
    const propBad = await svcFail.devPropose({ goal: '模型胡言乱语测试目标', userId: 'boss1', modelFn: async () => '不是 JSON' });
    check(propBad.status === 'failed' && Boolean(propBad.errorMessage), '模型非 JSON → 诚实失败');
    svcOk.close();
    svcFail.close();

    console.log('— GitHub 四重门 —');
    check(!isGithubWriteEnabled(), 'GitHub 写开关 env=0 时关（回滚路径）');
    const gateOff = await createBranchAndPr(
      { branchName: 'feat/x', files: [{ path: 'a.ts', content: 'x' }], title: 't' },
      { isBoss: true, confirm: true, tokenFn: async () => 'tok_stub' }
    );
    check(!gateOff.ok && gateOff.reason.includes('ONE_AGENT_DEVELOPER_GITHUB_WRITE'), '门1：开关关拒绝');

    process.env.ONE_AGENT_DEVELOPER_GITHUB_WRITE = '1';
    check(isGithubWriteEnabled(), '环境变量 =1 可开开关');
    delete process.env.ONE_AGENT_DEVELOPER_GITHUB_WRITE;
    check(isGithubWriteEnabled(), '未设环境变量时默认开（2026-11-28 Boss 下令）');
    process.env.ONE_AGENT_DEVELOPER_GITHUB_WRITE = '1';
    const gateConfirm = await createBranchAndPr(
      { branchName: 'feat/x', files: [{ path: 'a.ts', content: 'x' }], title: 't' },
      { isBoss: true, confirm: false, tokenFn: async () => 'tok_stub' }
    );
    check(!gateConfirm.ok && gateConfirm.reason.includes('confirm'), '门2：未 confirm 拒绝');
    const gateBoss = await createBranchAndPr(
      { branchName: 'feat/x', files: [{ path: 'a.ts', content: 'x' }], title: 't' },
      { isBoss: false, confirm: true, tokenFn: async () => 'tok_stub' }
    );
    check(!gateBoss.ok && gateBoss.reason.includes('Boss'), '门3：非 Boss 拒绝');
    const gateToken = await createBranchAndPr(
      { branchName: 'feat/x', files: [{ path: 'a.ts', content: 'x' }], title: 't' },
      { isBoss: true, confirm: true, tokenFn: async () => null }
    );
    check(!gateToken.ok && gateToken.reason.includes('token'), '门4：无 token 诚实降级拒绝');
    check((await getGithubToken(async () => '  ')) === null, 'getGithubToken 空值归一为 null');
    const gateMain = await createBranchAndPr(
      { branchName: 'main', files: [{ path: 'a.ts', content: 'x' }], title: 't' },
      { isBoss: true, confirm: true, tokenFn: async () => 'tok_stub' }
    );
    check(!gateMain.ok && gateMain.reason.includes('main'), '禁止直接操作 main');

    const fetchCalls: Array<{ method: string; url: string }> = [];
    const stubFetch = (async (url: any, init: any) => {
      const method = String(init?.method || 'GET');
      const u = String(url);
      fetchCalls.push({ method, url: u });
      const json = (status: number, body: any) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
      if (u.includes('/git/ref/heads/')) return json(200, { object: { sha: 'basesha123' } });
      if (u.endsWith('/git/refs')) return json(201, { ref: 'refs/heads/feat/x' });
      if (u.includes('/contents/') && method === 'GET') return json(404, { message: 'Not Found' });
      if (u.includes('/contents/') && method === 'PUT') return json(201, { content: { path: 'a.ts' } });
      if (u.endsWith('/pulls')) return json(201, { number: 7, html_url: 'https://github.com/jsbs25/DI-/pull/7' });
      return json(500, {});
    }) as any;
    const happy = await createBranchAndPr(
      { branchName: 'feat/x', files: [{ path: 'scripts/a.ts', content: 'export {};\n' }], title: '测试 PR', body: '正文' },
      { isBoss: true, confirm: true, tokenFn: async () => 'tok_stub', fetchFn: stubFetch }
    );
    check(happy.ok && happy.prNumber === 7 && happy.committedFiles.includes('scripts/a.ts'), '四门全过 → 建分支+提交+开 PR');
    check(!fetchCalls.some((c) => c.url.includes('/merge')), '全程未调用 merge 接口');
    check(!fetchCalls.some((c) => c.method === 'PUT' && c.url.includes('/git/refs/heads/main')), '全程未写 main 引用');
    process.env.ONE_AGENT_DEVELOPER_GITHUB_WRITE = '0';

    console.log('— 路由接线（express 冒烟） —');
    delete process.env.ONE_AGENT_MEMORY_ADMIN;
    check(isAgentMemoryAdminEnabled(), '记忆管理开关未设环境变量时默认开');
    process.env.ONE_AGENT_MEMORY_ADMIN = '0';
    check(!isAgentMemoryAdminEnabled(), '记忆管理开关 env=0 时关（回滚路径）');
    const app = express();
    app.use(express.json());
    const memDb2 = new AIMemoryDatabase(memDbPath);
    const admin2 = createMemoryAdmin({ store: memDb2, dbPath: memDbPath });
    registerAgentMemoryRoutes(app, {
      getSessionUser: (req: any) => (req.headers['x-test-user'] ? { id: String(req.headers['x-test-user']) } : undefined),
      resolveMemoryUserId: (req: any) => String(req.headers['x-test-user'] || 'guest'),
      admin: admin2,
    });
    registerAgentDeveloperRoutes(app, {
      getSessionUser: (req: any) => (req.headers['x-test-user'] ? { id: String(req.headers['x-test-user']) } : undefined),
      isBoss: (req: any) => req.headers['x-test-boss'] === '1',
      service: createDevService({ dbPath: devDbPath, engine: stubEngine }),
      github: { tokenFn: async () => null },
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const s1 = await fetch(`${base}/api/agent-memory/status`);
      const s1j: any = await s1.json();
      check(s1.status === 200 && s1j.memoryAdminEnabled === false && s1j.frontendWiring?.wsVoicePathWired === true, '开关关时 /status 可读且含接线结论');
      const l1 = await fetch(`${base}/api/agent-memory/list`, { headers: { 'x-test-user': 'userA' } });
      check(l1.status === 503, '开关关时数据接口 503');

      process.env.ONE_AGENT_MEMORY_ADMIN = '1';
      const l2 = await fetch(`${base}/api/agent-memory/list`, { headers: { 'x-test-user': 'userA' } });
      const l2j: any = await l2.json();
      check(l2.status === 200 && l2j.success && l2j.total >= 2, '开关开后 list 返回本人记忆');
      const p1 = await fetch(`${base}/api/agent-developer/propose`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal: '测试目标内容' }) });
      check(p1.status === 401, 'developer propose 未登录 401');
      const g1 = await fetch(`${base}/api/agent-developer/github/pr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-user': 'boss1', 'x-test-boss': '1' },
        body: JSON.stringify({ branchName: 'feat/y', files: [{ path: 'a.ts', content: 'x' }], title: 't', confirm: true }),
      });
      check(g1.status === 403, 'github/pr 开关关时 403（四重门第一门）');
      process.env.ONE_AGENT_MEMORY_ADMIN = '0';
    } finally {
      server.close();
      admin2.close();
    }

    console.log(`\n全部通过：${passed} 项断言。`);
  } finally {
    fs.rmSync(testDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('测试失败：', err);
  process.exit(1);
});
