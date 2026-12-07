# Linux Web 的关机 / 重启

这两个菜单项只管理**一个 DSH Web 容器或 systemd 服务**。网页不能选择容器、PID、命令或主机关机。停止后从 1Panel / Docker 或 `systemctl start` 恢复；重启后等服务就绪，再刷新网页。配置[WebVNC 容器入口](../installer/README.md#docker--1panel随-dsh-容器自启)后，远程桌面会随 DSH 容器启动；关机前正在运行的 PB 工程不会自动重跑。

## 一次性配置（管理员，在 systemd 宿主机执行）

需要 Python 3、systemd 和 Docker CLI（仅 Docker 模式）。从本目录复制文件，**不要从可被 DSH 用户改写的目录执行宿主机控制器**：

```sh
getent group world-dsh-power >/dev/null || sudo groupadd --system world-dsh-power
sudo install -D -o root -g root -m 0755 controller.py /usr/local/libexec/world-dsh-power.py
sudo install -o root -g root -m 0644 world-dsh-power.socket world-dsh-power@.service /etc/systemd/system/
sudoedit /etc/world-dsh-power.conf
```

在配置文件中固定目标（二选一）。以下 Docker 名称是示例，请用 `docker ps --format '{{.Names}}'` 核对实际部署：

```ini
WORLD_POWER_DRIVER=docker
WORLD_POWER_TARGET=dsh-web
```

非 Docker 的系统级服务示例：

```ini
WORLD_POWER_DRIVER=systemd
WORLD_POWER_TARGET=dsh-web.service
```

```sh
sudo chown root:root /etc/world-dsh-power.conf
sudo chmod 0600 /etc/world-dsh-power.conf
sudo systemctl daemon-reload
sudo systemctl enable --now world-dsh-power.socket
getent group world-dsh-power | cut -d: -f3  # 以下用到的宿主机组 GID
```

- **Docker / 1Panel**：在 DSH 服务的 Compose `volumes` 中追加 `"/run/world-dsh-power:/run/world-dsh-power:ro"`，在 `group_add` 中追加上面查到的**数字 GID**（字符串）。保留原有配置，在维护窗口重建 DSH 容器使挂载和附加组生效。若入口脚本会切换用户并重置附加组，请确保**实际 DSH 进程**仍属于该 GID。可由管理员将 `.socket` 单元的 `SocketGroup` 改成专供 DSH 运行账户使用的宿主机组。不要改成 `0666`，也不要挂载 Docker 套接字、赋予 DSH Docker 组权限或开启 `privileged`。示例（将 `GID` 换成实际数字，合并到原服务，不要替换已有的挂载）：

  ```yaml
  volumes:
    - /run/world-dsh-power:/run/world-dsh-power:ro
  group_add:
    - "GID"
  ```
- **直接运行的 systemd 服务**：给 DSH 的 `.service` 添加 `SupplementaryGroups=world-dsh-power`，然后在维护窗口重启该服务。没有服务管理器的裸 `node` / CLI 启动方式不支持自我重启。
- World 默认连接 `/run/world-dsh-power/control.sock`。如使用不同的**容器内**挂载路径，请在启动 DSH 的环境设置 `WORLD_DSH_POWER_SOCKET` 为绝对路径。

## 无中断验收与卸载

用原有的已认证网页打开「开始 → 电源」。这一步只探测固定容器/服务是否在运行，**不会排队执行操作**。点击动作后仍有二次确认；取消不会发送关停请求。确认后，由宿主 systemd 延迟执行，网页断开不会取消任务。控制器不通、无权限或目标不存在时，不会改为杀进程或重启 Linux。

可用 `journalctl -u world-dsh-power-pending.service` 查看已排队操作的实际执行结果。禁用入口用 `sudo systemctl disable --now world-dsh-power.socket`；如有待执行定时器，可在其触发前停止 `world-dsh-power-pending.timer`。
