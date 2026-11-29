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

/** AI 工具 github_write 的写入限额（防滥用；与 createBranchAndPr 的 20 文件上限一致） */
export const GITHUB_WRITE_MAX_FILES = 20;
export const GITHUB_WRITE_MAX_FILE_BYTES = 256 * 1024;
export const GITHUB_WRITE_MAX_TOTAL_BYTES = 1024 * 1024;

export interface GithubWriteContext {
  isBoss: boolean;
  confirm: boolean;
  tokenFn?: GithubTokenFn;
  fetchFn?: typeof fetch;
  repo?: string;
  baseBranch?: string;
}

export type GithubWriteResult<T> = ({ ok: true } & T) | { ok: false; reason: string };

interface GithubApiResponse {
  status: number;
  ok: boolean;
  data: any;
}

/** ref 路径按段编码：分支名里的 / 不能整体 encode 成 %2F（GitHub 按路径段解析 ref） */
function refPath(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

function makeGithubApi(token: string, fetchFn: typeof fetch) {
  return async (method: string, apiPath: string, body?: unknown): Promise<GithubApiResponse> => {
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
}

/**
 * 四重门（与 createBranchAndPr 同顺序同文案）：开关 → 确认 → Boss 身份 → token。
 * 通过时返回 token；任一不满足返回中文拒绝原因，绝不假装成功。
 */
async function checkWriteGates(
  ctx: GithubWriteContext
): Promise<{ ok: true; token: string } | { ok: false; reason: string }> {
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
  return { ok: true, token };
}

/** 写入类请求被 GitHub 拒绝时的诚实文案：401/403 多为令牌无写权限，必须明说 */
function writeDeniedReason(status: number, what: string): string {
  if (status === 401 || status === 403) {
    return `${what}被 GitHub 拒绝（HTTP ${status}）：Boss 后台填的令牌没有写入权限（需要带 Contents 和 Pull requests 写权限的令牌），没有推送成功。`;
  }
  return `${what}失败（HTTP ${status}），未做任何推送。`;
}

function validateWriteFiles(files: GithubPrFile[]): string | null {
  if (!Array.isArray(files) || files.length === 0) return '没有要提交的文件。';
  if (files.length > GITHUB_WRITE_MAX_FILES) return `单次最多提交 ${GITHUB_WRITE_MAX_FILES} 个文件，请拆分。`;
  let total = 0;
  for (const f of files) {
    const err = validateFilePath(f.path);
    if (err) return err;
    if (typeof f.content !== 'string') return `文件内容缺失：${f.path}`;
    const bytes = Buffer.byteLength(f.content, 'utf8');
    if (bytes > GITHUB_WRITE_MAX_FILE_BYTES) {
      return `文件 ${f.path} 太大（${bytes} 字节），单文件上限 ${GITHUB_WRITE_MAX_FILE_BYTES} 字节。`;
    }
    total += bytes;
  }
  if (total > GITHUB_WRITE_MAX_TOTAL_BYTES) {
    return `本次提交总大小 ${total} 字节超过上限 ${GITHUB_WRITE_MAX_TOTAL_BYTES} 字节，请拆分。`;
  }
  return null;
}

/** 只建功能分支（从 base 分支最新提交分出；绝不碰 main 本身） */
export async function createGithubBranch(
  input: { branchName: string },
  ctx: GithubWriteContext
): Promise<GithubWriteResult<{ branch: string; baseSha: string }>> {
  const gates = await checkWriteGates(ctx);
  if (!gates.ok) return gates;
  const branchError = validateBranchName(input.branchName);
  if (branchError) return { ok: false, reason: branchError };
  const branch = input.branchName.trim();
  const repo = (ctx.repo || DEFAULT_GITHUB_REPO).trim();
  const baseBranch = (ctx.baseBranch || DEFAULT_BASE_BRANCH).trim();
  const api = makeGithubApi(gates.token, ctx.fetchFn || fetch);
  try {
    const refRes = await api('GET', `/repos/${repo}/git/ref/heads/${refPath(baseBranch)}`);
    if (!refRes.ok || !refRes.data?.object?.sha) {
      return { ok: false, reason: `读取 ${baseBranch} 分支失败（HTTP ${refRes.status}），未做任何推送。` };
    }
    const baseSha = String(refRes.data.object.sha);
    const branchRes = await api('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: baseSha });
    if (!branchRes.ok) {
      if (branchRes.status === 422) {
        return { ok: false, reason: `分支 ${branch} 已经存在了，不重复创建。` };
      }
      return { ok: false, reason: writeDeniedReason(branchRes.status, `创建分支 ${branch}`) };
    }
    return { ok: true, branch, baseSha };
  } catch (err: any) {
    return { ok: false, reason: `GitHub 请求异常：${err?.message || '网络不可达'}，未确认推送结果。` };
  }
}

/**
 * 把多个文件一次提交到已有功能分支（Git Trees API：取分支头 → 建 tree → 建 commit → 非强制更新 ref）。
 * 一个提交包含全部文件；绝不 force push，绝不写 main（分支名校验已挡）。
 */
export async function commitFilesToBranch(
  input: { branchName: string; files: GithubPrFile[]; message: string },
  ctx: GithubWriteContext
): Promise<GithubWriteResult<{ branch: string; commitSha: string; committedFiles: string[] }>> {
  const gates = await checkWriteGates(ctx);
  if (!gates.ok) return gates;
  const branchError = validateBranchName(input.branchName);
  if (branchError) return { ok: false, reason: branchError };
  const branch = input.branchName.trim();
  const message = (input.message || '').trim();
  if (!message) return { ok: false, reason: '提交说明不能为空。' };
  const filesError = validateWriteFiles(input.files);
  if (filesError) return { ok: false, reason: filesError };
  const repo = (ctx.repo || DEFAULT_GITHUB_REPO).trim();
  const api = makeGithubApi(gates.token, ctx.fetchFn || fetch);
  const cleanFiles = input.files.map((f) => ({
    path: f.path.trim().replace(/\\/g, '/').replace(/^\/+/, ''),
    content: f.content,
  }));
  try {
    const refRes = await api('GET', `/repos/${repo}/git/ref/heads/${refPath(branch)}`);
    if (refRes.status === 404) {
      return { ok: false, reason: `分支 ${branch} 不存在，请先建分支再提交。` };
    }
    if (!refRes.ok || !refRes.data?.object?.sha) {
      return { ok: false, reason: `读取分支 ${branch} 失败（HTTP ${refRes.status}），未做任何推送。` };
    }
    const headSha = String(refRes.data.object.sha);
    const commitRes = await api('GET', `/repos/${repo}/git/commits/${encodeURIComponent(headSha)}`);
    const baseTreeSha = String(commitRes.data?.tree?.sha || '');
    if (!commitRes.ok || !baseTreeSha) {
      return { ok: false, reason: `读取分支 ${branch} 的提交树失败（HTTP ${commitRes.status}），未做任何推送。` };
    }
    const treeRes = await api('POST', `/repos/${repo}/git/trees`, {
      base_tree: baseTreeSha,
      tree: cleanFiles.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })),
    });
    if (!treeRes.ok || !treeRes.data?.sha) {
      return { ok: false, reason: writeDeniedReason(treeRes.status, '创建提交树') };
    }
    const newCommitRes = await api('POST', `/repos/${repo}/git/commits`, {
      message: message.slice(0, 500),
      tree: String(treeRes.data.sha),
      parents: [headSha],
    });
    if (!newCommitRes.ok || !newCommitRes.data?.sha) {
      return { ok: false, reason: writeDeniedReason(newCommitRes.status, '创建提交') };
    }
    const commitSha = String(newCommitRes.data.sha);
    const updateRes = await api('PATCH', `/repos/${repo}/git/refs/heads/${refPath(branch)}`, {
      sha: commitSha,
      force: false,
    });
    if (!updateRes.ok) {
      return {
        ok: false,
        reason: `提交已创建（${commitSha.slice(0, 10)}）但更新分支 ${branch} 失败（HTTP ${updateRes.status}），分支没有前进。`,
      };
    }
    return { ok: true, branch, commitSha, committedFiles: cleanFiles.map((f) => f.path) };
  } catch (err: any) {
    return { ok: false, reason: `GitHub 请求异常：${err?.message || '网络不可达'}，未确认推送结果。` };
  }
}

/** 为已有功能分支开 PR（到此为止；绝不合并，合并永远由 Boss 在 GitHub 上手动决定） */
export async function createGithubPullRequest(
  input: { branchName: string; title: string; body?: string },
  ctx: GithubWriteContext
): Promise<GithubWriteResult<{ branch: string; prNumber: number; prUrl: string }>> {
  const gates = await checkWriteGates(ctx);
  if (!gates.ok) return gates;
  const branchError = validateBranchName(input.branchName);
  if (branchError) return { ok: false, reason: branchError };
  const branch = input.branchName.trim();
  const title = (input.title || '').trim();
  if (!title) return { ok: false, reason: 'PR 标题不能为空。' };
  const repo = (ctx.repo || DEFAULT_GITHUB_REPO).trim();
  const baseBranch = (ctx.baseBranch || DEFAULT_BASE_BRANCH).trim();
  const api = makeGithubApi(gates.token, ctx.fetchFn || fetch);
  try {
    const prRes = await api('POST', `/repos/${repo}/pulls`, {
      title,
      body: (input.body || '').slice(0, 8000),
      head: branch,
      base: baseBranch,
    });
    if (!prRes.ok || !prRes.data?.html_url) {
      if (prRes.status === 422) {
        return {
          ok: false,
          reason: `开 PR 被 GitHub 拒绝（HTTP 422）：可能分支 ${branch} 和 ${baseBranch} 之间没有新提交，或已经有同名 PR 了。`,
        };
      }
      return { ok: false, reason: writeDeniedReason(prRes.status, '开 PR') };
    }
    return { ok: true, branch, prNumber: Number(prRes.data.number || 0), prUrl: String(prRes.data.html_url) };
  } catch (err: any) {
    return { ok: false, reason: `GitHub 请求异常：${err?.message || '网络不可达'}，未确认推送结果。` };
  }
}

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
