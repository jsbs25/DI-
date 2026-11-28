/**
 * ONE AUTONOMOUS INTELLIGENCE · Workspace node 内存封顶验收脚本（接续轮次，缺口⑤部分）
 * 运行：npx tsx scripts/test_oai_workspace_memory.ts
 * 覆盖：resolveNodeMemoryMb 默认/钳制；正常脚本在封顶下照常跑；超内存脚本被 V8 终止
 * （非零退出且宿主进程存活）；npm --version 经 NODE_OPTIONS 正常。临时目录+临时 DB。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oai-wsmem-test-'));
process.env.EARTH_ONE_DATA_DIR = path.join(tmpRoot, 'server_data');
process.env.ONE_AGENT_WORKSPACE_DB_FILE = path.join(tmpRoot, 'ws.db');
process.env.ONE_AGENT_WORKSPACE_EXEC = '1';
process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB = '64';

let passed = 0;
function check(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

async function main() {
  const { ensureWorkspace, writeFile } = await import('../server/agentWorkspace/workspaceService.ts');
  const { runCommand, resolveNodeMemoryMb, closeWorkspaceDb } = await import(
    '../server/agentWorkspace/commandRunner.ts'
  );

  // ---------- resolveNodeMemoryMb ----------
  check(resolveNodeMemoryMb() === 64, '环境变量 64 生效');
  process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB = '10';
  check(resolveNodeMemoryMb() === 64, '低于下限钳制到 64');
  process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB = '99999';
  check(resolveNodeMemoryMb() === 2048, '高于上限钳制到 2048');
  process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB = 'abc';
  check(resolveNodeMemoryMb() === 256, '非法值回默认 256');
  process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB = '64';

  const user = 'memuser';
  ensureWorkspace(user);

  // ---------- 正常脚本照常跑 ----------
  writeFile(user, 'ok.js', "console.log('hello-memory-cap');");
  const okRes = await runCommand(user, { cmd: 'node', args: ['ok.js'] });
  check(okRes.exitCode === 0 && okRes.stdout.includes('hello-memory-cap'), '正常脚本在封顶下退出码 0 且有输出');

  // ---------- 超内存脚本被终止，宿主存活 ----------
  writeFile(
    user,
    'oom.js',
    [
      'const keep = [];',
      'for (let i = 0; i < 200000; i++) { keep.push({ a: i, b: "x".repeat(1024), c: [i, i + 1, i + 2] }); }',
      "console.log('should-not-reach');",
    ].join('\n')
  );
  const oomRes = await runCommand(user, { cmd: 'node', args: ['oom.js'], timeoutMs: 60_000 });
  check(oomRes.exitCode !== 0, `超内存脚本非零退出（exitCode=${oomRes.exitCode}）`);
  check(!oomRes.stdout.includes('should-not-reach'), '超内存脚本没跑到末尾');
  check(
    /heap|memory|Allocation failed/i.test(oomRes.stderr),
    `stderr 带内存不足信息（${oomRes.stderr.slice(0, 80).replace(/\n/g, ' ')}…）`
  );

  // 宿主进程（本测试进程）仍能继续跑命令
  const after = await runCommand(user, { cmd: 'node', args: ['ok.js'] });
  check(after.exitCode === 0, 'OOM 之后宿主仍可执行命令（未被拖垮）');

  // ---------- npm 经 NODE_OPTIONS 正常 ----------
  const npmRes = await runCommand(user, { cmd: 'npm', args: ['--version'] });
  check(npmRes.exitCode === 0 && /\d+\.\d+\.\d+/.test(npmRes.stdout), 'npm --version 正常（NODE_OPTIONS 下传无碍）');

  closeWorkspaceDb();
  console.log(`\nALL PASS (${passed})`);
}

main().catch((err) => {
  console.error('TEST CRASH', err);
  process.exit(1);
});
