#!/bin/sh
# 启动 Xvfb 虚拟显示；PB 程序测试需要窗口时用它。
# 已经在跑就不重复启动。DISPLAY_NUM 可覆盖，默认 99。
set -e
ROOT="/data/dsh/tools"
NUM="${DISPLAY_NUM:-99}"
export PATH="$ROOT/xbin:$ROOT/root/usr/bin:$PATH"
export LD_LIBRARY_PATH="$ROOT/root/usr/lib/x86_64-linux-gnu:$ROOT/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="$ROOT/root/etc/fonts"

if [ -e "/tmp/.X11-unix/X$NUM" ]; then
  echo "显示 :$NUM 已在运行"
else
  mkdir -p /tmp/.X11-unix 2>/dev/null || true
  rm -f "/tmp/.X$NUM-lock"
  "$ROOT/root/usr/bin/Xvfb-patched" ":$NUM" -screen 0 1280x800x24 -nolisten tcp \
    -xkbdir "$ROOT/root/usr/share/X11/xkb" > "$ROOT/wine/xvfb.log" 2>&1 &
  for _ in $(seq 1 40); do
    [ -e "/tmp/.X11-unix/X$NUM" ] && break
    sleep 0.25
  done
  [ -e "/tmp/.X11-unix/X$NUM" ] || { echo "Xvfb 启动失败，见 $ROOT/wine/xvfb.log" >&2; exit 1; }
  echo "显示 :$NUM 已启动"
fi
echo "export DISPLAY=:$NUM"
