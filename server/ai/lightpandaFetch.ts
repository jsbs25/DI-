/**
 * Lightpanda 后台快速抓取通道 — 2026-12-17 用户批准接入 AI 中心。
 *
 * 定位：只作后台快速抓取/预读/批量查证通道（fetch_page_text 的加速路），
 * 不替代用户可见的真浏览器小框（打开网页必须进原网页给用户看，规矩不变）。
 * Lightpanda（AGPL-3.0）只作独立外部进程调用：二进制不进仓库、不并入
 * ONE 代码分发；部署时在服务器单独下载官方 release（见 deploy/lightpanda/）。
 *
 * 远程路（2026-12-17 用户批准 VPS 受控抓取服务）：主站跑免费托管机看不见
 * VPS 二进制时，配 ONE_LIGHTPANDA_SERVICE_URL + ONE_LIGHTPANDA_SERVICE_SECRET
 * 后 fetch_page_text 优先调 VPS 服务（deploy/lightpanda/service.mjs），
 * 失败回落本地二进制路，再回落现有链路。ONE_LIGHTPANDA_REMOTE=0 只关远程路。
 * 密钥只走环境变量，不进仓库不进日志。
 *
 * 开关 ONE_AI_LIGHTPANDA：0/off 关；1/on 开；默认 auto（探测到二进制才启用）。
 * 路径 ONE_LIGHTPANDA_BIN 覆盖；默认依次探测 /usr/local/bin、/opt/lightpanda、
 * 项目 tools/lightpanda。超时 ONE_LIGHTPANDA_TIMEOUT_MS（默认 8000），
 * 并发 ONE_LIGHTPANDA_CONCURRENCY（默认 2，满了直接回退不排队）。
 * 任何失败/超时/空结果一律返回 null，调用方回落现有 fetchAndExtract 链路，
 * 绝不冒充抓取成功。调用前 URL 必须已过 assertSafePublicUrl（调用方职责）；
 * 本模块再做一层协议/凭据校验。输出 Markdown 清洗后绑定真实来源 URL。
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface LightpandaConfig {
  enabled: boolean;
  bin: string;
  timeoutMs: number;
  concurrency: number;
}

export interface LightpandaResult {
  title: string;
  markdown: string;
  sourceUrl: string;
}

type Runner = (bin: string, args: string[], timeoutMs: number) => Promise<string>;

const DEFAULT_CANDIDATES = [
  '/usr/local/bin/lightpanda',
  '/opt/lightpanda/lightpanda',
];

function isExecutable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function resolveLightpandaConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): LightpandaConfig {
  const timeoutMs = Math.max(1000, Math.min(20000, Math.floor(Number(env.ONE_LIGHTPANDA_TIMEOUT_MS) || 8000)));
  const concurrency = Math.max(1, Math.min(8, Math.floor(Number(env.ONE_LIGHTPANDA_CONCURRENCY) || 2)));
  const explicitBin = String(env.ONE_LIGHTPANDA_BIN || '').trim();
  const candidates = explicitBin
    ? [explicitBin]
    : [...DEFAULT_CANDIDATES, path.join(cwd, 'tools', 'lightpanda', 'lightpanda')];
  const bin = candidates.find(isExecutable) || '';
  const sw = String(env.ONE_AI_LIGHTPANDA || '').trim().toLowerCase();
  const enabled = sw === '0' || sw === 'off' || sw === 'false'
    ? false
    : sw === '1' || sw === 'on' || sw === 'true'
      ? Boolean(bin)
      : Boolean(bin); // auto：探测到二进制才启用
  return { enabled, bin, timeoutMs, concurrency };
}

/** 清洗抓回的 Markdown：去内部标记/脚本残留、压空行、截断；提取一级标题。 */
export function cleanLightpandaMarkdown(raw: string, maxChars = 12000): { title: string; markdown: string } {
  let text = String(raw || '');
  text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/\[\[(?:ACTION|BROWSER_ACTION)[\s\S]*?\]\]/g, ' ');
  text = text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const heading = text.match(/^#\s+(.+)$/m);
  const title = heading ? heading[1].replace(/[*_`]/g, '').trim().slice(0, 200) : '';
  return { title, markdown: text.slice(0, Math.max(500, maxChars)) };
}

let activeCount = 0;

const defaultRunner: Runner = (bin, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        // HOME/TMPDIR/证书路径必须给：缺 HOME 时 Lightpanda 数据目录不可用、
        // HTTPS 直接 SslConnectError（2026-12-17 本地真抓实测）。
        env: {
          PATH: process.env.PATH || '',
          HOME: process.env.HOME || '/tmp',
          TMPDIR: process.env.TMPDIR || '/tmp',
          ...(process.env.SSL_CERT_FILE ? { SSL_CERT_FILE: process.env.SSL_CERT_FILE } : {}),
          ...(process.env.SSL_CERT_DIR ? { SSL_CERT_DIR: process.env.SSL_CERT_DIR } : {}),
          // 代理环境透传（有代理的部署环境缺了它 HTTPS 直接失败；值只进子进程 env，不落日志）
          ...Object.fromEntries(
            ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']
              .filter((k) => process.env[k])
              .map((k) => [k, process.env[k] as string]),
          ),
        },
      },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout || ''));
      },
    );
  });

/**
 * 用 Lightpanda 抓一个已过安全校验的公开 URL 转 Markdown。
 * 成功返回 {title, markdown, sourceUrl}；开关关/无二进制/并发满/超时/失败/空
 * 一律返回 null，调用方回落现有链路。runner 可注入以便单测。
 */
export async function fetchWithLightpanda(
  url: string,
  opts: { maxChars?: number; config?: LightpandaConfig; runner?: Runner } = {},
): Promise<LightpandaResult | null> {
  let parsed: URL;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const cfg = opts.config ?? resolveLightpandaConfig();
  if (!cfg.enabled || !cfg.bin) return null;
  if (activeCount >= cfg.concurrency) return null; // 并发满：不排队，直接回退

  activeCount += 1;
  try {
    const runner = opts.runner ?? defaultRunner;
    const stdout = await runner(cfg.bin, ['fetch', '--dump', 'markdown', parsed.toString()], cfg.timeoutMs);
    const { title, markdown } = cleanLightpandaMarkdown(stdout, opts.maxChars ?? 12000);
    if (!markdown) return null;
    // Lightpanda 导航失败时仍 exit 0 并输出「# Navigation failed」页，
    // 必须识别为失败回退，绝不能把错误页当正文喂模型。
    if (/^#\s*Navigation failed\b/m.test(markdown)) return null;
    return { title: title || parsed.hostname, markdown, sourceUrl: parsed.toString() };
  } catch {
    return null;
  } finally {
    activeCount -= 1;
  }
}

/* ---------- VPS 受控抓取服务客户端 ---------- */

export interface LightpandaRemoteConfig {
  enabled: boolean;
  serviceUrl: string;
  secret: string;
  timeoutMs: number;
}

export function resolveLightpandaRemoteConfig(
  env: NodeJS.ProcessEnv = process.env,
): LightpandaRemoteConfig {
  const serviceUrl = String(env.ONE_LIGHTPANDA_SERVICE_URL || '').trim().replace(/\/+$/, '');
  const secret = String(env.ONE_LIGHTPANDA_SERVICE_SECRET || '').trim();
  const timeoutMs = Math.max(1000, Math.min(25000, Math.floor(Number(env.ONE_LIGHTPANDA_REMOTE_TIMEOUT_MS) || 12000)));
  const master = String(env.ONE_AI_LIGHTPANDA || '').trim().toLowerCase();
  const remote = String(env.ONE_LIGHTPANDA_REMOTE || '').trim().toLowerCase();
  let urlOk = false;
  try {
    const u = new URL(serviceUrl);
    urlOk = u.protocol === 'https:' || u.protocol === 'http:';
  } catch { urlOk = false; }
  const enabled = Boolean(
    urlOk && secret.length >= 32
    && master !== '0' && master !== 'off' && master !== 'false'
    && remote !== '0' && remote !== 'off' && remote !== 'false',
  );
  return { enabled, serviceUrl, secret, timeoutMs };
}

/**
 * 调 VPS 受控抓取服务抓一个已过 assertSafePublicUrl 的公开 URL。
 * 成功返回 {title, markdown, sourceUrl}；未配置/开关关/认证失败/超时/
 * 服务端拒绝/响应形状不对一律返回 null，调用方回落本地与现有链路。
 * fetchImpl 可注入以便单测。密钥只进 Authorization 头，不落日志。
 */
export async function fetchWithLightpandaService(
  url: string,
  opts: {
    maxChars?: number;
    config?: LightpandaRemoteConfig;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<LightpandaResult | null> {
  let parsed: URL;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const cfg = opts.config ?? resolveLightpandaRemoteConfig();
  if (!cfg.enabled || !cfg.serviceUrl || !cfg.secret) return null;

  const fetchImpl = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await fetchImpl(`${cfg.serviceUrl}/fetch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.secret}`,
      },
      body: JSON.stringify({ url: parsed.toString(), maxChars: opts.maxChars ?? 12000 }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || data.ok !== true) return null;
    const sourceUrl = String(data.sourceUrl || '');
    let sourceParsed: URL;
    try {
      sourceParsed = new URL(sourceUrl);
    } catch {
      return null;
    }
    if (sourceParsed.protocol !== 'http:' && sourceParsed.protocol !== 'https:') return null;
    const { title, markdown } = cleanLightpandaMarkdown(String(data.markdown || ''), opts.maxChars ?? 12000);
    if (!markdown || /^#\s*Navigation failed\b/m.test(markdown)) return null;
    return {
      title: String(data.title || title || sourceParsed.hostname).slice(0, 200),
      markdown,
      sourceUrl: sourceParsed.toString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
