/**
 * J.A.R.V.I.S. 「控机台」 Short-Lived Encrypted Mac Pairing Engine
 *
 * Generates a 10-minute AES-256-GCM encrypted pairing ticket for owner-authorized Mac connection:
 *  - `POST /api/jarvis/console/pair-session`: mints a short-lived encrypted code + one-line terminal command + `.command` launcher URL.
 *  - `GET /api/jarvis/console/setup.sh?code=...`: validates/decrypts the code and streams a clean macOS bootstrap script
 *    that writes `~/.one-jarvis/bridge-token.txt` (chmod 600), downloads the current Mac daemon, installs LaunchAgent auto-start,
 *    and connects outbound WSS so the Console UI can verify the paired Mac relay.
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
  // Download and validate before executing: a 404 must be visible and must never pipe an empty body to bash.
  const terminalCommand =
    `script_file="$(mktemp)" && trap 'rm -f "$script_file"' EXIT && curl --fail --show-error --silent --location --retry 2 --retry-delay 1 "${setupUrl}" --output "$script_file" && grep -q "EARTH ONE" "$script_file" && /bin/bash "$script_file"`;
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
echo "  EARTH ONE · 控机台 — Mac 加密连接与原生引擎安装 (v5.3.0)"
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

echo "▸ [1/4] 下载并验证网站当前版本的 J.A.R.V.I.S. v5.3.0 原生控机引擎..."
DAEMON_TMP_DIR="$(mktemp -d "$INSTALL_DIR/daemon-update.XXXXXX")"
DAEMON_TMP="$DAEMON_TMP_DIR/daemon.mjs"
trap 'rm -f "$DAEMON_TMP"; rmdir "$DAEMON_TMP_DIR" 2>/dev/null || true' EXIT
curl --fail --show-error --silent --location --retry 2 --retry-delay 1 \
  "${safeOrigin}/api/jarvis-desktop/daemon.mjs" --output "$DAEMON_TMP"
if [[ ! -s "$DAEMON_TMP" ]]; then
  echo "❌ 下载的 Mac 引擎文件为空，旧版本已保留。"
  exit 1
fi
"$NODE_BIN" --check "$DAEMON_TMP"
if ! grep -q "version: '5.4.0'" "$DAEMON_TMP"; then
  echo "❌ 下载到的引擎版本不是预期的 v5.4.0；为保护现有安装，未替换旧版本。"
  exit 1
fi
mv -f "$DAEMON_TMP" "$INSTALL_DIR/daemon.mjs"

echo "▸ [2/4] 写入您的专属加密配对密钥（仅本机可读 chmod 600）..."
printf '%s' "${safeToken}" > "$INSTALL_DIR/bridge-token.txt"
chmod 600 "$INSTALL_DIR/bridge-token.txt"

OCU_BIN="$(command -v ocu || command -v open-computer-use || true)"
OCU_ENV_XML=""
if [[ -n "$OCU_BIN" ]]; then
  OCU_ENV_XML="    <key>JARVIS_COMPUTER_USE_BIN</key>
    <string>$OCU_BIN</string>
    <key>OPEN_COMPUTER_USE_MACOS_ALLOW_FOREGROUND_INPUT</key>
    <string>1</string>
    <key>OPEN_COMPUTER_USE_ALLOW_GLOBAL_POINTER_FALLBACKS</key>
    <string>1</string>"
fi

PEEKABOO_BIN="$(command -v peekaboo || true)"
PEEKABOO_PKG_BIN="$INSTALL_DIR/vendor/peekaboo/node_modules/@steipete/peekaboo/peekaboo"
if [[ -z "$PEEKABOO_BIN" && -d "/Applications/Peekaboo.app" && "$(command -v npm || true)" ]]; then
  echo "▸ 安装 Peekaboo 贾维斯连接器..."
  npm install --prefix "$INSTALL_DIR/vendor/peekaboo" --no-save --no-audit --no-fund @steipete/peekaboo@4.11.1 >/dev/null 2>&1 || true
  [[ -x "$PEEKABOO_PKG_BIN" ]] && PEEKABOO_BIN="$PEEKABOO_PKG_BIN"
fi
COMPUTER_USE_PROVIDER="ocu"
PEEKABOO_ENV_XML=""
if [[ -n "$PEEKABOO_BIN" ]]; then
  COMPUTER_USE_PROVIDER="peekaboo"
  PEEKABOO_ENV_XML="    <key>JARVIS_PEEKABOO_BIN</key>
    <string>$PEEKABOO_BIN</string>
    <key>JARVIS_PEEKABOO_ALLOW_FOREGROUND</key>
    <string>1</string>"
fi

echo "▸ [3/4] 配置开机自启后台守护（LaunchAgent）、一键自动连接协议与卸载脚本..."
cat > "$INSTALL_DIR/uninstall.command" <<'UNEOF'
#!/bin/bash
GUI_DOMAIN="gui/$(id -u)"
LEGACY_PLIST_PATH="$HOME/Library/LaunchAgents/com.earthone.jarvis-bridge.plist"
launchctl bootout "$GUI_DOMAIN" "$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN" "$LEGACY_PLIST_PATH" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN/com.earthone.jarvis.desktop" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN/com.earthone.jarvis-bridge" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist" "$LEGACY_PLIST_PATH"
for pid in $(/usr/sbin/lsof -tiTCP:18791 -sTCP:LISTEN 2>/dev/null || true); do
  proc_command="$(/bin/ps -p "$pid" -o command= 2>/dev/null || true)"
  case "$proc_command" in
    *"$HOME/.one-jarvis/daemon.mjs"*|*"$HOME/.one-jarvis/app/daemon.mjs"*)
      kill "$pid" 2>/dev/null || true
      ;;
  esac
done
sleep 0.5
# Remove only Jarvis executable/config files; preserve Chrome profile, receipts and all other local data.
rm -f "$HOME/.one-jarvis/daemon.mjs" "$HOME/.one-jarvis/bridge-token.txt" \
  "$HOME/.one-jarvis/mac-mouse" "$HOME/.one-jarvis/mac-control-v4" \
  "$HOME/.one-jarvis/daemon.log" "$HOME/.one-jarvis/daemon.err.log" \
  "$HOME/.one-jarvis/app/daemon.mjs" "$HOME/.one-jarvis/app/ui.html" \
  "$HOME/.one-jarvis/uninstall.command"
echo "✓ Jarvis Mac 控制后台已卸载；浏览器配置与本机执行记录已保留。"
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
    <key>JARVIS_COMPUTER_USE_PROVIDER</key>
    <string>$COMPUTER_USE_PROVIDER</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
$OCU_ENV_XML
$PEEKABOO_ENV_XML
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

# Install lightweight macOS URL-scheme helper (earthone-jarvis://connect) so clicking "连接我的 Mac"
# in the website automatically wakes/reconnects this Mac in <1s with zero Terminal steps!
HELPER_APP="$INSTALL_DIR/JarvisConnect.app"
HELPER_SH="$INSTALL_DIR/handle-uri.sh"
cat > "$HELPER_SH" <<'URIEOF'
#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
INSTALL_DIR="$HOME/.one-jarvis"
PLIST_PATH="$HOME/Library/LaunchAgents/com.earthone.jarvis.desktop.plist"
GUI_DOMAIN="gui/$(id -u)"
RAW_URL="$1"
TOKEN="$(printf '%s' "$RAW_URL" | sed -n 's/.*[?&]token=\\([a-zA-Z0-9_-]*\\).*/\\1/p')"
if [[ -n "$TOKEN" && \${#TOKEN} -ge 16 ]]; then
  OLD_TOKEN="$(cat "$INSTALL_DIR/bridge-token.txt" 2>/dev/null || true)"
  if [[ "$TOKEN" != "$OLD_TOKEN" ]]; then
    printf '%s' "$TOKEN" > "$INSTALL_DIR/bridge-token.txt"
    chmod 600 "$INSTALL_DIR/bridge-token.txt"
    if ! launchctl kickstart -k "$GUI_DOMAIN/com.earthone.jarvis.desktop" 2>/dev/null; then
      launchctl bootstrap "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || true
      launchctl kickstart -k "$GUI_DOMAIN/com.earthone.jarvis.desktop" 2>/dev/null || true
    fi
    exit 0
  fi
fi
if ! curl -fsS --max-time 1 "http://127.0.0.1:18791/health" >/dev/null 2>&1; then
  launchctl bootstrap "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || launchctl kickstart -k "$GUI_DOMAIN/com.earthone.jarvis.desktop" 2>/dev/null || true
fi
URIEOF
chmod +x "$HELPER_SH"
rm -rf "$HELPER_APP"
if ! command -v osacompile >/dev/null 2>&1; then
  echo "❌ 找不到 macOS osacompile，无法注册 earthone-jarvis 一键连接协议；请更新 macOS 开发工具后重新运行配对。"
  exit 1
fi
if ! osacompile -o "$HELPER_APP" -e 'on open location this_URL' -e 'do shell script (quoted form of (POSIX path of (path to home folder) & ".one-jarvis/handle-uri.sh")) & " " & quoted form of this_URL & " >/dev/null 2>&1 &"' -e 'end open location'; then
  echo "❌ macOS 一键连接助手编译失败，未能注册 earthone-jarvis 协议。"
  exit 1
fi
if [[ ! -f "$HELPER_APP/Contents/Info.plist" ]]; then
  echo "❌ 一键连接助手未生成有效的 macOS 应用配置。"
  exit 1
fi
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.earthone.jarvis.connect" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string com.earthone.jarvis.connect" "$HELPER_APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :LSUIElement true" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "$HELPER_APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes array" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0 dict" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLName string EarthOneJarvisConnect" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string earthone-jarvis" "$HELPER_APP/Contents/Info.plist" 2>/dev/null || true
if ! /usr/libexec/PlistBuddy -c "Print :CFBundleURLTypes:0:CFBundleURLSchemes:0" "$HELPER_APP/Contents/Info.plist" 2>/dev/null | grep -Fxq "earthone-jarvis"; then
  echo "❌ 一键连接助手没有正确写入 earthone-jarvis 协议。"
  exit 1
fi
if ! /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$HELPER_APP"; then
  echo "❌ macOS LaunchServices 注册一键连接助手失败。"
  exit 1
fi

# Stop both current and legacy LaunchAgents so an old daemon cannot keep port 18791 or an old token.
GUI_DOMAIN="gui/$(id -u)"
LEGACY_PLIST_PATH="$HOME/Library/LaunchAgents/com.earthone.jarvis-bridge.plist"
launchctl bootout "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN" "$LEGACY_PLIST_PATH" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN/com.earthone.jarvis.desktop" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN/com.earthone.jarvis-bridge" 2>/dev/null || true
rm -f "$LEGACY_PLIST_PATH"

# Stop only a process listening on the Jarvis port and running from our own install directory.
for pid in $(/usr/sbin/lsof -tiTCP:18791 -sTCP:LISTEN 2>/dev/null || true); do
  proc_command="$(/bin/ps -p "$pid" -o command= 2>/dev/null || true)"
  case "$proc_command" in
    *"$HOME/.one-jarvis/daemon.mjs"*|*"$HOME/.one-jarvis/app/daemon.mjs"*)
      kill "$pid" 2>/dev/null || true
      ;;
  esac
done
sleep 1
launchctl bootstrap "$GUI_DOMAIN" "$PLIST_PATH" 2>/dev/null || launchctl load -w "$PLIST_PATH" 2>/dev/null || (nohup "$NODE_BIN" "$INSTALL_DIR/daemon.mjs" > "$INSTALL_DIR/daemon.log" 2>&1 &)

echo "▸ [4/4] 正在验证本机服务与网站远程配对握手..."
local_ready=0
for attempt in $(seq 1 12); do
  if curl -fsS --max-time 3 "http://127.0.0.1:18791/health" >/dev/null 2>&1; then local_ready=1; break; fi
  sleep 1
done
if [[ "$local_ready" -ne 1 ]]; then
  echo "❌ Mac 后台服务没有成功启动。请查看日志：$INSTALL_DIR/daemon.err.log"
  tail -n 20 "$INSTALL_DIR/daemon.err.log" 2>/dev/null || true
  exit 1
fi

# A local /health response is not pairing proof. Require the server to see this exact token over WSS.
remote_ready=0
remote_status=""
for attempt in $(seq 1 24); do
  remote_status="$(curl -fsS --connect-timeout 3 --max-time 5 -H "X-Jarvis-Bridge-Token: ${safeToken}" "${safeOrigin}/api/jarvis/desktop/status" 2>/dev/null || true)"
  if printf "%s" "$remote_status" | grep -Eq '"connected"[[:space:]]*:[[:space:]]*true'; then
    remote_ready=1
    break
  fi
  sleep 1
done

if [[ "$remote_ready" -eq 1 ]]; then
  echo ""
  echo "✅ 远程配对成功！服务器已通过加密长连接识别这台 Mac（控机台应显示绿色「Mac 已连接」）。"
  echo "   以后开机自动连接。如需断开，双击 ~/.one-jarvis/uninstall.command。"
  echo ""
else
  echo "⚠️ 本机后台已启动，但服务器尚未收到这台 Mac 的配对握手；现在不能算连接成功。"
  if [[ -n "$remote_status" ]]; then echo "服务器返回：$remote_status"; fi
  echo "请检查网络是否允许访问 ${safeOrigin}，并查看日志：$INSTALL_DIR/daemon.err.log"
  tail -n 20 "$INSTALL_DIR/daemon.err.log" 2>/dev/null || true
  exit 2
fi
`;
}
