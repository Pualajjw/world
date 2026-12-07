#!/usr/bin/env bash
# Disposable gateway; no Docker daemon, apt, Wine, real credentials or ports needed.
set -euo pipefail
installer="${1:-$(cd "$(dirname "$0")/../liunx/installer" && pwd)/install-pbnpm-wine.sh}"
scratch=$(mktemp -d); trap 'rm -rf -- "$scratch"' EXIT
export ROOT="$scratch/tools with space" WEB_HOST=0.0.0.0 DISPLAY_NUM=88 WEB_PORT=6081
mkdir -p "$ROOT/webvnc"
cat > "$ROOT/webvnc/webvnc.js" <<'JS'
const fs = require('node:fs');
if (process.env.DISPLAY_NUM !== '88' || process.env.PORT !== '6081' ||
    process.env.HOST !== '0.0.0.0' || require('node:path').resolve(__dirname, '..') !== process.env.ROOT ||
    process.env.TOKEN !== fs.readFileSync(__dirname + '/token.txt','utf8').trim()) process.exit(1);
console.log('gateway ready');
JS
bash "$installer" --web-startup-only >/dev/null
cd "$ROOT/webvnc"; saved=$(sha256sum token.txt); test "$(stat -c %a token.txt)" = 600
bash "$installer" --web-startup-only >/dev/null; test "$saved" = "$(sha256sum token.txt)"
node - <<'JS'
const assert=require('node:assert/strict'),fs=require('node:fs');
const raw=fs.readFileSync('compose.webvnc.yaml','utf8');const cmd=JSON.parse(raw.split('entrypoint: ')[1]);
assert.deepEqual(cmd.slice(0,4),['tini','--','/bin/sh','-c']);assert.ok(cmd[4].includes('gosu node /usr/bin/env -i'));
assert.ok(cmd[4].includes('exec /usr/local/bin/docker-entrypoint.sh "$$@"'));assert.equal(cmd[6],process.cwd()+'/start.sh');
JS
# The optional manager must survive a reinstall; no manager is also a supported setup.
printf '#!/bin/sh\nprintf managed > "%s/manager-called"\n' "$ROOT/webvnc" > start-world-window-manager.sh; chmod +x start-world-window-manager.sh
WORLD_WEBVNC_CONTAINER=1 ./start.sh; grep -qx 'gateway ready' container.log; test "$(stat -c %a container.log)" = 600; test -f manager-called
mv token.txt saved-token; if WORLD_WEBVNC_CONTAINER=1 ./start.sh 2>/dev/null; then exit 1; fi
if bash "$installer" --no-web --web-startup-only 2>/dev/null; then exit 1; fi
printf 'WebVNC startup-only generation, repeat install, mode, WM hook and missing-token refusal: OK\n'
