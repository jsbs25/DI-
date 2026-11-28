/**
 * One Workspace 测试（ONE AUTONOMOUS INTELLIGENCE 子任务 C）
 * 覆盖：路径穿越（../、绝对路径、符号链接）被拒、配额、读写删、
 * 白名单外命令被拒（rm/curl/sh -c 等）、node 跑工作区脚本、超时杀进程、
 * 输出截断、env 无密钥透传、并发上限、审计记录、HTTP 路由（401/403/404）、
 * 工具层纯函数。全部使用临时目录 + 临时 DB，不碰生产数据。
 * 运行：npx tsx scripts/test_oai_workspace.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  WorkspaceError,
  confinePath,
  deleteFile,
  ensureWorkspace,
  listFiles,
  mkdir,
  readFile,
  stat,
  usage,
  writeFile,
} from '../server/agentWorkspace/workspaceService.ts';
import {
  closeWorkspaceDb,
  isAllowedCommand,
  listWorkspaceJobs,
  runCommand,
} from '../server/agentWorkspace/commandRunner.ts';
import { registerAgentWorkspaceRoutes } from '../server/agentWorkspace/routes.ts';
import {
  workspaceList,
  workspaceRead,
  workspaceRun,
  workspaceWrite,
} from '../server/agentWorkspace/index.ts';

let passed = 0;
function check(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

function expectCode(fn: () => unknown, code: string, label: string): void {
  try {
    fn();
  } catch (err) {
    check(err instanceof WorkspaceError && err.code === code, `${label}（code=${code}）`);
    return;
  }
  assert.fail(`${label}：应当抛错但没有抛`);
}

async function expectCodeAsync(
  fn: () => Promise<unknown>,
  code: string,
  label: string
): Promise<void> {
  try {
    await fn();
  } catch (err) {
    check(err instanceof WorkspaceError && err.code === code, `${label}（code=${code}）`);
    return;
  }
  assert.fail(`${label}：应当抛错但没有抛`);
}

async function main(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oai-workspace-test-'));
  const wsRoot = path.join(tmpRoot, 'workspaces');
  const outsideDir = path.join(tmpRoot, 'outside');
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'outside-secret', 'utf8');

  process.env.ONE_AGENT_WORKSPACE = '1';
  process.env.ONE_AGENT_WORKSPACE_EXEC = '1';
  process.env.ONE_AGENT_WORKSPACE_ROOT = wsRoot;
  process.env.ONE_AGENT_WORKSPACE_DB_FILE = path.join(tmpRoot, 'ws.db');
  // 模拟服务进程持有的密钥类 env：绝不能透传给子进程
  process.env.FAKE_TEST_SECRET_KEY = 'should-not-leak';
  process.env.FAKE_TEST_API_TOKEN = 'should-not-leak';

  const userA = 'user-a';
  const userB = 'user-b';
  let server: ReturnType<express.Express['listen']> | null = null;

  try {
    console.log('[1] 路径围栏 confinePath');
    const wsA = ensureWorkspace(userA);
    check(wsA.startsWith(wsRoot), '工作区目录位于总根下');
    check(confinePath(userA, 'a/b.txt') === path.join(wsA, 'a', 'b.txt'), '正常相对路径放行');
    check(confinePath(userA, '') === wsA, '空路径返回工作区根');
    expectCode(() => confinePath(userA, '../secret.txt'), 'PATH_FORBIDDEN', '../ 穿越被拒');
    expectCode(() => confinePath(userA, 'a/../../secret.txt'), 'PATH_FORBIDDEN', '嵌套 ../ 穿越被拒');
    expectCode(() => confinePath(userA, '/etc/passwd'), 'PATH_FORBIDDEN', '绝对路径被拒');
    expectCode(() => confinePath(userA, 'C:\\Windows\\win.ini'), 'PATH_FORBIDDEN', 'Windows 盘符路径被拒');
    expectCode(() => confinePath(userA, '.env'), 'PATH_FORBIDDEN', '.env 被拒');
    expectCode(() => confinePath(userA, 'sub/.env.local'), 'PATH_FORBIDDEN', '.env.* 被拒');

    console.log('[2] 符号链接逃逸');
    fs.symlinkSync(outsideDir, path.join(wsA, 'linkdir'), 'dir');
    fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(wsA, 'linkfile.txt'), 'file');
    expectCode(() => readFile(userA, 'linkdir/secret.txt'), 'PATH_FORBIDDEN', '经目录链接读外部文件被拒');
    expectCode(() => readFile(userA, 'linkfile.txt'), 'PATH_FORBIDDEN', '经文件链接读外部文件被拒');
    expectCode(() => writeFile(userA, 'linkdir/evil.txt', 'x'), 'PATH_FORBIDDEN', '经目录链接写外部被拒');
    check(!fs.existsSync(path.join(outsideDir, 'evil.txt')), '外部目录未被写入');

    console.log('[3] 读写删与用户隔离');
    writeFile(userA, 'notes/hello.txt', '你好，ONE AI');
    const readBack = readFile(userA, 'notes/hello.txt');
    check(readBack.content === '你好，ONE AI', '写入后读回内容一致');
    check(readBack.size === Buffer.byteLength('你好，ONE AI', 'utf8'), '文件大小正确');
    mkdir(userA, 'projects/demo');
    check(stat(userA, 'projects/demo').exists === true, 'mkdir 后 stat 存在');
    check(stat(userA, 'no-such.txt').exists === false, '不存在文件 stat 返回 exists=false');
    const entries = listFiles(userA, '', { recursive: true });
    check(entries.some((e) => e.path === 'notes/hello.txt' && e.type === 'file'), '递归列表含写入文件');
    const u = usage(userA);
    check(u.fileCount >= 1 && u.totalBytes >= readBack.size, 'usage 统计正确');
    check(u.maxFileBytes === 5 * 1024 * 1024 && u.maxTotalBytes === 200 * 1024 * 1024 && u.maxFiles === 2000, '默认配额为规格值 5MB/200MB/2000');
    expectCode(() => readFile(userB, 'notes/hello.txt'), 'NOT_FOUND', '其他用户读不到 A 的文件');
    check(listFiles(userB, '').length === 0, '其他用户工作区为空');
    deleteFile(userA, 'notes/hello.txt');
    expectCode(() => readFile(userA, 'notes/hello.txt'), 'NOT_FOUND', '删除后读不到');
    expectCode(() => writeFile(userA, '.env', 'x'), 'PATH_FORBIDDEN', '写 .env 被拒');

    console.log('[4] 配额（临时调小上限）');
    process.env.ONE_AGENT_WORKSPACE_MAX_FILE_BYTES = '1024';
    process.env.ONE_AGENT_WORKSPACE_MAX_TOTAL_BYTES = '4096';
    process.env.ONE_AGENT_WORKSPACE_MAX_FILES = '3';
    try {
      expectCode(() => writeFile(userB, 'big.bin', Buffer.alloc(2048)), 'TOO_LARGE', '超单文件上限被拒');
      writeFile(userB, 'f1.txt', Buffer.alloc(1000, 'a'));
      writeFile(userB, 'f2.txt', Buffer.alloc(1000, 'b'));
      writeFile(userB, 'f3.txt', Buffer.alloc(1000, 'c'));
      expectCode(() => writeFile(userB, 'f4.txt', 'x'), 'QUOTA', '超文件数上限被拒');
    } finally {
      delete process.env.ONE_AGENT_WORKSPACE_MAX_FILE_BYTES;
      delete process.env.ONE_AGENT_WORKSPACE_MAX_TOTAL_BYTES;
      delete process.env.ONE_AGENT_WORKSPACE_MAX_FILES;
    }
    // 总容量单独验：单文件上限放宽，只卡总容量
    process.env.ONE_AGENT_WORKSPACE_MAX_FILE_BYTES = '8192';
    process.env.ONE_AGENT_WORKSPACE_MAX_TOTAL_BYTES = '4096';
    process.env.ONE_AGENT_WORKSPACE_MAX_FILES = '10';
    try {
      const userC = 'user-c';
      writeFile(userC, 'g1.txt', Buffer.alloc(3000, 'a'));
      expectCode(() => writeFile(userC, 'g2.txt', Buffer.alloc(2000, 'b')), 'QUOTA', '超总容量上限被拒（新文件）');
      writeFile(userC, 'g1.txt', Buffer.alloc(4096, 'z'));
      check(readFile(userC, 'g1.txt').size === 4096, '覆盖写恰好顶格放行');
      expectCode(() => writeFile(userC, 'g1.txt', Buffer.alloc(4097, 'z')), 'QUOTA', '超总容量上限被拒（覆盖写）');
    } finally {
      delete process.env.ONE_AGENT_WORKSPACE_MAX_FILE_BYTES;
      delete process.env.ONE_AGENT_WORKSPACE_MAX_TOTAL_BYTES;
      delete process.env.ONE_AGENT_WORKSPACE_MAX_FILES;
    }

    console.log('[5] 命令白名单 isAllowedCommand');
    check(isAllowedCommand('node', ['hello.js']) === true, 'node 工作区脚本放行');
    check(isAllowedCommand('node', ['sub/tool.mjs']) === true, 'node .mjs 放行');
    check(isAllowedCommand('node', ['-e', 'console.log(1)']) === false, 'node -e 被拒');
    check(isAllowedCommand('node', ['--version']) === false, 'node --version 被拒（仅脚本）');
    check(isAllowedCommand('node', ['/abs/path.js']) === false, 'node 绝对路径被拒');
    check(isAllowedCommand('npm', ['--version']) === true, 'npm --version 放行');
    check(isAllowedCommand('npm', ['run', 'test']) === true, 'npm run test 放行');
    check(isAllowedCommand('npm', ['run', 'build']) === true, 'npm run build 放行');
    check(isAllowedCommand('npm', ['run', 'lint']) === true, 'npm run lint 放行');
    check(isAllowedCommand('npm', ['install']) === false, 'npm install 被拒');
    check(isAllowedCommand('npm', ['run', 'deploy']) === false, 'npm run 非白名单脚本被拒');
    check(isAllowedCommand('npx', ['tsc', '--noEmit']) === true, 'npx tsc --noEmit 放行');
    check(isAllowedCommand('npx', ['tsc']) === false, 'npx tsc（无 --noEmit）被拒');
    check(isAllowedCommand('git', ['status']) === true, 'git status 放行');
    check(isAllowedCommand('git', ['log', '--oneline', '-n', '5']) === true, 'git log --oneline -n 5 放行');
    check(isAllowedCommand('git', ['diff', '--stat']) === true, 'git diff --stat 放行');
    check(isAllowedCommand('git', ['branch', '--show-current']) === true, 'git branch --show-current 放行');
    check(isAllowedCommand('git', ['push']) === false, 'git push 被拒');
    check(isAllowedCommand('git', ['commit', '-m', 'x']) === false, 'git commit 被拒');
    check(isAllowedCommand('git', ['log', '--output=/tmp/x']) === false, 'git log --output 被拒');
    check(isAllowedCommand('python3', ['--version']) === true, 'python3 --version 放行');
    check(isAllowedCommand('python3', ['script.py']) === false, 'python3 跑脚本被拒');
    check(isAllowedCommand('rm', ['-rf', '/']) === false, 'rm 被拒');
    check(isAllowedCommand('curl', ['https://example.com']) === false, 'curl 被拒');
    check(isAllowedCommand('sh', ['-c', 'ls']) === false, 'sh -c 被拒');
    check(isAllowedCommand('bash', ['-c', 'ls']) === false, 'bash -c 被拒');
    check(isAllowedCommand('/bin/ls', []) === false, '绝对路径命令被拒');

    console.log('[6] 命令执行 runCommand');
    writeFile(userA, 'hello.js', "console.log('hello-workspace');\n");
    const hello = await runCommand(userA, { cmd: 'node', args: ['hello.js'] });
    check(hello.exitCode === 0, 'node 脚本退出码 0');
    check(hello.stdout.includes('hello-workspace'), 'node 脚本输出正确');
    check(typeof hello.jobId === 'string' && hello.jobId.length > 0, '返回 jobId');
    check(hello.truncated === false, '小输出未截断');
    await expectCodeAsync(
      () => runCommand(userA, { cmd: 'rm', args: ['-rf', '/'] }),
      'COMMAND_FORBIDDEN',
      'rm 执行被拒'
    );
    await expectCodeAsync(
      () => runCommand(userA, { cmd: 'node', args: ['../outside.js'] }),
      'PATH_FORBIDDEN',
      'node 工作区外脚本被拒'
    );
    await expectCodeAsync(
      () => runCommand(userA, { cmd: 'node', args: ['missing.js'] }),
      'NOT_FOUND',
      'node 不存在脚本报 NOT_FOUND'
    );

    console.log('[7] 环境隔离（无密钥透传）');
    writeFile(
      userA,
      'envcheck.js',
      "console.log(JSON.stringify({ keys: Object.keys(process.env).sort(), home: process.env.HOME }));\n"
    );
    const envRes = await runCommand(userA, { cmd: 'node', args: ['envcheck.js'] });
    const envInfo = JSON.parse(envRes.stdout.trim()) as { keys: string[]; home: string };
    check(
      !envInfo.keys.some((k) => /_KEY$|_TOKEN$|_SECRET|PASSWORD/i.test(k)),
      '子进程 env 无 *_KEY/*_TOKEN/*_SECRET'
    );
    check(
      envInfo.keys.every((k) => ['PATH', 'HOME', 'LANG'].includes(k)),
      '子进程 env 只有 PATH/HOME/LANG'
    );
    check(envInfo.home === wsA, 'HOME 指向用户工作区');

    console.log('[8] 超时杀进程');
    writeFile(userA, 'sleep.js', 'setTimeout(() => {}, 30000);\n');
    const t0 = Date.now();
    const timeoutRes = await runCommand(userA, { cmd: 'node', args: ['sleep.js'], timeoutMs: 600 });
    const elapsed = Date.now() - t0;
    check(timeoutRes.timedOut === true, '超时标记 timedOut');
    check(timeoutRes.exitCode === null, '超时退出码为 null');
    check(elapsed < 6000, `超时后进程被杀（耗时 ${elapsed}ms < 6000ms）`);

    console.log('[9] 输出截断');
    writeFile(userA, 'loud.js', "process.stdout.write('a'.repeat(300 * 1024));\n");
    const loud = await runCommand(userA, { cmd: 'node', args: ['loud.js'] });
    check(loud.truncated === true, '超 256KB 输出标记 truncated');
    check(loud.stdout.includes('输出已截断'), '截断注明文案存在');
    check(Buffer.byteLength(loud.stdout, 'utf8') <= 256 * 1024 + 200, '截断后输出不超上限+注明');

    console.log('[10] 并发上限（每用户 2）');
    writeFile(userA, 'slow.js', 'setTimeout(() => console.log("slow-done"), 1500);\n');
    const p1 = runCommand(userA, { cmd: 'node', args: ['slow.js'] });
    const p2 = runCommand(userA, { cmd: 'node', args: ['slow.js'] });
    await expectCodeAsync(
      () => runCommand(userA, { cmd: 'node', args: ['slow.js'] }),
      'CONCURRENCY',
      '第三个并发命令被拒'
    );
    const [r1, r2] = await Promise.all([p1, p2]);
    check(r1.exitCode === 0 && r2.exitCode === 0, '前两个并发命令正常完成');

    console.log('[11] 审计记录');
    const jobs = listWorkspaceJobs(userA, 50);
    check(jobs.length >= 5, `审计记录已写入（${jobs.length} 条）`);
    check(jobs.some((j) => j.id === hello.jobId && j.cmd === 'node' && j.exitCode === 0), 'hello 任务审计可查');
    check(jobs.every((j) => /^[0-9a-f]{64}$/.test(j.outputHash)), '审计含输出摘要哈希');
    check(listWorkspaceJobs(userB, 50).length === 0, '审计按用户隔离');

    console.log('[12] 工具层纯函数');
    const tw = workspaceWrite(userA, 'tool.txt', 'tool-content');
    check(tw.ok === true, 'workspaceWrite 成功');
    const tr = workspaceRead(userA, 'tool.txt');
    check(tr.ok === true && tr.data.content === 'tool-content', 'workspaceRead 读回一致');
    const tl = workspaceList(userA, '');
    check(tl.ok === true && tl.data.some((e) => e.path === 'tool.txt'), 'workspaceList 含文件');
    const trun = await workspaceRun(userA, 'node', ['hello.js']);
    check(trun.ok === true && trun.data.stdout.includes('hello-workspace'), 'workspaceRun 执行成功');

    console.log('[13] HTTP 路由');
    const app = express();
    registerAgentWorkspaceRoutes(app, {
      getSessionUser: (req) => {
        const uid = String(req.headers['x-test-user'] || '');
        return uid ? { id: uid } : undefined;
      },
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;
    const auth = { 'x-test-user': 'http-user', 'content-type': 'application/json' };

    let resp = await fetch(`${base}/api/agent-workspace/files`);
    check(resp.status === 401, '未登录返回 401');
    resp = await fetch(`${base}/api/agent-workspace/files`, { headers: auth });
    check(resp.status === 200, '登录后列文件 200');
    resp = await fetch(`${base}/api/agent-workspace/file?path=${encodeURIComponent('api.txt')}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ content: 'via-api' }),
    });
    check(resp.status === 200, 'PUT 写文件 200');
    resp = await fetch(`${base}/api/agent-workspace/file?path=${encodeURIComponent('api.txt')}`, {
      headers: auth,
    });
    const fileBody = (await resp.json()) as { content?: string };
    check(resp.status === 200 && fileBody.content === 'via-api', 'GET 读回一致');
    resp = await fetch(`${base}/api/agent-workspace/file?path=${encodeURIComponent('../secret.txt')}`, {
      headers: auth,
    });
    check(resp.status === 403, '穿越路径返回 403');
    resp = await fetch(`${base}/api/agent-workspace/usage`, { headers: auth });
    check(resp.status === 200, 'usage 200');
    resp = await fetch(`${base}/api/agent-workspace/file?path=${encodeURIComponent('s.js')}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ content: "console.log('api-run');" }),
    });
    check(resp.status === 200, 'PUT 脚本 200');
    resp = await fetch(`${base}/api/agent-workspace/run`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ cmd: 'node', args: ['s.js'] }),
    });
    const runBody = (await resp.json()) as { stdout?: string };
    check(resp.status === 200 && String(runBody.stdout || '').includes('api-run'), 'POST run 执行成功');
    resp = await fetch(`${base}/api/agent-workspace/run`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ cmd: 'rm', args: ['-rf', '/'] }),
    });
    check(resp.status === 403, '白名单外命令返回 403');
    resp = await fetch(`${base}/api/agent-workspace/jobs`, { headers: auth });
    check(resp.status === 200, 'jobs 200');
    resp = await fetch(`${base}/api/agent-workspace/file?path=${encodeURIComponent('api.txt')}`, {
      method: 'DELETE',
      headers: auth,
    });
    check(resp.status === 200, 'DELETE 200');

    process.env.ONE_AGENT_WORKSPACE_EXEC = '0';
    resp = await fetch(`${base}/api/agent-workspace/run`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ cmd: 'node', args: ['s.js'] }),
    });
    check(resp.status === 403, 'exec 开关关时 /run 返回 403');
    const trunOff = await workspaceRun(userA, 'node', ['hello.js']);
    check(trunOff.ok === false, 'exec 开关关时工具层 workspaceRun 拒绝');
    process.env.ONE_AGENT_WORKSPACE_EXEC = '1';

    process.env.ONE_AGENT_WORKSPACE = '0';
    resp = await fetch(`${base}/api/agent-workspace/files`, { headers: auth });
    check(resp.status === 404, '工作区开关关时路由 404');
    const tlOff = workspaceList(userA, '');
    check(tlOff.ok === false, '工作区开关关时工具层拒绝');
    process.env.ONE_AGENT_WORKSPACE = '1';

    console.log(`\n全部通过：${passed} 项断言`);
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    closeWorkspaceDb();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('测试失败：', err);
  process.exit(1);
});
