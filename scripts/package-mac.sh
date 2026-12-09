#!/bin/sh
set -eu

usage() {
  printf '%s\n' '用法：./scripts/package-mac.sh [arm64|x64]' \
    '省略架构时使用当前 Node.js 的架构，安装包输出到 dist/macos/。'
}

case "${1-}" in
  -h|--help) usage; exit 0 ;;
esac

if [ "$#" -gt 1 ]; then
  usage >&2
  exit 2
fi
case "${1-arm64}" in
  arm64|x64) ;;
  *) usage >&2; exit 2 ;;
esac

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' '请在 macOS 上运行此脚本。' >&2
  exit 1
fi

if ! command -v node >/dev/null || ! command -v npm >/dev/null ||
  ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)'; then
  printf '%s\n' '打包需要 Node.js 22.12 或更新版本，以及 npm。' >&2
  exit 1
fi

cd "$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
npm ci --include=dev --prefer-offline
exec npm run package:mac -- "$@"
