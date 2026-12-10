# World Vscode 独立版（Windows x86）

用 `world vscode.exe` 打开 `pbjson.pbt` 后，左侧列出工程的 8 个 PBL，中间显示应用对象 `pbjson.sra` 的 `open` 事件。

![World Vscode 打开 pbjson.pbt：工程树、open 事件脚本和应用对象属性](docs/pbjson-project.png)

## 使用分发包

`release/` 的两个制品彼此独立，任选一个：

- **world vscode.zip**：用 Windows 的“全部提取”解压，打开 `world vscode` 文件夹，双击 `world vscode.exe`。必须保留同目录的 `resources`、`locales` 和 DLL；不要从 ZIP 预览窗口内只运行或拖出 EXE。
- **world vscode.exe**：单文件便携版，同一个 EXE 只在首次运行时显示进度并解压，以后双击直接打开编辑器。同时启动多个实例只解压一次；首次解压中断，下次会重试。
- `SHA256SUMS.txt`：两个文件的 SHA-256；可用 `Get-FileHash '.\world vscode.zip'` 核对。

单文件版的运行文件保存在 `%LOCALAPPDATA%\World Vscode\portable\<构建 ID>`。新版使用单独的目录，不覆盖正在运行的旧版。需要回收空间时，请先关闭编辑器，再删除不需要的构建目录；下次运行对应 EXE 会重新解压。这不会删除工程。

PB 运行库版权声明见 [NOTICE.txt](NOTICE.txt)。ZIP 版解压后，声明就在 `world vscode.exe` 旁；单文件版首次运行后，在上述构建缓存目录中查看同名文件。两种发行包都在 `licenses/pbhelp/NOTICE` 中保留了项目声明原文。

支持 Windows 10/11 桌面。基础包包含 Electron/Node x86、MinGit、原生 pbnpm 和 PB API 目录；不包含 Python、PB 运行库或 PB8 IDE。启动编辑器、读写源码、浏览 API、使用 Git 和会话终端不需要 Python。

- **普通 PBT/PBL 工程**使用随包的 `pbnpm.exe` 构建 EXE、生成独立 PBD 或新建空 PBL。可选内嵌或外置 PBD；读取已有的编译库对象或 PB EXE 内嵌对象需要完整的 `pbnpm-pbd` 插件。
- **PB 运行库**默认按版本缓存在 `%USERPROFILE%\.pbpkg\runtime`，可通过 `PBNPM_PB_RUNTIME_ROOT` 指定已有缓存。构建和新建空库时会按需准备匹配的 DLL；离线使用请提前准备。PB9+ 的 PBT 由原生 `pbnpm.exe` 运行。
- **通过 PB8 IDE 运行**时使用本机安装的 `pb80.exe`，可通过 `WORLD_PB80_IDE` 指定绝对路径。

可直接传入文件夹、`.sr*` 源文件或 `.pbt`：

```powershell
& '.\world vscode.exe' 'D:\项目\demo.pbt'
```

无参数启动时会重新打开上次成功打开的 `.pbt`。如果该文件已移走或工程无法加载，会打开默认目录。传入文件或目录时优先打开指定目标。

Git 面板中的 PB 工程基线按工程路径保存。切换工程、关闭窗口或重启后，仍可查看相对该基线的对象更改，也可以继续提交或撤销上次基线提交。快照保存在 `%USERPROFILE%\.dsh\world\pb-baselines-v1`（设置 `DSH_HOME` 时使用该目录下的 `world\pb-baselines-v1`）。

独立窗口复用 World 的编辑器、Git/搜索、PB 工程和设计视图；不启动 World 桌面。依赖 DSH 桌面插槽的 Office 原生预览、World 桌面应用等不在这个包内。

## 手动增量更新

单文件版和解压后的 ZIP 版都可以点击标题栏的 **检查更新**。窗口会显示当前版本、GitHub Release 的最新正式版、变化文件数和下载量。确认下载后，程序复用本地已有文件，按 SHA-256 校验新版本，再提示 **立即重启** 或 **稍后**。如果还有未保存的编辑或正在运行的会话，请先处理再重启。以后双击原来的 EXE 也会打开已准备好的新版。

第一次使用此功能，需要下载一次带有「检查更新」按钮的完整 EXE 或 ZIP。后续可以跨版本更新。增量版本保存在 `%APPDATA%\World Vscode\updates` 下，按原启动目录隔离。请为一份完整的解压目录预留磁盘空间。项目和 EXE 旁的可选插件继续沿用原位置。

## 可选的 pbnpm-pbd

默认包**不包含也不自动安装** `pbnpm-pbd`。普通 PBT/PBL 工程、源码设计器和会话终端无需它。要启用编译库 PBD 或 PB EXE 内嵌对象的工程支持，只需退出应用，把可信来源的完整插件目录放在**你实际双击的 EXE 旁边**，再打开应用：

```text
world vscode.exe
pbnpm-pbd/
  index.js
  bridge.py
  bin/pbnpm.exe
  …其余插件文件
```

单文件版放在分发 EXE 旁，不要放在运行缓存目录。ZIP 版放在解压后的 `world vscode` 文件夹内，与 EXE 平级。源码开发启动时放在 `start.cmd` 旁。不要多套一层 `pbnpm-pbd/pbnpm-pbd`。移走该目录并重启即恢复基础版；不改 DSH 的插件配置。

## 会话（CLI 终端）

点击标题栏的会话按钮，从菜单里选 **DeepSeek Harness / Codex / Claude Code**，就会在工作目录里新开一个终端标签。每个标签是一个独立 PTY：可以同时开多个、互不影响；切走再切回不重启进程，关掉标签就结束它自己的进程树。

CLI 按这个顺序查找，找到第一个就用：

1. 环境变量：`DSH_CLI`、`CODEX_CLI`、`CLAUDE_CLI`（完整路径，可含空格）
2. `PATH` 里的同名命令
3. 常见安装位置（`%LOCALAPPDATA%\Programs`、`%APPDATA%\npm` 等）
4. 仅 dsh：DeepSeek Harness 的 Windows 协议注册信息旁边的 `resources/runtime/cli/bin/dsh.cmd`

dsh 不带 `--profile` 会直接报错退出（它不会自己弹选择）。所以菜单里点 DeepSeek Harness 后：只装了一个 profile 就直接用它；装了多个就列出 `$DSH_HOME/profiles` 下的名字让你选（`desktop` 由 Harness 桌面独占，不列出）。设置 `DSH_PROFILE` 不会跳过选择，只是把那一项标成「默认」。CLI 使用自己的凭据，本应用不保存模型密钥，也不拼接 shell 命令发送用户输入。

```powershell
$env:CLAUDE_CLI = 'D:\nodejs\claude.cmd'
$env:DSH_PROFILE = 'tui'
```

找不到某个 CLI 只会让菜单里那一项显示“未安装”，不影响打开文件、设计和其它 CLI。终端原生模块是 32 位版本，源码开发时如果缺失，先运行 `node build-node-pty-ia32.mjs`（需要 Visual Studio C++ 工具链和 Python）。

## 开发与打包

开发和打包需要 Node 24、npm，以及支持 `build exe/pbd` 的 `pbnpm.exe`（0.8.17 起）。需要更新该工具时，在仓库 `pbnpm` 目录运行 `xrun-310.bat`，脚本会同步两个插件的原生程序。开发时不复制也不重编原插件：渲染器引用 `../vscode-app.js`、`../world-vscode-pb/client-src.js`；本机编辑器服务复用 World 的源码处理以及 PB、基础 pbnpm 的宿主入口。窗口图标及两个 EXE 的图标都来自 VSCode 扩展清单引用的 `vscode-pypower/resources/pypower.svg`。

```powershell
npm ci
npm test
.\start.cmd
npm run package
npm run verify:release
node verify-native-build.mjs
node verify-addon.mjs ..\..\pbnpm-pbd
```

默认运行 `..\sync-world.cmd` 只同步并推送源码，不需要 `gh` 或本地打包制品，也不会创建或修改 GitHub Release。

重新运行 `npm run package` 时，保留 `release/world vscode.zip` 和 `release/update-build.json` 即可复用上一包。日志中的 `ZIP 增量：复用 N 个文件，仅压缩 M 个新增或修改的文件` 表示缓存命中。删除和改名会反映到新的完整 ZIP；旧包缺失或校验不通过时自动全量压缩。单文件 EXE 仍按原方式构建。

`..\sync-world.cmd releases` 会在推送前切换并核实 `github.com/Pualajjw` 的 `gh` 登录身份，随后用该账号发布；请提前在 `gh` 中登录过此账号。不会修改全局 Git 配置，普通同步和 `--no-push` 不会切换账号。

发布独立版时，先更新 `world/package.json` 的版本，在本目录运行 `npm run package`，然后在同一目录运行 `..\sync-world.cmd releases`。打包会把 World 版本写入应用，并将 EXE、ZIP 的 SHA-256 和文件索引存入本地 `release/update-build.json`。同步脚本发布 `world-vscode-update.json`，并在存在上一版清单且有文件内容变化时生成 `world-vscode-patch.bin`。首个版本提供基线清单；跨版本所需的额外文件通过当前 ZIP 的 HTTP Range 获取。

`node --test test-update.mjs` 使用本地小型制品和模拟的 Release 响应，覆盖增量、跨版、校验失败与重试。

要单独验证启动缓存，可运行 `node verify-portable-cache.mjs <makensis.exe 的路径>`（打包器解压的 `stage-*/nsis/Bin/makensis.exe` 即可）。它使用小型测试包检查中断恢复、同时双击、重复启动和新版隔离。

打包器复制运行所需模块与资源，校验预编译工具的 SHA-256，移除开发依赖/调试映射和多余的 Electron 语言包。单文件用 7z 的 BCJ2 + LZMA2 无损压缩 x86 载荷；NSIS 启动器内置 32 位解压器，用户不需要安装 7-Zip。首次启动时临时目录需要额外约 100 MB 空间，缓存命中时不再解压。打包时按十进制检查最终 EXE，达到 100,000,000 字节就停止发布。ZIP 仍用 Deflate，兼容 Windows 自带解压。不会调用 xmake 或重新编译 pbnpm。可设置：

- `WORLD_PB_BUILD_CACHE`：基础包（Electron、MinGit、NSIS、LZMA、koffi，约 180 MB）和 staging 目录的位置，默认 `D:\DevCaches\world-pb-build`。默认值刻意避开 `%TEMP%`：那里每天会被清理，C 盘也常常没空间，缓存一丢下次打包就要重下几百 MB。下载走 `curl -C -` 断点续传，中断后重跑会接着下。
- 打包只清理当次失败留下的 `stage-*`；`*.part` 是没下完的基础包，会保留到下一次续传。构建成功后可手动清理旧 `stage-*`，不影响已生成的 `release`。

包内不会包含用户的 DSH 配置、密钥、会话或工程。
