#!/usr/bin/env bash
# Verify the actual generated launchers without changing the host's locale or starting Wine.
set -eu
installer="${1:-$(cd "$(dirname "$0")/../liunx/installer" && pwd)/install-pbnpm-wine.sh}"
scratch=$(mktemp -d); trap 'rm -rf -- "$scratch"' EXIT
export ROOT="$scratch/PB tools" WINE_VER=11.22 WINE_FLAVOR=staging-amd64-wow64 PROFILE_ROOT="$scratch/profiles"
export PBNPM_EXE="$scratch/pbnpm.exe"; touch "$PBNPM_EXE"
bin="$ROOT/wine/wine-$WINE_VER-$WINE_FLAVOR/bin"; mkdir -p "$bin"
cat > "$bin/wine" <<'PROBE'
#!/bin/sh
printf '%s|%s|%s|%s\n' "$LANG" "$LC_ALL" "$WINEPREFIX" "$*"
PROBE
cp "$bin/wine" "$bin/winepath"; chmod +x "$bin/wine" "$bin/winepath"
bash "$installer" --wine-wrappers-only >/dev/null
unset WINEPREFIX WORLD_PB_LOCALE; export LC_ALL=C LANG=C
for name in world-pb-wine world-pb-winepath pbnpm-wine; do
  args='test path'; [ "$name" != pbnpm-wine ] || args="$PBNPM_EXE test path"
  output=$("$ROOT/wine/$name.sh" 'test path')
  test "$output" = "zh_CN.UTF-8|zh_CN.UTF-8|$ROOT/wine/prefix|$args"
  output=$(WORLD_PB_LOCALE=en_US.UTF-8 "$ROOT/wine/$name.sh" 'test path')
  test "$output" = "en_US.UTF-8|en_US.UTF-8|$ROOT/wine/prefix|$args"
done
printf 'All Wine entrypoints: GBK locale selector and explicit override verified.\n'
