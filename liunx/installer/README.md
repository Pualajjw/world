# 在 Linux 上跑 pbnpm + 网页远程桌面

让 DSH 的 `@local/dsh-pbnpm` 插件在 Linux 上使用 Windows 版 `pbnpm.exe`，
并把虚拟屏幕做成网页，在 world 的浏览器里直接看/操作 PB 程序的窗口。

- **Wine 完整保留 GUI**：d3d / dxgi / mshtml / 字体全在，PB 窗口程序测试能正常开窗
- **Xvfb 虚拟显示器**：无头服务器也有屏幕
- **x11vnc + noVNC**：浏览器打开一个网址即可操作
- **中文字体**：Droid Sans Fallback 装进前缀并登记注册表，PB 里的中文不是方框
- 全程**不需要 root**：Debian 包用 `dpkg-deb` 解到安装目录，靠 `LD_LIBRARY_PATH` / `PATH` 生效

## 一键安装

```bash
./install-pbnpm-wine.sh                 # 完整安装 + 写 DSH profile 配置
./install-pbnpm-wine.sh --no-config     # 只装环境，不改 DSH 配置
./install-pbnpm-wine.sh --no-web        # 不装网页远程桌面（x11vnc + noVNC）
WEB_HOST=0.0.0.0 ./install-pbnpm-wine.sh --web-startup-only # 已安装环境：只更新启动脚本和 Compose 片段
./install-pbnpm-wine.sh --clean         # 装完删下载缓存
ROOT=/opt/pbnpm ./install-pbnpm-wine.sh # 换安装目录，默认 /data/dsh/tools

# 让局域网可访问（会自动生成口令写进 token.txt）
WEB_HOST=0.0.0.0 ./install-pbnpm-wine.sh
```

可重复运行：每步先检查，已完成跳过；下载带 sha256 校验；损坏的 deb 自动重下。
最后跑两项自检（`pbnpm --help` + 一次真实 PBTest 编译执行）。

## 网页远程桌面

服务装在 `/data/dsh/tools/webvnc/`：

| 文件 | 作用 |
| --- | --- |
| `start.sh` | 启动服务（默认 `127.0.0.1:6080`，对外访问安装时用 `WEB_HOST=0.0.0.0`） |
| `stop.sh` | 停止服务 |
| `webvnc.js` | HTTP 静态托管 + WebSocket↔TCP 桥 |
| `novnc/` | noVNC 1.7.0（已裁剪到 1.7 MB） |
| `token.txt` | 口令，权限 600；重启服务后不变 |

```bash
/data/dsh/tools/webvnc/start.sh
/data/dsh/tools/webvnc/stop.sh
```

浏览器打开：

```
http://<这台机器的IP>:6080/?token=<token.txt 里的口令>
```

在 world 里：开始菜单 →「浏览器」→ 地址栏粘贴上面这条带 token 的地址。

### 口令怎么带

三种方式服务端都认：

| 方式 | 例子 |
| --- | --- |
| 查询参数 | `http://<IP>:6080/?token=<口令>` |
| HTTP Basic | `curl -u x:<口令> http://<IP>:6080/` |
| Cookie | 首次带 `?token=` 打开后自动种下 |

Cookie 这一步是必需的：noVNC 打开 WebSocket 时不会把页面 URL 上的 `?token=` 带过去，
只带同源 cookie。所以页面第一次必须用 `?token=` 打开。

### 换口令 / 换端口 / 换监听地址

```bash
/data/dsh/tools/webvnc/stop.sh
printf '%s\n' '新口令' > /data/dsh/tools/webvnc/token.txt
PORT=6080 HOST=0.0.0.0 /data/dsh/tools/webvnc/start.sh
```

`/status` 返回 JSON 状态（同样需要口令）。

### Docker / 1Panel：随 DSH 容器自启

安装时会生成 `$ROOT/webvnc/compose.webvnc.yaml`。对已经装好 Wine 的容器，以 DSH 用户运行 `WEB_HOST=0.0.0.0 bash install-pbnpm-wine.sh --web-startup-only` 即可生成；如原安装改过 `ROOT`、`WEB_HOST`、`WEB_PORT` 或 `DISPLAY_NUM`，请传入原值。不会重新下载 Wine、重建 prefix 或轮换已有口令。`--no-web` 不会新装或启用 WebVNC。

1. **宿主机管理员**核对生成片段，将其中的 `entrypoint` 合并到 1Panel **现有 DSH 服务**；保留原来的端口、数据卷和其他设置。默认服务键是 `deepseek-harness`，其他名称可用 `COMPOSE_SERVICE` 指定。不要把整个主 Compose 换成片段，也不要让宿主机自动信任容器可写目录里的 Compose 文件。
2. 该入口针对原入口为 `tini -- /usr/local/bin/docker-entrypoint.sh` 且有 `/usr/sbin/gosu`、`node` 用户的 1Panel DSH 镜像。它先降权、清空 DSH 环境后后台启动 WebVNC，再 `exec` 回镜像原入口；即使 WebVNC 启动失败，DSH 仍能正常启动。若镜像不同或配置过自定义入口，不要直接覆盖。
3. 保存配置、先保存编辑器草稿并退出 PB，在维护窗口**只重建一次 DSH 服务**。此后从 World 重启、`docker restart` 或从 1Panel 停止再启动，都会重新执行入口；不依赖 Compose 的 `post_start` 或进入容器手动 `nohup`。
4. 就绪标准是带口令的 `/status` 同时返回 `displayAlive: true` 和 `vncAlive: true`。若已安装 `start-world-window-manager.sh`，它也会随虚拟显示恢复标题栏。启动输出只写入 `$ROOT/webvnc/container.log`（权限 `0600`，每次容器启动替换），不要公开日志或链接。其他部署可继续手动运行 `start.sh`。

## 装完得到什么

```
$ROOT/
├── wine/
│   ├── wine-11.22-staging-amd64-wow64/   Wine 本体（删了 include/man/doc/*.a）
│   ├── prefix/                           WINEPREFIX（PB 运行库 + 中文字体在这里）
│   ├── pbnpm-wine.sh                     ★ 包装脚本，插件用它当 pbnpmPath
│   └── start-display.sh                  启动 Xvfb，打印 export DISPLAY=:99
├── webvnc/                               网页远程桌面（见上）
├── root/                                 从 Debian 包解出的 .so / 二进制 / 字体
├── xbin/xkbcomp                          Xvfb 需要的键盘编译工具
├── fontcache/                            fontconfig 缓存
└── pbnpm-work/                           pbnpm 编译与测试工作目录
```

DSH profile 的 `cordis.patch.yml` 会被写入：

```yaml
- id: pbnpm
  config:
    pbnpmPath: /data/dsh/tools/wine/pbnpm-wine.sh
    compileWorkDir: /data/dsh/tools/pbnpm-work/compile
    testWorkDir: /data/dsh/tools/pbnpm-work/test
```

`compileWorkDir` / `testWorkDir` 特意挪出 `/tmp`：容器里 `/tmp` 常常只有 256 MB，
而一次编译要复制整个 PBL。

## PB9 中文显示

F5 运行用 `wine/world-pb-wine.sh`，路径转换用 `wine/world-pb-winepath.sh`，编译写回用 `wine/pbnpm-wine.sh`。三个入口都为 Wine 设定 `zh_CN.UTF-8`：在配套的 Wine 11.22 下，Windows ANSI 代码页为 **936 (GBK)**。这与 noVNC 传输、Linux 终端的编码是两回事。其他语言的工程可用 `WORLD_PB_LOCALE` 覆盖。已安装的环境执行 `bash install-pbnpm-wine.sh --wine-wrappers-only` 即可更新这三个入口（自定义过安装路径、Wine 版本或 profile 路径时请传回原值），不用重装。修改包装脚本后，保存运行中的工作并退出 PB，再按 F5；无需转换 PBL 文件或重启容器。

## 日常用法

```bash
# 纯命令行（不需要显示）
/data/dsh/tools/wine/pbnpm-wine.sh --help
/data/dsh/tools/wine/pbnpm-wine.sh pbl list /path/to/lib.pbl --json

# PB 测试（test/run 会自动拉起虚拟屏）
/data/dsh/tools/wine/pbnpm-wine.sh test case.pbtest --pb-version 90 --ensure-runtime
```

插件侧不用改：DSH 重启后 `pbnpmPath` 生效，界面里的编译、预览、PBTest 按钮
走的都是这条 Wine 路径。

## 体积

| 部分 | 大小 |
| --- | --- |
| Wine 本体 | 650 MB |
| WINEPREFIX（内置 DLL 已硬链接去重，省 545 MB） | 124 MB |
| Debian 运行库 + 字体 | 82 MB |
| noVNC | 1.7 MB |
| **合计** | **约 930 MB** |

## 为什么这么绕

1. **没有 root、系统分区只读**：`apt install` 不可用，只能解包 + 环境变量。
2. **Xvfb 写死了 `/usr/bin/xkbcomp`**：脚本复制一份 `Xvfb`，把该路径字符串清零，
   让它在 `PATH` 里找 `$ROOT/xbin/xkbcomp`。
3. **wow64 前缀会复制 1440 个内置 DLL**：和 `lib/wine` 逐字节相同，脚本改硬链接。
4. **fontconfig 的 `conf.d` 全是绝对路径软链**：解包后 17 个断链，整个配置不生效
   （这是中文变方框的一半原因）；脚本换成真实文件，并用 `local.conf` 补真实字体目录。
5. **Wine 默认字体没有中文**：装 Droid Sans Fallback，登记到
   `HKLM\...\Fonts` 并把 `MS Shell Dlg` / `Tahoma` / `Arial` 等替换过去。
6. **GitHub release 直连经常卡住**：依次尝试直连、gh-proxy、ghfast。

## 卸载

```bash
rm -rf /data/dsh/tools/{wine,root,xbin,webvnc,pbnpm-work,fontcache}
# 再把 profile 的 cordis.patch.yml 里那段 pbnpm 配置删掉
```
