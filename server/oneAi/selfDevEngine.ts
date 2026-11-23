import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { oneAiDb } from './db.ts';
import { oneAiRouter } from './router.ts';
import { aiGateway } from '../aiGateway.ts';
import { getGeminiApiKey } from '../geminiClient.ts';
import { runStructuredEngineeringTurn } from '../ai/unifiedAiCore.ts';
import {
  selfDevDb,
  type SelfDevBacklogItem,
  type SelfDevFileOperation,
  type SelfDevRunMode,
  type SelfDevRunRecord,
  type SelfDevSnapshotFileEntry,
  type SelfDevSnapshotRecord,
  type SelfDevStepRecord,
  type SelfDevVerificationCommandResult,
} from './selfDevDb.ts';

const PROJECT_ROOT = fs.realpathSync(process.cwd());
const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(PROJECT_ROOT, 'server_data'));
const BACKUP_ROOT = path.join(DATA_DIR, 'self_dev_backups');

const GITHUB_REPO_URL = 'https://github.com/jsbs25/DI-';
const GITHUB_BRANCH = 'main';

const BLOCKED_PATH_SEGMENTS = new Set([
  '.git',
  'node_modules',
  'dist',
  'server_data',
  'uploads',
  '.aistudio',
]);

const PROTECTED_WRITE_PATHS = new Set([
  'server/oneAi/quotaAndSecurity.ts',
  'server/oneAi/crypto.ts',
  'server/oneAi/selfDevEngine.ts',
  'server/oneAi/selfDevRoutes.ts',
  'server/oneAi/selfDevDb.ts',
]);

const ALLOWED_READ_FILES = new Set(['package.json', 'tsconfig.json', 'index.html', '.env.example']);
const ALLOWED_ROOT_PREFIXES = ['src/', 'server/', 'scripts/'];
const ALLOWED_CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.json', '.md']);

function nowIso(): string {
  return new Date().toISOString();
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function toPosixRel(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function validateRepoPath(
  rawPath: string,
  intent: 'read' | 'write'
): { ok: true; relPath: string; absPath: string } | { ok: false; error: string } {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, error: '路径不能为空。' };
  }
  const normalized = toPosixRel(rawPath.trim());
  if (normalized.includes('\0') || normalized.startsWith('..') || normalized.includes('/../')) {
    return { ok: false, error: `非法路径（禁止目录穿越）：${rawPath}` };
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: '不能直接操作仓库根目录。' };
  }
  for (const seg of segments) {
    if (BLOCKED_PATH_SEGMENTS.has(seg)) {
      return { ok: false, error: `受保护目录禁止访问：${normalized}` };
    }
  }

  const base = path.posix.basename(normalized).toLowerCase();
  if (
    (base.startsWith('.env') && normalized !== '.env.example') ||
    /\.(?:db|db-wal|db-shm|sqlite|sqlite3|pem|key|pfx|crt)$/i.test(base) ||
    base === 'server_data.json' ||
    base.startsWith('id_rsa')
  ) {
    return { ok: false, error: `敏感凭证或数据文件禁止访问：${normalized}` };
  }

  const resolved = path.resolve(PROJECT_ROOT, normalized);
  if (!resolved.startsWith(PROJECT_ROOT + path.sep)) {
    return { ok: false, error: `路径越界：${rawPath}` };
  }

  // Symlink escape guard on existing files or parent directory
  const checkTarget = fs.existsSync(resolved) ? resolved : path.dirname(resolved);
  if (fs.existsSync(checkTarget)) {
    const realTarget = fs.realpathSync(checkTarget);
    if (realTarget !== PROJECT_ROOT && !realTarget.startsWith(PROJECT_ROOT + path.sep)) {
      return { ok: false, error: `检测到符号链接越界：${normalized}` };
    }
  }

  if (intent === 'read') {
    const allowed =
      ALLOWED_READ_FILES.has(normalized) ||
      ALLOWED_ROOT_PREFIXES.some((prefix) => normalized.startsWith(prefix)) ||
      normalized === 'server.ts';
    if (!allowed) {
      return { ok: false, error: `仅允许读取 src/、server/、scripts/ 及项目核心配置文件：${normalized}` };
    }
  } else {
    const ext = path.posix.extname(normalized).toLowerCase();
    const allowedWriteRoot =
      ALLOWED_ROOT_PREFIXES.some((prefix) => normalized.startsWith(prefix)) || normalized === 'server.ts';
    if (!allowedWriteRoot) {
      return { ok: false, error: `仅允许修改 src/、server/、scripts/ 下的源码文件：${normalized}` };
    }
    if (!ALLOWED_CODE_EXTS.has(ext)) {
      return { ok: false, error: `不允许写入该文件扩展名：${ext || '(无扩展名)'}` };
    }
    if (PROTECTED_WRITE_PATHS.has(normalized)) {
      return { ok: false, error: `核心安全沙箱模块禁止 AI 自动改写：${normalized}` };
    }
  }

  return { ok: true, relPath: normalized, absPath: resolved };
}

export interface RepoFileSummary {
  path: string;
  area: 'src' | 'server' | 'scripts' | 'root';
  sizeBytes: number;
  lines: number;
}

export interface RepositoryMap {
  generatedAt: string;
  totalFiles: number;
  totalLines: number;
  byArea: Record<'src' | 'server' | 'scripts' | 'root', { files: number; lines: number }>;
  largestFiles: RepoFileSummary[];
  apiRoutes: Array<{ method: string; path: string; file: string; line: number }>;
  testScripts: string[];
  allFiles: RepoFileSummary[];
}

function walkSourceFiles(): RepoFileSummary[] {
  const results: RepoFileSummary[] = [];

  const visitDir = (absDir: string, relDir: string, area: RepoFileSummary['area']) => {
    if (!fs.existsSync(absDir)) return;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const ent of entries) {
      if (BLOCKED_PATH_SEGMENTS.has(ent.name)) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      if (ent.isDirectory()) {
        visitDir(abs, rel, area);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!ALLOWED_CODE_EXTS.has(ext)) continue;
        try {
          const stat = fs.statSync(abs);
          if (stat.size > 1_200_000) continue;
          const content = fs.readFileSync(abs, 'utf8');
          const lines = content ? content.split('\n').length : 0;
          results.push({ path: toPosixRel(rel), area, sizeBytes: stat.size, lines });
        } catch {
          // ignore unreadable files
        }
      }
    }
  };

  visitDir(path.join(PROJECT_ROOT, 'src'), 'src', 'src');
  visitDir(path.join(PROJECT_ROOT, 'server'), 'server', 'server');
  visitDir(path.join(PROJECT_ROOT, 'scripts'), 'scripts', 'scripts');

  for (const rootFile of ['server.ts', 'package.json', 'tsconfig.json', 'index.html']) {
    const abs = path.join(PROJECT_ROOT, rootFile);
    if (fs.existsSync(abs)) {
      const stat = fs.statSync(abs);
      const lines = fs.readFileSync(abs, 'utf8').split('\n').length;
      results.push({ path: rootFile, area: 'root', sizeBytes: stat.size, lines });
    }
  }

  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function scanRepository(): RepositoryMap {
  const allFiles = walkSourceFiles();
  const byArea: RepositoryMap['byArea'] = {
    src: { files: 0, lines: 0 },
    server: { files: 0, lines: 0 },
    scripts: { files: 0, lines: 0 },
    root: { files: 0, lines: 0 },
  };
  let totalLines = 0;
  for (const f of allFiles) {
    byArea[f.area].files += 1;
    byArea[f.area].lines += f.lines;
    totalLines += f.lines;
  }

  const largestFiles = [...allFiles].sort((a, b) => b.lines - a.lines).slice(0, 14);
  const testScripts = allFiles
    .filter((f) => f.area === 'scripts' && /^scripts\/test_.*\.(?:ts|mjs)$/.test(f.path))
    .map((f) => f.path);

  const apiRoutes: RepositoryMap['apiRoutes'] = [];
  const routeRegex = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*(?:\[([^\]]+)\]|['"`]([^'"`]+)['"`])/gi;
  for (const f of allFiles) {
    if (f.path !== 'server.ts' && !f.path.startsWith('server/')) continue;
    try {
      const lines = fs.readFileSync(path.join(PROJECT_ROOT, f.path), 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        routeRegex.lastIndex = 0;
        const m = routeRegex.exec(lines[i]);
        if (!m) continue;
        const method = m[1].toUpperCase();
        const rawPath = (m[2] || m[3] || '').replace(/['"`\s]/g, '');
        if (rawPath) {
          apiRoutes.push({ method, path: rawPath.slice(0, 120), file: f.path, line: i + 1 });
        }
      }
    } catch {}
  }

  return {
    generatedAt: nowIso(),
    totalFiles: allFiles.length,
    totalLines,
    byArea,
    largestFiles,
    apiRoutes: apiRoutes.slice(0, 220),
    testScripts,
    allFiles,
  };
}

export function searchCodeInRepo(
  query: string,
  options?: { pathPrefix?: string; maxMatches?: number; caseSensitive?: boolean }
): Array<{ file: string; line: number; text: string }> {
  const q = String(query || '').trim();
  if (!q) return [];
  const maxMatches = Math.min(80, Math.max(1, options?.maxMatches || 30));
  const prefix = options?.pathPrefix ? toPosixRel(options.pathPrefix) : '';
  const needle = options?.caseSensitive ? q : q.toLowerCase();

  const matches: Array<{ file: string; line: number; text: string }> = [];
  const files = walkSourceFiles();

  for (const f of files) {
    if (prefix && !f.path.startsWith(prefix)) continue;
    let content = '';
    try {
      content = fs.readFileSync(path.join(PROJECT_ROOT, f.path), 'utf8');
    } catch {
      continue;
    }
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const hay = options?.caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        matches.push({
          file: f.path,
          line: i + 1,
          text: lines[i].trim().slice(0, 220),
        });
        if (matches.length >= maxMatches) return matches;
      }
    }
  }
  return matches;
}

export function readRepoFileSlice(
  relPath: string,
  startLine = 1,
  endLine = 220
): {
  ok: boolean;
  path?: string;
  sha256?: string;
  totalLines?: number;
  startLine?: number;
  endLine?: number;
  content?: string;
  numberedContent?: string;
  error?: string;
} {
  const check = validateRepoPath(relPath, 'read');
  if (!check.ok) return { ok: false, error: check.error };
  if (!fs.existsSync(check.absPath)) {
    return { ok: false, error: `文件不存在：${check.relPath}` };
  }
  const raw = fs.readFileSync(check.absPath, 'utf8');
  const lines = raw.split('\n');
  const s = Math.max(1, Math.floor(startLine));
  const e = Math.min(lines.length, Math.max(s, Math.floor(endLine)));
  const slice = lines.slice(s - 1, e);
  const numberedContent = slice.map((l, idx) => `${s + idx}: ${l}`).join('\n');
  return {
    ok: true,
    path: check.relPath,
    sha256: sha256(raw),
    totalLines: lines.length,
    startLine: s,
    endLine: e,
    content: slice.join('\n'),
    numberedContent,
  };
}

export function computeUnifiedDiff(
  filePath: string,
  beforeText: string,
  afterText: string
): { diff: string; additions: number; deletions: number } {
  const a = beforeText.replace(/\r\n/g, '\n').split('\n');
  const b = afterText.replace(/\r\n/g, '\n').split('\n');

  // Guard huge files with windowing
  if (a.length > 2600 || b.length > 2600) {
    let firstDiff = 0;
    while (firstDiff < a.length && firstDiff < b.length && a[firstDiff] === b[firstDiff]) firstDiff++;
    let endA = a.length - 1;
    let endB = b.length - 1;
    while (endA > firstDiff && endB > firstDiff && a[endA] === b[endB]) {
      endA--;
      endB--;
    }
    const delLines = a.slice(firstDiff, endA + 1);
    const addLines = b.slice(firstDiff, endB + 1);
    const header = `--- a/${filePath}\n+++ b/${filePath}\n@@ -${firstDiff + 1},${delLines.length} +${firstDiff + 1},${addLines.length} @@`;
    const body = [
      ...delLines.slice(0, 60).map((l) => `- ${l}`),
      ...(delLines.length > 60 ? [`- ... (${delLines.length - 60} more deleted lines)`] : []),
      ...addLines.slice(0, 60).map((l) => `+ ${l}`),
      ...(addLines.length > 60 ? [`+ ... (${addLines.length - 60} more added lines)`] : []),
    ].join('\n');
    return { diff: `${header}\n${body}`, additions: addLines.length, deletions: delLines.length };
  }

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const ctxBefore = Math.max(0, start - 3);
  const ctxAfterA = Math.min(a.length - 1, endA + 3);
  const ctxAfterB = Math.min(b.length - 1, endB + 3);

  const hunks: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const oldLen = Math.max(0, ctxAfterA - ctxBefore + 1);
  const newLen = Math.max(0, ctxAfterB - ctxBefore + 1);
  hunks.push(`@@ -${ctxBefore + 1},${oldLen} +${ctxBefore + 1},${newLen} @@`);

  for (let i = ctxBefore; i < start; i++) hunks.push(`  ${a[i]}`);
  let deletions = 0;
  for (let i = start; i <= endA; i++) {
    hunks.push(`- ${a[i]}`);
    deletions++;
  }
  let additions = 0;
  for (let i = start; i <= endB; i++) {
    hunks.push(`+ ${b[i]}`);
    additions++;
  }
  for (let i = endA + 1; i <= ctxAfterA; i++) hunks.push(`  ${a[i]}`);

  return {
    diff: hunks.join('\n'),
    additions,
    deletions,
  };
}

function parseTypeScriptDiagnostics(rawOutput: string) {
  const diags: Array<{ file: string; line: number; col: number; code: string; message: string }> = [];
  const regex = /^([^\s(][^(]*?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(rawOutput)) !== null) {
    diags.push({
      file: toPosixRel(m[1]),
      line: Number(m[2]),
      col: Number(m[3]),
      code: m[4],
      message: m[5].trim(),
    });
    if (diags.length >= 60) break;
  }
  return diags;
}

function spawnCommandCapture(
  cmd: string,
  args: string[],
  timeoutMs = 90_000
): Promise<{ ok: boolean; exitCode: number; durationMs: number; output: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cmd, args, {
      cwd: PROJECT_ROOT,
      shell: false,
      env: { ...process.env, CI: 'true', NO_COLOR: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    const append = (chunk: Buffer | string) => {
      output = (output + chunk.toString()).slice(-24_000);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: 1,
        durationMs: Date.now() - start,
        output: `${output}\n${err.message}`.trim(),
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const exitCode = typeof code === 'number' ? code : 1;
      resolve({
        ok: !killed && exitCode === 0,
        exitCode,
        durationMs: Date.now() - start,
        output: killed ? `${output}\n[Verification timed out after ${timeoutMs}ms]`.trim() : output.trim(),
      });
    });
  });
}

export async function runVerificationSuite(options?: {
  runTsc?: boolean;
  runBuild?: boolean;
  testScripts?: string[];
}): Promise<{
  passed: boolean;
  checks: SelfDevVerificationCommandResult[];
  ranAt: string;
}> {
  const runTsc = options?.runTsc !== false;
  const runBuild = Boolean(options?.runBuild);
  const testScripts = Array.isArray(options?.testScripts) ? options.testScripts : [];
  const checks: SelfDevVerificationCommandResult[] = [];

  if (runTsc) {
    const tscBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'tsc');
    const cmd = fs.existsSync(tscBin) ? tscBin : 'npx';
    const args = fs.existsSync(tscBin) ? ['--noEmit'] : ['tsc', '--noEmit'];
    const res = await spawnCommandCapture(cmd, args, 120_000);
    const diagnostics = parseTypeScriptDiagnostics(res.output);
    checks.push({
      name: 'TypeScript 类型检查 (tsc --noEmit)',
      command: 'tsc --noEmit',
      ok: res.ok,
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      output: res.output || (res.ok ? '0 errors' : 'TypeScript check failed'),
      diagnostics,
    });
  }

  if (runBuild) {
    const tmpOut = fs.mkdtempSync(path.join(tmpdir(), 'earth-one-selfdev-build-'));
    try {
      const viteBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'vite');
      const cmd = fs.existsSync(viteBin) ? viteBin : 'npx';
      const args = fs.existsSync(viteBin)
        ? ['build', '--outDir', tmpOut, '--emptyOutDir']
        : ['vite', 'build', '--outDir', tmpOut, '--emptyOutDir'];
      const res = await spawnCommandCapture(cmd, args, 150_000);
      checks.push({
        name: 'Vite 生产构建验证 (vite build)',
        command: 'vite build (isolated tmp outDir)',
        ok: res.ok,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        output: res.output,
      });
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  }

  for (const rawScript of testScripts.slice(0, 3)) {
    const rel = toPosixRel(rawScript);
    if (!/^scripts\/test_[a-zA-Z0-9_-]+\.(?:ts|mjs)$/.test(rel)) continue;
    const abs = path.join(PROJECT_ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const args = rel.endsWith('.ts') ? ['--import', 'tsx', rel] : [rel];
    const res = await spawnCommandCapture(process.execPath, args, 120_000);
    checks.push({
      name: `自动化回归脚本 (${rel})`,
      command: `node ${args.join(' ')}`,
      ok: res.ok,
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      output: res.output,
    });
  }

  return {
    passed: checks.every((c) => c.ok),
    checks,
    ranAt: nowIso(),
  };
}

export async function runSelfAudit(): Promise<{
  repoMap: RepositoryMap;
  verification: Awaited<ReturnType<typeof runVerificationSuite>>;
  proposals: SelfDevBacklogItem[];
}> {
  const repoMap = scanRepository();
  const verification = await runVerificationSuite({ runTsc: true, runBuild: false });
  const now = nowIso();
  const proposals: SelfDevBacklogItem[] = [];

  // 1. Report real TypeScript compiler diagnostics if any exist
  const tscCheck = verification.checks.find((c) => c.command === 'tsc --noEmit');
  if (tscCheck && !tscCheck.ok && tscCheck.diagnostics && tscCheck.diagnostics.length > 0) {
    const uniqueFiles = Array.from(new Set(tscCheck.diagnostics.map((d) => d.file))).slice(0, 6);
    proposals.push({
      proposalId: 'audit_tsc_errors',
      title: `修复 ${tscCheck.diagnostics.length} 处 TypeScript 类型诊断错误`,
      category: 'type_safety',
      severity: 'high',
      evidence: tscCheck.diagnostics
        .slice(0, 4)
        .map((d) => `${d.file}:${d.line} [${d.code}] ${d.message}`)
        .join('；'),
      targetFiles: uniqueFiles,
      suggestedGoal: `修复以下文件中的 TypeScript 编译错误并确保 tsc --noEmit 通过：${uniqueFiles.join(', ')}`,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  }

  // 2. Detect oversized monolithic files (>1400 lines) for modular decomposition
  const hugeFiles = repoMap.largestFiles.filter(
    (f) => f.lines >= 1400 && !f.path.endsWith('server.ts') && !f.path.endsWith('translations.ts')
  );
  if (hugeFiles.length > 0) {
    const target = hugeFiles[0];
    proposals.push({
      proposalId: `audit_modularize_${target.path.replace(/[^a-z0-9]/gi, '_')}`,
      title: `拆分高复杂度大模块 ${target.path}（${target.lines} 行）`,
      category: 'architecture',
      severity: 'medium',
      evidence: `${target.path} 当前共有 ${target.lines} 行（${Math.round(target.sizeBytes / 1024)} KB），拆分为子模块可降低 AI 理解与增量维护成本。`,
      targetFiles: [target.path],
      suggestedGoal: `分析 ${target.path} 的职责边界，将独立纯函数或子面板安全拆分到同目录模块中并保持原有导出和行为不变。`,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  }

  // 3. Check server modules lacking dedicated test scripts
  const testedNames = new Set(repoMap.testScripts.map((s) => s.toLowerCase()));
  const criticalServerFiles = [
    { file: 'server/oneAi/selfDevEngine.ts', keyword: 'self_dev', title: '为自我开发引擎补充端到端回归测试' },
    { file: 'server/ai/unifiedAiCore.ts', keyword: 'ai', title: '强化统一 AI 核心的多节点容灾与结构化输出测试' },
    { file: 'server/languageCoach.ts', keyword: 'language', title: '为语言学习 AI 教练补充结构化 JSON 解析回归测试' },
  ];
  for (const item of criticalServerFiles) {
    if (!Array.from(testedNames).some((s) => s.includes(item.keyword))) {
      proposals.push({
        proposalId: `audit_test_${item.keyword}`,
        title: item.title,
        category: 'testing',
        severity: 'medium',
        evidence: `在 scripts/ 目录下未匹配到针对 ${item.file} 的独立自动化回归测试脚本。`,
        targetFiles: [item.file],
        suggestedGoal: `在 scripts/ 下为 ${item.file} 编写零外部依赖的隔离自动化测试脚本并验证通过。`,
        status: 'open',
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  // 4. Scan for explicit TODO / FIXME comments in src & server
  const todoHits = [
    ...searchCodeInRepo('TODO', { pathPrefix: 'server/', maxMatches: 8 }),
    ...searchCodeInRepo('FIXME', { pathPrefix: 'src/', maxMatches: 8 }),
  ];
  if (todoHits.length > 0) {
    const files = Array.from(new Set(todoHits.map((t) => t.file))).slice(0, 5);
    proposals.push({
      proposalId: 'audit_todos',
      title: `清理 ${todoHits.length} 处代码待办标记 (TODO/FIXME)`,
      category: 'architecture',
      severity: 'low',
      evidence: todoHits
        .slice(0, 3)
        .map((t) => `${t.file}:${t.line} ${t.text}`)
        .join('；'),
      targetFiles: files,
      suggestedGoal: `检查并逐项落实以下文件中的 TODO/FIXME：${todoHits.slice(0, 3).map((t) => `${t.file}:${t.line}`).join(', ')}`,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  }

  // 5. Check AI Engine Readiness
  if (!hasAnyCodingModelReady()) {
    proposals.push({
      proposalId: 'audit_ai_engine_readiness',
      title: '配置或激活高阶代码推理引擎以解锁全自动自我编程',
      category: 'ai_capability',
      severity: 'high',
      evidence: '当前未检测到可用云端 API Key（Gemini / DeepSeek / OpenRouter / Groq）或已审批 Kilo 端点，全自动代码生成需要至少一个实时模型节点。',
      targetFiles: ['server/oneAi/providers.ts', 'server/ai/unifiedAiCore.ts'],
      suggestedGoal: '请先在 AI 管理控制台配置 Gemini / DeepSeek 密钥或点击“一键探测并激活全部就绪引擎”。',
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  }

  selfDevDb.replaceOpenAuditBacklog(proposals);
  return { repoMap, verification, proposals: selfDevDb.listBacklog(40) };
}

export function hasAnyCodingModelReady(): boolean {
  return Boolean(getGeminiApiKey()) || oneAiRouter.hasAnyUsableEngine() || aiGateway.hasLiveEngine();
}

export function validateAndPreviewOperations(
  rawOps: SelfDevFileOperation[]
): { ok: true; operations: SelfDevFileOperation[] } | { ok: false; error: string } {
  if (!Array.isArray(rawOps) || rawOps.length === 0) {
    return { ok: false, error: '未生成任何有效的文件修改操作。' };
  }
  if (rawOps.length > 10) {
    return { ok: false, error: '单次自主演进最多允许修改 10 个文件，请拆分为更小任务。' };
  }

  const normalizedOps: SelfDevFileOperation[] = [];
  const virtualContents = new Map<string, string>();

  for (const op of rawOps) {
    const check = validateRepoPath(op?.path, 'write');
    if (!check.ok) {
      return { ok: false, error: check.error };
    }

    const action = op.action === 'create' || op.action === 'overwrite' ? op.action : 'replace';
    const existsOnDisk = fs.existsSync(check.absPath);
    const beforeText = virtualContents.has(check.relPath)
      ? virtualContents.get(check.relPath)!
      : existsOnDisk
        ? fs.readFileSync(check.absPath, 'utf8')
        : '';

    let afterText = '';

    if (action === 'create') {
      if (existsOnDisk && !virtualContents.has(check.relPath)) {
        return { ok: false, error: `create 操作目标文件已存在（请改用 replace 或 overwrite）：${check.relPath}` };
      }
      if (typeof op.content !== 'string' || !op.content.trim()) {
        return { ok: false, error: `create 操作缺少文件内容：${check.relPath}` };
      }
      afterText = op.content;
    } else if (action === 'overwrite') {
      if (typeof op.content !== 'string' || !op.content.trim()) {
        return { ok: false, error: `overwrite 操作缺少文件内容：${check.relPath}` };
      }
      afterText = op.content;
    } else {
      if (!existsOnDisk && !virtualContents.has(check.relPath)) {
        return { ok: false, error: `replace 目标文件不存在：${check.relPath}` };
      }
      const searchBlock = typeof op.searchBlock === 'string' ? op.searchBlock : '';
      const replaceBlock = typeof op.replaceBlock === 'string' ? op.replaceBlock : '';
      if (!searchBlock) {
        return { ok: false, error: `replace 操作缺少精确匹配段 searchBlock：${check.relPath}` };
      }
      const idx = beforeText.indexOf(searchBlock);
      if (idx === -1) {
        return {
          ok: false,
          error: `在 ${check.relPath} 中未找到精确匹配的 searchBlock（请先读取准确行内容后再生成补丁）。`,
        };
      }
      const secondIdx = beforeText.indexOf(searchBlock, idx + searchBlock.length);
      if (secondIdx !== -1) {
        return {
          ok: false,
          error: `searchBlock 在 ${check.relPath} 中命中了多处，请扩大上下文范围确保唯一匹配。`,
        };
      }
      afterText = beforeText.slice(0, idx) + replaceBlock + beforeText.slice(idx + searchBlock.length);
    }

    if (afterText === beforeText) {
      return { ok: false, error: `文件 ${check.relPath} 的修改前后内容完全相同，无实质变更。` };
    }

    virtualContents.set(check.relPath, afterText);
    const { diff, additions, deletions } = computeUnifiedDiff(check.relPath, beforeText, afterText);
    normalizedOps.push({
      path: check.relPath,
      action,
      rationale: op.rationale || '',
      searchBlock: op.searchBlock,
      replaceBlock: op.replaceBlock,
      content: op.content,
      diffPreview: diff,
      additions,
      deletions,
    });
  }

  return { ok: true, operations: normalizedOps };
}

export function createSnapshotForOperations(
  userId: string,
  runId: string | null,
  summary: string,
  operations: SelfDevFileOperation[]
): SelfDevSnapshotRecord {
  const snapshotId = `snap_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const snapDir = path.join(BACKUP_ROOT, snapshotId);
  fs.mkdirSync(snapDir, { recursive: true });

  const uniquePaths = Array.from(new Set(operations.map((op) => toPosixRel(op.path))));
  const entries: SelfDevSnapshotFileEntry[] = [];

  for (const relPath of uniquePaths) {
    const check = validateRepoPath(relPath, 'write');
    if (!check.ok) throw new Error(check.error);
    const existed = fs.existsSync(check.absPath);
    let beforeHash: string | null = null;
    let backupRelPath: string | null = null;
    if (existed) {
      const content = fs.readFileSync(check.absPath, 'utf8');
      beforeHash = sha256(content);
      const safeBackupName = `${relPath.replace(/[^a-zA-Z0-9._-]/g, '__')}.bak`;
      const backupAbs = path.join(snapDir, safeBackupName);
      fs.writeFileSync(backupAbs, content, 'utf8');
      backupRelPath = path.join(snapshotId, safeBackupName);
    }
    entries.push({
      path: check.relPath,
      existedBefore: existed,
      beforeSha256: beforeHash,
      afterSha256: null,
      backupRelPath,
    });
  }

  const record: SelfDevSnapshotRecord = {
    snapshotId,
    runId,
    userId,
    summary,
    files: entries,
    status: 'active',
    createdAt: nowIso(),
    restoredAt: null,
  };
  selfDevDb.saveSnapshot(record);
  return record;
}

export function applyValidatedOperations(
  operations: SelfDevFileOperation[],
  snapshot?: SelfDevSnapshotRecord
): void {
  for (const op of operations) {
    const check = validateRepoPath(op.path, 'write');
    if (!check.ok) throw new Error(check.error);
    const dir = path.dirname(check.absPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    let nextContent = '';
    if (op.action === 'create' || op.action === 'overwrite') {
      nextContent = String(op.content || '');
    } else {
      const current = fs.readFileSync(check.absPath, 'utf8');
      const idx = current.indexOf(String(op.searchBlock || ''));
      if (idx === -1) {
        throw new Error(`应用补丁失败：${check.relPath} 内容已变化，无法匹配目标块。`);
      }
      nextContent =
        current.slice(0, idx) +
        String(op.replaceBlock || '') +
        current.slice(idx + String(op.searchBlock || '').length);
    }
    fs.writeFileSync(check.absPath, nextContent, 'utf8');
    if (snapshot) {
      const entry = snapshot.files.find((f) => f.path === check.relPath);
      if (entry) entry.afterSha256 = sha256(nextContent);
    }
  }
  if (snapshot) {
    selfDevDb.saveSnapshot(snapshot);
  }
}

export function rollbackSnapshot(snapshotId: string, adminUserId: string): {
  ok: boolean;
  snapshot?: SelfDevSnapshotRecord;
  restoredFiles: string[];
  error?: string;
} {
  const snap = selfDevDb.getSnapshot(snapshotId);
  if (!snap) {
    return { ok: false, restoredFiles: [], error: `快照不存在：${snapshotId}` };
  }
  if (snap.status === 'restored') {
    return { ok: false, restoredFiles: [], error: `快照 ${snapshotId} 已经回滚过。` };
  }

  const restoredFiles: string[] = [];
  for (const f of snap.files) {
    const check = validateRepoPath(f.path, 'write');
    if (!check.ok) {
      return { ok: false, restoredFiles, error: check.error };
    }
    if (!f.existedBefore) {
      if (fs.existsSync(check.absPath)) {
        fs.unlinkSync(check.absPath);
      }
      restoredFiles.push(f.path);
      continue;
    }
    if (!f.backupRelPath) {
      return { ok: false, restoredFiles, error: `快照缺少文件备份：${f.path}` };
    }
    const backupAbs = path.join(BACKUP_ROOT, f.backupRelPath);
    if (!fs.existsSync(backupAbs)) {
      return { ok: false, restoredFiles, error: `磁盘备份文件丢失：${f.backupRelPath}` };
    }
    const origContent = fs.readFileSync(backupAbs, 'utf8');
    fs.mkdirSync(path.dirname(check.absPath), { recursive: true });
    fs.writeFileSync(check.absPath, origContent, 'utf8');
    restoredFiles.push(f.path);
  }

  snap.status = 'restored';
  snap.restoredAt = nowIso();
  selfDevDb.saveSnapshot(snap);

  if (snap.runId) {
    const run = selfDevDb.getRun(snap.runId);
    if (run) {
      run.status = 'rolled_back';
      run.updatedAt = nowIso();
      run.steps.push({
        id: `step_rb_${Date.now()}`,
        phase: 'rollback',
        label: '已从快照回滚全部变更文件',
        status: 'completed',
        detail: restoredFiles.join(', '),
        timestamp: nowIso(),
      });
      selfDevDb.upsertRun(run);
    }
  }

  oneAiDb.recordAdminAudit(adminUserId, 'self_dev_rollback', snapshotId, { restoredFiles });
  return { ok: true, snapshot: snap, restoredFiles };
}

function extractGoalKeywords(goal: string): string[] {
  const tokens = goal
    .replace(/[^\p{L}\p{N}_./-]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^(一个|这个|那个|功能|模块|优化|强化|修复|改进|实现|代码|文件|please|with|that|this|from|into)$/i.test(t));
  return Array.from(new Set(tokens)).slice(0, 8);
}

interface AgentModelDecision {
  action: 'inspect' | 'propose';
  tool?: 'read_file' | 'search_code' | 'list_files';
  args?: {
    path?: string;
    startLine?: number;
    endLine?: number;
    query?: string;
    pathPrefix?: string;
  };
  diagnosis?: string;
  plan?: string[];
  recommendedTests?: string[];
  operations?: Array<{
    path: string;
    action: 'replace' | 'create' | 'overwrite';
    rationale?: string;
    searchBlock?: string;
    replaceBlock?: string;
    content?: string;
  }>;
}

const SELF_DEV_SYSTEM_PROMPT = `你是 EARTH ONE 平台内部的首席自主软件架构师与自我演进引擎（Self-Developing AI）。
你的职责是在真实代码仓库中通过“先检查、再诊断、再精准修改、最后编译验证”的闭环，自主完成功能增强、缺陷修复与重构。

工作纪律（必须严格遵守）：
1. 只能输出合法的单个 JSON 对象，不要附加解释文字或 Markdown 外壳。
2. 允许两类决策动作：
   A) 检查源码（当你还不确定目标文件精确行号或上下文时优先使用）：
   {
     "action": "inspect",
     "tool": "read_file" | "search_code" | "list_files",
     "args": { "path": "相对路径", "startLine": 1, "endLine": 200, "query": "搜索词", "pathPrefix": "src/或server/" }
   }
   B) 提交可验证修改方案（当你已经读过目标文件并确认精确上下文后使用）：
   {
     "action": "propose",
     "diagnosis": "基于已读取源码的精准根因分析与架构方案（中文，简洁专业）",
     "plan": ["步骤1", "步骤2"],
     "recommendedTests": ["scripts/test_xxx.ts"],
     "operations": [
       {
         "path": "src/... 或 server/... 或 scripts/...",
         "action": "replace" | "create" | "overwrite",
         "rationale": "本次修改意图",
         "searchBlock": "replace 时必填：必须与 read_file 读到的原文逐字逐缩进 100% 匹配，且在文件中唯一出现",
         "replaceBlock": "replace 时必填：替换后的完整代码块",
         "content": "create/overwrite 时必填：完整文件内容"
       }
     ]
   }
3. 安全边界：
   - 严禁修改 server/oneAi/quotaAndSecurity.ts、server/oneAi/crypto.ts、server/oneAi/selfDevEngine.ts、.env*、node_modules/、server_data/。
   - 优先使用 action: "replace" 做精确局部修改（searchBlock 必须包含足够上下行确保唯一性）；仅新增全新文件时用 "create"。
   - 所有新增或修改的 TypeScript/React 代码必须严格类型安全，并通过 tsc --noEmit。`;

async function synthesizeValidatedProposal(opts: {
  run: SelfDevRunRecord;
  repoMap: RepositoryMap;
  initialContext: string;
  extraErrorFeedback?: string;
}): Promise<{
  ok: boolean;
  providerUsed: string;
  diagnosis: string;
  plan: string[];
  recommendedTests: string[];
  operations: SelfDevFileOperation[];
  error?: string;
}> {
  const { run, repoMap, initialContext, extraErrorFeedback } = opts;
  const inspectedSet = new Set<string>(run.inspectedFiles);
  const observationLog: string[] = [initialContext];
  let providerUsed = run.providerUsed || 'none';

  const compactTree = repoMap.allFiles
    .slice(0, 140)
    .map((f) => `${f.path} (${f.lines}L)`)
    .join('\n');

  for (let turn = 0; turn < 6; turn++) {
    const promptParts = [
      `开发目标：${run.goal}`,
      '',
      `仓库概览：共 ${repoMap.totalFiles} 个源码文件，${repoMap.totalLines} 行；测试脚本：${repoMap.testScripts.join(', ') || '无'}`,
      `文件目录（部分核心文件）：\n${compactTree}`,
      '',
      `已收集的真实上下文与工具观测记录：\n${observationLog.join('\n\n---\n\n').slice(-26000)}`,
    ];
    if (extraErrorFeedback) {
      promptParts.push(
        '',
        `上一次应用修改后验证失败，请读取报错行上下文并输出修复补丁：\n${extraErrorFeedback}`
      );
    }
    if (turn === 5) {
      promptParts.push('', '注意：这是本轮最后一次迭代，请直接输出 "action": "propose" 的完整可执行修改方案。');
    }

    const aiTurn = await runStructuredEngineeringTurn<AgentModelDecision>({
      prompt: promptParts.join('\n'),
      systemInstruction: SELF_DEV_SYSTEM_PROMPT,
      subjectKey: `admin:${run.userId}`,
    });

    if (!aiTurn.success || !aiTurn.parsed) {
      return {
        ok: false,
        providerUsed: aiTurn.providerUsed,
        diagnosis: '',
        plan: [],
        recommendedTests: [],
        operations: [],
        error: aiTurn.errorMessage || 'AI 工程推理未能生成有效方案。',
      };
    }

    providerUsed = aiTurn.providerUsed;
    const dec = aiTurn.parsed;

    if (dec.action === 'inspect' && turn < 5) {
      const tool = dec.tool || 'read_file';
      const args = dec.args || {};
      let toolObs = '';
      if (tool === 'read_file' && args.path) {
        const slice = readRepoFileSlice(args.path, args.startLine || 1, args.endLine || 220);
        if (slice.ok) {
          inspectedSet.add(slice.path!);
          toolObs = `[TOOL read_file ${slice.path} lines ${slice.startLine}-${slice.endLine}/${slice.totalLines}]\n${slice.numberedContent}`;
          run.steps.push({
            id: `step_insp_${Date.now()}_${turn}`,
            phase: 'inspect',
            label: `AI 正在读取源码 ${slice.path}`,
            status: 'completed',
            detail: `第 ${slice.startLine}-${slice.endLine} 行（共 ${slice.totalLines} 行）`,
            timestamp: nowIso(),
          });
        } else {
          toolObs = `[TOOL read_file ERROR] ${slice.error}`;
        }
      } else if (tool === 'search_code' && args.query) {
        const hits = searchCodeInRepo(args.query, { pathPrefix: args.pathPrefix, maxMatches: 25 });
        toolObs = `[TOOL search_code "${args.query}"]\n${
          hits.length > 0
            ? hits.map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')
            : '未命中匹配行'
        }`;
        run.steps.push({
          id: `step_search_${Date.now()}_${turn}`,
          phase: 'inspect',
          label: `AI 检索符号「${args.query.slice(0, 32)}」`,
          status: 'completed',
          detail: `命中 ${hits.length} 处`,
          timestamp: nowIso(),
        });
      } else {
        const prefix = args.pathPrefix ? toPosixRel(args.pathPrefix) : '';
        const list = repoMap.allFiles
          .filter((f) => !prefix || f.path.startsWith(prefix))
          .slice(0, 80)
          .map((f) => `${f.path} (${f.lines}L)`)
          .join('\n');
        toolObs = `[TOOL list_files ${prefix || 'all'}]\n${list}`;
      }
      run.inspectedFiles = Array.from(inspectedSet);
      run.updatedAt = nowIso();
      selfDevDb.upsertRun(run);
      observationLog.push(toolObs);
      continue;
    }

    // Action === 'propose'
    const rawOps: SelfDevFileOperation[] = Array.isArray(dec.operations)
      ? dec.operations.map((o) => ({
          path: String(o.path || ''),
          action: o.action === 'create' || o.action === 'overwrite' ? o.action : 'replace',
          rationale: o.rationale ? String(o.rationale) : undefined,
          searchBlock: typeof o.searchBlock === 'string' ? o.searchBlock : undefined,
          replaceBlock: typeof o.replaceBlock === 'string' ? o.replaceBlock : undefined,
          content: typeof o.content === 'string' ? o.content : undefined,
        }))
      : [];

    const validated = validateAndPreviewOperations(rawOps);
    if (!validated.ok) {
      if (turn < 4) {
        observationLog.push(
          `[PATCH VALIDATION ERROR] ${validated.error}\n请重新用 read_file 核对目标文件的准确原文后再修正你的 operations。`
        );
        continue;
      }
      return {
        ok: false,
        providerUsed,
        diagnosis: dec.diagnosis || '',
        plan: Array.isArray(dec.plan) ? dec.plan.map(String) : [],
        recommendedTests: Array.isArray(dec.recommendedTests) ? dec.recommendedTests.map(String) : [],
        operations: [],
        error: validated.error,
      };
    }

    run.inspectedFiles = Array.from(inspectedSet);
    return {
      ok: true,
      providerUsed,
      diagnosis: String(dec.diagnosis || '已完成架构分析并生成可验证修改补丁。'),
      plan: Array.isArray(dec.plan) ? dec.plan.map(String) : [],
      recommendedTests: Array.isArray(dec.recommendedTests) ? dec.recommendedTests.map(String) : [],
      operations: validated.operations,
    };
  }

  return {
    ok: false,
    providerUsed,
    diagnosis: '',
    plan: [],
    recommendedTests: [],
    operations: [],
    error: '多轮推理已达到最大步数仍未产出来源校验通过的补丁。',
  };
}

export async function applyRunAndVerify(options: {
  run: SelfDevRunRecord;
  operations: SelfDevFileOperation[];
  adminUserId: string;
  runTsc?: boolean;
  runBuild?: boolean;
  testScripts?: string[];
  autoRepair?: boolean;
  autoRollbackOnFail?: boolean;
}): Promise<SelfDevRunRecord> {
  const { run, adminUserId } = options;
  const validated = validateAndPreviewOperations(options.operations);
  if (!validated.ok) {
    run.status = 'failed';
    run.errorMessage = validated.error;
    run.updatedAt = nowIso();
    selfDevDb.upsertRun(run);
    return run;
  }

  const snapshot = createSnapshotForOperations(
    adminUserId,
    run.runId,
    `Self-Dev Run: ${run.goal.slice(0, 80)}`,
    validated.operations
  );
  run.snapshotId = snapshot.snapshotId;
  run.operations = validated.operations;

  run.steps.push({
    id: `step_snap_${Date.now()}`,
    phase: 'patch',
    label: `已创建原子回滚快照并应用 ${validated.operations.length} 个文件改动`,
    status: 'completed',
    detail: `快照 ${snapshot.snapshotId}`,
    timestamp: nowIso(),
  });
  selfDevDb.upsertRun(run);

  applyValidatedOperations(validated.operations, snapshot);

  const shouldAutoRepair = options.autoRepair !== false;
  const shouldRollback = options.autoRollbackOnFail !== false;
  let lastVerification = await runVerificationSuite({
    runTsc: options.runTsc !== false,
    runBuild: Boolean(options.runBuild),
    testScripts: options.testScripts,
  });

  run.verification = lastVerification;
  run.steps.push({
    id: `step_ver_0_${Date.now()}`,
    phase: 'verify',
    label: lastVerification.passed ? '编译与自动化验证全部通过' : '验证检测到错误',
    status: lastVerification.passed ? 'completed' : 'failed',
    detail: lastVerification.checks
      .map((c) => `${c.command}: ${c.ok ? 'PASS' : `FAIL (${c.exitCode})`}`)
      .join(' | '),
    timestamp: nowIso(),
  });
  selfDevDb.upsertRun(run);

  // Autonomous compiler-guided self-repair loop (up to 2 attempts)
  if (!lastVerification.passed && shouldAutoRepair && hasAnyCodingModelReady()) {
    const repoMap = scanRepository();
    for (let attempt = 1; attempt <= 2; attempt++) {
      run.repairAttempts = attempt;
      const errSummary = lastVerification.checks
        .filter((c) => !c.ok)
        .map((c) => `[${c.command} exit ${c.exitCode}]\n${c.output.slice(-5000)}`)
        .join('\n\n');

      // Read error file windows automatically for instant precision context
      const brokenWindows: string[] = [];
      for (const c of lastVerification.checks) {
        for (const d of (c.diagnostics || []).slice(0, 5)) {
          const slice = readRepoFileSlice(d.file, Math.max(1, d.line - 20), d.line + 25);
          if (slice.ok) {
            brokenWindows.push(`${d.file}:${d.line} (${d.message})\n${slice.numberedContent}`);
          }
        }
      }

      run.steps.push({
        id: `step_rep_${attempt}_${Date.now()}`,
        phase: 'repair',
        label: `触发自主编译自愈修复（第 ${attempt} 轮）`,
        status: 'running',
        timestamp: nowIso(),
      });
      selfDevDb.upsertRun(run);

      const repairProp = await synthesizeValidatedProposal({
        run,
        repoMap,
        initialContext: brokenWindows.join('\n\n---\n\n') || errSummary,
        extraErrorFeedback: errSummary,
      });

      if (!repairProp.ok || repairProp.operations.length === 0) {
        run.steps[run.steps.length - 1].status = 'failed';
        run.steps[run.steps.length - 1].detail = repairProp.error || '未能生成有效修复补丁';
        break;
      }

      // Backup any newly touched files inside the same snapshot before writing repair
      for (const op of repairProp.operations) {
        if (!snapshot.files.some((f) => f.path === op.path)) {
          const check = validateRepoPath(op.path, 'write');
          if (check.ok) {
            const existed = fs.existsSync(check.absPath);
            let beforeHash: string | null = null;
            let backupRelPath: string | null = null;
            if (existed) {
              const content = fs.readFileSync(check.absPath, 'utf8');
              beforeHash = sha256(content);
              const safeBackupName = `${op.path.replace(/[^a-zA-Z0-9._-]/g, '__')}.bak`;
              fs.writeFileSync(path.join(BACKUP_ROOT, snapshot.snapshotId, safeBackupName), content, 'utf8');
              backupRelPath = path.join(snapshot.snapshotId, safeBackupName);
            }
            snapshot.files.push({
              path: check.relPath,
              existedBefore: existed,
              beforeSha256: beforeHash,
              afterSha256: null,
              backupRelPath,
            });
          }
        }
      }

      applyValidatedOperations(repairProp.operations, snapshot);
      run.operations = [...run.operations, ...repairProp.operations];
      run.steps[run.steps.length - 1].status = 'completed';
      run.steps[run.steps.length - 1].detail = `已修复 ${repairProp.operations.map((o) => o.path).join(', ')}`;

      lastVerification = await runVerificationSuite({
        runTsc: options.runTsc !== false,
        runBuild: Boolean(options.runBuild),
        testScripts: options.testScripts,
      });
      run.verification = lastVerification;
      run.steps.push({
        id: `step_ver_${attempt}_${Date.now()}`,
        phase: 'verify',
        label: lastVerification.passed ? `第 ${attempt} 轮修复后验证全部通过` : `第 ${attempt} 轮修复后仍有报错`,
        status: lastVerification.passed ? 'completed' : 'failed',
        detail: lastVerification.checks.map((c) => `${c.command}: ${c.ok ? 'PASS' : 'FAIL'}`).join(' | '),
        timestamp: nowIso(),
      });
      selfDevDb.upsertRun(run);
      if (lastVerification.passed) break;
    }
  }

  if (lastVerification.passed) {
    run.status = 'applied_verified';
    run.errorMessage = null;
    run.steps.push({
      id: `step_done_${Date.now()}`,
      phase: 'complete',
      label: '自主开发闭环完成（已应用并验证通过）',
      status: 'completed',
      timestamp: nowIso(),
    });
    oneAiDb.recordAdminAudit(adminUserId, 'self_dev_apply_verified', run.runId, {
      files: run.operations.map((o) => o.path),
      repairAttempts: run.repairAttempts,
      snapshotId: snapshot.snapshotId,
    });
  } else if (shouldRollback) {
    rollbackSnapshot(snapshot.snapshotId, adminUserId);
    run.status = 'rolled_back';
    run.errorMessage = '验证未通过，已自动回滚到修改前的稳定快照以保护代码库。';
    oneAiDb.recordAdminAudit(adminUserId, 'self_dev_auto_rollback', run.runId, {
      snapshotId: snapshot.snapshotId,
    });
  } else {
    run.status = 'verification_failed';
    run.errorMessage = '补丁已写入工作区，但验证检查未通过，请查看诊断并选择继续修复或回滚。';
  }

  run.updatedAt = nowIso();
  selfDevDb.upsertRun(run);
  return run;
}

export function startSelfDevRun(params: {
  userId: string;
  goal: string;
  mode: SelfDevRunMode;
  targetFiles?: string[];
  runTsc?: boolean;
  runBuild?: boolean;
  testScripts?: string[];
  autoRepair?: boolean;
  autoRollbackOnFail?: boolean;
  proposalId?: string;
}): SelfDevRunRecord {
  const runId = `sdev_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const now = nowIso();
  const run: SelfDevRunRecord = {
    runId,
    userId: params.userId,
    goal: params.goal.trim(),
    mode: params.mode,
    status: 'running',
    providerUsed: 'pending',
    diagnosis: '',
    plan: [],
    inspectedFiles: [],
    operations: [],
    steps: [
      {
        id: 'step_scan',
        phase: 'scan',
        label: '正在扫描仓库结构与路由依赖',
        status: 'running',
        timestamp: now,
      },
    ],
    verification: null,
    repairAttempts: 0,
    snapshotId: null,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
  };
  selfDevDb.upsertRun(run);
  if (params.proposalId) {
    selfDevDb.updateBacklogStatus(params.proposalId, 'in_progress');
  }

  // Execute autonomously in background while client polls /runs/:runId
  void (async () => {
    try {
      const repoMap = scanRepository();
      run.steps[0].status = 'completed';
      run.steps[0].detail = `${repoMap.totalFiles} 文件 / ${repoMap.totalLines} 行 / ${repoMap.apiRoutes.length} API 路由`;

      if (!hasAnyCodingModelReady()) {
        run.status = 'failed';
        run.errorMessage =
          '未检测到可用的代码生成模型密钥或本地 Ollama。请先在 ONE AI 管理后台配置 Gemini / DeepSeek / OpenRouter / Groq 密钥或一键激活 Kilo 免费节点，或直接使用静态代码体检与手动补丁沙盒。';
        run.steps.push({
          id: `step_no_llm_${Date.now()}`,
          phase: 'reason',
          label: '等待配置实时代码推理模型',
          status: 'failed',
          detail: run.errorMessage,
          timestamp: nowIso(),
        });
        run.updatedAt = nowIso();
        selfDevDb.upsertRun(run);
        return;
      }

      // Gather initial grounded context from explicit targetFiles + keyword grep
      const contextBlocks: string[] = [];
      const inspected = new Set<string>();
      for (const tf of (params.targetFiles || []).slice(0, 4)) {
        const slice = readRepoFileSlice(tf, 1, 200);
        if (slice.ok) {
          inspected.add(slice.path!);
          contextBlocks.push(`[TARGET FILE ${slice.path}]\n${slice.numberedContent}`);
        }
      }
      const keywords = extractGoalKeywords(params.goal);
      for (const kw of keywords.slice(0, 4)) {
        const hits = searchCodeInRepo(kw, { maxMatches: 8 });
        if (hits.length > 0) {
          contextBlocks.push(
            `[GREP "${kw}"]\n${hits.map((h) => `${h.file}:${h.line}: ${h.text}`).join('\n')}`
          );
        }
      }
      run.inspectedFiles = Array.from(inspected);
      run.steps.push({
        id: `step_reason_${Date.now()}`,
        phase: 'reason',
        label: '正在进行多轮源码读取与工程方案推理',
        status: 'running',
        detail: keywords.length ? `关键词：${keywords.join(', ')}` : undefined,
        timestamp: nowIso(),
      });
      run.updatedAt = nowIso();
      selfDevDb.upsertRun(run);

      const proposal = await synthesizeValidatedProposal({
        run,
        repoMap,
        initialContext: contextBlocks.join('\n\n') || '请主动使用 list_files / search_code / read_file 定位目标模块。',
      });

      run.providerUsed = proposal.providerUsed;
      if (!proposal.ok) {
        run.status = 'failed';
        run.diagnosis = proposal.diagnosis;
        run.errorMessage = proposal.error || '未能生成有效代码变更方案';
        run.steps.push({
          id: `step_fail_${Date.now()}`,
          phase: 'reason',
          label: '工程推理未能生成有效补丁',
          status: 'failed',
          detail: run.errorMessage,
          timestamp: nowIso(),
        });
        run.updatedAt = nowIso();
        selfDevDb.upsertRun(run);
        return;
      }

      run.diagnosis = proposal.diagnosis;
      run.plan = proposal.plan;
      run.operations = proposal.operations;
      run.steps.push({
        id: `step_plan_ok_${Date.now()}`,
        phase: 'reason',
        label: `已完成工程方案与 Diff 生成（涉及 ${proposal.operations.length} 个文件）`,
        status: 'completed',
        detail: proposal.operations.map((o) => o.path).join(', '),
        timestamp: nowIso(),
      });

      if (params.mode === 'plan') {
        run.status = 'proposed';
        run.updatedAt = nowIso();
        selfDevDb.upsertRun(run);
        return;
      }

      const combinedTests = Array.from(
        new Set([...(params.testScripts || []), ...(proposal.recommendedTests || [])])
      );
      await applyRunAndVerify({
        run,
        operations: proposal.operations,
        adminUserId: params.userId,
        runTsc: params.runTsc !== false,
        runBuild: Boolean(params.runBuild),
        testScripts: combinedTests,
        autoRepair: params.autoRepair !== false,
        autoRollbackOnFail: params.autoRollbackOnFail !== false,
      });

      if (params.proposalId && run.status === 'applied_verified') {
        selfDevDb.updateBacklogStatus(params.proposalId, 'completed');
      }
    } catch (err: any) {
      run.status = 'failed';
      run.errorMessage = String(err?.message || err);
      run.steps.push({
        id: `step_exc_${Date.now()}`,
        phase: 'complete',
        label: '自主开发任务执行异常',
        status: 'failed',
        detail: run.errorMessage,
        timestamp: nowIso(),
      });
      run.updatedAt = nowIso();
      selfDevDb.upsertRun(run);
    }
  })();

  return run;
}

export function getSelfDevRepoLinks(modifiedFiles: string[] = []) {
  return {
    repoHome: GITHUB_REPO_URL,
    cloneHttps: `${GITHUB_REPO_URL}.git`,
    mainBranch: `${GITHUB_REPO_URL}/tree/${GITHUB_BRANCH}`,
    commitsUrl: `${GITHUB_REPO_URL}/commits/${GITHUB_BRANCH}`,
    syncScript: 'scripts/sync_to_github.sh',
    modifiedBlobUrls: modifiedFiles.map((f) => ({
      path: toPosixRel(f),
      blobUrl: `${GITHUB_REPO_URL}/blob/${GITHUB_BRANCH}/${toPosixRel(f)}`,
    })),
  };
}
