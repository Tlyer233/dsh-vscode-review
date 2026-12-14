# DSH Review

在本机 VS Code 安装后打开 DSH 侧栏。本地工作区连接本地 DSH，Remote-SSH 工作区连接远端 DSH。扩展包含对应的 DSH 桥接插件。

- 自动模式支持 macOS 和 Linux 用户级 systemd，匹配 DSH `0.2.2-rc.1`。
- 找不到 DSH 时，确认后可安装独立运行环境。检测到未适配版本时，可打开运行中的原生 DSH。
- 在编辑器或终端选中内容后发送到 DSH，侧栏按工作区显示会话。关闭观察终端会断开显示，停止任务请用显式停止命令。
- Remote-SSH 需要本机 OpenSSH 可以非交互连接同一别名。手动地址仅对当前工作区生效。

详见[安装及兼容性说明](https://github.com/Tlyer233/dsh-vscode-review#安装)。
