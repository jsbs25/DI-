import { resolve4, resolveMx } from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';

/**
 * Pluggable mail provider for transactional email (verification/reset).
 * Supports real zero-dependency Node TLS/STARTTLS SMTP (including QQ Mail & Gmail auto-detection).
 * IMPORTANT: No real email is sent without configured SMTP credentials.
 * Never fabricates successful delivery.
 */
export interface MailSendResult {
  success: boolean;
  provider: string;
  blocked?: boolean;
  messageId?: string;
  error?: string;
}

export interface MailProvider {
  id: string;
  isConfigured(): boolean;
  send(to: string, subject: string, text: string, html?: string): Promise<MailSendResult>;
}

export interface EmailDomainVerificationResult {
  ok: boolean;
  domain: string;
  providerLabel: string;
  mxVerified?: boolean;
  error?: string;
}

const DISPOSABLE_OR_FAKE_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'test.org',
  'localhost',
  'invalid',
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'tempmail.com',
  'temp-mail.org',
  '10minutemail.com',
  '10minutemail.net',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.cc',
  'getnada.com',
  'mohmal.com',
]);

const KNOWN_MAJOR_PROVIDERS: Record<string, string> = {
  'gmail.com': 'Google Gmail',
  'googlemail.com': 'Google Gmail',
  'qq.com': 'QQ 邮箱',
  'vip.qq.com': 'QQ 邮箱',
  'foxmail.com': 'QQ Foxmail',
  '163.com': '网易 163 邮箱',
  '126.com': '网易 126 邮箱',
  'yeah.net': '网易 Yeah 邮箱',
  'outlook.com': 'Microsoft Outlook',
  'hotmail.com': 'Microsoft Hotmail',
  'live.com': 'Microsoft Live',
  'msn.com': 'Microsoft MSN',
  'icloud.com': 'Apple iCloud',
  'me.com': 'Apple iCloud',
  'mac.com': 'Apple iCloud',
  'yahoo.com': 'Yahoo Mail',
  'proton.me': 'Proton Mail',
  'protonmail.com': 'Proton Mail',
  'sina.com': '新浪邮箱',
  'aliyun.com': '阿里云邮箱',
};

const mxCache = new Map<string, { ok: boolean; expiresAt: number }>();
const MX_CACHE_MAX = 500;
// 审查第 5 批④：缓存条数上限（超限淘汰最旧条目，Map 按插入序）
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (!map.has(key) && map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}


function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS_TIMEOUT')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const GOOGLE_EMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
const QQ_EMAIL_DOMAINS = new Set(['qq.com', 'vip.qq.com', 'foxmail.com']);

export interface NormalizedAuthAccount {
  ok: boolean;
  email: string;
  provider: 'google' | 'qq' | null;
  providerLabel: string;
  error?: string;
}

/**
 * Strictly allows ONLY Google (Gmail) and QQ (QQ number / QQ Mail / Foxmail) accounts.
 * Pure 5-12 digit QQ numbers are normalized automatically to `<qq>@qq.com`.
 */
export function normalizeGoogleOrQQAccount(
  rawInput: string,
  expectedProvider?: 'google' | 'qq'
): NormalizedAuthAccount {
  const raw = String(rawInput || '').trim().toLowerCase();
  if (!raw) {
    return {
      ok: false,
      email: '',
      provider: null,
      providerLabel: '',
      error: expectedProvider === 'qq'
        ? '请输入 QQ 号或 QQ 邮箱（例如 123456789 或 123456789@qq.com）。'
        : expectedProvider === 'google'
          ? '请输入 Google 邮箱（例如 yourname@gmail.com）。'
          : '请输入 Google 邮箱（@gmail.com）或 QQ 账号（QQ 号 / @qq.com）。',
    };
  }

  let email = raw;
  if (/^[1-9]\d{4,11}$/.test(raw)) {
    email = `${raw}@qq.com`;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return {
      ok: false,
      email: '',
      provider: null,
      providerLabel: '',
      error: expectedProvider === 'qq'
        ? 'QQ 账号格式无效，请输入 5-12 位 QQ 号或 @qq.com / @foxmail.com 邮箱。'
        : '账号格式无效，仅支持 Google 邮箱（@gmail.com）或 QQ 账号（QQ 号 / @qq.com）。',
    };
  }

  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (GOOGLE_EMAIL_DOMAINS.has(domain)) {
    if (expectedProvider === 'qq') {
      return {
        ok: false,
        email: '',
        provider: null,
        providerLabel: '',
        error: '当前选择的是 QQ 账号登录，请切换到 Google 账号标签或输入 QQ 邮箱。',
      };
    }
    return { ok: true, email, provider: 'google', providerLabel: 'Google 账号 (Gmail)' };
  }

  if (QQ_EMAIL_DOMAINS.has(domain)) {
    if (expectedProvider === 'google') {
      return {
        ok: false,
        email: '',
        provider: null,
        providerLabel: '',
        error: '当前选择的是 Google 账号登录，请切换到 QQ 账号标签或输入 Gmail 邮箱。',
      };
    }
    return { ok: true, email, provider: 'qq', providerLabel: 'QQ 账号 (QQ 邮箱)' };
  }

  return {
    ok: false,
    email: '',
    provider: null,
    providerLabel: '',
    error: '仅支持 Google 账号（@gmail.com）和 QQ 账号（QQ 号 / @qq.com / @foxmail.com）登录。',
  };
}

export function detectEmailProviderLabel(email: string): { domain: string; providerLabel: string } {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  const domain = atIdx >= 0 ? clean.slice(atIdx + 1) : '';
  const providerLabel = KNOWN_MAJOR_PROVIDERS[domain] || (domain ? `${domain}` : '未知邮箱');
  return { domain, providerLabel };
}

/**
 * Verifies email format, blocks fake/disposable domains, and checks real DNS MX records.
 */
export async function verifyEmailDomainReal(email: string): Promise<EmailDomainVerificationResult> {
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || clean.length > 254) {
    return {
      ok: false,
      domain: '',
      providerLabel: '',
      error: '请输入格式正确的 Google 邮箱或 QQ 邮箱地址。',
    };
  }

  const { domain, providerLabel } = detectEmailProviderLabel(clean);
  if (!domain || DISPOSABLE_OR_FAKE_DOMAINS.has(domain) || domain.endsWith('.local') || domain.endsWith('.invalid')) {
    return {
      ok: false,
      domain,
      providerLabel,
      error: '不允许使用临时或测试邮箱域名，请使用真实的 Gmail、QQ 邮箱或其他有效邮箱。',
    };
  }

  const cached = mxCache.get(domain);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ok
      ? { ok: true, domain, providerLabel, mxVerified: true }
      : { ok: false, domain, providerLabel, mxVerified: false, error: '该邮箱域名无法接收邮件，请检查邮箱拼写或更换 Gmail / QQ 邮箱。' };
  }

  try {
    const records = await withTimeout(resolveMx(domain), 2500);
    if (Array.isArray(records) && records.length > 0 && records.some((r) => Boolean(r.exchange))) {
      setBoundedCache(mxCache, domain, { ok: true, expiresAt: Date.now() + 10 * 60 * 1000 }, MX_CACHE_MAX);
      return { ok: true, domain, providerLabel, mxVerified: true };
    }
    // RFC 5321 fallback: domain with A record can still receive mail
    const aRecords = await withTimeout(resolve4(domain), 2000).catch(() => []);
    if (Array.isArray(aRecords) && aRecords.length > 0) {
      setBoundedCache(mxCache, domain, { ok: true, expiresAt: Date.now() + 10 * 60 * 1000 }, MX_CACHE_MAX);
      return { ok: true, domain, providerLabel, mxVerified: true };
    }
    setBoundedCache(mxCache, domain, { ok: false, expiresAt: Date.now() + 2 * 60 * 1000 }, MX_CACHE_MAX);
    return {
      ok: false,
      domain,
      providerLabel,
      mxVerified: false,
      error: '该邮箱域名没有有效的邮件接收服务器（MX 记录），请使用真实邮箱。',
    };
  } catch (err: any) {
    const code = String(err?.code || err?.message || '');
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'EBADNAME') {
      setBoundedCache(mxCache, domain, { ok: false, expiresAt: Date.now() + 2 * 60 * 1000 }, MX_CACHE_MAX);
      return {
        ok: false,
        domain,
        providerLabel,
        mxVerified: false,
        error: '该邮箱域名不存在或无法接收邮件，请检查拼写或使用真实的 Gmail / QQ 邮箱。',
      };
    }
    // Transient DNS timeout / restricted sandbox: allow well-known real providers gracefully
    if (KNOWN_MAJOR_PROVIDERS[domain]) {
      return { ok: true, domain, providerLabel, mxVerified: false };
    }
    return { ok: true, domain, providerLabel, mxVerified: false };
  }
}

interface ResolvedSmtpConfig {
  host: string;
  port: number;
  portPinned: boolean;
  secure: boolean;
  user: string;
  pass: string;
  fromHeader: string;
  envelopeFrom: string;
}

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeHeader(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function formatFromHeader(rawFrom: string, fallbackAddr: string): { fromHeader: string; envelopeFrom: string } {
  const clean = sanitizeHeaderValue(rawFrom);
  const match = /^(.*?)<([^<>\s]+@[^<>\s]+)>$/.exec(clean);
  if (match) {
    const display = match[1].trim().replace(/^["']|["']$/g, '');
    const addr = match[2].trim();
    const encodedDisplay = display ? `${encodeMimeHeader(display)} ` : '';
    return { fromHeader: `${encodedDisplay}<${addr}>`, envelopeFrom: addr };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { fromHeader: `EARTH ONE <${clean}>`, envelopeFrom: clean };
  }
  const addr = sanitizeHeaderValue(fallbackAddr);
  return { fromHeader: `EARTH ONE <${addr}>`, envelopeFrom: addr };
}

function wrapBase64(input: string): string {
  const b64 = Buffer.from(input, 'utf8').toString('base64');
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

const PLACEHOLDER_TOKENS = new Set([
  'x', 'xx', 'xxx', 'none', 'null', 'undefined', 'placeholder', 'changeme', 'todo', 'test', 'dummy', 'fake', 'n/a', 'na',
]);

function isPlaceholderSecret(value: string): boolean {
  const clean = sanitizeHeaderValue(value);
  if (!clean || clean.length < 2) return true;
  const lower = clean.toLowerCase();
  if (PLACEHOLDER_TOKENS.has(lower)) return true;
  if (lower.startsWith('my_') || lower.startsWith('your_') || (clean.startsWith('<') && clean.endsWith('>'))) {
    return true;
  }
  return false;
}

function isValidSmtpHost(host: string): boolean {
  if (isPlaceholderSecret(host)) return false;
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '::1') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) return true;
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(lower);
}

// Boss 后台保存的邮件凭据（存服务器数据文件）；环境变量优先，未设置时用这里的值
let mailCredentialsOverride: { user: string; pass: string } | null = null;

export function setMailCredentialsOverride(creds: { user?: string; pass?: string } | null): void {
  const user = String(creds?.user || '').trim();
  const pass = String(creds?.pass || '').trim();
  mailCredentialsOverride = user || pass ? { user, pass } : null;
}

function resolveSmtpConfig(): ResolvedSmtpConfig | null {
  const rawUser = sanitizeHeaderValue(process.env.SMTP_USER || mailCredentialsOverride?.user || '');
  const user = isPlaceholderSecret(rawUser) ? '' : rawUser;
  const rawPassEnv = String(process.env.SMTP_PASS || mailCredentialsOverride?.pass || '').trim();
  const rawPass = isPlaceholderSecret(rawPassEnv) ? '' : rawPassEnv;
  const rawHost = sanitizeHeaderValue(process.env.SMTP_HOST || '');
  // Ignore single-char/placeholder SMTP_HOST values (e.g. "x") so auto-detection from SMTP_USER still works
  let host = isValidSmtpHost(rawHost) ? rawHost : '';
  const portEnv = String(process.env.SMTP_PORT || '').trim();
  const portPinned = Boolean(portEnv && /^\d+$/.test(portEnv) && Number(portEnv) > 0 && Number(portEnv) <= 65535);
  let port = portPinned ? Number(portEnv) : 0;
  const rawSecureEnv = String(process.env.SMTP_SECURE || '').trim().toLowerCase();
  const hasExplicitSecure = rawSecureEnv === 'true' || rawSecureEnv === '1' || rawSecureEnv === 'false' || rawSecureEnv === '0';
  let secure = rawSecureEnv === 'true' || rawSecureEnv === '1';

  // Auto-detect QQ Mail / Gmail / 163 / Outlook SMTP hosts when user/pass are supplied
  if (!host && user) {
    const lowerUser = user.toLowerCase();
    if (lowerUser.endsWith('@qq.com') || lowerUser.endsWith('@foxmail.com') || lowerUser.endsWith('@vip.qq.com')) {
      host = 'smtp.qq.com';
      if (!port) port = 465;
      if (!hasExplicitSecure) secure = true;
    } else if (lowerUser.endsWith('@gmail.com') || lowerUser.endsWith('@googlemail.com')) {
      host = 'smtp.gmail.com';
      if (!port) port = 465;
      if (!hasExplicitSecure) secure = true;
    } else if (lowerUser.endsWith('@163.com') || lowerUser.endsWith('@126.com')) {
      host = lowerUser.endsWith('@126.com') ? 'smtp.126.com' : 'smtp.163.com';
      if (!port) port = 465;
      if (!hasExplicitSecure) secure = true;
    } else if (lowerUser.endsWith('@outlook.com') || lowerUser.endsWith('@hotmail.com') || lowerUser.endsWith('@live.com')) {
      host = 'smtp-mail.outlook.com';
      if (!port) port = 587;
      if (!hasExplicitSecure) secure = false;
    }
  }

  if (!host || !isValidSmtpHost(host)) return null;

  const isGmailHost = host.toLowerCase().includes('gmail.com');
  const isStrictEnvelopeHost =
    host.toLowerCase().includes('qq.com') ||
    host.toLowerCase().includes('163.com') ||
    host.toLowerCase().includes('126.com') ||
    isGmailHost ||
    host.toLowerCase().includes('outlook.com');

  const pass = isGmailHost ? rawPass.replace(/\s+/g, '') : rawPass;

  if (!port) port = secure ? 465 : 587;
  if (!hasExplicitSecure && port === 465) secure = true;

  const rawFromEnv = sanitizeHeaderValue(process.env.MAIL_FROM || '');
  const rawFrom = (!isPlaceholderSecret(rawFromEnv) && rawFromEnv.includes('@')) ? rawFromEnv : user;
  if (!rawFrom || !rawFrom.includes('@')) return null;
  if (isStrictEnvelopeHost && (!user || !pass)) {
    return null;
  }

  // QQ / 163 / Gmail reject MAIL FROM when it differs from the authenticated SMTP_USER.
  let parsed = formatFromHeader(rawFrom, user);
  if (isStrictEnvelopeHost && user && parsed.envelopeFrom.toLowerCase() !== user.toLowerCase()) {
    const displayMatch = /^(.*?)<[^>]+>$/.exec(rawFrom);
    const display = displayMatch?.[1]?.trim().replace(/^["']|["']$/g, '') || 'EARTH ONE';
    parsed = {
      fromHeader: `${encodeMimeHeader(display)} <${user}>`,
      envelopeFrom: user,
    };
  }

  return {
    host,
    port,
    portPinned,
    secure,
    user,
    pass,
    fromHeader: parsed.fromHeader,
    envelopeFrom: parsed.envelopeFrom,
  };
}

function escapeDotStuffing(body: string): string {
  return body
    .replace(/\r?\n/g, '\r\n')
    .replace(/^\./gm, '..');
}

function formatSmtpError(err: any, cfg: ResolvedSmtpConfig): string {
  const raw = String(err?.message || err || 'SMTP 邮件发送失败');
  const lower = raw.toLowerCase();
  if (lower.includes('(535)') || lower.includes('535 ') || lower.includes('authentication failed') || lower.includes('invalid login') || lower.includes('username and password not accepted')) {
    if (cfg.host.includes('qq.com')) {
      return 'QQ 邮箱 SMTP 认证失败（535）：请确认 SMTP_PASS 填写的是 QQ 邮箱设置中生成的 16 位「POP3/SMTP 授权码」（而非 QQ 登录密码），且已开启 SMTP 服务。';
    }
    if (cfg.host.includes('gmail.com')) {
      return 'Gmail SMTP 认证失败（535）：请确认已开启 Google 两步验证，并将 SMTP_PASS 设置为 16 位「应用专用密码 (App Password)」（而非 Gmail 登录密码）。';
    }
    return `SMTP 登录认证失败（535）：请检查 SMTP_USER 与 SMTP_PASS 授权码是否正确。（${raw}）`;
  }
  if (lower.includes('timed out') || lower.includes('etimedout') || lower.includes('econnrefused') || lower.includes('enetunreach') || lower.includes('ehostunreach')) {
    return `无法连接邮件服务器 ${cfg.host}:${cfg.port}（网络超时或云平台限制了 SMTP 端口）。建议在环境变量中改用 HTTPS 邮件接口（RESEND_API_KEY 或 BREVO_API_KEY）以确保 443 端口稳定投递。`;
  }
  return raw;
}

async function sendViaNativeSmtp(
  cfg: ResolvedSmtpConfig,
  to: string,
  subject: string,
  text: string,
  html?: string
): Promise<{ messageId: string }> {
  const cleanTo = sanitizeHeaderValue(to);
  const cleanSubject = sanitizeHeaderValue(subject);

  return new Promise((resolve, reject) => {
    let socket: net.Socket | tls.TLSSocket = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, rejectUnauthorized: true })
      : net.createConnection({ host: cfg.host, port: cfg.port });

    socket.setTimeout(15_000);

    let buffer = '';
    let settled = false;
    let currentResolver: ((resp: { code: number; lines: string[] }) => void) | null = null;
    let currentRejecter: ((err: Error) => void) | null = null;
    let pendingLines: string[] = [];
    const responseQueue: Array<{ code: number; lines: string[] }> = [];

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {}
      if (currentRejecter) {
        const r = currentRejecter;
        currentResolver = null;
        currentRejecter = null;
        r(err);
      } else {
        reject(err);
      }
    };

    const attachSocketHandlers = (sock: net.Socket | tls.TLSSocket) => {
      sock.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx = buffer.indexOf('\n');
        while (idx !== -1) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          idx = buffer.indexOf('\n');
          if (!line) continue;
          pendingLines.push(line);
          const match = /^(\d{3})([ -])/.exec(line);
          if (match && match[2] === ' ') {
            const resp = { code: Number(match[1]), lines: pendingLines };
            pendingLines = [];
            if (currentResolver) {
              const r = currentResolver;
              currentResolver = null;
              currentRejecter = null;
              r(resp);
            } else {
              responseQueue.push(resp);
            }
          }
        }
      });

      sock.on('error', (err) => finishError(err instanceof Error ? err : new Error(String(err))));
      sock.on('timeout', () => finishError(new Error('SMTP connection timed out')));
      sock.on('close', () => {
        if (!settled) finishError(new Error('SMTP connection closed unexpectedly'));
      });
    };

    attachSocketHandlers(socket);

    const readResponse = () => {
      const queued = responseQueue.shift();
      if (queued) return Promise.resolve(queued);
      return new Promise<{ code: number; lines: string[] }>((res, rej) => {
        currentResolver = res;
        currentRejecter = rej;
      });
    };

    const sendCommand = async (cmd: string, expectedCodes: number[]) => {
      const respPromise = readResponse();
      socket.write(`${cmd}\r\n`);
      const resp = await respPromise;
      if (!expectedCodes.includes(resp.code)) {
        throw new Error(`SMTP rejected command (${resp.code}): ${resp.lines.join(' | ')}`);
      }
      return resp;
    };

    (async () => {
      const greeting = await readResponse();
      if (greeting.code !== 220) {
        throw new Error(`SMTP greeting failed (${greeting.code}): ${greeting.lines.join(' | ')}`);
      }

      const ehloDomain = cfg.envelopeFrom.split('@')[1] || 'earth-one.app';
      let ehlo = await sendCommand(`EHLO ${ehloDomain}`, [250]);

      if (!cfg.secure && ehlo.lines.some((l) => l.toUpperCase().includes('STARTTLS'))) {
        await sendCommand('STARTTLS', [220]);
        socket.removeAllListeners('data');
        socket.removeAllListeners('error');
        socket.removeAllListeners('timeout');
        socket.removeAllListeners('close');
        buffer = '';
        pendingLines = [];
        const tlsSocket = tls.connect({
          socket,
          servername: cfg.host,
          rejectUnauthorized: true,
        });
        await new Promise<void>((res, rej) => {
          const onErr = (err: Error) => {
            tlsSocket.removeListener('secureConnect', onConnect);
            rej(err);
          };
          const onConnect = () => {
            tlsSocket.removeListener('error', onErr);
            res();
          };
          tlsSocket.once('error', onErr);
          tlsSocket.once('secureConnect', onConnect);
        });
        socket = tlsSocket;
        socket.setTimeout(15_000);
        attachSocketHandlers(socket);
        ehlo = await sendCommand(`EHLO ${ehloDomain}`, [250]);
      }

      if (cfg.user && cfg.pass) {
        const authLine = ehlo.lines.find((l) => /AUTH[\s=]/i.test(l))?.toUpperCase() || '';
        const supportsLogin = authLine.includes('LOGIN') || !authLine;
        const supportsPlain = authLine.includes('PLAIN');

        if (!supportsLogin && supportsPlain) {
          const plainToken = Buffer.from(`\u0000${cfg.user}\u0000${cfg.pass}`, 'utf8').toString('base64');
          await sendCommand(`AUTH PLAIN ${plainToken}`, [235]);
        } else {
          await sendCommand('AUTH LOGIN', [334]);
          await sendCommand(Buffer.from(cfg.user, 'utf8').toString('base64'), [334]);
          await sendCommand(Buffer.from(cfg.pass, 'utf8').toString('base64'), [235]);
        }
      }

      await sendCommand(`MAIL FROM:<${cfg.envelopeFrom}>`, [250]);
      await sendCommand(`RCPT TO:<${cleanTo}>`, [250, 251]);
      await sendCommand('DATA', [354]);

      const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2, 10)}@${ehloDomain}>`;
      const dateHeader = new Date().toUTCString();
      const boundary = `----earth_one_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

      const headers = [
        `From: ${cfg.fromHeader}`,
        `To: <${cleanTo}>`,
        `Subject: ${encodeMimeHeader(cleanSubject)}`,
        `Date: ${dateHeader}`,
        `Message-ID: ${messageId}`,
        'MIME-Version: 1.0',
      ];

      let payload = '';
      if (html) {
        headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
        payload = [
          ...headers,
          '',
          `--${boundary}`,
          'Content-Type: text/plain; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          wrapBase64(text),
          `--${boundary}`,
          'Content-Type: text/html; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          wrapBase64(html),
          `--${boundary}--`,
          '',
        ].join('\r\n');
      } else {
        headers.push('Content-Type: text/plain; charset=UTF-8');
        headers.push('Content-Transfer-Encoding: base64');
        payload = [...headers, '', wrapBase64(text), ''].join('\r\n');
      }

      const dataRespPromise = readResponse();
      socket.write(`${escapeDotStuffing(payload)}\r\n.\r\n`);
      const dataResp = await dataRespPromise;
      if (dataResp.code !== 250) {
        throw new Error(`SMTP DATA rejected (${dataResp.code}): ${dataResp.lines.join(' | ')}`);
      }

      try {
        await sendCommand('QUIT', [221, 250]);
      } catch {
        // Ignore non-fatal QUIT error after message acceptance
      }

      settled = true;
      socket.end();
      resolve({ messageId });
    })().catch((err) => {
      finishError(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

class UnconfiguredMailProvider implements MailProvider {
  id = 'unconfigured';
  isConfigured() {
    return false;
  }
  async send(): Promise<MailSendResult> {
    return {
      success: false,
      provider: this.id,
      blocked: true,
      error: '服务端尚未配置邮件发送凭据（请在环境变量/Secrets 中设置 SMTP_USER + SMTP_PASS、RESEND_API_KEY 或 BREVO_API_KEY）。您也可以直接切换「密码登录 / 注册」进入系统。',
    };
  }
}

class SmtpMailProvider implements MailProvider {
  id = 'smtp';
  isConfigured() {
    return Boolean(resolveSmtpConfig());
  }
  async send(to: string, subject: string, text: string, html?: string): Promise<MailSendResult> {
    const cfg = resolveSmtpConfig();
    if (!cfg) {
      return {
        success: false,
        provider: this.id,
        blocked: true,
        error: 'SMTP 邮件凭据未配置完整（需要 SMTP_USER 与 SMTP_PASS，支持自动识别 smtp.qq.com 与 smtp.gmail.com）。',
      };
    }

    try {
      const { messageId } = await sendViaNativeSmtp(cfg, to, subject, text, html);
      return { success: true, provider: this.id, messageId };
    } catch (e: any) {
      const msg = String(e?.message || '');
      const isConnectFailure = /timed out|ETIMEDOUT|ECONNREFUSED|ECONNRESET|closed unexpectedly/i.test(msg);
      // Automatic fallback from SMTPS 465 to STARTTLS 587 when port wasn't explicitly pinned
      if (!cfg.portPinned && cfg.port === 465 && isConnectFailure) {
        try {
          const fallbackCfg: ResolvedSmtpConfig = { ...cfg, port: 587, secure: false };
          const { messageId } = await sendViaNativeSmtp(fallbackCfg, to, subject, text, html);
          return { success: true, provider: this.id, messageId };
        } catch (fallbackErr: any) {
          return {
            success: false,
            provider: this.id,
            blocked: false,
            error: formatSmtpError(fallbackErr, cfg),
          };
        }
      }
      return {
        success: false,
        provider: this.id,
        blocked: false,
        error: formatSmtpError(e, cfg),
      };
    }
  }
}

class ResendMailProvider implements MailProvider {
  id = 'resend';
  isConfigured() {
    const key = String(process.env.RESEND_API_KEY || '').trim();
    return !isPlaceholderSecret(key) && key.length >= 8;
  }
  async send(to: string, subject: string, text: string, html?: string): Promise<MailSendResult> {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    const rawFrom = sanitizeHeaderValue(process.env.MAIL_FROM || '');
    const from = (!isPlaceholderSecret(rawFrom) && rawFrom.includes('@')) ? rawFrom : 'EARTH ONE <onboarding@resend.dev>';
    if (isPlaceholderSecret(apiKey) || apiKey.length < 8) {
      return { success: false, provider: this.id, blocked: true, error: 'RESEND_API_KEY 未配置。' };
    }
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [sanitizeHeaderValue(to)],
          subject: sanitizeHeaderValue(subject),
          text,
          ...(html ? { html } : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });
      const json: any = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.id) {
        const rawErr = String(json?.message || `邮件发送失败 (HTTP ${resp.status})`);
        if (resp.status === 403 && /only send testing emails to your own email/i.test(rawErr)) {
          return {
            success: false,
            provider: this.id,
            blocked: false,
            error: 'Resend 当前处于测试发信模式（onboarding@resend.dev），仅允许发往 Resend 注册邮箱本人。请在 Resend 后台验证自定义发信域名并设置 MAIL_FROM，或改用 SMTP / BREVO_API_KEY。',
          };
        }
        return {
          success: false,
          provider: this.id,
          blocked: false,
          error: rawErr,
        };
      }
      return { success: true, provider: this.id, messageId: String(json.id) };
    } catch (e: any) {
      return { success: false, provider: this.id, blocked: false, error: e?.message || 'Resend 邮件发送失败' };
    }
  }
}

class BrevoMailProvider implements MailProvider {
  id = 'brevo';
  isConfigured() {
    const key = String(process.env.BREVO_API_KEY || '').trim();
    const sender = sanitizeHeaderValue(process.env.MAIL_FROM || process.env.SMTP_USER || '');
    return !isPlaceholderSecret(key) && key.length >= 8 && !isPlaceholderSecret(sender) && sender.includes('@');
  }
  async send(to: string, subject: string, text: string, html?: string): Promise<MailSendResult> {
    const apiKey = String(process.env.BREVO_API_KEY || '').trim();
    const rawSender = sanitizeHeaderValue(process.env.MAIL_FROM || process.env.SMTP_USER || '');
    if (isPlaceholderSecret(apiKey) || apiKey.length < 8 || isPlaceholderSecret(rawSender) || !rawSender.includes('@')) {
      return { success: false, provider: this.id, blocked: true, error: 'BREVO_API_KEY 或发件人邮箱 MAIL_FROM 未配置。' };
    }
    const parsed = formatFromHeader(rawSender, rawSender);
    const nameMatch = /^(.*?)<[^>]+>$/.exec(rawSender);
    const senderName = nameMatch?.[1]?.trim().replace(/^["']|["']$/g, '') || 'EARTH ONE';
    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: parsed.envelopeFrom },
          to: [{ email: sanitizeHeaderValue(to) }],
          subject: sanitizeHeaderValue(subject),
          textContent: text,
          ...(html ? { htmlContent: html } : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });
      const json: any = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.messageId) {
        return {
          success: false,
          provider: this.id,
          blocked: false,
          error: json?.message || `Brevo 邮件发送失败 (HTTP ${resp.status})`,
        };
      }
      return { success: true, provider: this.id, messageId: String(json.messageId) };
    } catch (e: any) {
      return { success: false, provider: this.id, blocked: false, error: e?.message || 'Brevo 邮件发送失败' };
    }
  }
}

export function getMailProvider(): MailProvider {
  const p = (process.env.MAIL_PROVIDER || '').toLowerCase();
  const resend = new ResendMailProvider();
  const hasResend = resend.isConfigured();
  const brevo = new BrevoMailProvider();
  const hasBrevo = brevo.isConfigured();
  const hasSmtp = Boolean(resolveSmtpConfig());

  if (p === 'resend' && hasResend) return resend;
  if (p === 'brevo' && hasBrevo) return brevo;
  if (p === 'smtp' && hasSmtp) return new SmtpMailProvider();
  // Auto-detect configured provider (prefer HTTPS APIs first in cloud runtimes, then SMTP)
  if (hasResend) return resend;
  if (hasBrevo) return brevo;
  if (hasSmtp) return new SmtpMailProvider();
  return new UnconfiguredMailProvider();
}

export function mailStatus() {
  const provider = getMailProvider();
  const cfg = resolveSmtpConfig();
  return {
    provider: provider.id,
    configured: provider.isConfigured(),
    smtpHostHint:
      provider.id === 'resend'
        ? 'api.resend.com'
        : provider.id === 'brevo'
          ? 'api.brevo.com'
          : cfg
            ? `${cfg.host}:${cfg.port}`
            : null,
    supportsGmailAndQQ: true,
  };
}
