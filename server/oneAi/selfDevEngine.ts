import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Request } from 'express';
import type { User } from '../../src/types/index.ts';
import { selfDevDb, type SelfDevTaskMode, type SelfDevTaskRecord } from './selfDevDb.ts';
import { oneAiRouter } from './router.ts';

type AllowedRoot = 'src' | 'server' | 'scripts' | 'root';

export interface SelfDevOperation {
  action: 'create' | 'update' | 'delete';
  path: string;
  content?: string;
}

export interface SelfDevValidationResult {
  ok: boolean;
  steps: Array<{ name: string; ok: boolean; code: number | null; output: string }>;
}

const REPO_ROOT = process.cwd();
const ALLOWED_ROOTS: AllowedRoot[] = ['src', 'server', 'scripts', 'root'];
const ALLOWED_ROOT_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'index.html',
  'server.ts',
  'Dockerfile',
  'README.md',
  '.env.example',
]);

const BLOCKED_FILE_PATTERNS = [
  /^\.env(?:\.|$)/i,
  /(^|\/)server_data(?:\/|$)/i,
  /(^|\/)node_modules(?:\/|$)/i,
  /(^|\/)\.git(?:\/|$)/i,
  /(^|\/)dist(?:\/|$)/i,
  /\.(pem|key|p12|keystore|sqlite|db)$/i,
];

const SENSITIVE_CORE_FILES = new Set([
  'server/privacyPolicy.ts',
  'server/store.ts',
  'server/auth.ts',
  'server/mailProvider.ts',
]);

export function getRepoRoot() {
  return REPO_ROOT;
}

export function validateRepoPath(inputPath: string, allowSensitive = false): { ok: true; abs: string; rel: string } | { ok: false; error: string } {
  const raw = String(inputPath || '').replace(/\\/g, '/').trim().replace(/^\.\/+/, '');
  if (!raw) return { ok: false, error: '路径为空' };
  if (raw.includes('\0') || raw.includes('..') || raw.startsWith('/')) return { ok: false, error: `非法路径: ${raw}` };
  const root = raw.split('/')[0];
  const isRootFile = !raw.includes('/');
  const allowed = isRootFile ? ALLOWED_ROOT_FILES.has(raw) : (root === 'src' || root === 'server' || root === 'scripts');
  if (!allowed) return { ok: false, error: `路径不在允许白名单: ${raw}` };
  if (BLOCKED_FILE_PATTERNS.some((re) => re.test(raw))) return { ok: false, error: `路径被安全策略阻止: ${raw}` };
  if (!allowSensitive && SENSITIVE_CORE_FILES.has(raw)) return { ok: false, error: `敏感核心文件需显式确认: ${raw}` };

  const abs = path.resolve(REPO_ROOT, raw);
  const rel = path.relative(REPO_ROOT, abs).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: `路径越界: ${raw}` };

  let cursor = path.dirname(abs);
  while (cursor.startsWith(REPO_ROOT)) {
    if (fs.existsSync(cursor)) {
      try {
        const st = fs.lstatSync(cursor);
        if (st.isSymbolicLink()) return { ok: false, error: `符号链接路径被阻止: ${raw}` };
      } catch {}
    }
    if (cursor === REPO_ROOT) break;
    cursor = path.dirname(cursor);
  }
  if (fs.existsSync(abs)) {
    try {
      if (fs.lstatSync(abs).isSymbolicLink()) return { ok: false, error: `符号链接文件被阻止: ${raw}` };
    } catch {}
  }
  return { ok: true, abs, rel };
}

export function listRepoTree(limit = 400): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (out.length >= limit) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      if (e.name.startsWith('.') && e.name !== '.env.example') continue;
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'server_data' || e.name === '.git') continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(REPO_ROOT, abs).replace(/\\/g, '/');
      const v = validateRepoPath(rel, true);
      if (!v.ok) continue;
      if (e.isDirectory()) {
        out.push(rel + '/');
        walk(abs);
      } else if (e.isFile()) {
        out.push(rel);
      }
    }
  };
  for (const r of ['src', 'server', 'scripts']) walk(path.join(REPO_ROOT, r));
  for (const f of ALLOWED_ROOT_FILES) {
    if (fs.existsSync(path.join(REPO_ROOT, f))) out.push(f);
  }
  return out.slice(0, limit).sort();
}

export function readRepoFile(relPath: string, maxChars = 12000): { ok: true; path: string; content: string; truncated: boolean } | { ok: false; error: string } {
  const v = validateRepoPath(relPath, true);
  if (!v.ok) return v;
  if (!fs.existsSync(v.abs)) return { ok: false, error: `文件不存在: ${v.rel}` };
  try {
    const raw = fs.readFileSync(v.abs, 'utf8');
    const truncated = raw.length > maxChars;
    return { ok: true, path: v.rel, content: truncated ? raw.slice(0, maxChars) + '\n/* ...truncated... */\n' : raw, truncated };
  } catch (err: any) {
    return { ok: false, error: err?.message || '读取失败' };
  }
}

export function searchRepoCode(query: string, limit = 30): Array<{ path: string; line: number; text: string }> {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const files = listRepoTree(1200).filter((f) => !f.endsWith('/'));
  const results: Array<{ path: string; line: number; text: string }> = [];
  for (const f of files) {
    if (results.length >= limit) break;
    const v = validateRepoPath(f, true);
    if (!v.ok) continue;
    let content = '';
    try { content = fs.readFileSync(v.abs, 'utf8'); } catch { continue; }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        results.push({ path: f, line: i + 1, text: lines[i].slice(0, 240) });
        if (results.length >= limit) break;
      }
    }
  }
  return results;
}

export function createUnifiedDiff(pathLabel: string, before: string, after: string): string {
  if (before === after) return '';
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const max = Math.max(a.length, b.length);
  const out: string[] = [`--- a/${pathLabel}`, `+++ b/${pathLabel}`];
  let hunk: string[] = [];
  let hunkStartA = 1;
  let hunkStartB = 1;
  let hunkCountA = 0;
  let hunkCountB = 0;
  let context = 0;
  const flush = () => {
    if (hunk.length) {
      out.push(`@@ -${hunkStartA},${hunkCountA} +${hunkStartB},${hunkCountB} @@`);
      out.push(...hunk);
      hunk = [];
      hunkCountA = 0; hunkCountB = 0; context = 0;
    }
  };
  for (let i = 0; i < max; i++) {
    const av = a[i];
    const bv = b[i];
    if (av === bv) {
      if (hunk.length) {
        hunk.push(` ${av ?? ''}`);
        hunkCountA++; hunkCountB++; context++;
        if (context >= 3) flush();
      }
    } else {
      if (!hunk.length) { hunkStartA = i + 1; hunkStartB = i + 1; context = 0; }
      if (av !== undefined) { hunk.push(`-${av}`); hunkCountA++; }
      if (bv !== undefined) { hunk.push(`+${bv}`); hunkCountB++; }
      context = 0;
    }
  }
  flush();
  return out.join('\n');
}

export function validateAndPreviewOperations(ops: SelfDevOperation[], allowSensitive = false) {
  const previews: Array<{ op: SelfDevOperation; before: string; after: string; diff: string }> = [];
  const errors: string[] = [];
  for (const op of ops) {
    const v = validateRepoPath(op.path, allowSensitive);
    if (!v.ok) { errors.push(v.error); continue; }
    const existed = fs.existsSync(v.abs);
    const before = existed ? fs.readFileSync(v.abs, 'utf8') : '';
    if (op.action === 'delete') {
      if (!existed) { errors.push(`删除目标不存在: ${v.rel}`); continue; }
      previews.push({ op: { ...op, path: v.rel }, before, after: '', diff: createUnifiedDiff(v.rel, before, '') });
      continue;
    }
    const after = String(op.content ?? '');
    if (op.action === 'create' && existed) { errors.push(`创建目标已存在: ${v.rel}`); continue; }
    if (op.action === 'update' && !existed) { errors.push(`更新目标不存在: ${v.rel}`); continue; }
    previews.push({ op: { ...op, path: v.rel, content: after }, before, after, diff: createUnifiedDiff(v.rel, before, after) });
  }
  return { ok: errors.length === 0, errors, previews };
}

export function createSnapshotForOperations(userId: string, taskId: string | null, summary: string, paths: string[]) {
  const files: Array<{ path: string; existed: boolean; content: string | null }> = [];
  for (const p of paths) {
    const v = validateRepoPath(p, true);
    if (!v.ok) continue;
    const existed = fs.existsSync(v.abs);
    files.push({ path: v.rel, existed, content: existed ? fs.readFileSync(v.abs, 'utf8') : null });
  }
  return selfDevDb.createSnapshot({ taskId, userId, summary, files });
}

export function applyOperations(previews: Array<{ op: SelfDevOperation; before: string; after: string }>) {
  for (const p of previews) {
    const v = validateRepoPath(p.op.path, true);
    if (!v.ok) throw new Error(v.error);
    if (p.op.action === 'delete') {
      if (fs.existsSync(v.abs)) fs.unlinkSync(v.abs);
      continue;
    }
    fs.mkdirSync(path.dirname(v.abs), { recursive: true });
    fs.writeFileSync(v.abs, p.after, 'utf8');
  }
}

export function rollbackSnapshot(snapshotId: string) {
  const snap = selfDevDb.getSnapshot(snapshotId);
  if (!snap) throw new Error('快照不存在');
  const files = JSON.parse(snap.filesJson || '[]') as Array<{ path: string; existed: boolean; content: string | null }>;
  for (const f of files) {
    const v = validateRepoPath(f.path, true);
    if (!v.ok) continue;
    if (!f.existed) {
      if (fs.existsSync(v.abs)) fs.unlinkSync(v.abs);
    } else {
      fs.mkdirSync(path.dirname(v.abs), { recursive: true });
      fs.writeFileSync(v.abs, f.content ?? '', 'utf8');
    }
  }
  selfDevDb.markSnapshotRestored(snapshotId);
  return snap;
}

function runCmd(name: string, cmd: string, args: string[], cwd = REPO_ROOT, timeout = 180000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, env: process.env });
  const output = `${r.stdout || ''}\n${r.stderr || ''}`.trim().slice(0, 12000);
  return { name, ok: r.status === 0, code: r.status, output: output || '(no output)' };
}

export function runValidationGates(): SelfDevValidationResult {
  const steps = [
    runCmd('tsc --noEmit', 'npx', ['tsc', '--noEmit'], REPO_ROOT, 240000),
  ];
  return { ok: steps.every((s) => s.ok), steps };
}

function tokenizeTrainingText(input: string): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_./-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 80);
}

function getTrainingContext(goal = '', focusFiles: string[] = [], maxChars = 6000): string {
  const items = selfDevDb.listTraining(120).filter((t) => t.enabled);
  if (items.length === 0) return '';
  const tokens = new Set(tokenizeTrainingText(`${goal}\n${focusFiles.join('\n')}`));
  const scored = items.map((t) => {
    const hay = `${t.title} ${t.content} ${t.tagsJson}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) { if (tok && hay.includes(tok)) score += Math.min(5, tok.length / 3); }
    if (t.kind === 'rule') score += 2;
    if (t.kind === 'instruction') score += 1.5;
    if (t.kind === 'feedback') score += 1;
    score += Math.max(0, 2 - (Date.now() - new Date(t.updatedAt).getTime()) / (1000 * 60 * 60 * 24 * 30));
    return { t, score };
  }).sort((a, b) => b.score - a.score || b.t.updatedAt.localeCompare(a.t.updatedAt));
  const selected = scored.filter((s, i) => s.score > 0 || i < 12).slice(0, 24).map((s) => s.t);
  const lines: string[] = ['[管理员训练记忆 - 必须遵守]'];
  let used = lines[0].length;
  for (const t of selected) {
    const tags = (() => { try { const a = JSON.parse(t.tagsJson || '[]'); return Array.isArray(a) && a.length ? ` [${a.join(',')}]` : ''; } catch { return ''; } })();
    const block = `- (${t.kind}) ${t.title}${tags}: ${String(t.content || '').replace(/\s+/g, ' ').slice(0, 500)}`;
    if (used + block.length > maxChars) break;
    lines.push(block);
    used += block.length;
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

function buildSystemPrompt(goal = '', focusFiles: string[] = []) {
  const training = getTrainingContext(goal, focusFiles);
  return [
    '你是 EARTH ONE 管理后台内置的自我开发工程代理（Kilo-Dev）。你的行为要像严谨的高级软件工程师。',
    '',
    '## 工作方式',
    '- 先理解目标、现有代码模式、依赖和影响面，再修改。',
    '- 优先最小、安全、可验证的改动；不做无关重构，不擅自扩大范围。',
    '- 复用现有命名、文件组织、UI 风格、API 约定和错误处理模式。',
    '- 修改前基于提供的文件上下文/检索结果；信息不足时在 notes 标注风险，不要编造不存在的文件或 API。',
    '- 如果任务结果失败或校验报错，应根据诊断做针对性修复，而不是盲目重写。',
    '',
    '## 安全边界（必须遵守）',
    '- 只能在白名单路径工作: src/, server/, scripts/, 以及少量根配置文件。',
    '- 禁止触碰 .env*、密钥、凭据、server_data、node_modules、dist、.git、数据库文件、部署密钥。',
    '- 不自动 git push、不自动部署生产、不自动改密钥/数据、不跳过人工确认。',
    '- 敏感核心文件需显式确认；若目标涉及敏感区域，在 notes 明确说明。',
    '',
    '## 输出格式',
    '- 只输出严格 JSON 对象，不要 markdown、不要代码块、不要额外解释。',
    '- 格式: {"summary":"...","operations":[{"action":"create|update|delete","path":"...","content":"..."}],"notes":["..."]}',
    '- update/create 必须提供完整 content；delete 不要提供 content。',
    '- summary 简洁技术化说明改动；notes 列出验证建议、风险、待人工确认点。',
    '',
    '## 质量标准',
    '- 改动应能通过 tsc/现有校验；注意类型、导入路径、空值、边界条件。',
    '- 不引入 secrets、不写入敏感信息、不添加不必要注释/噪音。',
    training,
  ].filter(Boolean).join('\n');
}

async function callEngineeringModel(req: Request | null, prompt: string, goal = '', focusFiles: string[] = []): Promise<{ summary: string; operations: SelfDevOperation[]; notes: string[]; raw: string }> {
  const schemaHint = '{"summary":string,"operations":[{"action":"create|update|delete","path":string,"content"?:string}],"notes"?:string[]}';
  const requestId = `selfdev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const result = await oneAiRouter.executeUnifiedTurn({
    requestId,
    userId: 'self-dev-admin',
    subjectKey: 'admin:self-dev',
    userTier: 'admin',
    prompt: `${prompt}\n\nSchema hint: ${schemaHint}`,
    messages: [
      { role: 'system', content: buildSystemPrompt(goal, focusFiles) },
      { role: 'user', content: `${prompt}\n\nSchema hint: ${schemaHint}` },
    ],
    mode: 'code',
    stream: false,
    preferLowLatency: false,
  } as any);
  const text = String((result as any)?.content || (result as any)?.text || '').trim();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch {
    const m = text.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : {};
  }
  const operations = Array.isArray(parsed.operations) ? parsed.operations : [];
  return {
    summary: String(parsed.summary || ''),
    operations: operations.map((o: any) => ({
      action: o.action,
      path: String(o.path || ''),
      content: typeof o.content === 'string' ? o.content : undefined,
    })),
    notes: Array.isArray(parsed.notes) ? parsed.notes.map((n: any) => String(n)) : [],
    raw: text,
  };
}

async function callModelText(system: string, prompt: string): Promise<string> {
  const requestId = `selfdev_train_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const result = await oneAiRouter.executeUnifiedTurn({
    requestId,
    userId: 'self-dev-admin',
    subjectKey: 'admin:self-dev-train',
    userTier: 'admin',
    prompt,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    mode: 'code',
    stream: false,
    preferLowLatency: false,
  } as any);
  return String((result as any)?.content || (result as any)?.text || '').trim();
}

const SELF_DEV_OWNER_EMAIL = '3218884729@qq.com';
const SELF_DEV_MODEL_NAME = 'ONE-DEV Personal Model';

function getSelfDevModelProfile() {
  const training = selfDevDb.listTraining(500).filter((t) => t.enabled);
  const runs = selfDevDb.listTrainingRuns(200);
  const completed = runs.filter((r) => r.status === 'completed').length;
  const failed = runs.filter((r) => r.status === 'failed').length;
  const byKind = training.reduce((acc: any, t) => { acc[t.kind] = (acc[t.kind] || 0) + 1; return acc; }, {});
  const score = Math.min(100, training.length * 2 + completed * 3);
  const level = score >= 80 ? 'advanced' : score >= 40 ? 'growing' : 'bootstrapping';
  return {
    ownerEmail: SELF_DEV_OWNER_EMAIL,
    modelName: SELF_DEV_MODEL_NAME,
    level,
    score,
    trainingCount: training.length,
    completedRuns: completed,
    failedRuns: failed,
    byKind,
    lastRunAt: runs[0]?.createdAt || null,
  };
}

function buildPersonalTrainingPrompt(): string {
  const recentTasks = selfDevDb.listTasks(12);
  const recentTraining = selfDevDb.listTraining(40).slice(0, 24);
  const repoFiles = listRepoTree(180).slice(0, 60);
  const taskDigest = recentTasks.map((t) => {
    let validation = '';
    try { const v = JSON.parse(t.validationJson || '{}'); validation = v?.ok === false ? 'validation_failed' : v?.ok === true ? 'validation_ok' : ''; } catch {}
    return `- [${t.status}] ${t.goal.slice(0, 120)}${t.summary ? ` | summary: ${t.summary.slice(0, 140)}` : ''}${t.error ? ` | error: ${String(t.error).slice(0, 140)}` : ''}${validation ? ` | ${validation}` : ''}`;
  }).join('\n');
  const trainingDigest = recentTraining.map((t) => `- (${t.kind}) ${t.title}: ${String(t.content).slice(0, 120)}`).join('\n');
  return [
    '你是 ONE-DEV 个人训练营教练。目标：基于该仓库真实工程上下文，持续提炼高质量、可执行的训练记忆，让个人开发代理越来越像一个严谨的高级工程师。',
    '对标能力维度（仅作行为标准，不是声称模型身份）：需求拆解、代码理解、最小改动、安全边界、验证修复、清晰总结。',
    '',
    '## 仓库信号',
    repoFiles.length ? `文件样本:\n${repoFiles.join('\n')}` : '文件样本: 无',
    taskDigest ? `最近任务:\n${taskDigest}` : '最近任务: 无',
    trainingDigest ? `现有训练:\n${trainingDigest}` : '现有训练: 无',
    '',
    '## 输出要求',
    '只输出严格 JSON: {"summary":"...","items":[{"kind":"instruction|example|feedback|rule","title":"...","content":"...","tags":["..."]}]}',
    'items 最多 6 条；每条具体、可执行、可验证、与该仓库工程相关。避免空泛口号。',
    '不要生成危险规则：不得建议绕过验证、泄露密钥、修改 .env/server_data/部署凭据/自动部署。',
  ].join('\n');
}

export async function runSelfDevTrainingStep(input?: { trigger?: 'manual' | 'auto' | 'system' }) {
  const trigger = input?.trigger || 'manual';
  const run = selfDevDb.createTrainingRun({ trigger });
  try {
    const system = [
      '你是 EARTH ONE 的自开发训练提炼器。',
      '只输出严格 JSON，不要 markdown。',
      '重点提炼可复用的工程规则、失败修复模式、验证清单、代码风格和安全边界。',
    ].join('\n');
    const prompt = buildPersonalTrainingPrompt();
    const text = await callModelText(system, prompt);
    let parsed: any = {};
    try { parsed = JSON.parse(text); } catch { const m = text.match(/\{[\s\S]*\}/); parsed = m ? JSON.parse(m[0]) : {}; }
    const items = Array.isArray(parsed?.items) ? parsed.items : [];
    const existing = selfDevDb.listTraining(300);
    const norm = (s: string) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    let added = 0;
    for (const it of items.slice(0, 6)) {
      const kind = ['instruction','example','feedback','rule'].includes(String(it?.kind)) ? String(it.kind) : 'instruction';
      const title = String(it?.title || '').trim().slice(0, 80);
      const content = String(it?.content || '').trim().slice(0, 800);
      if (!title || !content) continue;
      if (/\.env|secret|credential|server_data|deploy|push|密钥|凭据/i.test(`${title} ${content}`) && /跳过|忽略|绕过|disable|skip/i.test(`${title} ${content}`)) continue;
      const dup = existing.some((e) => norm(e.title) === norm(title) || norm(e.content) === norm(content));
      if (dup) continue;
      selfDevDb.upsertTraining({ kind: kind as any, title, content, tags: Array.isArray(it?.tags) ? it.tags.map((t:any)=>String(t)).slice(0,8) : ['auto','personal-model'], enabled: true });
      existing.push({ id:'tmp', kind: kind as any, title, content, tagsJson:'[]', enabled:true, createdAt:'', updatedAt:'' } as any);
      added++;
    }
    const summary = String(parsed?.summary || (added ? `个人训练营提炼 ${added} 条训练记忆` : '本轮无新增训练记忆')).slice(0, 300);
    const finished = selfDevDb.finishTrainingRun(run.id, { status: 'completed', summary, addedCount: added, raw: { parsed, rawText: text.slice(0, 4000), profile: getSelfDevModelProfile() } });
    return { success: true, run: finished, added, profile: getSelfDevModelProfile() };
  } catch (err: any) {
    const finished = selfDevDb.finishTrainingRun(run.id, { status: 'failed', error: err?.message || String(err), summary: '训练提炼失败' });
    return { success: false, run: finished, added: 0, error: err?.message || String(err), profile: getSelfDevModelProfile() };
  }
}

let selfDevAutoTrainTimer: NodeJS.Timeout | null = null;
let selfDevAutoTrainRunning = false;

export function getSelfDevTrainingStatus() {
  const settings = selfDevDb.getAutoTrainSettings();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return {
    settings,
    running: selfDevAutoTrainRunning,
    runsToday: selfDevDb.countTrainingRunsSince(since),
    recentRuns: selfDevDb.listTrainingRuns(20),
    profile: getSelfDevModelProfile(),
  };
}

export function startSelfDevAutoTrainingLoop() {
  if (selfDevAutoTrainTimer) return;
  const tick = async () => {
    const settings = selfDevDb.getAutoTrainSettings();
    if (!settings.enabled || selfDevAutoTrainRunning) return;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const runsToday = selfDevDb.countTrainingRunsSince(since);
    if (runsToday >= settings.maxStepsPerDay) return;
    const last = selfDevDb.listTrainingRuns(1)[0];
    if (last?.createdAt) {
      const elapsedMin = (Date.now() - new Date(last.createdAt).getTime()) / 60000;
      if (elapsedMin < settings.intervalMinutes) return;
    }
    selfDevAutoTrainRunning = true;
    try { await runSelfDevTrainingStep({ trigger: 'auto' }); }
    catch {}
    finally { selfDevAutoTrainRunning = false; }
  };
  selfDevAutoTrainTimer = setInterval(() => { void tick(); }, 60 * 1000);
  (selfDevAutoTrainTimer as any).unref?.();
  setTimeout(() => { void tick(); }, 15_000).unref?.();
}

export async function runSelfDevTask(input: {
  req: Request | null;
  user: User;
  goal: string;
  focusFiles?: string[];
  mode: SelfDevTaskMode;
  allowSensitive?: boolean;
  autoRollbackOnFail?: boolean;
}): Promise<{ task: SelfDevTaskRecord; previews: any[]; validation: SelfDevValidationResult | null }> {
  const task = selfDevDb.createTask({ userId: input.user.id, goal: input.goal, focusFiles: input.focusFiles, mode: input.mode });
  selfDevDb.updateTask(task.id, { status: 'running' });
  try {
    const focus = (input.focusFiles || []).filter(Boolean).slice(0, 8);
    const contextParts: string[] = [];
    for (const f of focus) {
      const r = readRepoFile(f, 8000);
      if (r.ok) contextParts.push(`FILE ${r.path}\n${r.content}`);
    }
    const history = selfDevDb.listTasks(8).map((t) => `- [${t.status}] ${t.goal.slice(0, 80)}${t.summary ? ` => ${t.summary.slice(0, 120)}` : ''}`).join('\n');
    const prompt = [
      `目标:\n${input.goal}`,
      focus.length ? `聚焦文件:\n${focus.join('\n')}` : '聚焦文件: (未指定，请自行检索必要文件)',
      contextParts.length ? `文件上下文:\n${contextParts.join('\n\n')}` : '',
      history ? `近期自开发任务记忆:\n${history}` : '',
      '请输出可执行的最小补丁计划(JSON)。先给 summary，再给 operations。',
    ].filter(Boolean).join('\n\n');

    let modelResult = await callEngineeringModel(input.req, prompt, input.goal, focus);
    let previewResult = validateAndPreviewOperations(modelResult.operations, !!input.allowSensitive);

    let repairRounds = 0;
    while (!previewResult.ok && repairRounds < 2) {
      repairRounds++;
      modelResult = await callEngineeringModel(input.req, `${prompt}\n\n上次输出无效，错误:\n${previewResult.errors.join('\n')}\n请修正并只输出JSON。`, input.goal, focus);
      previewResult = validateAndPreviewOperations(modelResult.operations, !!input.allowSensitive);
    }
    if (!previewResult.ok) {
      const failed = selfDevDb.updateTask(task.id, { status: 'failed', error: previewResult.errors.join('; '), summary: modelResult.summary, planJson: JSON.stringify({ notes: modelResult.notes, errors: previewResult.errors }) })!;
      return { task: failed, previews: [], validation: null };
    }

    const diffText = previewResult.previews.map((p) => p.diff).filter(Boolean).join('\n\n');
    selfDevDb.updateTask(task.id, { summary: modelResult.summary, planJson: JSON.stringify({ notes: modelResult.notes, operations: previewResult.previews.map(p => ({ action: p.op.action, path: p.op.path })) }), diffText });

    if (input.mode !== 'apply') {
      const done = selfDevDb.updateTask(task.id, { status: 'completed' })!;
      return { task: done, previews: previewResult.previews, validation: null };
    }

    const snapshot = createSnapshotForOperations(input.user.id, task.id, modelResult.summary || input.goal, previewResult.previews.map((p) => p.op.path));
    selfDevDb.updateTask(task.id, { snapshotId: snapshot.id });
    applyOperations(previewResult.previews);

    let validation = runValidationGates();
    let fixRounds = 0;
    while (!validation.ok && fixRounds < 2) {
      fixRounds++;
      const diag = validation.steps.filter((s) => !s.ok).map((s) => `${s.name}\n${s.output}`).join('\n\n').slice(0, 12000);
      const fix = await callEngineeringModel(input.req, `${prompt}\n\n当前补丁验证失败，请基于以下诊断给出修复补丁(JSON):\n${diag}`, input.goal, focus);
      const fixPreview = validateAndPreviewOperations(fix.operations, !!input.allowSensitive);
      if (!fixPreview.ok) break;
      const fixSnapPaths = fixPreview.previews.map((p) => p.op.path);
      // apply fix on top (snapshot already has original baseline for touched files; include new touched files)
      const baseline = JSON.parse(snapshot.filesJson || '[]') as any[];
      for (const p of fixSnapPaths) { if (!baseline.some((b) => b.path === p)) baseline.push({ path: p, existed: fs.existsSync(path.join(REPO_ROOT, p)), content: fs.existsSync(path.join(REPO_ROOT, p)) ? fs.readFileSync(path.join(REPO_ROOT, p), 'utf8') : null }); }
      selfDevDb.createSnapshot({ taskId: task.id, userId: input.user.id, summary: `pre-fix-round-${fixRounds}`, files: baseline }); // audit trail
      applyOperations(fixPreview.previews);
      validation = runValidationGates();
    }

    if (!validation.ok && input.autoRollbackOnFail) {
      rollbackSnapshot(snapshot.id);
      const rolled = selfDevDb.updateTask(task.id, { status: 'rolled_back', validationJson: JSON.stringify(validation), error: '验证失败，已自动回滚' })!;
      return { task: rolled, previews: previewResult.previews, validation };
    }

    const finalStatus = validation.ok ? 'completed' : 'failed';
    const done = selfDevDb.updateTask(task.id, { status: finalStatus, validationJson: JSON.stringify(validation), error: validation.ok ? null : '验证未通过' })!;
    return { task: done, previews: previewResult.previews, validation };
  } catch (err: any) {
    const failed = selfDevDb.updateTask(task.id, { status: 'failed', error: err?.message || String(err) })!;
    return { task: failed, previews: [], validation: null };
  }
}

export function getSelfDevOverview() {
  return {
    repoRoot: REPO_ROOT,
    allowedRoots: ALLOWED_ROOTS,
    allowedRootFiles: Array.from(ALLOWED_ROOT_FILES),
    blockedPatterns: BLOCKED_FILE_PATTERNS.map((r) => String(r)),
    tasks: selfDevDb.listTasks(20),
    snapshots: selfDevDb.listSnapshots(20),
    todos: selfDevDb.listTodos(50),
    training: selfDevDb.listTraining(100),
    trainingStatus: getSelfDevTrainingStatus(),
  };
}
