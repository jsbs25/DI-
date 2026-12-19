#!/usr/bin/env bash
# 安全同步本地导出代码到 GitHub 仓库（兜底方案：当在线 GitHub 面板因权限或分支冲突无法推送时使用）
#
# 用法：
#   bash scripts/sync-to-github.sh <GitHub仓库地址> [选项]
#
# 选项：
#   --branch <名称>    推送到指定新分支并在 GitHub 创建 PR 合并（默认：sync/update-时间戳）
#   --direct-main      直接同步并推送到 main 分支（自动触发生产网站部署）
#   --skip-workflows   跳过 .github/workflows 目录（绕过无 workflow 权限的 Token 拦截）
#   --message <文案>   自定义提交说明
#   --skip-lint        跳过本地 TypeScript 校验

set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "用法: bash scripts/sync-to-github.sh <GitHub仓库HTTPS或SSH地址> [--branch <分支名> | --direct-main] [--skip-workflows] [--message <提交说明>]"
  exit 1
fi

REPO_URL="$1"
shift

TARGET_MODE="branch"
BRANCH_NAME="sync/update-$(date +%Y%m%d-%H%M)"
SKIP_WORKFLOWS="false"
SKIP_LINT="false"
COMMIT_MSG="sync: update EARTH ONE latest changes ($(date +%Y-%m-%d\ %H:%M))"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --branch)
      TARGET_MODE="branch"
      BRANCH_NAME="$2"
      shift 2
      ;;
    --direct-main)
      TARGET_MODE="main"
      BRANCH_NAME="main"
      shift
      ;;
    --skip-workflows)
      SKIP_WORKFLOWS="true"
      shift
      ;;
    --skip-lint)
      SKIP_LINT="true"
      shift
      ;;
    --message)
      COMMIT_MSG="$2"
      shift 2
      ;;
    *)
      echo "未知参数: $1"
      exit 1
      ;;
  esac
done

SRC_DIR="$(pwd)"

if [ "$SKIP_LINT" != "true" ] && [ -f "$SRC_DIR/package.json" ] && [ -d "$SRC_DIR/node_modules" ]; then
  echo "[1/5] 运行 TypeScript 类型检查..."
  npm run lint
else
  echo "[1/5] 跳过本地 lint 检查"
fi

TMP_REPO="$(mktemp -d)"
trap 'rm -rf "$TMP_REPO"' EXIT

echo "[2/5] 克隆目标仓库 main 分支..."
git clone --depth 1 --branch main "$REPO_URL" "$TMP_REPO"

if [ "$TARGET_MODE" = "branch" ]; then
  git -C "$TMP_REPO" checkout -b "$BRANCH_NAME"
fi

echo "[3/5] 增量同步源码（自动排除构建产物、用户数据、密钥与派生二进制）..."
RSYNC_EXCLUDES=(
  "--exclude=.git/"
  "--exclude=.aistudio/"
  "--exclude=node_modules/"
  "--exclude=dist/"
  "--exclude=build/"
  "--exclude=dev-dist/"
  "--exclude=server_data/"
  "--exclude=server_data.json"
  "--exclude=uploads/"
  "--exclude=_deploy_stage/"
  "--exclude=.deploy-pkg/"
  "--exclude=.env"
  "--exclude=.env.local"
  "--exclude=.env.production"
  "--exclude=.env.development"
  "--exclude=*.db"
  "--exclude=*.db-wal"
  "--exclude=*.db-shm"
  "--exclude=*.sqlite*"
  "--exclude=public/companions/"
  "--exclude=public/brand-identity/png/*.png"
  "--exclude=public/fonts/*.woff2"
  "--exclude=public/splash/*.png"
  "--exclude=public/assets/library/*.webp"
  "--exclude=public/apple-touch-icon.png"
  "--exclude=public/earth-one-cover.jpg"
  "--exclude=public/earth-one-icon.png"
  "--exclude=public/earth-one-symbol.png"
  "--exclude=public/favicon.ico"
  "--exclude=public/ink-hometown-bg.jpg"
  "--exclude=public/ink-hometown-bg-sm.jpg"
  "--exclude=public/pwa-192x192.png"
  "--exclude=public/pwa-512x512.png"
  "--exclude=public/pwa-maskable-512x512.png"
)

if [ "$SKIP_WORKFLOWS" = "true" ]; then
  RSYNC_EXCLUDES+=("--exclude=.github/workflows/")
fi

rsync -a --delete "${RSYNC_EXCLUDES[@]}" "$SRC_DIR/" "$TMP_REPO/"

echo "[4/5] 检查变更并提交..."
git -C "$TMP_REPO" add -A

if git -C "$TMP_REPO" diff --cached --quiet; then
  echo "没有检测到任何需要同步的新改动。"
  exit 0
fi

git -C "$TMP_REPO" commit -m "$COMMIT_MSG"

echo "[5/5] 推送分支 $BRANCH_NAME 到远端仓库..."
git -C "$TMP_REPO" push -u origin "$BRANCH_NAME"

echo ""
echo "✓ 推送成功！"
if [ "$TARGET_MODE" = "branch" ]; then
  echo "请在 GitHub 仓库页面为分支 '$BRANCH_NAME' 创建并合并 Pull Request 到 main，合并后将自动触发线上网站部署。"
else
  echo "已直接推送至 main，GitHub Actions 生产部署流水线（Deploy EARTH ONE to Production）将自动执行。"
fi
