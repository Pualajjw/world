#!/bin/sh
# 由 install-pbnpm-wine.sh 生成；三个入口共用相同的 Wine prefix 和 PB9 ANSI 代码页。
ROOT="/data/dsh/tools"
WINE_BIN="$ROOT/wine/wine-11.22-staging-amd64-wow64/bin/winepath"
export WINEPREFIX="${WINEPREFIX:-$ROOT/wine/prefix}"
export WINEDEBUG="${WINEDEBUG:--all}"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export PATH="$ROOT/xbin:$ROOT/root/usr/bin:$PATH"
export LD_LIBRARY_PATH="$ROOT/root/usr/lib/x86_64-linux-gnu:$ROOT/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="$ROOT/root/etc/fonts"
export LANG="${WORLD_PB_LOCALE:-zh_CN.UTF-8}" LC_ALL="${WORLD_PB_LOCALE:-zh_CN.UTF-8}"
exec "$WINE_BIN" "$@"
