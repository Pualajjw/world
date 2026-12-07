#!/bin/sh
set -eu
umask 077
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
PORT="${PORT:-6080}"
HOST="${HOST:-0.0.0.0}"
DISPLAY_NUM="${DISPLAY_NUM:-99}"
if [ -z "${TOKEN:-}" ] && [ -r "$ROOT/webvnc/token.txt" ]; then TOKEN="$(cat "$ROOT/webvnc/token.txt")"; fi
case "$HOST" in 127.0.0.1|::1|localhost) ;; *) [ -n "${TOKEN:-}" ] || { echo 'WebVNC: 对外监听需要 token.txt，未启动。' >&2; exit 1; } ;; esac
export ROOT PORT HOST TOKEN DISPLAY_NUM
if [ "${WORLD_WEBVNC_CONTAINER:-}" = 1 ]; then
  # Old gateways can print the login URL. Never send it to Docker/1Panel logs.
  log="$(mktemp "$ROOT/webvnc/.container-log-XXXXXX")"
  exec >"$log" 2>&1
  mv -f "$log" "$ROOT/webvnc/container.log"
fi
if [ -x "$ROOT/webvnc/start-world-window-manager.sh" ]; then
  "$ROOT/webvnc/start-world-window-manager.sh" </dev/null >>"$ROOT/webvnc/world-window-manager.log" 2>&1 &
fi
exec node "$ROOT/webvnc/webvnc.js"
