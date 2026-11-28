/**
 * ONE AUTONOMOUS INTELLIGENCE · One Developer GitHub 写流程（子任务 F）
 *
 * 红线（代码层保证）：
 * - 只允许：建分支 + 提交文件（Contents API）+ 开 PR。本文件不存在 merge /
 *   推 main / 部署的任何代码路径。
 * - 四重门：开关 ONE_AGENT_DEVELOPER_GITHUB_WRITE（默认关）+ Boss 身份 +
 *   confirm:true + 已配置 token。任一不满足直接拒绝并返回中文原因。
 * - token 只从现有 Boss 后台表单存储读取（store.githubToken()，表单优先、
 *   环境变量 GITHUB_TOKEN 兜底），绝不写进代码/日志/回包。
 * - 测试注入 fetchFn / tokenFn，绝不真连 GitHub。
 */
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

export const DEFAULT_GITHUB_REPO = 'jsbs25/DI-';
export const DEFAULT_BASE_BRANCH = 'main';

export function isGithubWriteEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_DEVELOPER_GITHUB_WRITE');
}

export type GithubTokenFn = () => string | null | Promise<string | null>;

/** 读取 Boss 后台表单存储的 GitHub token；无 token 返回 null（诚实降级） */
export async function getGithubToken(tokenFn?: GithubTokenFn): Promise<string | null> {
  if (tokenFn) {
    const t = await tokenFn();
    const clean = typeof t === 'string' ? t.trim() : '';
    return clean || null;
  }
  try {
    const { store } = await import('../store.ts');
    const t = store.githubToken().trim();
    return t || null;
  } catch {
    return null;
  }
}

export interface GithubPrFile {
  path: string;
  content: string;
}

export interface CreateBranchAndPrInput {
  branchName: string;
  files: GithubPrFile[];
  title: string;
  body?: string;
}

export interface CreateBranchAndPrContext {
  isBoss: boolean;
  confirm: boolean;
  tokenFn?: GithubTokenFn;
  fetchFn?: typeof fetch;
  repo?: string;
  baseBranch?: string;
}

export type CreateBranchAndPrResult =
  | { ok: true; branch: string; prNumber: number; prUrl: string; committedFiles: string[] }
  | { ok: false; reason: string };

function validateBranchName(name: string): string | null {
  const clean = (name || '').trim();
  if (!clean) return '分支名不能为空。';
  if (clean === 'main' || clean === 'master' || clean === DEFAULT_BASE_BRANCH) {
    return '禁止直接操作 main 分支，只能新建功能分支。';
  }
  if (clean.length > 100 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(clean) || clean.includes('..') || clean.endsWith('/')) {
    return `分支名不合法：${clean}`;
  }
  return null;
}

function validateFilePath(p: string): string | null {
  const clean = (p || '').trim().replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || clean.includes('..') || clean.includes('\0')) {
    return `文件路径不合法：${p}`;
  }
  if (clean.startsWith('.git/') || clean === '.git') return `禁止写入 .git 路径：${p}`;
  return null;
}

export async function createBranchAndPr(
  input: CreateBranchAndPrInput,
  ctx: CreateBranchAndPrContext
): Promise<CreateBranchAndPrResult> {
  // 四重门（顺序固定，逐个拒绝并说明原因）
  if (!isGithubWriteEnabled()) {
    return {
      ok: false,
      reason: 'GitHub 写开关 ONE_AGENT_DEVELOPER_GITHUB_WRITE 未开启，ONE AI 只能做本地提案，不能推送 GitHub。',
    };
  }
  if (ctx.confirm !== true) {
    return { ok: false, reason: '缺少确认（confirm 必须为 true），ONE AI 不会擅自推送 GitHub。' };
  }
  if (ctx.isBoss !== true) {
    return { ok: false, reason: '只有 Boss 本人可以批准 GitHub 写操作。' };
  }
  const token = await getGithubToken(ctx.tokenFn);
  if (!token) {
    return {
      ok: false,
      reason: '未配置 GitHub token（请在 Boss 后台 GitHub 表单填写），ONE AI 无法推送，已诚实降级为本地提案。',
    };
  }

  const branchError = validateBranchName(input.branchName);
  if (branchError) return { ok: false, reason: branchError };
  const branch = input.branchName.trim();
  const title = (input.title || '').trim();
  if (!title) return { ok: false, reason: 'PR 标题不能为空。' };
  const files = Array.isArray(input.files) ? input.files : [];
  if (files.length === 0) return { ok: false, reason: '没有要提交的文件。' };
  if (files.length > 20) return { ok: false, reason: '单次最多提交 20 个文件，请拆分。' };
  for (const f of files) {
    const err = validateFilePath(f.path);
    if (err) return { ok: false, reason: err };
    if (typeof f.content !== 'string') return { ok: false, reason: `文件内容缺失：${f.path}` };
  }

  const repo = (ctx.repo || DEFAULT_GITHUB_REPO).trim();
  const baseBranch = (ctx.baseBranch || DEFAULT_BASE_BRANCH).trim();
  const fetchFn = ctx.fetchFn || fetch;
  const api = async (method: string, apiPath: string, body?: unknown) => {
    const res = await fetchFn(`https://api.github.com${apiPath}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ONE-AI-agent-developer',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const data: any = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data };
  };

  try {
    // 1) 取 base 分支最新提交（只读 main，绝不写 main）
    const refRes = await api('GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`);
    if (!refRes.ok || !refRes.data?.object?.sha) {
      return { ok: false, reason: `读取 ${baseBranch} 分支失败（HTTP ${refRes.status}），未做任何推送。` };
    }
    const baseSha = String(refRes.data.object.sha);

    // 2) 建功能分支
    const branchRes = await api('POST', `/repos/${repo}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: baseSha,
    });
    if (!branchRes.ok) {
      return { ok: false, reason: `创建分支 ${branch} 失败（HTTP ${branchRes.status}），未做任何推送。` };
    }

    // 3) 逐文件提交到功能分支（Contents API；存在则带 sha 更新）
    const committedFiles: string[] = [];
    for (const f of files) {
      const cleanPath = f.path.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      const existing = await api(
        'GET',
        `/repos/${repo}/contents/${cleanPath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`
      );
      const sha = existing.ok && existing.data?.sha ? String(existing.data.sha) : undefined;
      const putRes = await api('PUT', `/repos/${repo}/contents/${cleanPath.split('/').map(encodeURIComponent).join('/')}`, {
        message: `ONE AI: ${title}`.slice(0, 200),
        content: Buffer.from(f.content, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      });
      if (!putRes.ok) {
        return {
          ok: false,
          reason: `提交文件 ${cleanPath} 失败（HTTP ${putRes.status}）；分支 ${branch} 已建但未开 PR，已提交 ${committedFiles.length} 个文件。`,
        };
      }
      committedFiles.push(cleanPath);
    }

    // 4) 开 PR（到此为止；绝不合并，合并永远由 Boss 在 GitHub 上手动决定）
    const prRes = await api('POST', `/repos/${repo}/pulls`, {
      title,
      body: (input.body || '').slice(0, 8000),
      head: branch,
      base: baseBranch,
    });
    if (!prRes.ok || !prRes.data?.html_url) {
      return {
        ok: false,
        reason: `文件已提交到分支 ${branch}，但开 PR 失败（HTTP ${prRes.status}）。`,
      };
    }
    return {
      ok: true,
      branch,
      prNumber: Number(prRes.data.number || 0),
      prUrl: String(prRes.data.html_url),
      committedFiles,
    };
  } catch (err: any) {
    return { ok: false, reason: `GitHub 请求异常：${err?.message || '网络不可达'}，未确认推送结果。` };
  }
}
