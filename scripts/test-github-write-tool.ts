/**
 * GitHub 写入工具测试（github_write）：
 * - 工具注册（文本侧、强制确认门、external 副作用）与参数校验
 * - 开关 ONE_GITHUB_WRITE 控制工具出现/消失
 * - 权限：普通会员/访客被拒；001 无令牌时如实报错；仓库白名单外被拒
 * - githubFlow 四重门 + Trees API 请求构造（mock fetch，绝不真的推生产仓库）
 * - 403/401 →「令牌没有写入权限」诚实文案
 * - 安全审计落库（queryAudit 能查到 github_write 记录）
 * - 声称核对：谎称已开 PR 被抓
 * 运行：npx tsx scripts/test-github-write-tool.ts
 */
process.env.EARTH_ONE_DATA_DIR = '/tmp/one-github-write-test-data';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++;
    console.log(`✅ ${name}`);
  } else {
    fail++;
    console.log(`❌ ${name} ${detail}`);
  }
}

const { getToolDef, validateToolCallByName } = await import('../server/ai/toolRegistry.ts');
const { listTextAgentTools, summarizeArgsShort } = await import('../server/ai/reasoningEngine.ts');
const { executeVoiceServerTool } = await import('../server/ai/toolExecutor.ts');
const {
  createGithubBranch,
  commitFilesToBranch,
  createGithubPullRequest,
  DEFAULT_GITHUB_REPO,
} = await import('../server/agentDeveloper/githubFlow.ts');
const { queryAudit } = await import('../server/agentSecurity/audit.ts');
const { detectUnbackedCompletionClaim } = await import('../server/ai/resultVerifier.ts');

// ---------- 1. 注册与校验 ----------
const def = getToolDef('github_write');
check('github_write 已注册', Boolean(def));
// 语音全量补齐（PR #235）后 github_write 文字+语音双通道（2026-11-29 第2批⑧刷新）
check('文字+语音双通道', def?.channels.includes('text') === true && def?.channels.includes('voice') === true, def?.channels.join(','));
check('强制确认门 requiresConfirm=true', def?.requiresConfirm === true);
check('副作用=external', def?.sideEffect === 'external');
check('服务端执行', def?.executor === 'server');
check('描述写清绝不合并/已上线', /绝不能合并|绝不合并/.test(def?.description || '') && /不许声称已合并/.test(def?.description || ''));
check('缺 action 参数被校验拦截', !validateToolCallByName('github_write', { branch: 'feat/x' }).ok);
check('合法参数通过校验', validateToolCallByName('github_write', { action: 'create_branch_and_pr', branch: 'feat/x', files: [{ path: 'a.txt', content: 'hi' }], title: 't' }).ok);

// ---------- 2. 开关控制工具出现 ----------
const namesOn = listTextAgentTools('zh').map((t) => t.name);
check('开关开（默认）时文字侧清单含 github_write', namesOn.includes('github_write'));
process.env.ONE_GITHUB_WRITE = '0';
const namesOff = listTextAgentTools('zh').map((t) => t.name);
check('ONE_GITHUB_WRITE=0 时工具从清单消失', !namesOff.includes('github_write'));
delete process.env.ONE_GITHUB_WRITE;

// ---------- 3. 确认摘要可读（文件清单+提交说明，不塞文件全文） ----------
const summary = summarizeArgsShort({
  action: 'create_branch_and_pr',
  branch: 'feat/test',
  message: '测试提交',
  files: [{ path: 'docs/a.md', content: 'SECRET_CONTENT_SHOULD_NOT_APPEAR' }],
});
check('确认摘要含分支与文件路径', summary.includes('feat/test') && summary.includes('docs/a.md'), summary);
check('确认摘要不含文件全文', !summary.includes('SECRET_CONTENT_SHOULD_NOT_APPEAR'));

// ---------- 4. 权限与诚实报错（handler 层，测试数据目录无令牌） ----------
function testCtx(extra: Record<string, unknown> = {}) {
  return {
    uid: 'test-uid',
    lang: 'zh',
    urlProfileKey: 'test-profile',
    confirmed: true,
    sendToClient: () => {},
    ...extra,
  } as any;
}

const guest = await executeVoiceServerTool('github_write', { action: 'create_branch', branch: 'feat/x' }, testCtx());
check('访客被拒', guest?.ok === false && /Boss/.test(String((guest as any)?.error || '')), JSON.stringify(guest));

const member3 = await executeVoiceServerTool('github_write', { action: 'create_branch', branch: 'feat/x' }, testCtx({ memberNumber: '00003' }));
check('普通会员 00003 被拒', member3?.ok === false && /Boss/.test(String((member3 as any)?.error || '')), JSON.stringify(member3));

const member2 = await executeVoiceServerTool('github_write', { action: 'create_branch', branch: 'feat/x' }, testCtx({ memberNumber: '00002' }));
check('002 也被拒（只有 Boss/001）', member2?.ok === false, JSON.stringify(member2));

const bossNoToken = await executeVoiceServerTool('github_write', { action: 'create_branch', branch: 'feat/x' }, testCtx({ memberNumber: '00001' }));
check(
  '001 无令牌时如实报未配置 token',
  bossNoToken?.ok === false && /未配置 GitHub token/.test(String((bossNoToken as any)?.error || '')),
  JSON.stringify(bossNoToken)
);

const wrongRepo = await executeVoiceServerTool(
  'github_write',
  { action: 'create_branch', branch: 'feat/x', repo: 'evil/other' },
  testCtx({ memberNumber: '00001' })
);
check('白名单外仓库被拒', wrongRepo?.ok === false && /只允许操作仓库/.test(String((wrongRepo as any)?.error || '')), JSON.stringify(wrongRepo));

const tooMany = await executeVoiceServerTool(
  'github_write',
  {
    action: 'commit_files',
    branch: 'feat/x',
    message: 'm',
    files: Array.from({ length: 21 }, (_, i) => ({ path: `f${i}.txt`, content: 'x' })),
  },
  testCtx({ memberNumber: '00001' })
);
check('超文件数上限被拒', tooMany?.ok === false && /最多提交/.test(String((tooMany as any)?.error || '')), JSON.stringify(tooMany));

const oversize = await executeVoiceServerTool(
  'github_write',
  { action: 'commit_files', branch: 'feat/x', message: 'm', files: [{ path: 'big.txt', content: 'x'.repeat(300 * 1024) }] },
  testCtx({ memberNumber: '00001' })
);
check('超单文件上限被拒', oversize?.ok === false && /太大/.test(String((oversize as any)?.error || '')), JSON.stringify(oversize));

// ---------- 5. githubFlow 四重门 ----------
const fakeToken = async () => 'mock-token-for-test';
const noConfirm = await createGithubBranch({ branchName: 'feat/x' }, { isBoss: true, confirm: false, tokenFn: fakeToken });
check('缺 confirm 被四重门拒', !noConfirm.ok && /缺少确认/.test((noConfirm as any).reason));
const notBoss = await createGithubBranch({ branchName: 'feat/x' }, { isBoss: false, confirm: true, tokenFn: fakeToken });
check('非 Boss 被四重门拒', !notBoss.ok && /Boss/.test((notBoss as any).reason));
const noToken = await createGithubBranch({ branchName: 'feat/x' }, { isBoss: true, confirm: true, tokenFn: async () => '' });
check('无 token 被四重门拒', !noToken.ok && /未配置 GitHub token/.test((noToken as any).reason));
const mainBranch = await createGithubBranch({ branchName: 'main' }, { isBoss: true, confirm: true, tokenFn: fakeToken });
check('main 分支名被拒', !mainBranch.ok && /main/.test((mainBranch as any).reason));

// ---------- 6. mock fetch：请求构造正确（绝不真推） ----------
type MockRes = { status: number; body: any };
function mockFetch(routes: Array<{ method: string; match: (url: string) => boolean; res: MockRes }>, calls: Array<{ method: string; url: string; body: any }>) {
  return async (url: string, init?: any) => {
    const method = String(init?.method || 'GET');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: String(url), body });
    const hit = routes.find((r) => r.method === method && r.match(String(url)));
    const res = hit ? hit.res : { status: 500, body: {} };
    return { status: res.status, ok: res.status >= 200 && res.status < 300, json: async () => res.body } as any;
  };
}

{
  const calls: any[] = [];
  const fetchFn = mockFetch(
    [
      { method: 'GET', match: (u) => u.includes('/git/ref/heads/main'), res: { status: 200, body: { object: { sha: 'baseSha123' } } } },
      { method: 'POST', match: (u) => u.endsWith('/git/refs'), res: { status: 201, body: {} } },
    ],
    calls
  );
  const r = await createGithubBranch({ branchName: 'feat/mock' }, { isBoss: true, confirm: true, tokenFn: fakeToken, fetchFn: fetchFn as any });
  check('createGithubBranch 成功', r.ok === true, JSON.stringify(r));
  check('建分支请求打到白名单仓库', calls.every((c) => c.url.includes(`/repos/${DEFAULT_GITHUB_REPO}/`)), JSON.stringify(calls));
  check('建分支 body 正确', calls[1]?.body?.ref === 'refs/heads/feat/mock' && calls[1]?.body?.sha === 'baseSha123');
}

{
  const calls: any[] = [];
  const fetchFn = mockFetch(
    [
      { method: 'GET', match: (u) => u.includes('/git/ref/heads/feat/mock'), res: { status: 200, body: { object: { sha: 'headSha1' } } } },
      { method: 'GET', match: (u) => u.includes('/git/commits/headSha1'), res: { status: 200, body: { tree: { sha: 'baseTree1' } } } },
      { method: 'POST', match: (u) => u.endsWith('/git/trees'), res: { status: 201, body: { sha: 'newTree1' } } },
      { method: 'POST', match: (u) => u.endsWith('/git/commits'), res: { status: 201, body: { sha: 'newCommit1' } } },
      { method: 'PATCH', match: (u) => u.includes('/git/refs/heads/feat/mock'), res: { status: 200, body: {} } },
    ],
    calls
  );
  const r = await commitFilesToBranch(
    { branchName: 'feat/mock', message: '一次提交两个文件', files: [{ path: 'docs/a.md', content: 'A' }, { path: 'src/b.ts', content: 'B' }] },
    { isBoss: true, confirm: true, tokenFn: fakeToken, fetchFn: fetchFn as any }
  );
  check('commitFilesToBranch 成功', r.ok === true, JSON.stringify(r));
  const treeCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/trees'));
  check(
    'Trees API：base_tree + 多文件内嵌内容',
    treeCall?.body?.base_tree === 'baseTree1' && treeCall?.body?.tree?.length === 2 && treeCall?.body?.tree?.[0]?.content === 'A' && treeCall?.body?.tree?.[1]?.path === 'src/b.ts'
  );
  const commitCall = calls.find((c) => c.method === 'POST' && c.url.endsWith('/git/commits'));
  check('Trees API：commit 挂在分支头之后', commitCall?.body?.tree === 'newTree1' && commitCall?.body?.parents?.[0] === 'headSha1');
  const patchCall = calls.find((c) => c.method === 'PATCH');
  check('Trees API：更新 ref 且 force=false', patchCall?.body?.sha === 'newCommit1' && patchCall?.body?.force === false);
}

{
  const calls: any[] = [];
  const fetchFn = mockFetch(
    [{ method: 'GET', match: (u) => u.includes('/git/ref/heads/feat/ghost'), res: { status: 404, body: {} } }],
    calls
  );
  const r = await commitFilesToBranch(
    { branchName: 'feat/ghost', message: 'm', files: [{ path: 'a.txt', content: 'x' }] },
    { isBoss: true, confirm: true, tokenFn: fakeToken, fetchFn: fetchFn as any }
  );
  check('分支不存在时如实报错', !r.ok && /不存在/.test((r as any).reason));
}

{
  const calls: any[] = [];
  const fetchFn = mockFetch(
    [
      { method: 'GET', match: (u) => u.includes('/git/ref/heads/main'), res: { status: 200, body: { object: { sha: 'baseSha123' } } } },
      { method: 'POST', match: (u) => u.endsWith('/git/refs'), res: { status: 403, body: {} } },
    ],
    calls
  );
  const r = await createGithubBranch({ branchName: 'feat/ro' }, { isBoss: true, confirm: true, tokenFn: fakeToken, fetchFn: fetchFn as any });
  check('403 → 如实报令牌没有写入权限', !r.ok && /没有写入权限/.test((r as any).reason), JSON.stringify(r));
}

{
  const calls: any[] = [];
  const fetchFn = mockFetch(
    [{ method: 'POST', match: (u) => u.endsWith('/pulls'), res: { status: 201, body: { number: 999, html_url: 'https://github.com/jsbs25/DI-/pull/999' } } }],
    calls
  );
  const r = await createGithubPullRequest(
    { branchName: 'feat/mock', title: '测试 PR', body: '说明' },
    { isBoss: true, confirm: true, tokenFn: fakeToken, fetchFn: fetchFn as any }
  );
  check('createGithubPullRequest 返回 PR 链接', r.ok === true && (r as any).prUrl.endsWith('/pull/999'), JSON.stringify(r));
  check('PR head/base 正确', calls[0]?.body?.head === 'feat/mock' && calls[0]?.body?.base === 'main');
}

// ---------- 7. 安全审计落库 ----------
const audit = queryAudit({ action: 'github_write' }, { pageSize: 10 });
check('github_write 审计记录已落库', audit.total > 0 && audit.rows.some((row) => row.action === 'github_write'), JSON.stringify(audit.rows?.map((r) => r.result)));
check('审计 detail 不含 token 数值', !audit.rows.some((row) => /mock-token-for-test/.test(row.detail)));

// ---------- 8. 声称核对 ----------
check('谎称已开 PR 被抓', detectUnbackedCompletionClaim('我已经开好 PR 了', []) !== null);
check('谎称已合并被抓', detectUnbackedCompletionClaim('代码已经合并到 main 了', []) !== null);
check(
  '有 github_write 通过步骤时不误抓',
  detectUnbackedCompletionClaim('已开 PR #999', [{ step: 1, tool: 'github_write', pass: true, evidence: 'PR 链接' }]) === null
);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
