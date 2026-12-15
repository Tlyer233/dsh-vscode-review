# DSH Review

在 VS Code 辅助侧栏使用 DeepSeek Harness（DSH）。选中代码、文件或终端输出即可添加到当前对话。打开 Remote-SSH 工作区时，扩展连接远端 DSH，文件引用和后台任务也跟随远端工作区。

## 快速开始

1. 使用 VS Code 1.106 或更高版本，在桌面端安装扩展。
2. 打开受信任的本机文件夹或 Remote-SSH 文件夹，点击 **DSH Review**，或者按下 `⌘⌥D`（macOS）或 `Ctrl+Alt+D`（Linux 和 Windows）。
3. 复用已有的 DSH Web 配置。缺少依赖时，确认工作区机器及安装提示。新用户可在 DSH 内配置模型。

| 操作 | macOS | Linux / Windows |
| --- | --- | --- |
| 将编辑器选区加入对话 | ⌘U | Ctrl+Alt+U |
| 将资源管理器选中的文件加入对话 | ⌘⇧L | Ctrl+Shift+L |
| 加入终端选区 | 连按两次 ⌘U | 连按两次 Ctrl+Alt+U |

在 DSH 设置中可开启后台任务终端。需要停止任务时，使用 **DSH Review** 的停止任务命令。关闭侧栏或退出 VS Code 后，独立后台服务仍可运行。

## 运行环境

- 兼容 DSH `0.3.0-rc.2` 和 `0.2.2-rc.1`。新安装默认选择 `0.3.0-rc.2`。遇到其他版本时保留现有环境，可打开已运行的原生 Web 页面。
- 自动安装支持 macOS 和 Linux 的 x64、arm64 环境。需要 Bash、curl、tar 和用户级 launchd 或 systemd。首次下载需要访问 Node.js 官方站点和 npm。Windows 本地使用现有的手动安装方式。
- SSH 模式需要同一 SSH 别名支持 OpenSSH 非交互连接和 Unix 套接字转发。扩展使用单独的 SSH 连接，不会在失败时转向本机。手动连接命令仅对当前工作区生效。
- 自动模式使用本机回环 HTTP 地址和默认 Web 配置。使用自定义反向代理的用户可以指定受信任的侧栏地址。

## 数据和权限

扩展内含 DSH 桥接包。首次连接兼容版本时，扩展会通过 DSH CLI 在工作区机器的 Web 配置中安装或更新桥接包。安装新运行环境前会请求确认，专用安装目录为 `~/.local/share/dsh-review`。DSH 自行处理登录。桥接服务在工作区机器上运行。

浏览器元素批注默认关闭。启用 `dshReview.annotationBridge` 前，请确认允许扩展通过本机 CDP 读取 VS Code 窗口中的批注和附件。此功能还要求本地调试端口及 DSH 的对应设置。VSIX 不会自动打开该端口。

[项目文档](https://github.com/Tlyer233/dsh-vscode-review#readme) · [报告问题](https://github.com/Tlyer233/dsh-vscode-review/issues)
