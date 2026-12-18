#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
exec /usr/bin/env -i PATH=/opt/homebrew/opt/node@24/bin:/opt/homebrew/bin:/usr/bin:/bin ROUTER_MENU_DIR="$PWD/.runtime" ROUTER_MONITOR_HOME="$HOME/.codex" HOME="$PWD/.runtime" CODEX_HOME="$PWD/.runtime/.codex" /opt/homebrew/opt/node@24/bin/node "$PWD/codex-router.mjs"
