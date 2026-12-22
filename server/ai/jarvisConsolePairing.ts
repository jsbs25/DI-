/**
 * J.A.R.V.I.S. 「控机台」 Short-Lived Encrypted Mac Pairing Engine
 *
 * Generates a 10-minute AES-256-GCM encrypted pairing ticket for owner-authorized Mac connection:
 *  - `POST /api/jarvis/console/pair-session`: mints a short-lived encrypted code + one-line terminal command + `.command` launcher URL.
 *  - `GET /api/jarvis/console/setup.sh?code=...`: validates/decrypts the code and streams a clean macOS bootstrap script
 *    that writes `~/.one-jarvis/bridge-token.txt` (chmod 600), downloads daemon v4.0, installs LaunchAgent auto-start,
 *    and connects outbound WSS so the Console UI flips to "已连接" automatically in ~2 seconds!
 *  - `GET /api/jarvis/console/connect-mac.command?code=...`: downloadable double-click Terminal launcher (zero pasting!).
 */
import crypto from 'node:crypto';
import { getJarvisDerivedSecret, isAllowedPublicOrigin } from './jarvisSecurity.ts';

const PAIR_TTL_MS = 10 * 60 * 1000; // 10 minutes short-lived encrypted ticket

interface PairRecord {
  nonce: string;
  bridgeToken: string;
  expiresAt: number;
  createdAt: number;
  usedAt?: number;
  revoked?: boolean;
}

const activeTickets = new Map<string, PairRecord>();

function getAesKey(): Buffer {
  return getJarvisDerivedSecret('console-pair-aes');
}

function pruneExpiredTickets(): void {
  const now = Date.now();
  for (const [k, rec] of activeTickets) {
    if (rec.expiresAt <= now) activeTickets.delete(k);
  }
  if (activeTickets.size > 400) {
    const entries = [...activeTickets.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (const [k] of entries.slice(0, activeTickets.size - 300)) {
      activeTickets.delete(k);
    }
  }
}

export function createShortLivedPairSession(opts: {
  existingBridgeToken?: string;
  origin: string;
}): {
  code: string;
  bridgeToken: string;
  expiresAt: number;
  ttlSeconds: number;
  terminalCommand: string;
  commandFileUrl: string;
} {
  pruneExpiredTickets();
  const cleanExisting = String(opts.existingBridgeToken || '').trim();
  const bridgeToken =
    cleanExisting.length >= 16 && /^[a-zA-Z0-9_-]{16,128}$/.test(cleanExisting)
      ? cleanExisting
      : crypto.randomBytes(20).toString('hex');

  const nonce = crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  const expiresAt = now + PAIR_TTL_MS;

  activeTickets.set(nonce, { nonce, bridgeToken, expiresAt, createdAt: now });

  const payload = JSON.stringify({ n: nonce, t: bridgeToken, e: expiresAt });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const enc = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const code = `e1_${Buffer.concat([iv, tag, enc]).toString('base64url')}`;

  const cleanOrigin = opts.origin.replace(/\/+$/, '');
  const setupUrl = `${cleanOrigin}/api/jarvis/console/setup.sh?code=${encodeURIComponent(code)}`;
  const terminalCommand = `curl -fsSL "${setupUrl}" | bash`;
  const commandFileUrl = `/api/jarvis/console/connect-mac.command?code=${encodeURIComponent(code)}`;

  return {
    code,
    bridgeToken,
    expiresAt,
    ttlSeconds: Math.round(PAIR_TTL_MS / 1000),
    terminalCommand,
    commandFileUrl,
  };
}

export function verifyShortLivedPairCode(
  code: string,
  opts?: { consume?: boolean },
): { ok: true; bridgeToken: string; expiresAt: number; nonce: string } | { ok: false; error: string } {
  pruneExpiredTickets();
  const raw = String(code || '').trim();
  if (!raw.startsWith('e1_')) {
    return { ok: false, error: '无效的加密配对码格式。' };
  }
  try {
    const buf = Buffer.from(raw.slice(3), 'base64url');
    if (buf.length < 32) return { ok: false, error: '加密配对码不完整。' };
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(tag);
    const jsonStr = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(jsonStr) as { n?: string; t?: string; e?: number };
    if (!parsed?.n || !parsed?.t || typeof parsed.e !== 'number') {
      return { ok: false, error: '加密配对载荷无效。' };
    }
    if (Date.now() > parsed.e) {
      return { ok: false, error: '该专属加密配置指令已过期（超过 10 分钟），请在控机台重新点击「连接我的 Mac」生成新指令。' };
    }
    // Single-use nonce enforcement & server-side revocation check!
    const ticket = activeTickets.get(parsed.n);
    if (!ticket) {
      return { ok: false, error: '该配对码已失效或已被使用，请在控机台重新生成一次性配对指令。' };
    }
    if (ticket.revoked) {
      return { ok: false, error: '该配对码已被手动吊销，请重新生成。' };
    }
    if (ticket.usedAt) {
      return { ok: false, error: '该一次性配对码已被使用过，禁止重复使用。' };
    }
    if (opts?.consume !== false) {
      ticket.usedAt = Date.now();
    }
    return { ok: true, bridgeToken: parsed.t, expiresAt: parsed.e, nonce: parsed.n };
  } catch {
    return { ok: false, error: '加密配对码校验失败或已失效，请在控机台重新生成。' };
  }
}

export function revokePairTicket(nonce: string): boolean {
  const rec = activeTickets.get(String(nonce || '').trim());
  if (!rec) return false;
  rec.revoked = true;
  return true;
}

export function buildMacBootstrapScript(opts: {
  origin: string;
  bridgeToken: string;
}): string {
  const rawOrigin = String(opts.origin || '').trim().replace(/\/+$/, '');
  if (!isAllowedPublicOrigin(rawOrigin)) {
    throw new Error('Blocked untrusted origin while generating Mac bootstrap script');
  }
  const safeOrigin = rawOrigin;
  const safeToken = opts.bridgeToken.replace(/[^a-zA-Z0-9_-]/g, '');

  return `#!/bin/bash
set -euo pipefail

echo ""
echo "======================================================"
echo "  EARTH ONE · 控机台 — Mac 加密连接与原生引擎安装 (v4.0)"
echo "======================================================"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "❌ 当前脚本仅适配 macOS 苹果电脑。"
  exit 1
fi

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "❌ 未检测到 Node.js，请先安装 Node.js（推荐：brew install node 或访问 https://nodejs.org），再重新运行此指令。"
  exit 1
fi

INSTALL_DIR="$HOME/.one-jarvis"
PLIST_PATH="$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist"
mkdir -p "$INSTALL_DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$INSTALL_DIR"

echo "▸ [1/4] 写入您的专属加密配对密钥（仅本机可读 chmod 600）..."
printf '%s' "${safeToken}" > "$INSTALL_DIR/bridge-token.txt"
chmod 600 "$INSTALL_DIR/bridge-token.txt"

echo "▸ [2/4] 下载最新 J.A.R.V.I.S. v4.0 原生 Swift 控机引擎..."
curl -fsSL "${safeOrigin}/api/jarvis-desktop/daemon.mjs" -o "$INSTALL_DIR/daemon.mjs"

echo "▸ [3/4] 配置开机自启后台守护（LaunchAgent）与一键卸载脚本..."
cat > "$INSTALL_DIR/uninstall.command" <<'UNEOF'
#!/bin/bash
launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist"
pkill -f "one-jarvis/daemon.mjs" 2>/dev/null || true
rm -rf "$HOME/.one-jarvis"
echo "✓ 已彻底断开并卸载 EARTH ONE Mac 控机后台。"
UNEOF
chmod +x "$INSTALL_DIR/uninstall.command"

cat > "$PLIST_PATH" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.earthone.jarvis.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$INSTALL_DIR/daemon.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>JARVIS_SITE_ORIGIN</key>
    <string>${safeOrigin}</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$INSTALL_DIR/daemon.log</string>
  <key>StandardErrorPath</key>
  <string>$INSTALL_DIR/daemon.err.log</string>
</dict>
</plist>
PLISTEOF

# Cleanly restart any previous daemon and launch via LaunchAgent
launchctl bootout "gui/$(id -u)" "$PLIST_PATH" 2>/dev/null || true
pkill -f "jarvis-desktop/daemon.mjs" 2>/dev/null || true
pkill -f "one-jarvis/daemon.mjs" 2>/dev/null || true
sleep 0.5
launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH" 2>/dev/null || launchctl load -w "$PLIST_PATH" 2>/dev/null || (nohup "$NODE_BIN" "$INSTALL_DIR/daemon.mjs" > "$INSTALL_DIR/daemon.log" 2>&1 &)

echo "▸ [4/4] 正在建立加密长连接并验证状态..."
sleep 1.6
if curl -fsS "http://127.0.0.1:18791/health" >/dev/null 2>&1; then
  echo ""
  echo "✅ 连接成功！EARTH ONE「控机台」已自动识别您的 Mac（v4.0 原生引擎在线）。"
  echo "   以后无需再次配置，开机自动静默连接。如需断开随时双击 ~/.one-jarvis/uninstall.command。"
  echo ""
else
  echo "⚠️ 后台进程已启动，请稍等 2 秒刷新控机台查看连接状态（日志：$INSTALL_DIR/daemon.err.log）。"
fi
`;
}
