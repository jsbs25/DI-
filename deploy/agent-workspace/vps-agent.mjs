#!/usr/bin/env node
/**
 * ONE VPS Agent v7 · 网站服务端 ↔ VPS 容器对接服务（真浏览器暖机版）
 *
 * 相对 v7.4 的改动（2026-12-01 极致优化，1 核 1GB 物理极限内压榨）：
 * - 暖机调用改**宿主回环直连 HTTP**：容器 9222 发布到宿主 127.0.0.1:19222，
 *   agent 用 fetch 直调，省掉每次 act 的 docker exec 起 Node 客户端
 *   （实测省 0.5–1.5 秒/次）；容器内服务加每槽随机令牌校验（X-Warm-Token），
 *   直连失败自动回退旧 exec 客户端路径，不假装成功。
 * - 探活节流：最近 120 秒内有成功操作/探活就不再 ping；ping 改在常驻
 *   保活页上 evaluate，不再每次新建页面开 about:blank。
 * - 暖机页复用：同一 page 反复用（动作后回 about:blank 释放页面内存），
 *   屏蔽模式用可变变量切换，不再每 act 新建+关闭页面。
 * - 主动重启改内存压力驱动：按量 150 次 / 峰值 ≥650MB / 存活 6 小时
 *   （且空闲）才重启；空闲回收放宽到 4 小时——不再每小时制造冷窗口。
 * - 内存真值改宿主侧直读 cgroup（system.slice/docker-<id>.scope），
 *   /health 冷读不再 spawn 三次 docker exec cat。
 * - /exec 改**常驻 exec 容器**（network none、256MB、单槽）docker exec
 *   执行，date 类命令从约 1.0 秒压到约 0.15 秒；超时用 timeout -s KILL
 *   在容器内硬杀，失败回退一次性容器路径。
 * - detectDocker 结果缓存 60 秒，不再每请求 spawn 两次。
 * - 新增 POST /warm：只预热不操作（网站侧 AI 中心会话开始时预调用，
 *   把冷启动藏进模型决策轮次里）。
 * - Chromium 参数补：关组件更新/域名可靠性/打印预览，磁盘缓存封顶 32MB；
 *   text 屏蔽模式同样拦广告域名。
 *
 * 相对 v6 的改动（Round 2C 真浏览器 P2，研究 §6 第 3/4/7/9 项）：
 * - 暖 Chromium 主动重启：按量（每 ONE_VPS_WARM_MAX_OPS 次操作，默认 100）
 *   或按时（每 ONE_VPS_WARM_MAX_AGE_MS，默认 60 分钟且空闲 ≥30 秒）主动
 *   重启清内存爬升；重启期 /health 如实报 state:'warming' + note「浏览器
 *   热身中」，不假装可用；重启失败回退既有一次性路径。
 * - CDP 探活：暖机复用前先调容器内 /ping（真开空页探活，3 秒超时），失败
 *   自动杀实例重起并回退一次性路径；探活结果带进 /health（browserAlive
 *   布尔 + lastPingAt）。
 * - 资源屏蔽分级：读文本任务屏蔽 image+font+media；截图/PDF/下载任务只
 *   屏蔽 media+广告域名小名单（不屏蔽 stylesheet）；结果带 blockMode 如实
 *   区分。三处脚本共用同一份屏蔽片段，防漂移。
 * - 内存埋点：周期读暖机容器 cgroup memory.current/memory.peak/
 *   memory.events 带进 /health（增量字段 memory）；读不到如实标
 *   available:false，不编数字。
 *
 * 相对 v5 的改动（2026-11-30 研究 §7 P1 四项，低成本代码侧）：
 * - Chromium 启动改用 chrome-headless-shell 变体（约省 150MB、冷启约减半），
 *   启动失败自动回退完整 Chromium；结果带 browserVariant 如实标明实际用的
 *   变体，不冒充。环境变量 ONE_BROWSER_VARIANT=full 可强制完整版（容器内读）。
 * - 启动参数补全集（--disable-setuid-sandbox / TranslateUI / breakpad /
 *   no-default-browser-check 等）；明确不开 --single-process（官方不健壮）、
 *   不开 --memory-pressure-off（小内存要保留压力回收）。
 * - 导航等待改 domcontentloaded 优先：去掉每次导航后无条件等 networkidle
 *   （最多白等 2.5 秒），截图模式只短等 load，动作靠 Playwright 自动等待。
 * - 所有 docker run 加 --init 回收僵尸进程；内存限额统一真值 768MB
 *   （compose 同步，见 docker-compose.agent.yml）。
 *
 * 相对 v4 的改动（2026-11-29 真浏览器审查后）：
 * - 真浏览器 /browser/act 改**常驻暖机**：每用户一个常驻容器 + 常驻 Chromium
 *   （单槽：换用户自动停旧容器保内存；空闲 10 分钟自动停）。
 *   冷启动（建容器+Chromium 启动）只付第一次，后续操作只剩开页+动作。
 *   暖机起不来时自动回退 v4 的一次性容器路径，不假装成功。
 * - 纯读文本的动作（无 screenshot/download）自动屏蔽图片/媒体/字体加载，
 *   更快、更省内存。
 * - 浏览器并发改短排队（等 20 秒）不再立刻 429。
 * - 超时错误带 errorKind:'timeout'，与断线/忙碌分开，网站侧据此如实话术。
 * - /health 带 warmBrowser 状态（暖机是否在跑、空闲多久）。
 *
 * 其余接口与 v4 一致：
 * - POST /exec             一次性加固容器执行白名单命令
 * - POST /browser/screenshot  真浏览器截图（一次性容器）
 * - POST /browser/snapshot    真渲染后返回页面 HTML（一次性容器）
 * - POST /browser/act         真浏览器自主操作（暖机优先，回退一次性）
 * - POST /netdiag             容器内网络诊断（固定脚本）
 * - GET  /health              健康检查（签名）
 * - GET  /                    无鉴权存活探针（只回一句固定文字）
 *
 * 鉴权：HMAC-SHA256 签名。请求头 X-One-Timestamp（unix 秒）+
 * X-One-Signature = HMAC(secret, `${timestamp}.${原始请求体}`) 的 hex。
 * 密钥只在环境变量 ONE_VPS_AGENT_SECRET 里（systemd EnvironmentFile），
 * 绝不进代码仓库、绝不写日志；密钥本身不经过网络传输。
 *
 * 零 npm 依赖（node:http / child_process / crypto / fs），宿主机装个
 * nodejs 就能跑。并发：exec ≤2、browser 串行（暖机单槽 + 排队）。
 * 内存封顶按 1GB 小机钳制：exec ≤768MB、browser 768MB。
 *
 * 环境变量：
 * - ONE_VPS_AGENT_SECRET（必填；未设时鉴权接口一律 503 诚实报错）
 * - ONE_VPS_AGENT_PORT（默认 8791）
 * - ONE_VPS_AGENT_REPO（仓库在 VPS 上的路径，默认 /root/DI-，用于找 seccomp.json）
 * - ONE_VPS_AGENT_IMAGE（默认 one-agent-workspace:latest）
 * - ONE_VPS_AGENT_DOCKER_BIN（默认 docker）
 * - ONE_VPS_WARM_IDLE_MS（暖机空闲自动停，默认 600000=10 分钟）
 * - ONE_VPS_WARM_MAX_OPS（暖机按量主动重启阈值，默认 100 次操作）
 * - ONE_VPS_WARM_MAX_AGE_MS（暖机按时主动重启阈值，默认 3600000=60 分钟，
 *   且需空闲 ≥30 秒才触发，不打断正在跑的任务）
 */

import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertPublicHttpUrl } from './ssrf-guard.mjs';

const SECRET = String(process.env.ONE_VPS_AGENT_SECRET || '').trim();
const PORT = Number(process.env.ONE_VPS_AGENT_PORT || 8791) || 8791;
const REPO = String(process.env.ONE_VPS_AGENT_REPO || '/root/DI-').trim() || '/root/DI-';
const IMAGE = String(process.env.ONE_VPS_AGENT_IMAGE || 'one-agent-workspace:latest').trim() || 'one-agent-workspace:latest';
const DOCKER_BIN = String(process.env.ONE_VPS_AGENT_DOCKER_BIN || 'docker').trim() || 'docker';
const WARM_IDLE_MS = Math.max(60_000, Number(process.env.ONE_VPS_WARM_IDLE_MS || 14_400_000) || 14_400_000);
/** 暖机主动重启（P2）：按量阈值（次操作）与按时阈值（毫秒），均可 env 调 */
const WARM_MAX_OPS = Math.max(1, Number(process.env.ONE_VPS_WARM_MAX_OPS || 150) || 150);
const WARM_MAX_AGE_MS = Math.max(60_000, Number(process.env.ONE_VPS_WARM_MAX_AGE_MS || 21_600_000) || 21_600_000);
/** 内存压力重启阈值（7.5）：暖机容器 cgroup 峰值达到此值且空闲时主动重启清爬升 */
const WARM_MEM_RESTART_BYTES = Math.max(256 * 1024 * 1024, Number(process.env.ONE_VPS_WARM_MEM_RESTART_BYTES || 650 * 1024 * 1024) || 650 * 1024 * 1024);
/** 按时重启还需空闲至少这么久才触发，避免打断刚跑完/正要跑的任务 */
const WARM_RESTART_IDLE_MS = 30_000;
/** 暖机直连端口（7.5）：容器 9222 发布到宿主回环此端口，agent fetch 直调 */
const WARM_HOST_PORT = Math.max(1024, Number(process.env.ONE_VPS_WARM_HOST_PORT || 19222) || 19222);
/** 探活节流（7.5）：最近成功操作/探活在此窗口内就不再 ping */
const WARM_PING_FRESH_MS = 120_000;
/** 常驻 exec 容器（7.5）：空闲回收与内存 */
const EXEC_IDLE_MS = Math.max(60_000, Number(process.env.ONE_VPS_EXEC_IDLE_MS || 1_800_000) || 1_800_000);
const EXEC_STANDING_MEMORY_MB = 512; // 上限非占用（sleep+命令实际约 15MB）；须 ≥ 请求默认 512 否则常驻永不启用
const AGENT_VERSION = '7.8'; // 7.8: popup/new-tab adoption (Bing result links target=_blank; screenshot stayed on old page so taps looked dead) + mobile UA for small viewport + post-click navigation settle; 7.7: universal-browser lightweight actions (clickAt/scroll/typeText/back/forward/reload + keepPage persistent page + mobile viewport + jpeg screenshot); // 7.6: SSRF public DNS/IP guard on all browser requests + cross-user warm/exec slot serialization; 7.5: 暖机回环直连HTTP+页复用+探活节流+内存压力重启+常驻exec容器+/warm预热+detectDocker缓存；7.4: 暖机预拉起 Chromium + 启动接管旧暖机容器 + 空闲回收放宽到 60 分钟 + 主动重启后立即重暖；7.3: exec 允许 uname/ls/cat；7.2: 停用坏掉的自定义 seccomp；7.1: /one-shot 目录 chown 10001 + exec 允许 date

/** 最近一次真浏览器操作结果（/health 带回，网站侧据此判断 Chromium 是否真能启动） */
let lastBrowserAct = null;
/** 最近一次真浏览器实际使用的 Chromium 变体：'headless-shell' | 'chromium'（如实报告，不冒充） */
let lastBrowserVariant = null;
function recordBrowserAct(ok, error, variant) {
  if (variant === 'headless-shell' || variant === 'chromium') lastBrowserVariant = variant;
  lastBrowserAct = {
    ok,
    at: new Date().toISOString(),
    ...(error ? { error: String(error).slice(0, 300) } : {}),
    ...(lastBrowserVariant ? { browserVariant: lastBrowserVariant } : {}),
  };
}

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const TRUNCATION_NOTE = '\n[ONE AI 提示：输出过长，已截断]';
const MAX_HTML_BYTES = 5_000_000;
const MAX_EXEC_CONCURRENT = 2;
const BROWSER_QUEUE_WAIT_MS = 20_000;
const EXEC_QUEUE_WAIT_MS = 20_000;
const EXEC_MEMORY_CAP_MB = 768; // VPS 只有 1GB，钳制防 OOM
const BROWSER_MEMORY_MB = 768; // 容器内存限额统一真值（compose 同步 768m，勿再写 1536m）

/** 变体偏好：宿主机环境变量 ONE_BROWSER_VARIANT=full 时强制完整 Chromium（默认优先 headless-shell） */
const BROWSER_VARIANT_PREF = process.env.ONE_BROWSER_VARIANT === 'full' ? 'full' : '';

/**
 * Chromium 启动参数全集（2026-11-30 研究 §1.2，1GB 小机只读文本/点选场景）。
 * 明确不开 --single-process（Chromium 官方：不安全不健壮，一崩全灭）；
 * 明确不开 --memory-pressure-off（小内存要保留内存压力回收）。
 * 三处浏览器脚本共用这一份，注入时经 JSON.stringify 序列化，防三处漂移。
 */
const CHROMIUM_LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-software-rasterizer',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-default-apps',
  '--disable-sync',
  '--disable-features=TranslateUI,MediaRouter,OptimizationHints,AutofillServerCommunication',
  '--disable-component-update',
  '--disable-domain-reliability',
  '--disable-print-preview',
  '--disk-cache-size=33554432',
  '--media-cache-size=8388608',
  '--disable-breakpad',
  '--metrics-recording-only',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--renderer-process-limit=2',
  '--disable-blink-features=AutomationControlled',
];

/**
 * 注入各浏览器脚本的共用片段：找 chrome-headless-shell 二进制。
 * Playwright 1.49 的 `playwright install chromium` 同时装完整版与 shell 版，
 * 镜像内路径 /ms-playwright/chromium_headless_shell-<rev>/chrome-linux/headless_shell。
 * 找不到返回 null，调用方走完整 Chromium（回退路径，如实标 browserVariant）。
 * 注意：此片段会被拼进模板字符串，内部禁止出现反引号与 ${}。
 */
const HEADLESS_SHELL_FINDER_SNIPPET = `
function findHeadlessShell() {
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/ms-playwright'].filter(Boolean);
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const name of names) {
      if (!name.startsWith('chromium_headless_shell') && !name.startsWith('chromium-headless-shell')) continue;
      const rels = ['chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell'];
      for (const rel of rels) {
        const p = path.join(root, name, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}
`;
/**
 * 资源屏蔽分级共用片段（P2，研究 §2.5/§6.7）：三处浏览器脚本共用同一份，
 * 防三处漂移。分级由任务类型决定：
 * - text（读文本/快照/纯提取）：屏蔽 image+font+media，提速省内存；
 * - visual（截图/PDF/下载）：只屏蔽 media+广告域名小名单，
 *   明确不屏蔽 stylesheet（屏蔽样式会丢伪元素内容与版式）。
 * 注意：此片段会被拼进模板字符串，内部禁止出现反引号与 ${}。
 */
const RESOURCE_BLOCK_SNIPPET = `
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
const TEXT_BLOCK_TYPES = new Set(['image', 'font', 'media']);
const VISUAL_BLOCK_TYPES = new Set(['media']);
const AD_BLOCK_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'amazon-adsystem.com',
  'adsrvr.org',
  'adnxs.com',
  'taboola.com',
  'outbrain.com',
];
function isAdDomain(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return AD_BLOCK_DOMAINS.some((d) => h === d || h.endsWith('.' + d));
  } catch { return false; }
}
function isPublicBrowserIp(address) {
  const ip = String(address || '').replace(/^\\[|\\]$/g, '').toLowerCase();
  const version = isIP(ip);
  if (version === 4) {
    const n = ip.split('.').reduce((v, part) => ((v << 8) | Number(part)) >>> 0, 0);
    const blocked = [
      [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
      [0xa9fe0000, 16], [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24],
      [0xc0586300, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24],
      [0xcb007100, 24], [0xe0000000, 4], [0xf0000000, 4],
    ];
    return !blocked.some(([net, bits]) => {
      const mask = (0xffffffff << (32 - bits)) >>> 0;
      return (n & mask) === (net & mask);
    });
  }
  if (version !== 6 || ip.startsWith('::ffff:') || !/^2[0-9a-f]{3}:/.test(ip)) return false;
  return !['2001:db8:', '2001:0db8:', '2001:0000:', '2001::', '2001:0002:', '2001:2:', '2001:0010:', '2001:10:', '2001:0020:', '2001:20:', '2002:', '3fff:'].some((p) => ip.startsWith(p));
}
async function isPublicBrowserRequest(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return false;
    const host = u.hostname.replace(/^\\[|\\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid') ||
        host.endsWith('.example')) return false;
    const records = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
    return Array.isArray(records) && records.length > 0 && records.every((r) => isPublicBrowserIp(r.address));
  } catch { return false; }
}
async function applyResourceBlocking(page, mode) {
  await page.route('**/*', async (route) => {
    const req = route.request();
    const requestUrl = req.url();
    if (!(await isPublicBrowserRequest(requestUrl))) return route.abort('blockedbyclient');
    const t = req.resourceType();
    if (mode === 'text') {
      if (TEXT_BLOCK_TYPES.has(t) || isAdDomain(requestUrl)) return route.abort();
    } else if (VISUAL_BLOCK_TYPES.has(t) || isAdDomain(requestUrl)) {
      return route.abort();
    }
    return route.continue();
  });
}
`;
const ALLOWED_EXEC_BINS = new Set(['node', 'npm', 'npx', 'git', 'python3', 'date', 'uname', 'ls', 'cat']); // 只读命令，与网站侧 AI 提示词对齐（date/uname/ls/cat）
const SIGNATURE_SKEW_SECONDS = 300;

let runningExec = 0;

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

let dockerDetectCache = { at: 0, value: null };
function detectDocker() {
  const now = Date.now();
  if (dockerDetectCache.value && now - dockerDetectCache.at < 60_000) return dockerDetectCache.value;
  const ver = spawnSync(DOCKER_BIN, ['--version'], { encoding: 'utf8', timeout: 5_000 });
  if (ver.error || ver.status !== 0) {
    dockerDetectCache = { at: now, value: { docker: false, image: false, version: '' } };
    return dockerDetectCache.value;
  }
  const version = String(ver.stdout || '').trim().split('\n')[0];
  const img = spawnSync(DOCKER_BIN, ['image', 'inspect', IMAGE], { encoding: 'utf8', timeout: 10_000 });
  dockerDetectCache = { at: now, value: { docker: true, image: !(img.error || img.status !== 0), version } };
  return dockerDetectCache.value;
}

/* ---------------- 一次性容器执行（与网站侧 containerRunner 对齐） ---------------- */

function buildDockerRunArgs({ userId, argv, containerName, memoryMb, cpus, network }) {
  const args = [
    'run', '--rm',
    '--init', // tini 作 PID 1 回收僵尸进程（研究 §3.2/§4.1）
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
  // 自定义 seccomp 白名单已停用（2026-11-30 实测：glibc TLS 分配被拦，exec/暖机容器全灭 exit 127）；先用 Docker 默认 profile，修好并测过再启用。
  // const seccomp = seccompPath();
  // if (fs.existsSync(seccomp)) args.push('--security-opt', `seccomp=${seccomp}`);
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
      if (containerName) {
        spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 5_000 });
      }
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

/** docker exec 专用：超时只杀 exec 客户端，绝不 rm 暖机容器 */
function runDockerExec(containerName, argv, timeoutMs) {
  return new Promise((resolve) => {
    let stdoutBuf = Buffer.alloc(0);
    let stderrBuf = Buffer.alloc(0);
    let timedOut = false;
    let settled = false;
    const child = spawn(DOCKER_BIN, ['exec', containerName, ...argv], { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const finish = (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode,
        signal,
        stdout: stdoutBuf.toString('utf8'),
        stderr: stderrBuf.toString('utf8'),
        timedOut,
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', (chunk) => { if (stdoutBuf.length < MAX_OUTPUT_BYTES) stdoutBuf = Buffer.concat([stdoutBuf, chunk]); });
    child.stderr?.on('data', (chunk) => { if (stderrBuf.length < MAX_OUTPUT_BYTES) stderrBuf = Buffer.concat([stderrBuf, chunk]); });
    child.on('error', (err) => {
      stderrBuf = Buffer.concat([stderrBuf, Buffer.from(`docker exec 失败：${err.message}`, 'utf8')]);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

/* ---------------- 浏览器串行槽（短排队，不再立刻 429） ---------------- */

let browserChain = Promise.resolve();

async function withBrowserSlot(fn) {
  let release;
  const gate = new Promise((r) => { release = r; });
  const prev = browserChain;
  browserChain = prev.then(() => gate);
  const gotSlot = await Promise.race([prev.then(() => true), sleep(BROWSER_QUEUE_WAIT_MS).then(() => false)]);
  if (!gotSlot) {
    release();
    return { busy: true };
  }
  try {
    return { value: await fn() };
  } finally {
    release();
  }
}

/* ---------------- 真浏览器一次性脚本（镜像内 Playwright，v4 原样保留作回退） ---------------- */

const BROWSER_SCRIPT = `
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require('/usr/local/lib/node_modules/playwright')); }
const url = process.env.ONE_SHOT_URL;
const mode = process.env.ONE_SHOT_MODE || 'screenshot';
const outDir = process.env.ONE_SHOT_DIR || '/one-shot';
const timeoutMs = Number(process.env.ONE_SHOT_TIMEOUT_MS || 25000);
const LAUNCH_ARGS = ${JSON.stringify(CHROMIUM_LAUNCH_ARGS)};
${HEADLESS_SHELL_FINDER_SNIPPET}
${RESOURCE_BLOCK_SNIPPET}
// 优先 chrome-headless-shell（约省 150MB、冷启约减半）；启动失败回退完整 Chromium，如实标变体。
// 注：镜像钉版 Playwright 1.49.1 默认 headless 即 shell（已实测），故首选成功标 headless-shell；
// 真回退完整版必须显式 channel:'chromium'，否则默认仍会去找 shell。
let browser;
let browserVariant = 'chromium';
if (process.env.ONE_BROWSER_VARIANT === 'full') {
  browser = await chromium.launch({ args: LAUNCH_ARGS, channel: 'chromium' });
  browserVariant = 'chromium';
} else {
  const shellPath = findHeadlessShell();
  try {
    browser = await chromium.launch({ args: LAUNCH_ARGS, ...(shellPath ? { executablePath: shellPath } : {}) });
    browserVariant = 'headless-shell';
  } catch (launchErr) {
    browser = await chromium.launch({ args: LAUNCH_ARGS, channel: 'chromium' });
    browserVariant = 'chromium';
  }
}
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // 屏蔽分级（P2）：截图走 visual（只屏蔽 media+广告域名），快照走 text（屏蔽 image+font+media）
  const blockMode = mode === 'screenshot' ? 'visual' : 'text';
  await applyResourceBlocking(page, blockMode);
  const navTimeout = Math.min(timeoutMs, 22000);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
  } catch (navErr) {
    const hasBody = await page.evaluate(() => Boolean(document.body && document.body.innerText.trim())).catch(() => false);
    if (!hasBody) throw navErr;
  }
  // domcontentloaded 优先：不再无条件等 networkidle（聊天型页面会白等满 2.5 秒）；
  // 截图模式短等 load 让画面成型，快照模式更短，超时即走不等
  await page.waitForLoadState('load', { timeout: mode === 'screenshot' ? 2000 : 1200 }).catch(() => {});
  const title = await page.title().catch(() => '');
  if (mode === 'screenshot') {
    await page.screenshot({ path: outDir + '/out.png', timeout: 12000 });
  } else {
    let html = await page.content();
    if (html.length > 5000000) html = html.slice(0, 5000000);
    fs.writeFileSync(outDir + '/out.html', html, 'utf8');
  }
  fs.writeFileSync(outDir + '/meta.json', JSON.stringify({ title, url: page.url(), browserVariant, blockMode }), 'utf8');
} finally {
  await browser.close().catch(() => {});
}
`;

async function runBrowserShot(url, mode, timeoutMs) {
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-vps-shot-'));
  fs.chownSync(shotDir, 10001, 10001); // 容器以 10001 运行，0700 root 目录会让容器读不到 /one-shot
  const containerName = `one-vps-shot-${randomUUID().slice(0, 8)}`;
  try {
    fs.writeFileSync(path.join(shotDir, 'shot.mjs'), BROWSER_SCRIPT, 'utf8');
    const dockerArgs = [
      'run', '--rm',
      '--init',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true',
      '--user', '10001:10001',
      '--memory', `${BROWSER_MEMORY_MB}m`,
      '--memory-swap', `${BROWSER_MEMORY_MB * 2}m`,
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
      '-e', `ONE_BROWSER_VARIANT=${BROWSER_VARIANT_PREF}`,
      '--name', containerName,
      IMAGE, 'node', '/one-shot/shot.mjs',
    ];
    const outcome = await runDocker(dockerArgs, timeoutMs + 20_000, containerName);
    if (outcome.exitCode !== 0) {
      const detail = (outcome.stderr || outcome.stdout || '').slice(0, 800);
      const error = outcome.timedOut
        ? `真浏览器执行超时（>${Math.round((timeoutMs + 20_000) / 1000)} 秒，冷启动或页面太慢）`
        : `真浏览器执行失败（退出码 ${outcome.exitCode ?? '未知'}）${detail ? `：${detail}` : ''}`;
      recordBrowserAct(false, error);
      return { ok: false, ...(outcome.timedOut ? { errorKind: 'timeout' } : {}), error };
    }
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(shotDir, 'meta.json'), 'utf8')); } catch { /* meta 可缺 */ }
    const browserVariant = meta.browserVariant === 'headless-shell' || meta.browserVariant === 'chromium' ? meta.browserVariant : undefined;
    const blockMode = meta.blockMode === 'text' || meta.blockMode === 'visual' ? meta.blockMode : undefined;
    if (mode === 'screenshot') {
      const pngPath = path.join(shotDir, 'out.png');
      if (!fs.existsSync(pngPath)) { recordBrowserAct(false, '真浏览器没有产出截图文件。'); return { ok: false, error: '真浏览器没有产出截图文件。' }; }
      const buf = fs.readFileSync(pngPath);
      recordBrowserAct(true, undefined, browserVariant);
      return { ok: true, imageBase64: buf.toString('base64'), title: meta.title || '', finalUrl: meta.url || url, ...(browserVariant ? { browserVariant } : {}), ...(blockMode ? { blockMode } : {}) };
    }
    const htmlPath = path.join(shotDir, 'out.html');
    if (!fs.existsSync(htmlPath)) { recordBrowserAct(false, '真浏览器没有产出页面内容。'); return { ok: false, error: '真浏览器没有产出页面内容。' }; }
    let html = fs.readFileSync(htmlPath, 'utf8');
    if (html.length > MAX_HTML_BYTES) html = html.slice(0, MAX_HTML_BYTES);
    recordBrowserAct(true, undefined, browserVariant);
    return { ok: true, html, title: meta.title || '', finalUrl: meta.url || url, ...(browserVariant ? { browserVariant } : {}), ...(blockMode ? { blockMode } : {}) };
  } finally {
    try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------------- 网络诊断（固定脚本，桥接网络容器内执行） ---------------- */

const NETDIAG_SCRIPT = `
import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
const host = process.env.ONE_DIAG_HOST || '';
const targetUrl = process.env.ONE_DIAG_URL || '';
const out = { host, url: targetUrl || null };
try { out.dnsServers = fs.readFileSync('/etc/resolv.conf', 'utf8').split('\\n').filter((l) => l.startsWith('nameserver')).map((l) => l.split(/\\s+/)[1]).filter(Boolean); } catch { out.dnsServers = []; }
const t0 = Date.now();
try { out.lookup = await dns.promises.lookup(host, { all: true }); out.lookupMs = Date.now() - t0; }
catch (e) { out.lookupError = String(e && e.message || e); }
try { out.resolve4 = await dns.promises.resolve4(host); } catch (e) { out.resolve4Error = String(e && e.code || e && e.message || e); }
try { out.resolve6 = await dns.promises.resolve6(host); } catch (e) { out.resolve6Error = String(e && e.code || e && e.message || e); }
const ip = (out.lookup && out.lookup[0] && out.lookup[0].address) || (out.resolve4 && out.resolve4[0]) || host;
await new Promise((resolve) => {
  const t = Date.now();
  const s = net.connect({ host: ip, port: 443, timeout: 8000 });
  s.on('connect', () => { out.tcp443Ms = Date.now() - t; s.destroy(); resolve(); });
  s.on('timeout', () => { out.tcp443Error = 'timeout'; s.destroy(); resolve(); });
  s.on('error', (e) => { out.tcp443Error = String(e && e.code || e && e.message || e); resolve(); });
});
await new Promise((resolve) => {
  const t = Date.now();
  const s = tls.connect({ host: ip, port: 443, servername: host, timeout: 10000 }, () => {
    const cert = s.getPeerCertificate();
    out.tls = {
      ms: Date.now() - t,
      protocol: s.getProtocol(),
      authorized: s.authorized,
      authorizationError: s.authorizationError ? String(s.authorizationError) : null,
      subject: cert && cert.subject ? cert.subject.CN || null : null,
      issuer: cert && cert.issuer ? cert.issuer.O || cert.issuer.CN || null : null,
      validFrom: cert ? cert.valid_from || null : null,
      validTo: cert ? cert.valid_to || null : null,
    };
    s.destroy(); resolve();
  });
  s.on('timeout', () => { out.tlsError = 'timeout'; s.destroy(); resolve(); });
  s.on('error', (e) => { out.tlsError = String(e && e.code || e && e.message || e); resolve(); });
});
if (targetUrl) {
  const t = Date.now();
  try {
    const r = await fetch(targetUrl, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const buf = await r.arrayBuffer().catch(() => null);
    out.http = { status: r.status, ms: Date.now() - t, finalUrl: r.url, bytes: buf ? buf.byteLength : 0 };
  } catch (e) { out.httpError = String(e && e.cause && e.cause.code || e && e.message || e); }
}
for (const u of ['https://api.ipify.org', 'https://icanhazip.com']) {
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
    const text = (await r.text()).trim();
    if (r.ok && text) { out.egressIp = text.slice(0, 64); out.egressVia = u; break; }
  } catch { /* 换下一个 */ }
}
if (!out.egressIp) out.egressError = '出口 IP 查询失败（两个查询服务都不可达）';
fs.writeFileSync('/one-shot/diag.json', JSON.stringify(out), 'utf8');
console.log(JSON.stringify(out));
`;

async function runNetDiag(host, url, timeoutMs) {
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-vps-diag-'));
  fs.chownSync(shotDir, 10001, 10001); // 同上：容器 10001 需读写 /one-shot
  const containerName = `one-vps-diag-${randomUUID().slice(0, 8)}`;
  try {
    fs.writeFileSync(path.join(shotDir, 'diag.mjs'), NETDIAG_SCRIPT, 'utf8');
    const dockerArgs = [
      'run', '--rm',
      '--init',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true',
      '--user', '10001:10001',
      '--memory', '256m',
      '--memory-swap', '256m',
      '--cpus', '0.5',
      '--pids-limit', '128',
      '--network', 'bridge',
      '-v', `${shotDir}:/one-shot`,
      '-e', `ONE_DIAG_HOST=${host}`,
      '-e', `ONE_DIAG_URL=${url || ''}`,
      '-e', 'HOME=/tmp',
      '-e', 'LANG=C.UTF-8',
      '--name', containerName,
      IMAGE, 'node', '/one-shot/diag.mjs',
    ];
    const outcome = await runDocker(dockerArgs, timeoutMs + 15_000, containerName);
    const diagPath = path.join(shotDir, 'diag.json');
    if (fs.existsSync(diagPath)) {
      try { return { ok: true, diag: JSON.parse(fs.readFileSync(diagPath, 'utf8')) }; } catch { /* 落到下面 */ }
    }
    const detail = (outcome.stderr || outcome.stdout || '').slice(0, 300);
    return {
      ok: false,
      ...(outcome.timedOut ? { errorKind: 'timeout' } : {}),
      error: outcome.timedOut
        ? `网络诊断超时（>${Math.round((timeoutMs + 15_000) / 1000)} 秒）`
        : `网络诊断执行失败（退出码 ${outcome.exitCode ?? '未知'}）${detail ? `：${detail}` : ''}`,
    };
  } finally {
    try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------------- 真浏览器自主操作（v4 一次性路径，保留作回退） ---------------- */

const ACT_SCRIPT = `
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require('/usr/local/lib/node_modules/playwright')); }
const spec = JSON.parse(fs.readFileSync('/one-shot/actions.json', 'utf8'));
const timeoutMs = Number(process.env.ONE_ACT_TIMEOUT_MS || 35000);
const profileDir = '/workspace/.browser-profile';
fs.mkdirSync(profileDir, { recursive: true });
fs.mkdirSync('/workspace/downloads', { recursive: true });
for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'Lock']) {
  try { fs.rmSync(path.join(profileDir, lockName), { force: true }); } catch {}
}
const LAUNCH_ARGS = ${JSON.stringify(CHROMIUM_LAUNCH_ARGS)};
${HEADLESS_SHELL_FINDER_SNIPPET}
${RESOURCE_BLOCK_SNIPPET}
// 优先 chrome-headless-shell（实测持久上下文可用）；启动失败回退完整 Chromium，如实标变体。
// 注：镜像钉版 Playwright 1.49.1 默认 headless 即 shell（已实测）；真回退完整版必须显式 channel:'chromium'。
let ctx;
let browserVariant = 'chromium';
if (process.env.ONE_BROWSER_VARIANT === 'full') {
  ctx = await chromium.launchPersistentContext(profileDir, {
    args: LAUNCH_ARGS,
    channel: 'chromium',
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  });
  browserVariant = 'chromium';
} else {
  const shellPath = findHeadlessShell();
  try {
    ctx = await chromium.launchPersistentContext(profileDir, {
      args: LAUNCH_ARGS,
      ...(shellPath ? { executablePath: shellPath } : {}),
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    });
    browserVariant = 'headless-shell';
  } catch (launchErr) {
    ctx = await chromium.launchPersistentContext(profileDir, {
      args: LAUNCH_ARGS,
      channel: 'chromium',
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    });
    browserVariant = 'chromium';
  }
}
const results = [];
try {
  const page = ctx.pages()[0] || await ctx.newPage();
  const actionTimeout = Math.min(timeoutMs, 15000);
  const navTimeout = Math.min(timeoutMs, 22000);
  page.setDefaultTimeout(actionTimeout);
  // 屏蔽分级（P2）：含截图/下载走 visual（只屏蔽 media+广告域名），纯读文本走 text（屏蔽 image+font+media）
  const blockMode = spec.actions.some((a) => a.type === 'screenshot' || a.type === 'download') ? 'visual' : 'text';
  await applyResourceBlocking(page, blockMode);
  try {
    await page.goto(spec.url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
  } catch (navErr) {
    const hasBody = await page.evaluate(() => Boolean(document.body && document.body.innerText.trim())).catch(() => false);
    if (!hasBody) throw navErr;
  }
  // domcontentloaded 已到；不再无条件等 networkidle，后续动作靠 Playwright 自动等待元素就绪
  for (const a of spec.actions) {
    const t0 = Date.now();
    try {
      if (a.type === 'clickAt') { await page.mouse.click(Number(a.x), Number(a.y)); await page.waitForTimeout(600); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'scroll') { await page.mouse.wheel(0, Number(a.dy) || 600); await page.waitForTimeout(400); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'typeText') { await page.keyboard.type(String(a.text || '')); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'back') { await page.goBack({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'forward') { await page.goForward({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'reload') { await page.reload({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'click') { await page.click(a.selector, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'fill') { await page.fill(a.selector, a.value, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'type') { await page.type(a.selector, a.text, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'press') { await page.keyboard.press(a.key); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'waitFor') { await page.waitForSelector(a.selector, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'waitMs') { await page.waitForTimeout(Math.min(Number(a.ms) || 1000, 10000)); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'extractText') {
        const text = a.selector
          ? await page.textContent(a.selector, { timeout: actionTimeout })
          : await page.evaluate(() => (document.body ? document.body.innerText : ''));
        results.push({ type: a.type, ok: true, ms: Date.now() - t0, text: String(text || '').trim().slice(0, 8000) });
      }
      else if (a.type === 'screenshot') {
        await page.screenshot({ path: '/one-shot/act.png', timeout: 12000 });
        results.push({ type: a.type, ok: true, ms: Date.now() - t0, screenshot: true });
      }
      else if (a.type === 'download') {
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: actionTimeout }), page.click(a.selector, { timeout: actionTimeout })]);
        const name = path.basename(dl.suggestedFilename() || 'download.bin').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'download.bin';
        const dest = '/workspace/downloads/' + name;
        await dl.saveAs(dest);
        const size = fs.statSync(dest).size;
        results.push({ type: a.type, ok: true, ms: Date.now() - t0, file: 'downloads/' + name, size });
      }
      else { results.push({ type: a.type, ok: false, error: '未知动作类型' }); }
    } catch (e) {
      results.push({ type: a.type, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 300) });
    }
  }
  fs.writeFileSync('/one-shot/result.json', JSON.stringify({ title: await page.title().catch(() => ''), finalUrl: page.url(), results, browserVariant, blockMode }), 'utf8');
} finally {
  await ctx.close().catch(() => {});
}
`;

const ACT_TYPES = new Set(['click', 'fill', 'type', 'press', 'waitFor', 'waitMs', 'extractText', 'screenshot', 'download', 'clickAt', 'scroll', 'typeText', 'back', 'forward', 'reload']);

function validateActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > 20) return '动作清单不合法（1–20 个动作）。';
  for (const a of actions) {
    if (!a || typeof a !== 'object' || !ACT_TYPES.has(String(a.type || ''))) return `动作类型不合法：${String(a && a.type || '')}`;
    for (const k of ['selector', 'value', 'text', 'key']) {
      if (a[k] !== undefined && (typeof a[k] !== 'string' || a[k].length > 2000)) return `动作字段 ${k} 不合法。`;
    }
    if (['click', 'fill', 'type', 'waitFor', 'download'].includes(a.type) && !String(a.selector || '').trim()) return `${a.type} 动作缺少 selector。`;
    if (a.type === 'press' && !String(a.key || '').trim()) return 'press 动作缺少 key。';
    if (a.type === 'clickAt' && (!Number.isFinite(a.x) || !Number.isFinite(a.y) || a.x < 0 || a.y < 0 || a.x > 4000 || a.y > 4000)) return 'clickAt 坐标不合法。';
    if (a.type === 'scroll' && a.dy !== undefined && (!Number.isFinite(a.dy) || Math.abs(a.dy) > 20000)) return 'scroll 距离不合法。';
    if (a.type === 'typeText' && (typeof a.text !== 'string' || a.text.length > 2000)) return 'typeText 文本不合法。';
  }
  return null;
}

async function runBrowserActOneShot(userId, url, actions, timeoutMs) {
  const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-vps-act-'));
  fs.chownSync(shotDir, 10001, 10001); // 同上：容器 10001 需读写 /one-shot
  const containerName = `one-vps-act-${randomUUID().slice(0, 8)}`;
  try {
    fs.writeFileSync(path.join(shotDir, 'act.mjs'), ACT_SCRIPT, 'utf8');
    fs.writeFileSync(path.join(shotDir, 'actions.json'), JSON.stringify({ url, actions }), 'utf8');
    const dockerArgs = [
      'run', '--rm',
      '--init',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges:true',
      '--user', '10001:10001',
      '--memory', `${BROWSER_MEMORY_MB}m`,
      '--memory-swap', `${BROWSER_MEMORY_MB * 2}m`,
      '--cpus', '1',
      '--pids-limit', '256',
      '--shm-size', '256m',
      '--network', 'bridge',
      '-v', `${shotDir}:/one-shot`,
      '-v', `${userVolumeName(userId)}:/workspace`,
      '-w', '/workspace',
      '-e', `ONE_ACT_TIMEOUT_MS=${timeoutMs}`,
      '-e', 'HOME=/workspace',
      '-e', 'LANG=C.UTF-8',
      '-e', 'PLAYWRIGHT_BROWSERS_PATH=/ms-playwright',
      '-e', `ONE_BROWSER_VARIANT=${BROWSER_VARIANT_PREF}`,
      '--name', containerName,
      IMAGE, 'node', '/one-shot/act.mjs',
    ];
    const outcome = await runDocker(dockerArgs, timeoutMs + 10_000, containerName);
    const resultPath = path.join(shotDir, 'result.json');
    if (!fs.existsSync(resultPath)) {
      const detail = (outcome.stderr || outcome.stdout || '').slice(0, 800);
      const error = outcome.timedOut
        ? `真浏览器操作超时（>${Math.round((timeoutMs + 10_000) / 1000)} 秒，冷启动或页面太慢）`
        : `真浏览器操作失败（退出码 ${outcome.exitCode ?? '未知'}）${detail ? `：${detail}` : ''}`;
      recordBrowserAct(false, error);
      return { ok: false, ...(outcome.timedOut ? { errorKind: 'timeout' } : {}), error };
    }
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(resultPath, 'utf8')); } catch { recordBrowserAct(false, '真浏览器操作结果解析失败。'); return { ok: false, error: '真浏览器操作结果解析失败。' }; }
    const browserVariant = parsed.browserVariant === 'headless-shell' || parsed.browserVariant === 'chromium' ? parsed.browserVariant : undefined;
    const blockMode = parsed.blockMode === 'text' || parsed.blockMode === 'visual' ? parsed.blockMode : undefined;
    recordBrowserAct(true, undefined, browserVariant);
    const out = { ok: true, title: parsed.title || '', finalUrl: parsed.finalUrl || url, results: Array.isArray(parsed.results) ? parsed.results : [], ...(browserVariant ? { browserVariant } : {}), ...(blockMode ? { blockMode } : {}) };
    const pngPath = path.join(shotDir, 'act.png');
    if (fs.existsSync(pngPath)) {
      const buf = fs.readFileSync(pngPath);
      if (buf.length <= 4 * 1024 * 1024) out.imageBase64 = buf.toString('base64');
      else out.screenshotNote = '截图过大，未回传。';
    }
    return out;
  } finally {
    try { fs.rmSync(shotDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------------- 暖机真浏览器（v5 新增：常驻容器 + 常驻 Chromium） ---------------- */

const WARM_SERVER_SCRIPT = `
import http from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require('/usr/local/lib/node_modules/playwright')); }
const PROFILE_DIR = '/workspace/.browser-profile';
const LAUNCH_ARGS = ${JSON.stringify(CHROMIUM_LAUNCH_ARGS)};
${HEADLESS_SHELL_FINDER_SNIPPET}
${RESOURCE_BLOCK_SNIPPET}
let ctx = null;
let browserVariant = null;
let chain = Promise.resolve();
let lastActAt = null;
// 7.5：每槽令牌（agent 建容器时经 env 注入）；直连调用必须带 X-Warm-Token
const WARM_TOKEN = String(process.env.ONE_WARM_TOKEN || '');
// 7.5：常驻复用页 + 可变屏蔽模式（route 只注册一次，模式切换只改变量）
let warmPage = null;
let currentBlockMode = 'text';
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function attachWarmRoute(page) {
  if (page.__oneRouteAttached) return;
  page.__oneRouteAttached = true;
  await page.route('**/*', (route) => {
    const req = route.request();
    const t = req.resourceType();
    if (currentBlockMode === 'text') {
      if (TEXT_BLOCK_TYPES.has(t) || isAdDomain(req.url())) return route.abort();
    } else if (VISUAL_BLOCK_TYPES.has(t) || isAdDomain(req.url())) {
      return route.abort();
    }
    return route.continue();
  }).catch(() => {});
  page.on('close', () => { if (warmPage === page) warmPage = null; });
}
async function getWarmPage() {
  const context = await ensureContext();
  if (warmPage && !warmPage.isClosed()) return warmPage;
  const existing = context.pages().filter((pg) => !pg.isClosed());
  warmPage = existing.length ? existing[existing.length - 1] : await Promise.race([
    context.newPage(),
    sleepMs(10000).then(() => { throw new Error('newPage timeout'); }),
  ]);
  await attachWarmRoute(warmPage);
  return warmPage;
}
// 7.8: result links often open a new tab (Bing target=_blank). Without adopting
// the new page the screenshot stays on the old page and taps look dead.
async function adoptPopupPage() {
  if (!ctx) return warmPage;
  const pages = ctx.pages().filter((pg) => !pg.isClosed());
  if (!pages.length) return warmPage;
  const newest = pages[pages.length - 1];
  if (newest === warmPage && pages.length === 1) return warmPage;
  for (const pg of pages) {
    if (pg !== newest) await pg.close().catch(() => {});
  }
  warmPage = newest;
  await attachWarmRoute(warmPage);
  await warmPage.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
  return warmPage;
}
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function applyViewportAndUa(page, spec) {
  const w = spec.viewport && Number.isFinite(spec.viewport.width) ? Math.min(1600, Math.max(320, Math.floor(spec.viewport.width))) : 1280;
  const h = spec.viewport && Number.isFinite(spec.viewport.height) ? Math.min(1600, Math.max(480, Math.floor(spec.viewport.height))) : 900;
  await page.setViewportSize({ width: w, height: h }).catch(() => {});
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setUserAgentOverride', { userAgent: w <= 480 ? MOBILE_UA : DESKTOP_UA });
    await cdp.detach().catch(() => {});
  } catch {}
}
async function resetWarmPage() {
  if (!warmPage || warmPage.isClosed()) { warmPage = null; return; }
  try { await warmPage.goto('about:blank', { timeout: 3000 }); }
  catch { try { await warmPage.close(); } catch {} warmPage = null; }
}

async function ensureContext() {
  if (ctx) return ctx;
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  fs.mkdirSync('/workspace/downloads', { recursive: true });
  for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'Lock']) {
    try { fs.rmSync(path.join(PROFILE_DIR, lockName), { force: true }); } catch {}
  }
  // 优先 chrome-headless-shell（约省 150MB、冷启约减半，实测持久上下文可用）；
  // 启动失败回退完整 Chromium；browserVariant 如实标明实际变体，不冒充。
  // 注：镜像钉版 Playwright 1.49.1 默认 headless 即 shell（已实测）；真回退完整版必须显式 channel:'chromium'。
  if (process.env.ONE_BROWSER_VARIANT === 'full') {
    ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
      args: LAUNCH_ARGS,
      channel: 'chromium',
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    });
    browserVariant = 'chromium';
  } else {
    const shellPath = findHeadlessShell();
    try {
      ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
        args: LAUNCH_ARGS,
        ...(shellPath ? { executablePath: shellPath } : {}),
        viewport: { width: 1280, height: 900 },
        acceptDownloads: true,
      });
      browserVariant = 'headless-shell';
    } catch (launchErr) {
      ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
        args: LAUNCH_ARGS,
        channel: 'chromium',
        viewport: { width: 1280, height: 900 },
        acceptDownloads: true,
      });
      browserVariant = 'chromium';
    }
  }
  ctx.on('close', () => { ctx = null; browserVariant = null; });
  return ctx;
}

async function runAct(spec) {
  const timeoutMs = Number(spec.timeoutMs || 60000);
  let page = await getWarmPage();
  page = await adoptPopupPage() || page;
  const results = [];
  let imageBase64;
  let gotoMs = 0;
  try {
    const actionTimeout = Math.min(timeoutMs, 15000);
    const navTimeout = Math.min(timeoutMs, 25000);
    page.setDefaultTimeout(actionTimeout);
    // 屏蔽分级（P2）：含截图/下载走 visual（只屏蔽 media+广告域名，不屏蔽 stylesheet），
    // 纯读文本走 text（屏蔽 image+font+media）：更快、更省内存。
    // 7.5：复用页的 route 只注册一次，模式靠 currentBlockMode 变量切换。
    const blockMode = spec.actions.some((a) => a.type === 'screenshot' || a.type === 'download') ? 'visual' : 'text';
    currentBlockMode = blockMode;
    await applyViewportAndUa(page, spec);
    const gotoT0 = Date.now();
    const keepPage = spec.keepPage === true;
    const currentUrl = page.url();
    const skipGoto = keepPage && spec.noGoto === true && currentUrl && currentUrl !== 'about:blank';
    if (!skipGoto) {
      try {
        await page.goto(spec.url, { waitUntil: 'domcontentloaded', timeout: navTimeout });
      } catch (navErr) {
        const hasBody = await page.evaluate(() => Boolean(document.body && document.body.innerText.trim())).catch(() => false);
        if (!hasBody) throw navErr;
      }
    }
    gotoMs = Date.now() - gotoT0;
    // domcontentloaded 已到；不再无条件等 networkidle，后续动作靠 Playwright 自动等待元素就绪
    for (const a of spec.actions) {
      const t0 = Date.now();
      try {
        if (a.type === 'clickAt') { await page.mouse.click(Number(a.x), Number(a.y)); await page.waitForTimeout(700); page = await adoptPopupPage() || page; await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {}); await page.waitForTimeout(1600); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'scroll') { await page.mouse.wheel(0, Number(a.dy) || 600); await page.waitForTimeout(400); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'typeText') { await page.keyboard.type(String(a.text || '')); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'back') { await page.goBack({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'forward') { await page.goForward({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
      else if (a.type === 'reload') { await page.reload({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'click') { await page.click(a.selector, { timeout: actionTimeout }); await page.waitForTimeout(500); page = await adoptPopupPage() || page; results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'fill') { await page.fill(a.selector, a.value, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'type') { await page.type(a.selector, a.text, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'press') { await page.keyboard.press(a.key); if (a.key === 'Enter') { await page.waitForTimeout(700); page = await adoptPopupPage() || page; await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {}); } results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'waitFor') { await page.waitForSelector(a.selector, { timeout: actionTimeout }); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'waitMs') { await page.waitForTimeout(Math.min(Number(a.ms) || 1000, 10000)); results.push({ type: a.type, ok: true, ms: Date.now() - t0 }); }
        else if (a.type === 'extractText') {
          const text = a.selector
            ? await page.textContent(a.selector, { timeout: actionTimeout })
            : await page.evaluate(() => (document.body ? document.body.innerText : ''));
          results.push({ type: a.type, ok: true, ms: Date.now() - t0, text: String(text || '').trim().slice(0, 8000) });
        }
        else if (a.type === 'screenshot') {
          const buf = spec.screenshotType === 'jpeg'
            ? await page.screenshot({ timeout: 12000, type: 'jpeg', quality: 72 })
            : await page.screenshot({ timeout: 12000 });
          if (buf.length <= 4 * 1024 * 1024) imageBase64 = buf.toString('base64');
          results.push({ type: a.type, ok: true, ms: Date.now() - t0, screenshot: true, ...(imageBase64 ? {} : { screenshotNote: '截图过大，未回传。' }) });
        }
        else if (a.type === 'download') {
          const [dl] = await Promise.all([page.waitForEvent('download', { timeout: actionTimeout }), page.click(a.selector, { timeout: actionTimeout })]);
          const name = path.basename(dl.suggestedFilename() || 'download.bin').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'download.bin';
          const dest = '/workspace/downloads/' + name;
          await dl.saveAs(dest);
          const size = fs.statSync(dest).size;
          results.push({ type: a.type, ok: true, ms: Date.now() - t0, file: 'downloads/' + name, size });
        }
        else { results.push({ type: a.type, ok: false, error: '未知动作类型' }); }
      } catch (e) {
        results.push({ type: a.type, ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 300) });
      }
    }
    lastActAt = new Date().toISOString();
    return { title: await page.title().catch(() => ''), finalUrl: page.url(), results, blockMode, gotoMs, ...(browserVariant ? { browserVariant } : {}), ...(imageBase64 ? { imageBase64 } : {}) };
  } finally {
    // 7.5：页复用——回 about:blank 释放页面内存，页对象保留给下一次 act
    // 7.7：keepPage（通用浏览器会话）保留当前页，下一次 act 可 noGoto 继续操作同一页
    if (spec.keepPage !== true) await resetWarmPage();
  }
}

const server = http.createServer((req, res) => {
  const send = (status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  };
  // 7.5：令牌校验（agent 直连与容器内回退客户端都带 X-Warm-Token；未设令牌时不拦，兼容旧容器）
  if (WARM_TOKEN && String(req.headers['x-warm-token'] || '') !== WARM_TOKEN) {
    send(401, { ok: false, error: 'warm token mismatch' });
    return;
  }
  if (req.method === 'GET' && req.url === '/health') {
    send(200, { ok: true, scriptVer: '7.7.0', browserLaunched: Boolean(ctx), browserAlive: Boolean(ctx), browserVariant, lastActAt });
    return;
  }
  if (req.method === 'GET' && req.url === '/ping') {
    // CDP 探活（P2，7.5 改轻量）：在常驻复用页上 evaluate 确认渲染进程活着；
    // 页不在时才新建（顺带把 Chromium 拉起来，兼作预热）。
    // 看门狗：evaluate 2 秒不回就关页重建，绝不让探活把串行队列堵死。
    const run = chain.then(async () => {
      const page = await getWarmPage();
      try {
        await Promise.race([
          page.evaluate(() => 1),
          sleepMs(2000).then(() => { throw new Error('evaluate timeout'); }),
        ]);
      } catch (e) {
        try { await page.close(); } catch {}
        if (warmPage === page) warmPage = null;
        throw e;
      }
    });
    chain = run.catch(() => {});
    Promise.race([
      run,
      new Promise((_, rej) => setTimeout(() => rej(new Error('ping timeout')), 2500)),
    ]).then(
      () => send(200, { ok: true, browserAlive: true, browserVariant }),
      (e) => send(500, { ok: false, browserAlive: false, error: String(e && e.message || e).slice(0, 300) }),
    );
    return;
  }
  if (req.method === 'POST' && req.url === '/shutdown') {
    send(200, { ok: true });
    setTimeout(async () => {
      try { if (ctx) await ctx.close(); } catch {}
      process.exit(0);
    }, 100);
    return;
  }
  if (req.method === 'POST' && req.url === '/act') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 1024 * 1024) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      let spec;
      try { spec = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { send(400, { ok: false, error: 'bad json' }); return; }
      const run = chain.then(() => runAct(spec));
      chain = run.catch(() => {});
      // 看门狗：act 超过预算+8 秒未 settle 就关页打断，队列不被单次挂死堵住
      const watchdogMs = (Number(spec.timeoutMs) || 60000) + 8000;
      Promise.race([
        run,
        sleepMs(watchdogMs).then(() => { throw new Error('act watchdog timeout'); }),
      ]).then((out) => send(200, { ok: true, ...out })).catch(async (e) => {
        if (String(e && e.message || e).includes('watchdog')) {
          try { if (warmPage) await warmPage.close(); } catch {}
          warmPage = null;
        }
        send(500, { ok: false, error: String(e && e.message || e).slice(0, 500) });
      });
    });
    return;
  }
  send(404, { ok: false, error: 'not found' });
});
server.listen(9222, '0.0.0.0', () => console.log('warm browser server up'));
`;

const WARM_CLIENT_SCRIPT = `
import fs from 'node:fs';
const spec = JSON.parse(fs.readFileSync('/one-shot/actions.json', 'utf8'));
const timeoutMs = Number(spec.timeoutMs || 60000);
try {
  const r = await fetch('http://127.0.0.1:9222/act', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Warm-Token': String(process.env.ONE_WARM_TOKEN || '') },
    body: JSON.stringify(spec),
    signal: AbortSignal.timeout(timeoutMs + 10000),
  });
  const json = await r.json().catch(() => ({}));
  fs.writeFileSync('/one-shot/result.json', JSON.stringify(json), 'utf8');
  if (!r.ok || !json.ok) process.exitCode = 1;
} catch (e) {
  fs.writeFileSync('/one-shot/result.json', JSON.stringify({ ok: false, error: String(e && e.message || e).slice(0, 500) }), 'utf8');
  process.exitCode = 1;
}
`;

let warmSlot = null; // { userId, containerName, dir, lastUsed, startedAt, opCount }
/** 暖机状态（P2）：idle 未运行 / warming 正在热身（/health 如实报「浏览器热身中」）/ ready 可用 */
let warmState = 'idle';
/** 最近一次 CDP 探活结果（P2）：{ at, ok, error? }，/health 带 browserAlive + lastPingAt */
let lastPing = null;

/**
 * 暖机是否该主动重启（P2，研究 §3.1）：按量（操作数达阈值）立即重启；
 * 按时（存活达阈值）还需空闲 ≥ WARM_RESTART_IDLE_MS 才重启，不打断任务。
 */
function shouldRestartWarm(slot, now) {
  if (!slot) return false;
  if (slot.opCount >= WARM_MAX_OPS) return true;
  return now - slot.startedAt >= WARM_MAX_AGE_MS && now - slot.lastUsed >= WARM_RESTART_IDLE_MS;
}

/** 暖机直连 fetch（7.5）：宿主回环 127.0.0.1:WARM_HOST_PORT → 容器 9222，带每槽令牌 */
async function warmFetch(pathName, { method = 'GET', body, timeoutMs = 3_000, token } = {}) {
  const res = await fetch(`http://127.0.0.1:${WARM_HOST_PORT}${pathName}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Warm-Token': String(token ?? warmSlot?.token ?? '') },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** CDP 探活（P2，7.5 直连优先）：容器内 /ping 在常驻页 evaluate，短超时；结果记进 lastPing */
async function warmPing(containerName, token) {
  let ok = false;
  let errText = '';
  try {
    const { status, json } = await warmFetch('/ping', { timeoutMs: 3_500, token });
    ok = status === 200 && json.browserAlive === true;
    if (!ok) errText = String(json.error || `ping HTTP ${status}`).slice(0, 200);
  } catch (e) {
    // 直连不通（旧容器未发布端口等）：回退 docker exec curl 探活
    const r = spawnSync(DOCKER_BIN, ['exec', containerName, 'curl', '-s', '-m', '3', 'http://127.0.0.1:9222/ping'], {
      encoding: 'utf8',
      timeout: 8_000,
    });
    ok = !r.error && r.status === 0 && String(r.stdout || '').includes('"browserAlive":true');
    if (!ok) errText = String(r.stderr || r.stdout || e?.message || 'ping 失败').slice(0, 200);
  }
  lastPing = { at: new Date().toISOString(), ok, ...(ok ? {} : { error: errText }) };
  return ok;
}

/** 探活新鲜度（7.5）：最近成功操作或探活在窗口内，热路径免 ping */
function warmPingFresh() {
  if (!warmSlot || warmSlot.opCount === 0) return false;
  const now = Date.now();
  if (now - warmSlot.lastUsed < WARM_PING_FRESH_MS) return true;
  return Boolean(lastPing && lastPing.ok && now - Date.parse(lastPing.at) < WARM_PING_FRESH_MS);
}

/** 内存埋点缓存（P2）：30 秒内复用，避免 /health 每次都 docker exec 三次 */
let memCache = { at: 0, value: { available: false } };

/**
 * 读暖机容器 cgroup v2 内存真值（P2，研究 §4.1）：memory.current/peak/events。
 * 读不到（如 cgroup v1、文件缺失）如实返回 available:false，绝不编数字。
 */
function warmContainerId() {
  if (!warmSlot) return null;
  if (warmSlot.containerId) return warmSlot.containerId;
  const r = spawnSync(DOCKER_BIN, ['inspect', '-f', '{{.Id}}', warmSlot.containerName], { encoding: 'utf8', timeout: 8_000 });
  if (!r.error && r.status === 0) {
    const id = String(r.stdout || '').trim();
    if (/^[a-f0-9]{64}$/.test(id)) { warmSlot.containerId = id; return id; }
  }
  return null;
}

function readWarmMemory() {
  if (!warmSlot) return { available: false, reason: '暖机未运行' };
  const now = Date.now();
  if (now - memCache.at < 30_000) return memCache.value;
  // 7.5：优先宿主侧直读 cgroup 文件（零 spawn）；读不到再回退容器内 cat
  const cid = warmContainerId();
  const hostBase = cid ? `/sys/fs/cgroup/system.slice/docker-${cid}.scope` : null;
  const read = (f) => {
    if (hostBase) {
      try { return fs.readFileSync(`${hostBase}/${f}`, 'utf8').trim(); } catch { /* 回退 exec */ }
    }
    const r = spawnSync(DOCKER_BIN, ['exec', warmSlot.containerName, 'cat', `/sys/fs/cgroup/${f}`], {
      encoding: 'utf8',
      timeout: 5_000,
    });
    return !r.error && r.status === 0 ? String(r.stdout || '').trim() : null;
  };
  const num = (s) => {
    if (s === null || s === '') return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  };
  const cur = read('memory.current');
  const peak = read('memory.peak');
  const ev = read('memory.events');
  if (cur === null && peak === null && ev === null) {
    memCache = { at: now, value: { available: false } };
    return memCache.value;
  }
  let oomKill;
  let maxEvents;
  if (ev) {
    for (const line of ev.split('\n')) {
      const [k, v] = line.trim().split(/\s+/);
      if (k === 'oom_kill') oomKill = num(v);
      if (k === 'max') maxEvents = num(v);
    }
  }
  const value = {
    available: true,
    at: new Date().toISOString(),
    ...(num(cur) !== undefined ? { currentBytes: num(cur) } : {}),
    ...(num(peak) !== undefined ? { peakBytes: num(peak) } : {}),
    ...(oomKill !== undefined ? { oomKill } : {}),
    ...(maxEvents !== undefined ? { maxEvents } : {}),
  };
  memCache = { at: now, value };
  return value;
}

function warmContainerName(userId) {
  return `one-ws-browser-${sanitizeUserId(userId)}`;
}

async function warmHealthy(containerName, token) {
  try {
    const { status, json } = await warmFetch('/health', { timeoutMs: 2_000, token });
    return status === 200 && json.ok === true;
  } catch {
    const r = spawnSync(DOCKER_BIN, ['exec', containerName, 'curl', '-s', '-m', '3', 'http://127.0.0.1:9222/health'], {
      encoding: 'utf8',
      timeout: 8_000,
    });
    return !r.error && r.status === 0 && String(r.stdout || '').includes('"ok":true');
  }
}

async function stopWarm() {
  if (!warmSlot) return;
  const slot = warmSlot;
  warmSlot = null;
  warmState = 'idle';
  memCache = { at: 0, value: { available: false } };
  try {
    await warmFetch('/shutdown', { method: 'POST', timeoutMs: 1_500, token: slot.token });
  } catch {
    try {
      spawnSync(DOCKER_BIN, ['exec', slot.containerName, 'curl', '-s', '-m', '3', '-X', 'POST', 'http://127.0.0.1:9222/shutdown'], { timeout: 6_000 });
    } catch { /* ignore */ }
  }
  try { spawnSync(DOCKER_BIN, ['stop', '-t', '5', slot.containerName], { timeout: 15_000 }); } catch { /* ignore */ }
  try { spawnSync(DOCKER_BIN, ['rm', '-f', slot.containerName], { timeout: 10_000 }); } catch { /* ignore */ }
  try { fs.rmSync(slot.dir, { recursive: true, force: true }); } catch { /* ignore */ }
  log('warm browser stopped', slot.containerName);
}

async function ensureWarm(userId) {
  const containerName = warmContainerName(userId);
  if (warmSlot && warmSlot.containerName === containerName) {
    warmSlot.userId = userId; // 接管旧容器时 userId 可能是净化后形式，以本次请求为准回填
    // 主动重启（P2）：按量/按时达阈值 → 停旧起新清内存爬升，重启期状态如实报热身中
    if (shouldRestartWarm(warmSlot, Date.now())) {
      log('warm browser proactive restart', containerName, `ops=${warmSlot.opCount}`, `ageMs=${Date.now() - warmSlot.startedAt}`);
      await stopWarm();
    } else if (await warmHealthy(containerName, warmSlot.token)) {
      // CDP 探活（P2）：浏览器已拉起过（opCount>0）才探活，避免首次冷启误判；
      // 探活失败 → 杀实例重起（下方新建），重起再失败由调用方回退一次性路径。
      // 7.5 节流：最近成功操作/探活在 120 秒窗口内免 ping，热路径零探活开销。
      if (warmSlot.opCount > 0 && !warmPingFresh() && !(await warmPing(containerName, warmSlot.token))) {
        log('warm browser ping failed, restarting', containerName);
        await stopWarm();
      } else {
        warmSlot.lastUsed = Date.now();
        return warmSlot;
      }
    } else {
      await stopWarm();
    }
  } else if (warmSlot) {
    // 单槽：换用户先停旧暖机，保 1GB 内存
    await stopWarm();
  }
  warmState = 'warming';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-vps-warm-'));
  fs.chownSync(dir, 10001, 10001); // 同上：暖机容器 10001 需读 /browser-server
  const ioDir = path.join(dir, 'io');
  fs.mkdirSync(ioDir, { recursive: true });
  fs.chownSync(ioDir, 10001, 10001); // 暖机容器需写 /one-shot/result.json
  fs.writeFileSync(path.join(dir, 'server.mjs'), WARM_SERVER_SCRIPT, 'utf8');
  fs.writeFileSync(path.join(dir, 'client.mjs'), WARM_CLIENT_SCRIPT, 'utf8');

  spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
  const token = randomUUID().replace(/-/g, '');
  const runArgs = [
    'run', '-d',
    '--init',
    '--name', containerName,
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--user', '10001:10001',
    '--memory', `${BROWSER_MEMORY_MB}m`,
    '--memory-swap', `${BROWSER_MEMORY_MB * 2}m`,
    '--cpus', '1',
    '--pids-limit', '256',
    '--shm-size', '256m',
    '--network', 'bridge',
    // 7.5：只发布到宿主回环，agent 直连调用（不对外网暴露）
    '-p', `127.0.0.1:${WARM_HOST_PORT}:9222`,
    '-v', `${dir}:/browser-server:ro`,
    '-v', `${ioDir}:/one-shot`,
    '-v', `${userVolumeName(userId)}:/workspace`,
    '-w', '/workspace',
    '-e', 'HOME=/workspace',
    '-e', 'LANG=C.UTF-8',
    '-e', 'PLAYWRIGHT_BROWSERS_PATH=/ms-playwright',
    '-e', `ONE_BROWSER_VARIANT=${BROWSER_VARIANT_PREF}`,
    '-e', `ONE_WARM_TOKEN=${token}`,
  ];
  // 同上：自定义 seccomp 停用（见 buildDockerRunArgs 处说明）。
  // const seccomp = seccompPath();
  // if (fs.existsSync(seccomp)) runArgs.push('--security-opt', `seccomp=${seccomp}`);
  runArgs.push(IMAGE, 'sleep', 'infinity');

  let run = spawnSync(DOCKER_BIN, runArgs, { encoding: 'utf8', timeout: 30_000 });
  if ((run.error || run.status !== 0) && /port is already allocated|address already in use/i.test(String(run.stderr || ''))) {
    // 换用户/重启时旧容器端口释放滞后：等 1.5 秒重试一次
    await sleep(1_500);
    spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
    run = spawnSync(DOCKER_BIN, runArgs, { encoding: 'utf8', timeout: 30_000 });
  }
  if (run.error || run.status !== 0) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    warmState = 'idle';
    throw new Error(`暖机容器启动失败：${String(run.stderr || run.error?.message || '未知').slice(0, 300)}`);
  }
  const exec = spawnSync(DOCKER_BIN, ['exec', '-d', containerName, 'node', '/browser-server/server.mjs'], { encoding: 'utf8', timeout: 10_000 });
  if (exec.error || exec.status !== 0) {
    spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    warmState = 'idle';
    throw new Error(`暖机浏览器服务启动失败：${String(exec.stderr || exec.error?.message || '未知').slice(0, 300)}`);
  }
  // 等服务健康（Node 启动很快；Chromium 在第一次 act 时才拉起）
  const deadline = Date.now() + 30_000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (await warmHealthy(containerName, token)) { healthy = true; break; }
    await sleep(500);
  }
  if (!healthy) {
    spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    warmState = 'idle';
    throw new Error('暖机浏览器服务 30 秒内未就绪。');
  }
  warmSlot = { userId, containerName, dir, token, containerId: null, lastUsed: Date.now(), startedAt: Date.now(), opCount: 0 };
  warmState = 'ready';
  log('warm browser up', containerName);
  // 预拉起 Chromium（7.4）：/ping 在常驻页 evaluate 把浏览器实例拉起来，首个真操作直接暖跑；
  // 拉起慢时 ping 可能先报超时，但容器内 ensureContext 会继续完成，首个 act 在同一队列后自然等到。
  try { await warmPing(containerName, token); } catch { /* 预拉起失败不阻塞，首个 act 会再拉 */ }
  return warmSlot;
}

/** ensureWarm 并发去重（7.5）：/warm 预热与 act 可能并发，只建一次 */
let warmEnsureInFlight = null; // { userId, promise }
function ensureWarmShared(userId) {
  if (warmEnsureInFlight) {
    if (warmEnsureInFlight.userId === userId) return warmEnsureInFlight.promise;
    // 单槽跨用户时必须先等前一用户完成，再为当前用户重建；绝不能把 A 的 profile/volume 借给 B。
    return warmEnsureInFlight.promise.catch(() => undefined).then(() => ensureWarmShared(userId));
  }
  const promise = ensureWarm(userId).finally(() => {
    if (warmEnsureInFlight?.promise === promise) warmEnsureInFlight = null;
  });
  warmEnsureInFlight = { userId, promise };
  return promise;
}

// 空闲回收 + 主动重启（P2）：空闲超过 WARM_IDLE_MS 自动停省内存；
// 按量/按时达阈值且空闲时先停（下次请求自动重起），清内存爬升。
// 7.5：加内存压力重启（峰值达阈值）与 4 分钟保活 ping（空闲时轻量探活，
// 让 /health 的 browserAlive 一直是真值，也防 Chromium 长时间闲置被回收）。
setInterval(() => {
  if (!warmSlot) return;
  const now = Date.now();
  if (now - warmSlot.lastUsed > WARM_IDLE_MS) {
    void stopWarm();
    return;
  }
  const idleMs = now - warmSlot.lastUsed;
  const mem = readWarmMemory();
  const memPressure = mem.available && typeof mem.peakBytes === 'number' && mem.peakBytes >= WARM_MEM_RESTART_BYTES;
  if ((shouldRestartWarm(warmSlot, now) || memPressure) && idleMs >= WARM_RESTART_IDLE_MS) {
    log('warm browser proactive restart (idle)', warmSlot.containerName, `ops=${warmSlot.opCount}`, memPressure ? `peakMB=${Math.round(mem.peakBytes / 1048576)}` : '');
    const rewarmUserId = warmSlot.userId;
    void stopWarm().then(() => ensureWarmShared(rewarmUserId)).catch(() => { /* 重暖失败下次请求再起 */ });
    return;
  }
  const pingStale = !lastPing || now - Date.parse(lastPing.at) > 240_000;
  if (idleMs > 240_000 && pingStale) {
    void warmPing(warmSlot.containerName, warmSlot.token).catch(() => {});
  }
}, 60_000).unref?.();

function warmActResult(parsed, url) {
  if (!parsed.ok) {
    const error = `暖机真浏览器操作失败：${String(parsed.error || '未知').slice(0, 500)}`;
    recordBrowserAct(false, error);
    return { ok: false, error };
  }
  const browserVariant = parsed.browserVariant === 'headless-shell' || parsed.browserVariant === 'chromium' ? parsed.browserVariant : undefined;
  const blockMode = parsed.blockMode === 'text' || parsed.blockMode === 'visual' ? parsed.blockMode : undefined;
  recordBrowserAct(true, undefined, browserVariant);
  return {
    ok: true,
    title: parsed.title || '',
    finalUrl: parsed.finalUrl || url,
    results: Array.isArray(parsed.results) ? parsed.results : [],
    ...(browserVariant ? { browserVariant } : {}),
    ...(blockMode ? { blockMode } : {}),
    ...(typeof parsed.gotoMs === 'number' ? { gotoMs: parsed.gotoMs } : {}),
    ...(parsed.imageBase64 ? { imageBase64: parsed.imageBase64 } : {}),
  };
}

async function runBrowserActWarm(userId, url, actions, timeoutMs, opts = {}) {
  const slot = await ensureWarmShared(userId);
  // 7.5 直连优先：fetch 宿主回环端口，省 docker exec 起 Node 客户端的整段开销；
  // 只有传输层失败（连不上/令牌不对）才回退旧 exec 客户端，act 本身失败不重复执行。
  try {
    const { status, json } = await warmFetch('/act', {
      method: 'POST',
      body: { url, actions, timeoutMs, keepPage: opts.keepPage === true, noGoto: opts.noGoto === true, viewport: opts.viewport, screenshotType: opts.screenshotType },
      timeoutMs: timeoutMs + 10_000,
      token: slot.token,
    });
    if (status !== 401) {
      slot.lastUsed = Date.now();
      slot.opCount += 1; // 按量主动重启计数（P2）：每次真操作都算一次
      return warmActResult(json, url);
    }
    log('warm direct act token mismatch, fallback to exec client');
  } catch (e) {
    const isAbort = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    if (isAbort) {
      slot.lastUsed = Date.now();
      slot.opCount += 1;
      const error = `真浏览器操作超时（>${Math.round((timeoutMs + 10_000) / 1000)} 秒）`;
      recordBrowserAct(false, error);
      return { ok: false, errorKind: 'timeout', error };
    }
    log('warm direct act unreachable, fallback to exec client:', String(e?.message || e).slice(0, 150));
  }
  const ioDir = path.join(slot.dir, 'io');
  const resultPath = path.join(ioDir, 'result.json');
  try { fs.rmSync(resultPath, { force: true }); } catch { /* ignore */ }
  fs.writeFileSync(path.join(ioDir, 'actions.json'), JSON.stringify({ url, actions, timeoutMs, keepPage: opts.keepPage === true, noGoto: opts.noGoto === true, viewport: opts.viewport, screenshotType: opts.screenshotType }), 'utf8');
  const outcome = await runDockerExec(slot.containerName, ['node', '/browser-server/client.mjs'], timeoutMs + 15_000);
  slot.lastUsed = Date.now();
  slot.opCount += 1; // 按量主动重启计数（P2）：每次真操作都算一次
  if (!fs.existsSync(resultPath)) {
    const detail = (outcome.stderr || outcome.stdout || '').slice(0, 800);
    const error = outcome.timedOut
      ? `真浏览器操作超时（>${Math.round((timeoutMs + 15_000) / 1000)} 秒）`
      : `暖机真浏览器操作失败（退出码 ${outcome.exitCode ?? '未知'}）${detail ? `：${detail}` : ''}`;
    recordBrowserAct(false, error);
    return { ok: false, ...(outcome.timedOut ? { errorKind: 'timeout' } : {}), error };
  }
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(resultPath, 'utf8')); } catch {
    recordBrowserAct(false, '暖机真浏览器操作结果解析失败。');
    return { ok: false, error: '暖机真浏览器操作结果解析失败。' };
  }
  return warmActResult(parsed, url);
}

async function runBrowserAct(userId, url, actions, timeoutMs, opts = {}) {
  try {
    return await runBrowserActWarm(userId, url, actions, timeoutMs, opts);
  } catch (warmErr) {
    // 暖机起不来：如实回退一次性路径，不假装暖机成功
    const msg = warmErr instanceof Error ? warmErr.message : String(warmErr);
    log('warm browser unavailable, fallback to one-shot:', msg.slice(0, 200));
    const out = await runBrowserActOneShot(userId, url, actions, timeoutMs);
    if (!out.ok) out.error = `${out.error}（暖机亦不可用：${msg.slice(0, 200)}）`;
    return out;
  }
}

/* ---------------- 常驻 exec 容器（7.5） ----------------
 * 一次性 docker run 每命令约 1.0 秒（建容器大头）；常驻容器 docker exec
 * 约 0.15 秒。加固与一次性一致：network none、只读根、cap-drop、10001、
 * 同一用户卷。单槽（换用户停旧），空闲 EXEC_IDLE_MS 回收。命令超时用
 * 容器内 timeout -s KILL 硬杀；容器异常一律回退一次性路径，不假装成功。 */

let execSlot = null; // { userId, containerName, lastUsed, startedAt }

function execContainerName(userId) {
  return `one-ws-exec-${sanitizeUserId(userId)}`;
}

async function stopExec() {
  if (!execSlot) return;
  const slot = execSlot;
  execSlot = null;
  try { spawnSync(DOCKER_BIN, ['rm', '-f', slot.containerName], { timeout: 10_000 }); } catch { /* ignore */ }
  log('standing exec stopped', slot.containerName);
}

function ensureExec(userId) {
  const containerName = execContainerName(userId);
  if (execSlot && execSlot.containerName === containerName) {
    const r = spawnSync(DOCKER_BIN, ['inspect', '-f', '{{.State.Running}}', containerName], { encoding: 'utf8', timeout: 8_000 });
    if (!r.error && r.status === 0 && String(r.stdout || '').trim() === 'true') {
      execSlot.lastUsed = Date.now();
      return execSlot;
    }
    execSlot = null;
  } else if (execSlot) {
    void stopExec();
  }
  spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
  const runArgs = [
    'run', '-d',
    '--init',
    '--name', containerName,
    '--read-only',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges:true',
    '--user', '10001:10001',
    '--memory', `${EXEC_STANDING_MEMORY_MB}m`,
    '--memory-swap', `${EXEC_STANDING_MEMORY_MB}m`,
    '--cpus', '1',
    '--pids-limit', '256',
    '--network', 'none',
    '-v', `${userVolumeName(userId)}:/workspace`,
    '-w', '/workspace',
    '-e', 'HOME=/workspace',
    '-e', 'LANG=C.UTF-8',
    IMAGE, 'sleep', 'infinity',
  ];
  const run = spawnSync(DOCKER_BIN, runArgs, { encoding: 'utf8', timeout: 30_000 });
  if (run.error || run.status !== 0) {
    throw new Error(`常驻 exec 容器启动失败：${String(run.stderr || run.error?.message || '未知').slice(0, 300)}`);
  }
  execSlot = { userId, containerName, lastUsed: Date.now(), startedAt: Date.now() };
  log('standing exec up', containerName);
  return execSlot;
}

let execChain = Promise.resolve();
async function withExecSlot(fn) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const prev = execChain;
  execChain = prev.then(() => gate);
  const gotSlot = await Promise.race([
    prev.then(() => true),
    sleep(EXEC_QUEUE_WAIT_MS).then(() => false),
  ]);
  if (!gotSlot) {
    release();
    return { busy: true };
  }
  try {
    return { value: await fn() };
  } finally {
    release();
  }
}

async function runExecStanding(userId, argv, timeoutMs) {
  const slot = ensureExec(userId);
  const secs = Math.max(1, Math.ceil(timeoutMs / 1000));
  const wrapped = ['timeout', '-s', 'KILL', String(secs), ...argv];
  const outcome = await runDockerExec(slot.containerName, wrapped, timeoutMs + 5_000);
  slot.lastUsed = Date.now();
  const timedOut = outcome.timedOut || outcome.exitCode === 137;
  if (timedOut) {
    // 超时后容器内可能残留进程：整槽重启保证干净（常驻容器重建约 1 秒）
    await stopExec();
  }
  return {
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    truncated: false,
    timedOut,
    stdoutBytes: Buffer.byteLength(outcome.stdout || ''),
    stderrBytes: Buffer.byteLength(outcome.stderr || ''),
  };
}

setInterval(() => {
  if (execSlot && Date.now() - execSlot.lastUsed > EXEC_IDLE_MS) void stopExec();
}, 60_000).unref?.();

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
      sendJson(res, 200, {
        ok: true,
        agentVersion: AGENT_VERSION,
        docker: d.docker,
        image: d.image,
        dockerVersion: d.version,
        lastBrowserAct,
        browserVariant: lastBrowserVariant,
        // P2 增量字段（不改既有字段）：探活结果 + cgroup 内存真值
        browserAlive: Boolean(warmSlot && lastPing && lastPing.ok),
        lastPingAt: lastPing ? lastPing.at : null,
        memory: readWarmMemory(),
        warmBrowser: warmSlot
          ? {
              active: true,
              idleMs: Date.now() - warmSlot.lastUsed,
              state: warmState,
              opCount: warmSlot.opCount,
              ageMs: Date.now() - warmSlot.startedAt,
              ...(warmState === 'warming' ? { note: '浏览器热身中' } : {}),
            }
          : { active: false, state: warmState, ...(warmState === 'warming' ? { note: '浏览器热身中' } : {}) },
      });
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
      runningExec += 1;
      try {
        // 7.5：常驻 exec 容器优先（约 0.15 秒）；内存需求超过常驻上限或常驻失败时回退一次性
        let outcome = null;
        if (memoryMb <= EXEC_STANDING_MEMORY_MB) {
          try {
            const standing = await withExecSlot(() => runExecStanding(userId, argv, timeoutMs));
            if (standing.busy) {
              sendJson(res, 429, { ok: false, error: '云端工作区执行槽正在处理另一项任务，排队超过 20 秒；请稍后重试。', errorKind: 'busy' });
              done(429);
              return;
            }
            outcome = standing.value;
          } catch (e) {
            log('standing exec unavailable, fallback to one-shot:', String(e?.message || e).slice(0, 150));
            outcome = null;
          }
        }
        if (!outcome) {
          const containerName = `one-vps-run-${randomUUID().slice(0, 8)}`;
          const dockerArgs = buildDockerRunArgs({ userId, argv, containerName, memoryMb, cpus, network: 'none' });
          outcome = await runDocker(dockerArgs, timeoutMs, containerName);
        }
        sendJson(res, 200, { ok: true, ...outcome });
        done(200);
      } finally {
        runningExec -= 1;
      }
      return;
    }

    if (req.method === 'POST' && urlPath === '/warm') {
      let body;
      try { body = JSON.parse(rawBody || '{}'); } catch { sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON。' }); done(400); return; }
      const userId = sanitizeUserId(body.userId);
      if (!userId) { sendJson(res, 400, { ok: false, error: '用户编号不合法，已拒绝。' }); done(400); return; }
      const d = detectDocker();
      if (!d.docker || !d.image) {
        sendJson(res, 503, { ok: false, error: d.docker ? '工作空间镜像未构建，真浏览器不可用。' : 'VPS 上 Docker 不可用。' });
        done(503);
        return;
      }
      // 7.5 预热口：后台拉起暖机立即回（网站侧会话开始时预调用，冷启动藏进模型轮次）
      void ensureWarmShared(userId).catch((e) => log('warm prewarm failed', String(e?.message || e).slice(0, 150)));
      sendJson(res, 200, {
        ok: true,
        warmBrowser: warmSlot
          ? { active: true, state: warmState, idleMs: Date.now() - warmSlot.lastUsed, opCount: warmSlot.opCount, ageMs: Date.now() - warmSlot.startedAt }
          : { active: false, state: warmState },
      });
      done(200);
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
      const timeoutMs = clampInt(body.timeoutMs, 30_000, 5_000, 120_000);
      const mode = urlPath === '/browser/screenshot' ? 'screenshot' : 'snapshot';
      const slot = await withBrowserSlot(() => runBrowserShot(targetUrl, mode, timeoutMs));
      if (slot.busy) {
        sendJson(res, 429, { ok: false, error: '真浏览器正忙（排队超时），稍后再试。' }); done(429); return;
      }
      const result = slot.value;
      sendJson(res, result.ok ? 200 : 502, result);
      done(result.ok ? 200 : 502);
      return;
    }

    if (req.method === 'POST' && urlPath === '/netdiag') {
      let body;
      try { body = JSON.parse(rawBody || '{}'); } catch { sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON。' }); done(400); return; }
      const host = String(body.host || '').trim().toLowerCase();
      const diagUrl = String(body.url || '').trim();
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
        sendJson(res, 400, { ok: false, error: '主机名不合法，已拒绝。' }); done(400); return;
      }
      if (diagUrl && !/^https?:\/\//i.test(diagUrl)) {
        sendJson(res, 400, { ok: false, error: '网址不合法，只接受 http/https。' }); done(400); return;
      }
      try {
        await assertPublicHttpUrl(`https://${host}`);
        if (diagUrl) await assertPublicHttpUrl(diagUrl);
      } catch (err) {
        sendJson(res, 403, { ok: false, error: err instanceof Error ? err.message : '网络诊断目标未通过公网安全校验。', securityCode: 'ssrf_blocked' });
        done(403);
        return;
      }
      const d = detectDocker();
      if (!d.docker || !d.image) {
        sendJson(res, 503, { ok: false, error: d.docker ? '工作空间镜像未构建，诊断不可用。' : 'VPS 上 Docker 不可用。' });
        done(503);
        return;
      }
      if (runningExec >= MAX_EXEC_CONCURRENT) {
        sendJson(res, 429, { ok: false, error: 'VPS 容器正忙（并发已满），稍后再试。' }); done(429); return;
      }
      const timeoutMs = clampInt(body.timeoutMs, 45_000, 10_000, 120_000);
      runningExec += 1;
      try {
        const result = await runNetDiag(host, diagUrl, timeoutMs);
        sendJson(res, result.ok ? 200 : 502, result);
        done(result.ok ? 200 : 502);
      } finally {
        runningExec -= 1;
      }
      return;
    }

    if (req.method === 'POST' && urlPath === '/browser/act') {
      let body;
      try { body = JSON.parse(rawBody || '{}'); } catch { sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON。' }); done(400); return; }
      const userId = sanitizeUserId(body.userId);
      const targetUrl = String(body.url || '').trim();
      if (!userId) { sendJson(res, 400, { ok: false, error: '用户编号不合法，已拒绝。' }); done(400); return; }
      if (!/^https?:\/\//i.test(targetUrl)) {
        sendJson(res, 400, { ok: false, error: '网址不合法，只接受 http/https。' }); done(400); return;
      }
      try {
        await assertPublicHttpUrl(targetUrl);
      } catch (err) {
        sendJson(res, 403, { ok: false, error: err instanceof Error ? err.message : '目标地址未通过公网安全校验。', securityCode: 'ssrf_blocked' });
        done(403);
        return;
      }
      const actErr = validateActions(body.actions);
      if (actErr) { sendJson(res, 400, { ok: false, error: actErr }); done(400); return; }
      const d = detectDocker();
      if (!d.docker || !d.image) {
        sendJson(res, 503, { ok: false, error: d.docker ? '工作空间镜像未构建，真浏览器不可用。' : 'VPS 上 Docker 不可用。' });
        done(503);
        return;
      }
      const timeoutMs = clampInt(body.timeoutMs, 60_000, 10_000, 90_000);
      const slot = await withBrowserSlot(() => runBrowserAct(userId, targetUrl, body.actions, timeoutMs, { keepPage: body.keepPage === true, noGoto: body.noGoto === true, viewport: body.viewport, screenshotType: body.screenshotType }));
      if (slot.busy) {
        sendJson(res, 429, { ok: false, error: '真浏览器正忙（排队超时），稍后再试。' }); done(429); return;
      }
      const result = slot.value;
      sendJson(res, result.ok ? 200 : 502, result);
      done(result.ok ? 200 : 502);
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
  log(`ONE VPS Agent v${AGENT_VERSION} 已启动，端口 ${PORT}，镜像 ${IMAGE}${SECRET ? '' : '（警告：ONE_VPS_AGENT_SECRET 未设置，鉴权接口将返回 503）'}`);
  // 启动接管旧暖机容器（7.4）：重启不丢暖机，Boss 重启后第一次测试也是暖的
  void (async () => {
    try {
      const ps = spawnSync(DOCKER_BIN, ['ps', '--format', '{{.Names}}'], { encoding: 'utf8', timeout: 10_000 });
      if (ps.error || ps.status !== 0) return;
      const names = String(ps.stdout || '').split('\n').map((s) => s.trim()).filter((n) => n.startsWith('one-ws-browser-'));
      if (names.length === 0) return;
      const containerName = names[0];
      const adoptedUserId = containerName.slice('one-ws-browser-'.length);
      let dir = '';
      let adoptedToken = '';
      let adoptedId = null;
      let hasPort = false;
      const insp = spawnSync(DOCKER_BIN, ['inspect', containerName], { encoding: 'utf8', timeout: 10_000 });
      if (!insp.error && insp.status === 0) {
        try {
          const arr = JSON.parse(String(insp.stdout || '[]'));
          const info = Array.isArray(arr) ? arr[0] : null;
          if (info) {
            adoptedId = typeof info.Id === 'string' ? info.Id : null;
            const mounts = Array.isArray(info.Mounts) ? info.Mounts : [];
            const m = mounts.find((x) => x && x.Destination === '/browser-server');
            if (m && typeof m.Source === 'string') dir = m.Source;
            const envs = Array.isArray(info.Config?.Env) ? info.Config.Env : [];
            const tokEnv = envs.find((e) => typeof e === 'string' && e.startsWith('ONE_WARM_TOKEN='));
            if (tokEnv) adoptedToken = tokEnv.slice('ONE_WARM_TOKEN='.length);
            const ports = info.NetworkSettings?.Ports || {};
            hasPort = Array.isArray(ports['9222/tcp']) && ports['9222/tcp'].length > 0;
          }
        } catch { /* 解析失败走重建 */ }
      }
      // 7.5：只有带直连端口+令牌+当前脚本版本的新容器才接管；旧容器重建新接线
      let scriptCurrent = false;
      if (hasPort && adoptedToken) {
        try {
          const hj = await warmFetch('/health', { timeoutMs: 2_000, token: adoptedToken });
          scriptCurrent = hj.status === 200 && hj.json.scriptVer === '7.7.0';
        } catch { scriptCurrent = false; }
      }
      if (dir && fs.existsSync(dir) && hasPort && adoptedToken && scriptCurrent && (await warmHealthy(containerName, adoptedToken))) {
        warmSlot = { userId: adoptedUserId, containerName, dir, token: adoptedToken, containerId: adoptedId, lastUsed: Date.now(), startedAt: Date.now(), opCount: 0 };
        warmState = 'ready';
        log('warm browser adopted', containerName);
        try { await warmPing(containerName, adoptedToken); } catch { /* 预拉起失败首个 act 再拉 */ }
      } else {
        spawnSync(DOCKER_BIN, ['rm', '-f', containerName], { timeout: 10_000 });
        log('warm browser stale removed, rewarming', containerName);
        await ensureWarmShared(adoptedUserId);
      }
    } catch (err) {
      log('warm browser adopt failed', String(err && err.message || err).slice(0, 200));
    }
  })();
});
