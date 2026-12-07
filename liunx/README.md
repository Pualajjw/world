# World 的 Linux 专用组件

这里存放 DSH Web 电源控制器和 PB 远程运行的 Linux/Wine 专用实现与部署脚本。World 仅在 Linux 宿主运行 PB 时加载 `world/pb-wine.js`。

| 目录 | 来源和用途 |
| --- | --- |
| [`power/`](./power/README.md) | Linux Web 电源控制：宿主机上的 systemd 套接字只管理管理员指定的一个 DSH 服务或容器。 |
| `installer/` | Wine 安装脚本、`debs.txt` 依赖清单、网关源码及 [WebVNC 随容器启动说明](./installer/README.md#docker--1panel随-dsh-容器自启)。 |
| `tools/wine/` | 容器 `/data/dsh/tools/wine/` 中的 Wine、winepath、pbnpm 包装脚本及 Xvfb 启动脚本。 |
| `tools/webvnc/` | 容器 `/data/dsh/tools/webvnc/` 中实际使用的启动、停止、窗口管理器脚本和网关源码。`start.sh` 支持容器自启，有窗口管理器脚本时会一并启动。 |
| `world/` | `pb-wine.js` 负责 Wine 启动参数、路径转换和进程监管。跨平台任务管理、浏览器端远程标签、noVNC 查看器和中转仍在 World 插件根目录。 |
| `../world-vscode-pb/liunx/world/vendor/` | Linux 宿主通过 Wine 使用的 `pb-run-job.exe` 和对应 C++ 源码。它是 Windows x86 程序，由 Wine 执行，不是 Linux ELF。 |

`installer/` 是安装时的输入，`tools/` 是已部署的脚本；不要用前者批量覆盖后者。`tools/` 中的路径和默认参数属于当前部署，窗口管理器脚本还依赖已安装的 Openbox。运行所需的 Wine、Wine prefix、Openbox、noVNC 静态资源和依赖包不在此目录内。

未复制 `.env`、`token.txt`、日志、用户工程或会话数据。部署到其他环境时请独立配置凭据，不要提交到仓库。
