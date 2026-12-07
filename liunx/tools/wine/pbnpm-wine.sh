#!/bin/sh
# 由 install-pbnpm-wine.sh 生成；三个入口共用相同的 Wine prefix 和 PB9 ANSI 代码页。
ROOT="/data/dsh/tools"
WINE_BIN="$ROOT/wine/wine-11.22-staging-amd64-wow64/bin/wine"
export WINEPREFIX="${WINEPREFIX:-$ROOT/wine/prefix}"
export WINEDEBUG="${WINEDEBUG:--all}"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export PATH="$ROOT/xbin:$ROOT/root/usr/bin:$PATH"
export LD_LIBRARY_PATH="$ROOT/root/usr/lib/x86_64-linux-gnu:$ROOT/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="$ROOT/root/etc/fonts"
export LANG="${WORLD_PB_LOCALE:-zh_CN.UTF-8}" LC_ALL="${WORLD_PB_LOCALE:-zh_CN.UTF-8}"
# 虚拟显示：跑 test 时如果没有 DISPLAY，自动拉起 Xvfb 再执行，
# 这样 PB 窗口程序不会因为找不到显示而报错。
if [ -z "${DISPLAY:-}" ]; then
  case "${1:-}" in
    test|run)
      if [ -e "/tmp/.X11-unix/X99" ]; then
        export DISPLAY=":99"
      elif "$ROOT/wine/start-display.sh" >/dev/null 2>&1; then
        export DISPLAY=":99"
      fi
      ;;
  esac
fi

if [ -z "${PBNPM_EXE:-}" ]; then
  for f in /data/dsh/profiles/*/node_modules/@local/dsh-pbnpm/bin/pbnpm.exe; do
    [ -f "$f" ] && PBNPM_EXE="$f" && break
  done
fi
[ -n "${PBNPM_EXE:-}" ] || { echo "pbnpm-wine: 找不到 pbnpm.exe，请先安装 @local/dsh-pbnpm 插件" >&2; exit 127; }
[ -x "$WINE_BIN" ] || { echo "pbnpm-wine: 找不到 Wine：$WINE_BIN" >&2; exit 127; }

exec "$WINE_BIN" "$PBNPM_EXE" "$@"
