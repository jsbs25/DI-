#!/usr/bin/env node
/**
 * ONE VPS Agent · 网站服务端 ↔ VPS 容器对接服务（Boss 2026-11-29 02:09 授权）
 *
 * 跑在装有 Docker 的 VPS 上（犹他 Cloudzy），给网站服务端提供远程容器能力：
 * - POST /exec             在一次性加固容器里执行白名单命令（参数与网站侧
 *                          containerRunner.buildDockerRunArgs 对齐：只读根、
 *                          cap-drop ALL、seccomp、非 root、资源封顶、无网络、
 *                          每用户命名卷 one-ws-<用户编号>）
 * - POST /browser/screenshot  真浏览器截图（镜像内 Playwright + Chromium）
 * - POST /browser/snapshot    真渲染后返回页面 HTML（网站侧再提取快照）
 * - GET  /health           健康检查（Docker / 镜像是否就绪）
 * - GET  /                 无鉴权存活探针（只回一句固定文字，不泄任何信息）
 *
 * 鉴权：HMAC-SHA256 签名。请求头 X-One-Timestamp（unix 秒）+
 * X-One-Signature = HMAC(secret, `${timestamp}.${原始请求体}`) 的 hex。
 * 密钥只在环境变量 ONE_VPS_AGENT_SECRET 里（systemd EnvironmentFile），
 * 绝不进代码仓库、绝不写日志；密钥本身不经过网络传输。
 *
 * 零 npm 依赖（node:http / child_process / crypto / fs），宿主机装个
 * nodejs 就能跑。并发：exec ≤2、browser ≤1（VPS 只有 1GB 内存，防拖垮）。
 * 内存封顶按 1GB 小机钳制：exec ≤768MB、browser 768MB。
 *
 * 环境变量：
 * - ONE_VPS_AGENT_SECRET（必填；未设时鉴权接口一律 503 诚实报错）
 * - ONE_VPS_AGENT_PORT（默认 8791）
 * - ONE_VPS_AGENT_REPO（仓库在 VPS 上的路径，默认 /root/DI-，用于找 seccomp.json）
 * - ONE_VPS_AGENT_IMAGE（默认 one-agent-workspace:latest）
 * - ONE_VPS_AGENT_DOCKER_BIN（默认 docker）
 */

import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SECRET = String(process.env.ONE_VPS_AGENT_SECRET || '').trim();
const PORT = Number(process.env.ONE_VPS_AGENT_PORT || 8791) || 8791;
const REPO = String(process.env.ONE_VPS_AGENT_REPO || '/root/DI-').trim() || '/root/DI-';
const IMAGE = String(process.env.ONE_VPS_AGENT_IMAGE || 'one-agent-workspace:latest').trim() || 'one-agent-workspace:latest';
const DOCKER_BIN = String(process.env.ONE_VPS_AGENT_DOCKER_BIN || 'docker').trim() || 'docker';
const AGENT_VERSION = '1';

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const TRUNCATION_NOTE = '\n[ONE AI 提示：输出过长，已截断]';
const MAX_HTML_BYTES = 5_000_000;
const MAX_EXEC_CONCURRENT = 2;
const MAX_BROWSER_CONCURRENT = 1;
const EXEC_MEMORY_CAP_MB = 768; // VPS 只有 1GB，钳制防 OOM
const BROWSER_MEMORY_MB = 768;
const ALLOWED_EXEC_BINS = new Set(['node', 'npm', 'npx', 'git', 'python3']);
const SIGNATURE_SKEW_SECONDS = 300;

let runningExec = 0;
let runningBrowser = 0;

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

/** 与网站侧 workspaceService.sanitizeUserId 同一规则（卷名必须一致） */
function sanitizeUserId(userId) {
  const raw = String(userId ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  if (cleaned !== raw) {
    const suffix = createHash('sha256').update(raw).digest('hex').slice(0, 8);
    return `${cleaned}-${suffix}`.slice(0, 72);
  }
  return cleaned;
}

function userVolumeName(userId) {
  return `one-ws-${sanitizeUserId(userId)}`;
}

function seccompPath() {
  return path.join(REPO, 'deploy/agent-workspace/seccomp.json');
}

function clampInt(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function clampFloat(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* ---------------- 鉴权（HMAC 签名，密钥不经过网络） ---------------- */

function verifySignature(req, rawBody) {
  if (!SECRET) return { ok: false, status: 503, error: 'VPS 密钥未配置（ONE_VPS_AGENT_SECRET 为空），服务未启用。' };
  const ts = String(req.headers['x-one-timestamp'] || '');
  const sig = String(req.headers['x-one-signature'] || '');
  const tsNum = Number(ts);
  if (!ts || !Number.isFinite(tsNum) || !sig) {
    return { ok: false, status: 401, error: '缺少签名头，拒绝访问。' };
  }
  const skew = Math.abs(Math.floor(Date.now() / 1000) - tsNum);
  if (skew > SIGNATURE_SKEW_SECONDS) {
    return { ok: false, status: 401, error: '签名时间戳过期，拒绝访问。' };
  }
  const expected = createHmac('sha256', SECRET).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: '签名校验失败，拒绝访问。' };
  }
  return { ok: true };
}

/* ---------------- Docker 探测 ---------------- */

function detectDocker() {
  const ver = spawnSync(DOCKER_BIN, ['--version'], { encoding: 'utf8', timeout: 5_000 });
  if (ver.error || ver.status !== 0) return { docker: false, image: false, version: '' };
  const version = String(ver.stdout || '').trim().split('\n')[0];
  const img = spawnSync(DOCKER_BIN, ['image', 'inspect', IMAGE], { encoding: 'utf8', timeout: 10_000 });
  return { docker: true, image: !(img.error || img.status !== 0), version };
}

/* ---------------- 一次性容器执行（与网站侧 containerRunner 对齐） ---------------- */

function buildDockerRunArgs({ userId, argv, containerName, memoryMb, cpus, network }) {
  const args = [
    'run', '--rm',
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--user', '10001:10001',
    '--memory', `${memoryMb}m`,
    '--memory-swap', `${memoryMb}m`,
    '--cpus', String(cpus),
    '--pids-limit', '256',
    '--network', network,
    '-v', `${userVolumeName(userId)}:/workspace`,
    '-w', '/workspace',
    '-e', 'HOME=/workspace',
    '-e', 'LANG=C.UTF-8',
  ];
  const seccomp = seccompPath();
  if (fs.existsSync(seccomp)) args.push('--security-opt', `seccomp=${seccomp}`);
  if (containerName) args.push('--name', containerName);
  args.push(IMAGE, ...argv);
  return args;
}

function runDocker(dockerArgs, timeoutMs, containerName) {
  return new Promise((resolve) => {
    let stdoutBuf = Buffer.alloc(0);
    let stderrBuf = Buffer.alloc(0);
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const child = spawn(DOCKER_BIN, dockerArgs, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });

    const finish = (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let stdout = stdoutBuf.toString('utf8');
      let stderr = stderrBuf.toString('utf8');
      if (truncated) {
        if (stdoutBytes > MAX_OUTPUT_BYTES) stdout += TRUNCATION_NOTE;
        if (stderrBytes > MAX_OUTPUT_BYTES) stderr += TRUNCATION_NOTE;
      }
      resolve({ exitCode, signal, stdout, stderr, truncated, timedOut, stdoutBytes, stderrBytes });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      if (containerName) spawnSync(DOCKER_BIN, ['kill', containerName], { timeout: 5_000 });
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBuf.length < MAX_OUTPUT_BYTES) {
        const room = MAX_OUTPUT_BYTES - stdoutBuf.length;
        stdoutBuf = Buffer.concat([stdoutBuf, chunk.subarray(0, room)]);
      }
      if (stdoutBytes > MAX_OUTPUT_BYTES) truncated = true;
    });
    child.stderr?.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBuf.length < MAX_OUTPUT_BYTES) {
        const room = MAX_OUTPUT_BYTES - stderrBuf.length;
        stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, room)]);
      }
      if (stderrBytes > MAX_OUTPUT_BYTES) truncated = true;
    });
    child.on('error', (err) => {
      stderrBuf = Buffer.concat([stderrBuf, Buffer.from(`ONE AI 无法启动容器：${err.message}`, 'utf8')]);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

/* ---------------- 真浏览器一次性脚本（镜像内 Playwright） ---------------- */

const BROWSER_SCRIPT = `
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require('/usr/local/lib/node_modules/playwright')); }
const url = process.env.ONE_SHOT_URL;
const mode = process.env.ONE_SHOT_MODE || 'screenshot';
const outDir = process.env.ONE_SHOT_DIR || '/one-shot';
const timeoutMs = Number(process.env.ONE_SHOT_TIMEOUT_MS || 30000);
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
  const title = await page.title().catch(() => '');
  if (mode === 'screenshot') {
    await page.screenshot({ path: outDir + '/out.png' });
  } else {
    let html = await page.content();
    if (html.length > 5000000) html = html.slice(0, 5000000);
    fs.writeFileSync(outDir + '/out.html', html, 'utf8');
  }
  fs.writeFileSync(outDir + '/meta.json', JSON.stringify({ title, url: page.url() }), 'utf8');
} finally {
  await browser.close().catch(() => {});
}
`;

async function runBrowserShot(url, mode, timeoutMs) {
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-vps-shot-'));
  const containerName = `one-vps-shot-${randomUUID().slice(0, 8)}`;
  try {
    fs.writeFileSync(path.join(shotDir, 'shot.mjs'), BROWSER_SCRIPT, 'utf8');
    const dockerArgs = [
      'run', '--rm',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true',
      '--user', '10001:10001',
      '--memory', `${BROWSER_MEMORY_MB}m`,
      '--memory-swap', `${BROWSER_MEMORY_MB}m`,
      '--cpus', '1',
      '--pids-limit', '256',
      '--shm-size', '256m',
      '-v', `${shotDir}:/one-shot`,
      '-e', `ONE_SHOT_URL=${url}`,
      '-e', `ONE_SHOT_MODE=${mode}`,
      '-e', 'ONE_SHOT_DIR=/one-shot',
      '-e', `ONE_SHOT_TIMEOUT_MS=${timeoutMs}`,
      '-e', 'HOME=/tmp',
      '-e', 'LANG=C.UTF-8',
      '-e', 'PLAYWRIGHT_BROWSERS_PATH=/ms-playwright',
      '--name', containerName,
      IMAGE, 'node', '/one-shot/shot.mjs',
    ];
    const outcome = await runDocker(dockerArgs, timeoutMs + 20_000, containerName);
    if (outcome.exitCode !== 0) {
      const detail = (outcome.stderr || outcome.stdout || '').slice(0, 300);
      return { ok: false, error: `真浏览器执行失败（退出码 ${outcome.exitCode ?? '未知'}）${detail ? `：${detail}` : ''}` };
    }
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(shotDir, 'meta.json'), 'utf8')); } catch { /* meta 可缺 */ }
    if (mode === 'screenshot') {
      const pngPath = path.join(shotDir, 'out.png');
      if (!fs.existsSync(pngPath)) return { ok: false, error: '真浏览器没有产出截图文件。' };
      const buf = fs.readFileSync(pngPath);
      return { ok: true, imageBase64: buf.toString('base64'), title: meta.title || '', finalUrl: meta.url || url };
    }
    const htmlPath = path.join(shotDir, 'out.html');
    if (!fs.existsSync(htmlPath)) return { ok: false, error: '真浏览器没有产出页面内容。' };
    let html = fs.readFileSync(htmlPath, 'utf8');
    if (html.length > MAX_HTML_BYTES) html = html.slice(0, MAX_HTML_BYTES);
    return { ok: true, html, title: meta.title || '', finalUrl: meta.url || url };
  } finally {
    try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------------- HTTP 层 ---------------- */

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const urlPath = (req.url || '/').split('?')[0];
  const done = (status) => log(req.method, urlPath, status, `${Date.now() - startedAt}ms`);
  try {
    if (req.method === 'GET' && urlPath === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ONE VPS Agent 运行中');
      done(200);
      return;
    }

    const rawBody = req.method === 'POST' ? await readBody(req) : '';
    const auth = verifySignature(req, rawBody);
    if (!auth.ok) {
      sendJson(res, auth.status, { ok: false, error: auth.error });
      done(auth.status);
      return;
    }

    if (req.method === 'GET' && urlPath === '/health') {
      const d = detectDocker();
      sendJson(res, 200, { ok: true, agentVersion: AGENT_VERSION, docker: d.docker, image: d.image, dockerVersion: d.version });
      done(200);
      return;
    }

    if (req.method === 'POST' && urlPath === '/exec') {
      let body;
      try { body = JSON.parse(rawBody || '{}'); } catch { sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON。' }); done(400); return; }
      const userId = sanitizeUserId(body.userId);
      const argv = Array.isArray(body.argv) ? body.argv.map((a) => String(a)) : [];
      if (!userId) { sendJson(res, 400, { ok: false, error: '用户编号不合法，已拒绝。' }); done(400); return; }
      if (argv.length === 0 || !ALLOWED_EXEC_BINS.has(argv[0])) {
        sendJson(res, 400, { ok: false, error: '该命令不在允许清单内，已拒绝。' }); done(400); return;
      }
      const d = detectDocker();
      if (!d.docker || !d.image) {
        sendJson(res, 503, { ok: false, error: d.docker ? '工作空间镜像未构建，容器不可用。' : 'VPS 上 Docker 不可用。' });
        done(503);
        return;
      }
      if (runningExec >= MAX_EXEC_CONCURRENT) {
        sendJson(res, 429, { ok: false, error: 'VPS 容器正忙（并发已满），稍后再试。' }); done(429); return;
      }
      const timeoutMs = clampInt(body.timeoutMs, 60_000, 1_000, 300_000);
      const memoryMb = clampInt(body.memoryMb, 512, 256, EXEC_MEMORY_CAP_MB);
      const cpus = clampFloat(body.cpus, 1, 0.25, 1);
      const containerName = `one-vps-run-${randomUUID().slice(0, 8)}`;
      const dockerArgs = buildDockerRunArgs({ userId, argv, containerName, memoryMb, cpus, network: 'none' });
      runningExec += 1;
      try {
        const outcome = await runDocker(dockerArgs, timeoutMs, containerName);
        sendJson(res, 200, { ok: true, ...outcome });
        done(200);
      } finally {
        runningExec -= 1;
      }
      return;
    }

    if (req.method === 'POST' && (urlPath === '/browser/screenshot' || urlPath === '/browser/snapshot')) {
      let body;
      try { body = JSON.parse(rawBody || '{}'); } catch { sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON。' }); done(400); return; }
      const targetUrl = String(body.url || '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) {
        sendJson(res, 400, { ok: false, error: '网址不合法，只接受 http/https。' }); done(400); return;
      }
      const d = detectDocker();
      if (!d.docker || !d.image) {
        sendJson(res, 503, { ok: false, error: d.docker ? '工作空间镜像未构建，真浏览器不可用。' : 'VPS 上 Docker 不可用。' });
        done(503);
        return;
      }
      if (runningBrowser >= MAX_BROWSER_CONCURRENT) {
        sendJson(res, 429, { ok: false, error: '真浏览器正忙（并发已满），稍后再试。' }); done(429); return;
      }
      const timeoutMs = clampInt(body.timeoutMs, 30_000, 5_000, 120_000);
      const mode = urlPath === '/browser/screenshot' ? 'screenshot' : 'snapshot';
      runningBrowser += 1;
      try {
        const result = await runBrowserShot(targetUrl, mode, timeoutMs);
        sendJson(res, result.ok ? 200 : 502, result);
        done(result.ok ? 200 : 502);
      } finally {
        runningBrowser -= 1;
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: '接口不存在。' });
    done(404);
  } catch (err) {
    log('ERROR', req.method, urlPath, err instanceof Error ? err.message : String(err));
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'VPS Agent 内部错误，请稍后再试。' });
    done(500);
  }
});

server.listen(PORT, () => {
  log(`ONE VPS Agent 已启动，端口 ${PORT}，镜像 ${IMAGE}${SECRET ? '' : '（警告：ONE_VPS_AGENT_SECRET 未设置，鉴权接口将返回 503）'}`);
});
