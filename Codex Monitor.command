#!/bin/bash
set -eu
cd -- "$(dirname -- "$0")"
app="$PWD/node_modules/electron/dist/Electron.app"
if [[ ! -x "$app/Contents/MacOS/Electron" || ! -f web/panel-manifest.json ]]; then
  echo "缺少桌面运行环境或面板文件，请按 README.md 完成首次安装。"
  exit 1
fi
unset ELECTRON_RUN_AS_NODE
exec /usr/bin/open -n "$app" --args "$PWD/desktop/main.cjs"
