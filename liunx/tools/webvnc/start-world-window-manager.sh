#!/bin/sh
set -eu
ROOT=/data/dsh/tools; ob="$ROOT/world-openbox"; lib=usr/lib/x86_64-linux-gnu
export DISPLAY=":${DISPLAY_NUM:-99}" HOME=/data/dsh/home
export LD_LIBRARY_PATH="$ob/$lib:$ROOT/root/$lib:$ROOT/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XDG_DATA_DIRS="$ob/usr/share:$ROOT/root/usr/share:/usr/local/share:/usr/share" XDG_CONFIG_DIRS="$ob/etc/xdg:/etc/xdg" FONTCONFIG_PATH="$ROOT/root/etc/fonts"
xprop="$ROOT/root/usr/bin/xprop"
i=0; while :; do current=$("$xprop" -root _NET_SUPPORTING_WM_CHECK 2>/dev/null) && break; i=$((i+1)); [ "$i" -lt 60 ] || exit 1; sleep 1; done
case "$current" in *'window id #'*) exit 0;; esac
# Do not use --replace: never displace an existing WM. Openbox exits when this X server goes away.
exec "$ob/usr/bin/openbox" --config-file "$ob/etc/xdg/openbox/rc.xml"
