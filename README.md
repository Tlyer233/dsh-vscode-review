# DSH Review

在 VS Code 辅助侧栏使用工作区机器上的 DSH。支持发送代码选区、文件和终端选区，按工作区过滤会话，并在终端查看后台任务。

## 安装

1. 下载 [dsh-review-vscode-2.3.0.vsix](./dist/dsh-review-vscode-2.3.0.vsix)。在本机 VS Code 的扩展菜单选择 **从 VSIX 安装**。
2. 打开本地文件夹或 Remote-SSH 文件夹，点击 DSH 侧栏。首次安装或更新后，已打开的窗口可执行 **Developer: Reload Window**。
3. 如果工作区机器上没有 DSH，确认安装即可。已有 DSH 的用户保留原有账户、会话、配置和其他插件。

也可在下载目录运行 `code --install-extension ./dsh-review-vscode-2.3.0.vsix`。只需在运行 VS Code 桌面的机器上安装一次。不要在 SSH 终端重复安装 UI 扩展。

## 连接与版本

| 情况 | 默认行为 |
| --- | --- |
| 本机 macOS 或 Linux 工作区 | 连接本机 DSH |
| Remote-SSH 工作区 | 使用本机 OpenSSH 连接工作区的 SSH 别名，在远端检查、安装和运行 DSH |
| DSH 0.2.2-rc.1 | 复用 CLI 和 web profile，自动校验并安装内置的 2.3.0 桥接插件 |
| 其他 DSH 版本 | 保留现有安装，运行中的服务可通过原生浏览器入口打开，登录交给原版 DSH |
| 仅有历史数据但找不到 CLI | 停止自动安装，恢复原 CLI 后重新检测 |

- 自动模式需要受信任的工作区。SSH 要求该别名能在本机通过 `ssh -o BatchMode=yes <别名>` 连接，并允许转发至远端 Unix 套接字。连接失败不会切回本机。可用命令 **dsh: 手动连接 DSH 地址** 针对当前工作区设置可信地址，再用 **dsh: 跟随工作区重新连接** 恢复自动模式。
- 自动安装面向 macOS 和支持用户级 systemd 的 Linux，支持 x64 和 arm64。缺少依赖时确认后在工作区机器的 `~/.local/share/dsh-review/` 安装专用 Node.js、pnpm 或 DSH。初次下载需要访问 nodejs.org 和 npm。Windows 本机保留原有安装脚本与传统模式。
- 桥接包随 VSIX 分发。扩展通过 DSH 官方 CLI 装入工作区机器的 web profile。桥接更新需要重启时会明确提示。不会降级 DSH、复制另一台机器的密钥或软链接用户数据。
- 后台服务由 macOS LaunchAgent 或 Linux 用户级 systemd 管理，复用已有的 `dsh-web.service`。退出 VS Code 会断开侧栏和终端，停止任务请使用 **dsh: 停止 dsh 后台任务**。定时任务要求主机保持唤醒、服务持续运行。Linux 最后一个登录会话退出后继续服务需要用户启用 linger。
- 元素批注依赖本机 VS Code 的可选 CDP 配置。VSIX 不会修改用户的 `argv.json`。旧版的 `install.sh` 与 `install.ps1` 仍可用于手工部署，它们会更改桌面配置并清理旧 Shadow Git 存储。

## 开发

`dsh-review/` 是 DSH 插件源码，`dsh-review-vscode/` 是 VS Code UI 扩展。编辑桥接代码后先重打包，再运行测试和构建。版本白名单在 `dsh-review/package.json` 的 `engines.dsh`，当前只接受一个精确版本。

```sh
node scripts/pack-bridge.cjs
node --test test/*.test.cjs
cd dsh-review-vscode
npx @vscode/vsce package --skip-license -o ../dist/dsh-review-vscode-2.3.0.vsix
```

## License

MIT
