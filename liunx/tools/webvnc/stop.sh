#!/bin/sh
# 停止网页远程桌面（只杀 webvnc.js 主进程；x11vnc / Xvfb 保持运行）
self=$$
for d in /proc/[0-9]*; do
  pid=${d#/proc/}
  [ "$pid" = "$self" ] && continue
  c=$(tr '\0' ' ' < "$d/cmdline" 2>/dev/null) || continue
  case "$c" in
    "node "*/webvnc.js*) kill "$pid" 2>/dev/null && echo "stopped $pid" ;;
  esac
done
exit 0
