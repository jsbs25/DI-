/**
 * ONE AUTONOMOUS INTELLIGENCE · 全流程端到端验收脚本（协调人）
 * 运行：npx tsx scripts/test_oai_e2e.ts
 *
 * 打通主线：用户提任务 → Runtime 入队 → worker 领取 → Orchestrator 拆解
 * → 子智能体分角色执行（研究/浏览器/验收，stub 模型）→ 合并+验证 → 完成落库
 * → 通知 → 记忆沉淀 → 汇报；并顺带验 Workspace 文件、Browser 快照、Sentinel 守卫。
 * 全程 stub，绝不真调模型，付费调用 0。全部临时 DB/目录，不碰真实数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const testDir = fs.mkdtempSync(path.join(tmpdir(), 'oai-e2e-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(testDir, 'one_ai.db');
process.env.ONE_AGENT_RUNTIME = '1';
process.env.ONE_AGENT_ORCHESTRATOR = '1';
process.env.ONE_AGENT_WORKSPACE = '1';
process.env.ONE_AGENT_WORKSPACE_ROOT = path.join(testDir, 'workspaces');
process.env.ONE_AGENT_SECURITY_DB_FILE = path.join(testDir, 'security.db');
process.env.ONE_AGENT_SENTINEL = '1';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const runtime = await import('../server/agentRuntime/index.ts');
  const orch = await import('../server/agentOrchestrator/index.ts');
  const workspace = await import('../server/agentWorkspace/index.ts');
  const browser = await import('../server/agentBrowser/index.ts');
  const security = await import('../server/agentSecurity/index.ts');
  const memoryStoreMod = await import('../server/ai/memoryStore.ts');
  const memoryAdminMod = await import('../server/agentMemory/memoryAdmin.ts');

  type AgentRunResult = import('../server/ai/agentExecutor.ts').AgentRunResult;
  const fakeResult = (reply: string, extra: Partial<AgentRunResult> = {}): AgentRunResult => ({
    success: true,
    reply,
    taskId: 'e2e_stub',
    taskStatus: 'completed',
    resumed: false,
    steps: [],
    clientToolCalls: [],
    researchSources: [],
    movieResults: [],
    stoppedReason: 'completed',
    plan: null,
    totalTokens: 0,
    ...extra,
  });

  // ---------- stub 模型：按系统提示里的角色返回不同结果 ----------
  const roleCalls: string[] = [];
  const stubRunTask = async (input: any): Promise<AgentRunResult> => {
    const m = /\[ONE-ORCH-ROLE:([a-z]+)\]/.exec(String(input.systemPrompt || ''));
    const role = m ? m[1] : '?';
    const prompt = String(input.prompt || '');
    if (role === 'master' && prompt.includes('合并')) {
      return fakeResult('E2E-REPORT 研究、浏览器、验收三步已完成并整合。');
    }
    roleCalls.push(role);
    if (role === 'researcher') {
      return fakeResult('安曼天气来源：stub 气象源 1、stub 气象源 2。', {
        researchSources: [
          { title: 'stub 源 1', url: 'https://example.com/a' },
          { title: 'stub 源 2', url: 'https://example.com/b' },
        ],
      });
    }
    if (role === 'browser') return fakeResult('已打开网页并读到正文：stub 页面标题。');
    if (role === 'tester') return fakeResult('验收通过：结果与目标一致。');
    return fakeResult('已完成。');
  };
  const stubPlanner = async () => [
    { id: 's1', role: 'researcher' as const, title: '查安曼天气', prompt: '查安曼天气并列出来源', dependsOn: [] },
    { id: 's2', role: 'browser' as const, title: '打开网页核对', prompt: '打开网页核对天气页面', dependsOn: ['s1'] },
    { id: 's3', role: 'tester' as const, title: '验收', prompt: '验收前两步结果', dependsOn: ['s2'] },
  ];

  // ---------- 1) 用户提任务 → Runtime 入队 ----------
  const task = runtime.enqueue({
    userId: 'e2e_user',
    title: '查安曼天气并核对',
    prompt: '帮我查一下安曼天气，打开网页核对一下，再验收结果。',
    kind: 'orchestrated',
  });
  check('任务入队', !!task.id && task.status === 'queued', `id=${task.id} status=${task.status}`);

  // ---------- 2) worker 领取并执行（编排器执行器） ----------
  const executor = orch.createOrchestratedExecutor({ runTask: stubRunTask, planner: stubPlanner });
  const worker = runtime.createRuntimeWorker({ executor, concurrency: 1, pollMs: 200 });
  worker.start();
  let finalTask: any = null;
  for (let i = 0; i < 60; i += 1) {
    await sleep(250);
    finalTask = runtime.getTask(task.id);
    if (finalTask && ['succeeded', 'failed', 'cancelled'].includes(finalTask.status)) break;
  }
  await worker.stop();
  check('任务跑完', finalTask?.status === 'succeeded', `status=${finalTask?.status} error=${finalTask?.error || ''}`);
  const serialized = finalTask ? runtime.serializeTask(finalTask) : null;
  const resultText = JSON.stringify(serialized?.result ?? null);
  check('结果含汇报', resultText.includes('E2E-REPORT'), resultText.slice(0, 160));
  check('三个角色都执行了', ['researcher', 'browser', 'tester'].every((r) => roleCalls.includes(r)), roleCalls.join(','));

  // ---------- 3) 通知落库 ----------
  const notices = runtime.listNotifications('e2e_user', { limit: 10 });
  check('完成通知已写', notices.length >= 1, `count=${notices.length}`);

  // ---------- 4) 记忆沉淀 ----------
  const memDbPath = path.join(testDir, 'ai_memory.db');
  const store = new memoryStoreMod.AIMemoryDatabase(memDbPath);
  const admin = memoryAdminMod.createMemoryAdmin({ store, dbPath: memDbPath });
  const saved = store.upsertMemory({
    userId: 'e2e_user',
    category: 'fact' as any,
    summary: '用户让 ONE 查过安曼天气并核对（E2E 测试）',
    detail: '全流程测试沉淀',
    importance: 0.6,
  } as any);
  check('记忆写入', saved.action === 'inserted' || saved.action === 'merged', saved.action);
  const listed = admin.listMemories('e2e_user', { page: 1, pageSize: 10 });
  check('记忆可查', (listed as any).total >= 1 || (listed as any).items?.length >= 1, JSON.stringify(listed).slice(0, 100));

  // ---------- 5) Workspace 文件往返 ----------
  const wsWrite = workspace.workspaceWrite('e2e_user', 'notes/weather.txt', '安曼天气 stub 记录');
  check('工作区写入', wsWrite.ok === true, JSON.stringify(wsWrite).slice(0, 100));
  const wsRead = workspace.workspaceRead('e2e_user', 'notes/weather.txt');
  check('工作区读回', wsRead.ok === true && String((wsRead as any).data?.content || '').includes('安曼'), JSON.stringify(wsRead).slice(0, 100));

  // ---------- 6) Browser 快照 ----------
  const snap = browser.extractPageSnapshot(
    '<html><head><title>天气页</title></head><body><a href="/x">详情</a><form action="/go" method="post"><input name="q" type="text" required><input name="pw" type="password" value="secret123"><button>提交</button></form></body></html>',
    'https://example.com/weather'
  );
  check('快照提取标题与链接', snap.title === '天气页' && snap.links.length >= 1, snap.title);
  check('快照不泄露密码值', !JSON.stringify(snap).includes('secret123'));

  // ---------- 7) Sentinel 守卫 ----------
  security.setEmergencyStop(true, 'e2e');
  const guard = security.guardToolExecution(
    { name: 'web_research', sideEffect: 'read', enabled: true } as any,
    { userId: 'e2e_user' } as any
  );
  check('急停时守卫拦截', guard.allowed === false, guard.reason || '');
  security.setEmergencyStop(false, 'e2e');
  const guard2 = security.guardToolExecution(
    { name: 'web_research', sideEffect: 'read', enabled: true } as any,
    { userId: 'e2e_user' } as any
  );
  check('急停解除后放行只读工具', guard2.allowed === true, guard2.reason || '');

  console.log(failures === 0 ? '\nE2E ALL PASS' : `\nE2E FAILURES: ${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('E2E crashed:', err);
  process.exit(1);
});
