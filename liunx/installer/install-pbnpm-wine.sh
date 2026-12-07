#!/usr/bin/env bash
# install-pbnpm-wine.sh — 在 Linux 上给 DSH 的 pbnpm 插件装一套 Wine 运行环境。
#
# 目标：让 pbnpm.exe（Windows PE32）在 Linux 上能跑，包括会弹窗口的 PB 程序测试。
#   * Wine 本体 + WINEPREFIX（含全部 GUI 相关 DLL，d3d / mshtml / 字体都在）
#   * Xvfb 虚拟显示器（无头环境里也能开窗，测试 PB 窗口程序不报错）
#   * x11vnc + noVNC：把虚拟屏幕做成网页，在 world 的浏览器里直接操作
#   * 包装脚本：把 pbnpm.exe 包成 Linux 可执行文件，供插件的 pbnpmPath 使用
#
# 全程不需要 root：所有 Debian 包都用 dpkg-deb 解到 $ROOT/root 下，靠
# LD_LIBRARY_PATH / PATH 生效，不动系统目录。
#
# 可重复运行：每一步都先检查，已经装好的直接跳过；下载有 sha256 校验。
#
# 用法：
#   ./install-pbnpm-wine.sh                  # 完整安装 + 写 DSH 配置
#   ./install-pbnpm-wine.sh --no-config      # 只装环境，不改 DSH 配置
#   ./install-pbnpm-wine.sh --no-web         # 不装网页远程桌面（x11vnc + noVNC）
#   ./install-pbnpm-wine.sh --wine-wrappers-only # 仅更新 PB 的 Wine/代码页入口
#   WEB_HOST=0.0.0.0 ./install-pbnpm-wine.sh --web-startup-only  # 已安装：仅更新启动脚本和 Compose 片段
#   ./install-pbnpm-wine.sh --clean          # 装完删掉下载缓存
#   ROOT=/opt/pbnpm ./install-pbnpm-wine.sh  # 换安装目录（默认 /data/dsh/tools）
#
# 装完之后：
#   $ROOT/wine/pbnpm-wine.sh --help                    # 命令行直接用
#   $ROOT/wine/start-display.sh                        # 需要弹窗时先起虚拟显示
#   DISPLAY=:99 $ROOT/wine/pbnpm-wine.sh test a.pbtest --pb-version 90
#   $ROOT/webvnc/start.sh                              # 网页远程桌面
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${ROOT:-/data/dsh/tools}"
WINE_VER="${WINE_VER:-11.22}"
WINE_FLAVOR="${WINE_FLAVOR:-staging-amd64-wow64}"
WINE_DIR="$ROOT/wine/wine-$WINE_VER-$WINE_FLAVOR"
PREFIX="$ROOT/wine/prefix"
DISPLAY_NUM="${DISPLAY_NUM:-99}"
WEB_PORT="${WEB_PORT:-6080}"
WEB_HOST="${WEB_HOST:-127.0.0.1}"    # 局域网/手机访问设 0.0.0.0（会自动生成口令）
WEB_TOKEN="${WEB_TOKEN:-}"
DEB_MIRROR="${DEB_MIRROR:-https://deb.debian.org/debian}"
PROFILE_ROOT="${PROFILE_ROOT:-/data/dsh/profiles}"
KEEP_ARCHIVE=0
WITH_CONFIG=1
WITH_WEB=1
WEB_STARTUP_ONLY=0
WINE_WRAPPERS_ONLY=0
CLEAN=0

for arg in "$@"; do
  case "$arg" in
    --no-config) WITH_CONFIG=0 ;;
    --no-web)    WITH_WEB=0 ;;
    --web-startup-only) WEB_STARTUP_ONLY=1 ;;
    --wine-wrappers-only) WINE_WRAPPERS_ONLY=1 ;;
    --clean)     CLEAN=1 ;;
    --keep)      KEEP_ARCHIVE=1 ;;
    -h|--help)   sed -n '2,28p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（试试 --help）" >&2; exit 2 ;;
  esac
done

log()  { printf '\033[36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[警告]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[错误]\033[0m %s\n' "$*" >&2; exit 1; }

export PATH="$ROOT/xbin:$ROOT/root/usr/bin:$PATH"
export LD_LIBRARY_PATH="$ROOT/root/usr/lib/x86_64-linux-gnu:$ROOT/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="$ROOT/root/etc/fonts"


# ------------------------------------------------------------- 下载 ----
fetch() {   # fetch <url> <dest>；已存在且非空则跳过
  local url="$1" dest="$2"
  [ -s "$dest" ] && return 0
  curl -fL --retry 4 --retry-delay 2 --connect-timeout 20 -o "$dest.part" "$url" \
    || { rm -f "$dest.part"; return 1; }
  mv "$dest.part" "$dest"
}

fetch_github() {   # GitHub 直连常被卡住，依次换反代
  local asset="$1" dest="$2"
  local base="Kron4ek/Wine-Builds/releases/download/$WINE_VER"
  local url
  for url in \
    "https://github.com/$base/$asset" \
    "https://gh-proxy.com/https://github.com/$base/$asset" \
    "https://ghfast.top/https://github.com/$base/$asset"; do
    log "下载 $asset（$(printf '%s' "$url" | cut -c1-46)…）"
    fetch "$url" "$dest" && return 0
    warn "该源失败，换下一个"
  done
  die "下载失败：$asset"
}

# 系统没有 xz 时，从 Debian 包里解一个出来（容器里常见）
ensure_xz() {
  command -v xz >/dev/null 2>&1 && { XZ=xz; return 0; }
  [ -x "$ROOT/root/usr/bin/xz" ] && { XZ="$ROOT/root/usr/bin/xz"; return 0; }
  log "解出 xz-utils"
  local d="$ROOT/debs/xz-utils_5.4.1-1+deb12u1_amd64.deb"
  fetch "$DEB_MIRROR/pool/main/x/xz-utils/xz-utils_5.4.1-1+deb12u1_amd64.deb" "$d" \
    || die "下载 xz-utils 失败"
  dpkg-deb -x "$d" "$ROOT/root"
  XZ="$ROOT/root/usr/bin/xz"
  [ -x "$XZ" ] || die "xz 仍不可用"
}

# ------------------------------------------------------------- Wine ----
prune_wine() {
  # 只删开发期文件；GUI 相关的 DLL（d3d*/mshtml/字体/NLS）全部保留，
  # 因为 PB 程序测试会真的开窗口。
  rm -rf "$WINE_DIR/include" "$WINE_DIR/share/man" "$WINE_DIR/share/doc" \
         "$WINE_DIR/share/applications"
  find "$WINE_DIR/lib/wine" -name '*.a' -delete 2>/dev/null || true
}

ensure_wine() {
  if [ -x "$WINE_DIR/bin/wine" ]; then
    log "Wine 已安装：$WINE_DIR"
    prune_wine
    [ "$KEEP_ARCHIVE" = "1" ] || rm -f "$ROOT/wine"/wine-*.tar.xz
    return 0
  fi
  ensure_xz
  local asset="wine-$WINE_VER-$WINE_FLAVOR.tar.xz"
  local tar="$ROOT/wine/$asset"
  fetch_github "$asset" "$tar"
  if fetch_github sha256sums.txt "$ROOT/wine/sha256sums.txt"; then
    local want
    want="$(awk -v a="$asset" '$2 == a {print $1}' "$ROOT/wine/sha256sums.txt")"
    if [ -n "$want" ]; then
      log "校验 sha256"
      echo "$want  $tar" | sha256sum -c - >/dev/null || die "sha256 不匹配"
    fi
  else
    warn "没有 sha256sums.txt，跳过校验"
  fi
  log "解压 Wine（约 900 MB）"
  "$XZ" -dc "$tar" | tar xf - -C "$ROOT/wine"
  [ -x "$WINE_DIR/bin/wine" ] || die "解压后找不到 $WINE_DIR/bin/wine"
  prune_wine
  [ "$KEEP_ARCHIVE" = "1" ] || rm -f "$tar"
}

# -------------------------------------------- X / 字体 / VNC 依赖 ----
# 依赖清单固定在 debs.txt 里（Debian 12 bookworm amd64），不用查索引。
# 判断"已装好"看几个关键文件，而不是看 deb 缓存——--clean 会删缓存，
# 但解出来的 root/ 仍然在，这时不该重新下载 80 多个包。
deps_ready() {
  local L="$ROOT/root/usr/lib/x86_64-linux-gnu"
  [ -x "$ROOT/root/usr/bin/Xvfb" ] || return 1
  [ -x "$ROOT/xbin/xkbcomp" ] || return 1
  [ -e "$L/libfreetype.so.6" ] || return 1
  [ -e "$L/libfontconfig.so.1" ] || return 1
  [ -e "$L/libX11.so.6" ] || return 1
  [ -e "$L/libxcb.so.1" ] || return 1
  [ -e "$ROOT/root/etc/fonts/fonts.conf" ] || return 1
  [ -e "$ROOT/root/usr/share/X11/xkb/rules/evdev" ] || return 1
  [ -e "$ROOT/root/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf" ] || return 1
  [ -e "$ROOT/root/etc/fonts/local.conf" ] || return 1
  return 0
}

install_debs() {
  if deps_ready && { [ "$WITH_WEB" = "0" ] || [ -x "$ROOT/root/usr/bin/x11vnc" ]; }; then
    log "X / 字体 / VNC 依赖已就绪：$ROOT/root"
    return 0
  fi
  local list="$HERE/debs.txt"
  [ -f "$list" ] || die "缺少依赖清单：$list"
  local p f
  local missing=0
  while read -r p; do
    [ -n "$p" ] || continue
    f="$ROOT/debs/$(basename "$p")"
    if [ ! -s "$f" ]; then
      log "下载 $(basename "$p")"
      fetch "$DEB_MIRROR/$p" "$f" || { warn "下载失败：$p"; missing=1; continue; }
    fi
    if ! dpkg-deb -x "$f" "$ROOT/root" 2>/dev/null; then
      # 断点续传留下的半截包很常见：删掉重下一次
      warn "解包失败，重新下载：$(basename "$p")"
      rm -f "$f"
      fetch "$DEB_MIRROR/$p" "$f" && dpkg-deb -x "$f" "$ROOT/root" 2>/dev/null \
        || { warn "仍然失败：$(basename "$p")"; missing=1; }
    fi
  done < "$list"
  [ "$missing" = "0" ] || warn "有包没下载成功，稍后重跑本脚本可续传"
  # 文档和语言包对运行没用
  rm -rf "$ROOT/root/usr/share/doc" "$ROOT/root/usr/share/man" "$ROOT/root/usr/share/locale"
  # 不装网页远程桌面时，x11vnc 用不上，删掉省空间
  if [ "$WITH_WEB" = "0" ]; then rm -f "$ROOT/root/usr/bin/x11vnc"; fi
  fix_fontconfig
  deps_ready || die "依赖不完整，请重跑本脚本"
}

# ------------------------------------------------ 字体（中文显示） ----
# 两件事必须做，否则 Wine 里中文全是方框：
#   1. Debian 的 conf.d 里全是指向 /usr/share/fontconfig/conf.avail 的软链，
#      解包到 $ROOT 后全是断链，整个 conf.d 都不生效 → 换成真实文件。
#   2. fonts.conf 里写死 <dir>/usr/share/fonts</dir>，指不到我们解包的目录
#      → 用 local.conf 补一条真实路径，并把缓存指到可写位置。
fix_fontconfig() {
  local fonts_root="$ROOT/root/etc/fonts"
  local confd="$fonts_root/conf.d"
  [ -d "$confd" ] || return 0

  # conf.avail 从 fontconfig-config 包里来，先确保它在
  if [ ! -d "$ROOT/root/usr/share/fontconfig/conf.avail" ]; then
    local deb="$ROOT/debs/fontconfig-config_2.13.1-4.2_all.deb"
    if [ ! -s "$deb" ]; then
      fetch "$DEB_MIRROR/pool/main/f/fontconfig/fontconfig-config_2.13.1-4.2_all.deb" "$deb" || true
    fi
    [ -s "$deb" ] && dpkg-deb -x "$deb" "$ROOT/root" 2>/dev/null || true
  fi

  local fixed=0 f tgt
  for f in "$confd"/*.conf; do
    [ -L "$f" ] || continue
    [ -e "$f" ] && continue
    tgt="$ROOT/root$(readlink "$f")"
    if [ -e "$tgt" ]; then
      rm -f "$f"
      cp "$tgt" "$f"
      fixed=$((fixed + 1))
    fi
  done
  [ "$fixed" -gt 0 ] && log "fontconfig：$fixed 个断链软链换成真实文件"

  mkdir -p "$ROOT/fontcache"
  cat > "$fonts_root/local.conf" <<EOF
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<!-- 由 install-pbnpm-wine.sh 生成：字体目录指向解包出来的 root/。 -->
<fontconfig>
  <dir>$ROOT/root/usr/share/fonts</dir>
  <cachedir>$ROOT/fontcache</cachedir>

  <alias>
    <family>sans-serif</family>
    <prefer><family>Droid Sans Fallback</family><family>DejaVu Sans</family></prefer>
  </alias>
  <alias>
    <family>serif</family>
    <prefer><family>Droid Sans Fallback</family><family>DejaVu Serif</family></prefer>
  </alias>
  <alias>
    <family>monospace</family>
    <prefer><family>Droid Sans Fallback</family><family>DejaVu Sans Mono</family></prefer>
  </alias>

  <!-- Windows 常见字体名映射到带中文的字体，避免回退成方框 -->
  <match target="pattern"><test name="family"><string>SimSun</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
  <match target="pattern"><test name="family"><string>Microsoft YaHei</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
  <match target="pattern"><test name="family"><string>Tahoma</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
  <match target="pattern"><test name="family"><string>Arial</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
  <match target="pattern"><test name="family"><string>MS Shell Dlg</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
  <match target="pattern"><test name="family"><string>MS Shell Dlg 2</string></test>
    <edit name="family" mode="assign" binding="same"><string>Droid Sans Fallback</string></edit></match>
</fontconfig>
EOF

  # 重建字体缓存（fc-cache 来自 fontconfig 包）
  if [ -x "$ROOT/root/usr/bin/fc-cache" ]; then
    FONTCONFIG_PATH="$fonts_root" \
    LD_LIBRARY_PATH="$ROOT/root/usr/lib/x86_64-linux-gnu:$ROOT/root/lib/x86_64-linux-gnu" \
      "$ROOT/root/usr/bin/fc-cache" -f >/dev/null 2>&1 || warn "fc-cache 失败"
  fi
}

# 把中文字体装进 WINEPREFIX，并登记注册表项，Wine 才会用它渲染
install_prefix_fonts() {
  wine_env
  local fonts_dir="$PREFIX/drive_c/windows/Fonts"
  local droid="$ROOT/root/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf"
  local wqy="$ROOT/root/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"
  [ -d "$fonts_dir" ] || mkdir -p "$fonts_dir"
  [ -f "$droid" ] && cp -f "$droid" "$fonts_dir/" || warn "缺少 DroidSansFallbackFull.ttf，中文可能显示为方框"
  [ -f "$wqy" ] && cp -f "$wqy" "$fonts_dir/" || true

  local key='HKLM\Software\Microsoft\Windows NT\CurrentVersion\Fonts'
  local sub='HKLM\Software\Microsoft\Windows NT\CurrentVersion\FontSubstitutes'
  local W="$WINE_DIR/bin/wine"
  [ -f "$droid" ] && timeout 60 "$W" reg add "$key" /v 'Droid Sans Fallback (TrueType)' \
    /t REG_SZ /d 'DroidSansFallbackFull.ttf' /f >/dev/null 2>&1 || true
  [ -f "$wqy" ] && timeout 60 "$W" reg add "$key" /v 'WenQuanYi Zen Hei (TrueType)' \
    /t REG_SZ /d 'wqy-zenhei.ttc' /f >/dev/null 2>&1 || true
  local name
  for name in 'MS Shell Dlg' 'MS Shell Dlg 2' 'Tahoma' 'Arial' 'SimSun' 'Microsoft YaHei'; do
    timeout 60 "$W" reg add "$sub" /v "$name" /t REG_SZ /d 'Droid Sans Fallback' /f >/dev/null 2>&1 || true
  done
  log "WINEPREFIX 字体：Droid Sans Fallback（含中文）"
}

# ------------------------------------------------------- WINEPREFIX ----
wine_env() {
  export WINEPREFIX="$PREFIX"
  export WINEDEBUG="${WINEDEBUG:--all}"
  export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
}

ensure_prefix() {
  wine_env
  if [ -f "$PREFIX/drive_c/windows/syswow64/kernel32.dll" ]; then
    log "WINEPREFIX 已就绪：$PREFIX"
  else
    log "初始化 WINEPREFIX（约 35 秒）"
    # 没有 DISPLAY 时 wineboot 也能跑，但带上虚拟屏更稳
    DISPLAY=":$DISPLAY_NUM" timeout 300 "$WINE_DIR/bin/wineboot" -u >/dev/null 2>&1 \
      || warn "wineboot 返回非 0，稍后靠冒烟测试判断"
    [ -f "$PREFIX/drive_c/windows/syswow64/kernel32.dll" ] \
      || die "WINEPREFIX 初始化失败（缺 syswow64/kernel32.dll）"
  fi
  dedupe_prefix
  install_prefix_fonts
}

dedupe_prefix() {
  # wow64 前缀会把内置 DLL 复制进 system32/syswow64，和 lib/wine 里的完全相同。
  # 换成硬链接：内容不变，省 ~545 MB。
  command -v node >/dev/null 2>&1 || { warn "没有 node，跳过前缀去重"; return 0; }
  node - "$WINE_DIR/lib/wine" "$PREFIX/drive_c/windows" <<'NODE' || warn "去重失败（不影响使用）"
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [libRoot, winRoot] = process.argv.slice(2);
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let linked = 0, saved = 0;
for (const [dir, lib] of [['system32', 'x86_64-windows'], ['syswow64', 'i386-windows']]) {
  const d = path.join(winRoot, dir);
  if (!fs.existsSync(d)) continue;
  for (const name of fs.readdirSync(d)) {
    const src = path.join(d, name), cand = path.join(libRoot, lib, name);
    let st; try { st = fs.statSync(src); } catch { continue; }
    if (!st.isFile() || !fs.existsSync(cand)) continue;
    const cst = fs.statSync(cand);
    if (st.dev === cst.dev && st.ino === cst.ino) continue;
    if (cst.size !== st.size || hash(src) !== hash(cand)) continue;
    const tmp = src + '.dd';
    fs.rmSync(tmp, { force: true });
    fs.linkSync(cand, tmp); fs.renameSync(tmp, src);
    linked += 1; saved += st.size;
  }
}
if (linked) console.log(`前缀去重：${linked} 个文件改硬链接，省 ${Math.round(saved / 1048576)} MB`);
NODE
}

# ---------------------------------------------- Xvfb（窗口测试用） ----
# Debian 的 Xvfb 把 xkbcomp 的路径写死成 /usr/bin/xkbcomp，而我们没有 root、
# 也写不了 /usr/bin。这里复制一份 Xvfb，把该路径字符串清空，让它去 PATH 里找。
ensure_xvfb() {
  local src="$ROOT/root/usr/bin/Xvfb" dst="$ROOT/root/usr/bin/Xvfb-patched"
  [ -x "$src" ] || { warn "没有 Xvfb，跳过（窗口测试会失败）"; return 0; }
  cp -f "$ROOT/root/usr/bin/xkbcomp" "$ROOT/xbin/xkbcomp"
  chmod +x "$ROOT/xbin/xkbcomp"
  if [ -x "$dst" ] && [ "$src" -ot "$dst" ]; then
    log "Xvfb 已就绪：$dst"
    return 0
  fi
  rm -f "$dst"
  node - "$src" "$dst" <<'NODE' || die "生成 Xvfb-patched 失败"
const fs = require('fs');
const [src, dst] = process.argv.slice(2);
const b = fs.readFileSync(src);
const s = b.toString('latin1');
const off = s.indexOf('/usr/bin\u0000');
if (off < 0) { console.log('已经是打补丁的版本'); fs.writeFileSync(dst, b, { mode: 0o755 }); process.exit(0); }
b.fill(0, off, off + 9);
fs.writeFileSync(dst, b, { mode: 0o755 });
console.log(`Xvfb 的 xkbcomp 路径已改为走 PATH（偏移 ${off}）`);
NODE
}

write_display_script() {
  cat > "$ROOT/wine/start-display.sh" <<EOF
#!/bin/sh
# 启动 Xvfb 虚拟显示；PB 程序测试需要窗口时用它。
# 已经在跑就不重复启动。DISPLAY_NUM 可覆盖，默认 $DISPLAY_NUM。
set -e
ROOT="$ROOT"
NUM="\${DISPLAY_NUM:-$DISPLAY_NUM}"
export PATH="\$ROOT/xbin:\$ROOT/root/usr/bin:\$PATH"
export LD_LIBRARY_PATH="\$ROOT/root/usr/lib/x86_64-linux-gnu:\$ROOT/root/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="\$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="\$ROOT/root/etc/fonts"

if [ -e "/tmp/.X11-unix/X\$NUM" ]; then
  echo "显示 :\$NUM 已在运行"
else
  mkdir -p /tmp/.X11-unix 2>/dev/null || true
  rm -f "/tmp/.X\$NUM-lock"
  "\$ROOT/root/usr/bin/Xvfb-patched" ":\$NUM" -screen 0 1280x800x24 -nolisten tcp \\
    -xkbdir "\$ROOT/root/usr/share/X11/xkb" > "\$ROOT/wine/xvfb.log" 2>&1 &
  for _ in \$(seq 1 40); do
    [ -e "/tmp/.X11-unix/X\$NUM" ] && break
    sleep 0.25
  done
  [ -e "/tmp/.X11-unix/X\$NUM" ] || { echo "Xvfb 启动失败，见 \$ROOT/wine/xvfb.log" >&2; exit 1; }
  echo "显示 :\$NUM 已启动"
fi
echo "export DISPLAY=:\$NUM"
EOF
  chmod 0755 "$ROOT/wine/start-display.sh"
}

# ------------------------------------------- 网页远程桌面（noVNC） ----
# 结构：$ROOT/webvnc/{webvnc.js, novnc/, node_modules/ws, start.sh}
# 浏览器打开 http://<主机>:6080/ 就能看到并操作 Xvfb 里的 PB 窗口。
NOVNC_VER="${NOVNC_VER:-1.7.0}"

ensure_novnc() {
  [ "$WITH_WEB" = "1" ] || return 0
  local dir="$ROOT/webvnc/novnc"
  if [ -f "$dir/vnc.html" ]; then
    log "noVNC 已就绪：$dir"
    return 0
  fi
  mkdir -p "$ROOT/webvnc"
  local tar="$ROOT/webvnc/novnc-$NOVNC_VER.tar.gz"
  fetch "https://github.com/novnc/noVNC/archive/refs/tags/v$NOVNC_VER.tar.gz" "$tar" \
    || fetch "https://gh-proxy.com/https://github.com/novnc/noVNC/archive/refs/tags/v$NOVNC_VER.tar.gz" "$tar" \
    || die "下载 noVNC 失败"
  log "解压 noVNC"
  tar xzf "$tar" -C "$ROOT/webvnc"
  mv "$ROOT/webvnc/noVNC-$NOVNC_VER" "$dir"
  # 文档、测试、开发配置都不需要
  rm -rf "$dir/.github" "$dir/docs" "$dir/tests" "$dir/utils" "$dir/po" "$dir/snap" \
         "$dir/karma.conf.cjs" "$dir/eslint.config.mjs"
  rm -f "$tar"
  [ -f "$dir/vnc.html" ] || die "noVNC 解压后缺 vnc.html"
}

# webvnc.js 依赖 ws；DSH 自带一份，建软链即可，不必联网装
ensure_ws() {
  [ "$WITH_WEB" = "1" ] || return 0
  local dest="$ROOT/webvnc/node_modules/ws"
  [ -e "$dest" ] && return 0
  mkdir -p "$ROOT/webvnc/node_modules"
  local cand
  for cand in \
    "${DSH_INSTALL_DIR:-/usr/local/lib/node_modules/@deepseek-ai/dsh}/node_modules/ws" \
    /usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/ws; do
    [ -d "$cand" ] && ln -sfn "$cand" "$dest" && log "ws → $cand" && return 0
  done
  warn "没找到 ws 模块；webvnc 启动时会再找一次，找不到就用不了 WebSocket"
}

install_webvnc() {
  [ "$WITH_WEB" = "1" ] || { log "按要求跳过网页远程桌面"; return 0; }
  ensure_novnc
  ensure_ws
  cp -f "$HERE/webvnc.js" "$ROOT/webvnc/webvnc.js"

  write_webvnc_startup
}

write_webvnc_startup() {
  local dir="$ROOT/webvnc" service="${COMPOSE_SERVICE:-deepseek-harness}"
  [ -f "$dir/webvnc.js" ] || die "未安装 WebVNC：$dir/webvnc.js"
  [[ "$WEB_PORT" =~ ^[0-9]{1,5}$ ]] && (( 10#$WEB_PORT >= 1 && 10#$WEB_PORT <= 65535 )) || die 'WEB_PORT 无效'
  [[ "$WEB_HOST" =~ ^[a-zA-Z0-9_.:-]+$ && "$DISPLAY_NUM" =~ ^[0-9]+$ ]] || die 'WEB_HOST 或 DISPLAY_NUM 无效'
  [[ "$ROOT" = /* && "$service" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || die 'ROOT 必须是绝对路径，COMPOSE_SERVICE 必须是服务名'
  # A restart cannot inherit the installer's shell. Persist an explicitly supplied
  # token privately; otherwise reuse the current token (never rotate it on reinstall).
  if [ -n "$WEB_TOKEN" ] || { [ "$WEB_HOST" != 127.0.0.1 ] && [ ! -s "$dir/token.txt" ]; }; then
    local token_file
    token_file="$(mktemp "$dir/.token-XXXXXX")"
    if [ -n "$WEB_TOKEN" ]; then printf '%s\n' "$WEB_TOKEN" > "$token_file"
    else printf 'vnc-%s\n' "$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')" > "$token_file"; fi
    mv -f "$token_file" "$dir/token.txt"
  fi

  cat > "$dir/start.sh" <<EOF
#!/bin/sh
set -eu
umask 077
ROOT="\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)"
PORT="\${PORT:-$WEB_PORT}"
HOST="\${HOST:-$WEB_HOST}"
DISPLAY_NUM="\${DISPLAY_NUM:-$DISPLAY_NUM}"
if [ -z "\${TOKEN:-}" ] && [ -r "\$ROOT/webvnc/token.txt" ]; then TOKEN="\$(cat "\$ROOT/webvnc/token.txt")"; fi
case "\$HOST" in 127.0.0.1|::1|localhost) ;; *) [ -n "\${TOKEN:-}" ] || { echo 'WebVNC: 对外监听需要 token.txt，未启动。' >&2; exit 1; } ;; esac
export ROOT PORT HOST TOKEN DISPLAY_NUM
if [ "\${WORLD_WEBVNC_CONTAINER:-}" = 1 ]; then
  # Old gateways can print the login URL. Never send it to Docker/1Panel logs.
  log="\$(mktemp "\$ROOT/webvnc/.container-log-XXXXXX")"
  exec >"\$log" 2>&1
  mv -f "\$log" "\$ROOT/webvnc/container.log"
fi
if [ -x "\$ROOT/webvnc/start-world-window-manager.sh" ]; then
  "\$ROOT/webvnc/start-world-window-manager.sh" </dev/null >>"\$ROOT/webvnc/world-window-manager.log" 2>&1 &
fi
exec node "\$ROOT/webvnc/webvnc.js"
EOF
  chmod 0755 "$dir/start.sh"
  # This fragment is merged by the administrator on the host, not executed as
  # root from the writable DSH volume. Only the unprivileged node user runs start.sh.
  node - "$dir" "$service" <<'NODE'
const fs = require('node:fs'), path = require('node:path');
const [dir, service] = process.argv.slice(2);
const entrypoint = ['tini', '--', '/bin/sh', '-c', [
  '/usr/sbin/gosu node /usr/bin/env -i HOME=/data/dsh/home PATH=/usr/local/bin:/usr/bin:/bin WORLD_WEBVNC_CONTAINER=1 /bin/sh "$$1" </dev/null &',
  'shift',
  'exec /usr/local/bin/docker-entrypoint.sh "$$@"',
].join('\n'), 'dsh-with-webvnc', path.join(dir, 'start.sh').replaceAll('$', () => '$$')];
fs.writeFileSync(path.join(dir, 'compose.webvnc.yaml'), `services:\n  ${JSON.stringify(service)}:\n    entrypoint: ${JSON.stringify(entrypoint)}\n`);
NODE
  log "网页远程桌面：$dir/start.sh（监听 $WEB_HOST:$WEB_PORT）。容器自启：将 $dir/compose.webvnc.yaml 的 entrypoint 合并到原 DSH 服务并重建一次。"
}

# --------------------------------------------------------- 包装脚本 ----
write_wine_header() {
  cat > "$1" <<EOF
#!/bin/sh
# 由 install-pbnpm-wine.sh 生成；三个入口共用相同的 Wine prefix 和 PB9 ANSI 代码页。
ROOT="$ROOT"
WINE_BIN="\$ROOT/wine/wine-$WINE_VER-$WINE_FLAVOR/bin/$2"
export WINEPREFIX="\${WINEPREFIX:-\$ROOT/wine/prefix}"
export WINEDEBUG="\${WINEDEBUG:--all}"
export WINEDLLOVERRIDES="\${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export PATH="\$ROOT/xbin:\$ROOT/root/usr/bin:\$PATH"
export LD_LIBRARY_PATH="\$ROOT/root/usr/lib/x86_64-linux-gnu:\$ROOT/root/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
export XKB_CONFIG_ROOT="\$ROOT/root/usr/share/X11/xkb"
export FONTCONFIG_PATH="\$ROOT/root/etc/fonts"
export LANG="\${WORLD_PB_LOCALE:-zh_CN.UTF-8}" LC_ALL="\${WORLD_PB_LOCALE:-zh_CN.UTF-8}"
EOF
}

write_wrapper() {
  local exe dest
  for exe in wine winepath; do
    dest="$ROOT/wine/world-pb-$exe.sh"
    write_wine_header "$dest" "$exe"
    printf '%s\n' 'exec "$WINE_BIN" "$@"' >> "$dest"
    chmod 0755 "$dest"
  done
  write_wine_header "$ROOT/wine/pbnpm-wine.sh" wine
  cat >> "$ROOT/wine/pbnpm-wine.sh" <<EOF
# 虚拟显示：跑 test 时如果没有 DISPLAY，自动拉起 Xvfb 再执行，
# 这样 PB 窗口程序不会因为找不到显示而报错。
if [ -z "\${DISPLAY:-}" ]; then
  case "\${1:-}" in
    test|run)
      if [ -e "/tmp/.X11-unix/X$DISPLAY_NUM" ]; then
        export DISPLAY=":$DISPLAY_NUM"
      elif "\$ROOT/wine/start-display.sh" >/dev/null 2>&1; then
        export DISPLAY=":$DISPLAY_NUM"
      fi
      ;;
  esac
fi

if [ -z "\${PBNPM_EXE:-}" ]; then
  for f in $PROFILE_ROOT/*/node_modules/@local/dsh-pbnpm/bin/pbnpm.exe; do
    [ -f "\$f" ] && PBNPM_EXE="\$f" && break
  done
fi
[ -n "\${PBNPM_EXE:-}" ] || { echo "pbnpm-wine: 找不到 pbnpm.exe，请先安装 @local/dsh-pbnpm 插件" >&2; exit 127; }
[ -x "\$WINE_BIN" ] || { echo "pbnpm-wine: 找不到 Wine：\$WINE_BIN" >&2; exit 127; }

exec "\$WINE_BIN" "\$PBNPM_EXE" "\$@"
EOF
  chmod 0755 "$ROOT/wine/pbnpm-wine.sh"
  log "包装脚本：$ROOT/wine/pbnpm-wine.sh"
}

# ------------------------------------------------------- DSH 配置 ----
# 在 profile 的 cordis.patch.yml 里给 pbnpm 行写三项：
#   pbnpmPath                   → 上面的包装脚本
#   compileWorkDir / testWorkDir → $ROOT/pbnpm-work（/tmp 常常只有 256 MB）
configure_profile() {
  [ "$WITH_CONFIG" = "1" ] || { log "按要求跳过 DSH 配置"; return 0; }
  command -v node >/dev/null 2>&1 || { warn "没有 node，跳过 DSH 配置"; return 0; }
  local found=0 p
  for p in "$PROFILE_ROOT"/*/; do
    [ -d "$p/node_modules/@local/dsh-pbnpm" ] || continue
    found=1
    node - "$p/cordis.patch.yml" "$ROOT/wine/pbnpm-wine.sh" "$ROOT/pbnpm-work" <<'NODE'
const fs = require('fs');
const [file, exe, work] = process.argv.slice(2);
const block = [
  '- id: pbnpm',
  '  config:',
  `    pbnpmPath: ${exe}`,
  `    compileWorkDir: ${work}/compile`,
  `    testWorkDir: ${work}/test`,
].join('\n');
const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const parts = text.split(/^(?=- )/m);
const kept = [];
let replaced = false;
for (const part of parts) {
  if (part.trim() === '') continue;
  const first = part.split('\n')[0];
  if (/^- id:\s*["']?pbnpm["']?\s*$/.test(first)) { kept.push(block + '\n'); replaced = true; }
  else kept.push(part.endsWith('\n') ? part : part + '\n');
}
if (!replaced) kept.push(block + '\n');
const next = kept.join('');
if (next === text) { console.log(`${file}: pbnpm 配置已是最新`); process.exit(0); }
if (text) fs.writeFileSync(file + '.bak', text);
fs.writeFileSync(file, next);
console.log(`${file}: 已${replaced ? '更新' : '写入'} pbnpm 配置`);
NODE
  done
  [ "$found" = "1" ] || warn "没找到装过 @local/dsh-pbnpm 的 profile，跳过配置"
}

# --------------------------------------------------------- 自检 ----
smoke() {
  log "自检 1/2：命令行启动"
  local out
  out="$(cd "$ROOT" && timeout 180 "$ROOT/wine/pbnpm-wine.sh" --help 2>&1)" || die "pbnpm 启动失败"
  printf '%s' "$out" | iconv -f GBK -t UTF-8 2>/dev/null | grep -q 'pbnpm v' \
    || printf '%s' "$out" | grep -q 'pbnpm v' || die "pbnpm 输出异常：$(printf '%s' "$out" | head -3)"
  printf '%s' "$out" | iconv -f GBK -t UTF-8 2>/dev/null | sed -n '1p' || true

  log "自检 2/2：PBTest 编译执行"
  mkdir -p "$ROOT/pbnpm-work/smoke"
  cat > "$ROOT/pbnpm-work/smoke/smoke.pbtest" <<'PB'
subroutine test_smoke()
pbtest_assert_true(1 + 1 = 2, "wine 下 PBTest 可运行")
end subroutine
PB
  local test_out
  test_out="$(cd "$ROOT/pbnpm-work" && timeout 600 "$ROOT/wine/pbnpm-wine.sh" \
    test "$ROOT/pbnpm-work/smoke/smoke.pbtest" --pb-version 90 --ensure-runtime 2>&1)" || true
  if printf '%s' "$test_out" | iconv -f GBK -t UTF-8 2>/dev/null | grep -q '1 passed'; then
    log "PBTest 通过（PB 运行库已缓存到前缀里）"
  else
    warn "PBTest 未通过，可能是首次下载 PB 运行库失败（联网后重跑本脚本即可）"
    printf '%s' "$test_out" | iconv -f GBK -t UTF-8 2>/dev/null | tail -5 | sed 's/^/    /'
  fi
}

summary() {
  local total
  total="$(du -sh "$ROOT" 2>/dev/null | cut -f1)"
  log "安装位置：$ROOT（合计 $total）"
  du -sh "$ROOT/wine/wine-$WINE_VER-$WINE_FLAVOR" "$PREFIX" "$ROOT/root" 2>/dev/null | sed 's/^/    /'
  cat <<EOF

用法：
  命令行     $ROOT/wine/pbnpm-wine.sh --help
  开虚拟屏   $ROOT/wine/start-display.sh          # 打印 export DISPLAY=:$DISPLAY_NUM
  跑测试     DISPLAY=:$DISPLAY_NUM $ROOT/wine/pbnpm-wine.sh test x.pbtest --pb-version 90
EOF
  if [ "$WITH_WEB" = "1" ]; then
    cat <<EOF
  网页桌面   $ROOT/webvnc/start.sh                # 监听 $WEB_HOST:$WEB_PORT，带 ?token= 打开
EOF
  fi
  if [ "$WITH_CONFIG" = "1" ]; then
    cat <<EOF

下一步：重启 DSH，让 pbnpm 插件读到新的 pbnpmPath。
EOF
  fi
}

main() {
  log "安装根目录：$ROOT"
  if [ "$WINE_WRAPPERS_ONLY" = 1 ]; then
    [ "$WEB_STARTUP_ONLY" = 0 ] || die '请选择一种启动脚本更新模式'
    [ -x "$WINE_DIR/bin/wine" ] && [ -x "$WINE_DIR/bin/winepath" ] || die '请核对 ROOT、WINE_VER 和 WINE_FLAVOR，这里没有已安装的 Wine'
    write_wrapper
    return
  fi
  if [ "$WEB_STARTUP_ONLY" = 1 ]; then
    [ "$WITH_WEB" = 1 ] || die '--no-web 与 --web-startup-only 不能同时使用'
    write_webvnc_startup
    return
  fi
  mkdir -p "$ROOT/wine" "$ROOT/debs" "$ROOT/root" "$ROOT/xbin" "$ROOT/pbnpm-work"
  ensure_wine
  install_debs
  ensure_xvfb
  ensure_prefix
  write_wrapper
  write_display_script
  install_webvnc
  configure_profile
  smoke
  if [ "$CLEAN" = "1" ]; then
    log "清理下载缓存"
    rm -rf "$ROOT/debs" "$ROOT/debsrc" "$ROOT/wine"/*.tar.xz "$ROOT/webvnc"/*.tar.gz
  fi
  summary
}

main
