/**
 * One Workspace · 云端 Linux 工作空间（文件服务层）
 *
 * ONE AUTONOMOUS INTELLIGENCE 子任务 C：每用户独立持久化目录 + 受控文件操作。
 * 这是全站最敏感的模块之一，安全优先：
 * - 每用户独立目录：server_data/agent_workspaces/<sanitizedUserId>/
 * - 所有路径 resolve 后校验在该目录内（防 ../ 穿越、绝对路径、符号链接逃逸，
 *   用 fs.realpathSync 校验最近存在祖先的真实路径）
 * - 单文件上限 5MB、每用户总上限 200MB、文件数上限 2000
 * - 禁止写 .env（含 .env.*），禁止读工作区外任何文件
 *
 * 诚实边界：文件服务层本身是「进程 + 目录围栏」。命令执行层已支持容器隔离
 * 后端（containerRunner.ts，ONE_AGENT_WORKSPACE_BACKEND=container 且服务器
 * 装好 Docker 时生效）；文件读写仍经本层路径校验，工作区目录同时是容器
 * /workspace 的挂载源（命名卷模式下由 Docker 卷承载，见部署文档）。
 *
 * 开关：ONE_AGENT_WORKSPACE === '1' 才启用（路由层与工具层校验；本服务层
 * 本身不读开关，调用方负责门控，见 routes.ts / index.ts）。
 * 测试可通过环境变量覆盖根目录与配额：
 * - ONE_AGENT_WORKSPACE_ROOT（默认 server_data/agent_workspaces）
 * - ONE_AGENT_WORKSPACE_MAX_FILE_BYTES / _MAX_TOTAL_BYTES / _MAX_FILES
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** 工作区错误（中文文案，code 供路由层映射 HTTP 状态） */
export class WorkspaceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'WorkspaceError';
    this.code = code;
  }
}

export interface WorkspaceLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFiles: number;
}

export interface WorkspaceEntry {
  name: string;
  /** 相对工作区根的路径（正斜杠） */
  path: string;
  type: 'file' | 'dir' | 'other';
  size: number;
  mtimeMs: number;
}

export interface WorkspaceUsage {
  userId: string;
  fileCount: number;
  totalBytes: number;
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
}

const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_FILES = 2000;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 配额（每次调用读环境变量，测试可动态覆盖；默认值即规格值） */
export function getWorkspaceLimits(): WorkspaceLimits {
  return {
    maxFileBytes: parsePositiveInt(process.env.ONE_AGENT_WORKSPACE_MAX_FILE_BYTES, DEFAULT_MAX_FILE_BYTES),
    maxTotalBytes: parsePositiveInt(process.env.ONE_AGENT_WORKSPACE_MAX_TOTAL_BYTES, DEFAULT_MAX_TOTAL_BYTES),
    maxFiles: parsePositiveInt(process.env.ONE_AGENT_WORKSPACE_MAX_FILES, DEFAULT_MAX_FILES),
  };
}

/** 工作区总根目录（每次调用读环境变量，测试可指向临时目录） */
export function getWorkspaceRoot(): string {
  const override = String(process.env.ONE_AGENT_WORKSPACE_ROOT || '').trim();
  if (override) return path.resolve(override);
  const dataDir = process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data');
  return path.join(dataDir, 'agent_workspaces');
}

/**
 * 用户 ID 清洗：只保留 [A-Za-z0-9_-]，其余替换为 '_'；若发生替换则追加原值
 * 哈希后缀防碰撞（a/b 与 a_b 不落到同一目录）。结果为空或为 . / .. 时拒绝。
 */
export function sanitizeUserId(userId: string): string {
  const raw = String(userId ?? '').trim();
  if (!raw) {
    throw new WorkspaceError('INVALID_USER', 'ONE AI 无法识别用户身份，已拒绝访问工作区。');
  }
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new WorkspaceError('INVALID_USER', 'ONE AI 无法识别用户身份，已拒绝访问工作区。');
  }
  if (cleaned !== raw) {
    const suffix = createHash('sha256').update(raw).digest('hex').slice(0, 8);
    return `${cleaned}-${suffix}`.slice(0, 72);
  }
  return cleaned;
}

/** 确保用户工作区目录存在，返回其绝对路径 */
export function ensureWorkspace(userId: string): string {
  const dir = path.join(getWorkspaceRoot(), sanitizeUserId(userId));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function isInsideDir(parentReal: string, targetReal: string): boolean {
  return targetReal === parentReal || targetReal.startsWith(parentReal + path.sep);
}

/**
 * 路径围栏校验（导出供测试）：
 * - 拒绝空字节、绝对路径（含 Windows 盘符形式）
 * - path.resolve 后必须位于用户工作区内
 * - 目标（或其最近存在祖先）的 realpath 必须位于工作区 realpath 内（防符号链接逃逸）
 * - 禁止 .env / .env.*（任何层级的文件名命中即拒）
 * 返回围栏内的绝对路径。relPath 为 '' 或 '.' 时返回工作区根。
 */
export function confinePath(userId: string, relPath: string): string {
  const wsDir = ensureWorkspace(userId);
  const rel = String(relPath ?? '');
  if (rel.includes('\0')) {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：路径不合法。');
  }
  if (rel === '' || rel === '.') {
    return wsDir;
  }
  if (path.isAbsolute(rel) || /^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith('\\\\')) {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：只能使用工作区内的相对路径。');
  }
  // 禁止 .env 系列文件（按路径段文件名判断）
  const segments = rel.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  for (const seg of segments) {
    if (seg === '.env' || seg.startsWith('.env.')) {
      throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：不允许访问 .env 文件。');
    }
  }
  const resolved = path.resolve(wsDir, rel);
  if (!isInsideDir(wsDir, resolved)) {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：超出你的工作区范围。');
  }
  // 符号链接逃逸校验：取目标或最近存在祖先的真实路径，必须仍在工作区真实路径内
  const wsReal = fs.realpathSync(wsDir);
  let probe = resolved;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  let probeReal: string;
  try {
    probeReal = fs.realpathSync(probe);
  } catch {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：路径无法校验。');
  }
  if (!isInsideDir(wsReal, probeReal)) {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：链接指向工作区之外。');
  }
  return resolved;
}

function toRelPath(wsDir: string, absPath: string): string {
  return path.relative(wsDir, absPath).split(path.sep).join('/');
}

/** 递归统计用量（不跟随符号链接；链接本身不计入文件数与字节） */
function walkUsage(dir: string): { fileCount: number; totalBytes: number } {
  let fileCount = 0;
  let totalBytes = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { fileCount, totalBytes };
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      const sub = walkUsage(full);
      fileCount += sub.fileCount;
      totalBytes += sub.totalBytes;
    } else if (entry.isFile()) {
      fileCount += 1;
      try {
        totalBytes += fs.lstatSync(full).size;
      } catch {
        // 统计期间文件被删则忽略
      }
    }
  }
  return { fileCount, totalBytes };
}

/** 用量统计 */
export function usage(userId: string): WorkspaceUsage {
  const wsDir = ensureWorkspace(userId);
  const limits = getWorkspaceLimits();
  const { fileCount, totalBytes } = walkUsage(wsDir);
  return {
    userId: sanitizeUserId(userId),
    fileCount,
    totalBytes,
    maxFiles: limits.maxFiles,
    maxTotalBytes: limits.maxTotalBytes,
    maxFileBytes: limits.maxFileBytes,
  };
}

/** 列目录（默认单层；recursive=true 时递归列出全部文件与目录） */
export function listFiles(
  userId: string,
  relPath = '',
  opts?: { recursive?: boolean }
): WorkspaceEntry[] {
  const wsDir = ensureWorkspace(userId);
  const target = confinePath(userId, relPath || '');
  let st: fs.Stats;
  try {
    st = fs.statSync(target);
  } catch {
    throw new WorkspaceError('NOT_FOUND', 'ONE AI 没找到这个目录。');
  }
  if (!st.isDirectory()) {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：这不是一个目录。');
  }
  const out: WorkspaceEntry[] = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      let lst: fs.Stats;
      try {
        lst = fs.lstatSync(full);
      } catch {
        continue;
      }
      const type: WorkspaceEntry['type'] = lst.isDirectory()
        ? 'dir'
        : lst.isFile()
          ? 'file'
          : 'other';
      out.push({
        name: entry.name,
        path: toRelPath(wsDir, full),
        type,
        size: lst.isFile() ? lst.size : 0,
        mtimeMs: lst.mtimeMs,
      });
      if (opts?.recursive && lst.isDirectory() && !lst.isSymbolicLink()) {
        walk(full);
      }
    }
  };
  walk(target);
  return out;
}

/** 读文件（UTF-8 文本；超过单文件上限拒绝） */
export function readFile(userId: string, relPath: string): { path: string; content: string; size: number } {
  const wsDir = ensureWorkspace(userId);
  const target = confinePath(userId, relPath);
  let st: fs.Stats;
  try {
    st = fs.statSync(target);
  } catch {
    throw new WorkspaceError('NOT_FOUND', 'ONE AI 没找到这个文件。');
  }
  if (!st.isFile()) {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：这不是一个文件。');
  }
  const limits = getWorkspaceLimits();
  if (st.size > limits.maxFileBytes) {
    throw new WorkspaceError('TOO_LARGE', 'ONE AI 提示：文件超过单文件大小上限，无法读取。');
  }
  const content = fs.readFileSync(target, 'utf8');
  return { path: toRelPath(wsDir, target), content, size: st.size };
}

/** 写文件（自动建父目录；校验单文件上限、总容量与文件数配额；禁止 .env） */
export function writeFile(
  userId: string,
  relPath: string,
  content: string | Buffer
): { path: string; size: number } {
  const wsDir = ensureWorkspace(userId);
  if (!String(relPath ?? '').trim() || relPath === '.') {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：请给出要写入的文件路径。');
  }
  const target = confinePath(userId, relPath);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), 'utf8');
  const limits = getWorkspaceLimits();
  if (buf.length > limits.maxFileBytes) {
    throw new WorkspaceError('TOO_LARGE', 'ONE AI 提示：内容超过单文件大小上限，已拒绝写入。');
  }
  let oldSize = 0;
  let exists = false;
  try {
    const st = fs.lstatSync(target);
    exists = true;
    if (st.isDirectory()) {
      throw new WorkspaceError('INVALID', 'ONE AI 提示：目标是目录，无法写入文件。');
    }
    if (st.isSymbolicLink()) {
      throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该路径：不允许通过链接写入。');
    }
    oldSize = st.size;
  } catch (err) {
    if (err instanceof WorkspaceError) throw err;
    exists = false;
  }
  const current = walkUsage(wsDir);
  if (!exists && current.fileCount + 1 > limits.maxFiles) {
    throw new WorkspaceError('QUOTA', 'ONE AI 提示：工作区文件数已达上限，已拒绝写入。');
  }
  if (current.totalBytes - oldSize + buf.length > limits.maxTotalBytes) {
    throw new WorkspaceError('QUOTA', 'ONE AI 提示：工作区总容量已达上限，已拒绝写入。');
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buf);
  return { path: toRelPath(wsDir, target), size: buf.length };
}

/** 删除文件或目录（目录递归删除；禁止删除工作区根；经链接的路径由围栏拒绝） */
export function deleteFile(userId: string, relPath: string): { path: string } {
  const wsDir = ensureWorkspace(userId);
  if (!String(relPath ?? '').trim() || relPath === '.') {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：请给出要删除的路径。');
  }
  const target = confinePath(userId, relPath);
  if (target === wsDir) {
    throw new WorkspaceError('PATH_FORBIDDEN', 'ONE AI 拒绝该操作：不能删除工作区根目录。');
  }
  if (!fs.existsSync(target) && !isSymlink(target)) {
    throw new WorkspaceError('NOT_FOUND', 'ONE AI 没找到这个文件。');
  }
  fs.rmSync(target, { recursive: true, force: false });
  return { path: toRelPath(wsDir, target) };
}

function isSymlink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** 建目录（递归） */
export function mkdir(userId: string, relPath: string): { path: string } {
  const wsDir = ensureWorkspace(userId);
  if (!String(relPath ?? '').trim() || relPath === '.') {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：请给出要创建的目录路径。');
  }
  const target = confinePath(userId, relPath);
  fs.mkdirSync(target, { recursive: true });
  return { path: toRelPath(wsDir, target) };
}

/** 文件/目录状态（不存在返回 exists=false，不抛错；路径越界仍抛错） */
export function stat(
  userId: string,
  relPath: string
): { path: string; exists: boolean; type?: 'file' | 'dir' | 'other'; size?: number; mtimeMs?: number } {
  const wsDir = ensureWorkspace(userId);
  const target = confinePath(userId, relPath);
  try {
    const st = fs.lstatSync(target);
    return {
      path: toRelPath(wsDir, target),
      exists: true,
      type: st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other',
      size: st.isFile() ? st.size : 0,
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return { path: toRelPath(wsDir, target), exists: false };
  }
}

/** 围栏内安全编辑文件（精确字符串查找替换，支持 replaceAll） */
export function editFile(
  userId: string,
  relPath: string,
  find: string,
  replace: string,
  opts?: { replaceAll?: boolean }
): { path: string; replacements: number; size: number } {
  if (!find) {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：编辑文件需要给出非空的查找文本 find。');
  }
  const { content } = readFile(userId, relPath);
  if (!content.includes(find)) {
    throw new WorkspaceError('NOT_FOUND', 'ONE AI 提示：文件里没有找到指定的文本片段，未做修改。');
  }
  let replacements = 0;
  let updated: string;
  if (opts?.replaceAll) {
    const parts = content.split(find);
    replacements = parts.length - 1;
    updated = parts.join(replace);
  } else {
    replacements = 1;
    const idx = content.indexOf(find);
    updated = content.slice(0, idx) + replace + content.slice(idx + find.length);
  }
  const written = writeFile(userId, relPath, updated);
  return { path: written.path, replacements, size: written.size };
}

export interface WorkspaceSearchMatch {
  path: string;
  line: number;
  preview: string;
}

/** 围栏内搜索工作区文本文件（支持路径前缀、大小上限保护） */
export function searchFiles(
  userId: string,
  query: string,
  opts?: { dir?: string; maxMatches?: number; caseSensitive?: boolean }
): { matches: WorkspaceSearchMatch[]; filesScanned: number; truncated: boolean } {
  const needle = String(query || '');
  if (!needle) {
    throw new WorkspaceError('INVALID', 'ONE AI 提示：搜索工作区文件需要给出关键词 query。');
  }
  const maxMatches = Math.min(Math.max(Math.floor(opts?.maxMatches ?? 30), 1), 100);
  const caseSensitive = Boolean(opts?.caseSensitive);
  const needleCmp = caseSensitive ? needle : needle.toLowerCase();
  const entries = listFiles(userId, opts?.dir || '', { recursive: true });
  const matches: WorkspaceSearchMatch[] = [];
  let filesScanned = 0;
  let truncated = false;

  for (const entry of entries) {
    if (entry.type !== 'file') continue;
    if (entry.size > 512 * 1024) continue;
    filesScanned += 1;
    let text = '';
    try {
      text = readFile(userId, entry.path).content;
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needleCmp)) {
        matches.push({
          path: entry.path,
          line: i + 1,
          preview: lines[i].trim().slice(0, 220),
        });
        if (matches.length >= maxMatches) {
          truncated = true;
          return { matches, filesScanned, truncated };
        }
      }
    }
  }
  return { matches, filesScanned, truncated };
}

