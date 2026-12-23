#!/bin/bash
set -euo pipefail

APP_ROOT="$(cd "$(dirname "$0")" && pwd)"
INSTALL_ROOT="$HOME/.one-jarvis/device-agent"
LABEL="com.earthone.one-device-agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SITE_ORIGIN="${ONE_SITE_ORIGIN:-https://www.xn--dqry4os3s3gb.com}"

echo ""
echo "ONE Device Agent · macOS"
echo "------------------------"

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "未找到 Node.js。请先安装 Node.js 24 或更新版本，再重新运行此安装器。"
  exit 1
fi
NODE_MAJOR="$("$NODE_BIN" -p 'Number(process.versions.node.split(".")[0])')"
if [[ "$NODE_MAJOR" -lt 24 ]]; then
  echo "当前 Node.js 版本过旧；ONE Device Agent 需要 Node.js 24+。"
  exit 1
fi

if [[ ! -f "$HOME/.one-jarvis/bridge-token.txt" ]] || ! curl -fsS --max-time 3 "http://127.0.0.1:18791/health" >/dev/null 2>&1; then
  echo "没有检测到现有 JARVIS Mac 守护进程。"
  echo "为保护现有控机能力，本安装器不会替换它。请先在 ONE 控机台完成原有 Mac 连接，再运行本安装器。"
  exit 1
fi

mkdir -p "$INSTALL_ROOT/packages" "$INSTALL_ROOT/platforms" "$HOME/Library/LaunchAgents"
chmod 700 "$INSTALL_ROOT"
rm -rf "$INSTALL_ROOT/platforms/macos.new" "$INSTALL_ROOT/packages/one-device-agent.new"
# In the release archive this script lives at platforms/macos/install.command.
# Use paths relative to that location; never assume the extracted archive root is the script directory.
cp -R "$APP_ROOT" "$INSTALL_ROOT/platforms/macos.new"
cp -R "$APP_ROOT/../../packages/one-device-agent" "$INSTALL_ROOT/packages/one-device-agent.new"
rm -rf "$INSTALL_ROOT/platforms/macos" "$INSTALL_ROOT/packages/one-device-agent"
mv "$INSTALL_ROOT/platforms/macos.new" "$INSTALL_ROOT/platforms/macos"
mv "$INSTALL_ROOT/packages/one-device-agent.new" "$INSTALL_ROOT/packages/one-device-agent"
chmod 700 "$INSTALL_ROOT" "$INSTALL_ROOT/platforms/macos"

echo ""
EXISTING_CREDENTIAL="$(/usr/bin/security find-generic-password -s "com.earthone.one-device-agent" -a "$(id -u)" -w 2>/dev/null || true)"
PAIR_CODE=""
if [[ -z "$EXISTING_CREDENTIAL" ]]; then
  echo "请先在 ONE 网站打开 /one-device-agent.html，生成一个五分钟有效的一次性配对码。"
  echo "配对码只用于首次配对；长期设备凭证会保存在 macOS Keychain，不写入安装命令或 URL。"
  read -r -s -p "粘贴一次性配对码：" PAIR_CODE
  echo ""
  if [[ -z "$PAIR_CODE" ]]; then
    echo "配对码为空，未安装。"
    exit 1
  fi
fi
unset EXISTING_CREDENTIAL

if [[ -n "$PAIR_CODE" ]]; then
  if ! ONE_SITE_ORIGIN="$SITE_ORIGIN" ONE_DEVICE_PAIRING_CODE="$PAIR_CODE" ONE_DEVICE_PAIR_ONLY=1 \
    "$NODE_BIN" --experimental-strip-types "$INSTALL_ROOT/platforms/macos/one-device-agent.mjs"; then
    echo "设备配对失败；现有 JARVIS Mac 控机引擎未被修改。"
    exit 1
  fi
else
  if ! ONE_SITE_ORIGIN="$SITE_ORIGIN" ONE_DEVICE_PAIR_ONLY=1 \
    "$NODE_BIN" --experimental-strip-types "$INSTALL_ROOT/platforms/macos/one-device-agent.mjs"; then
    echo "设备检查失败；现有 JARVIS Mac 控机引擎未被修改。"
    exit 1
  fi
fi
unset PAIR_CODE

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>--experimental-strip-types</string>
    <string>$INSTALL_ROOT/platforms/macos/one-device-agent.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ONE_SITE_ORIGIN</key>
    <string>$SITE_ORIGIN</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$INSTALL_ROOT/agent.log</string>
  <key>StandardErrorPath</key>
  <string>$INSTALL_ROOT/agent.err.log</string>
</dict>
</plist>
PLIST_EOF

chmod 600 "$PLIST"
GUI_DOMAIN="gui/$(id -u)"
launchctl bootout "$GUI_DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$GUI_DOMAIN" "$PLIST"
launchctl kickstart -k "$GUI_DOMAIN/$LABEL"

echo ""
echo "ONE Device Agent 已配对并加入当前用户的登录启动项。"
echo "它复用原有 Mac 守护进程，不会覆盖你的鼠标、键盘、屏幕或浏览器控制引擎。"
echo "高风险操作仍需后续逐命令审批；当前安全能力以设备管理页显示的清单为准。"
