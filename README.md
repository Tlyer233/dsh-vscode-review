# DSH Review

在 VS Code 辅助侧栏使用 DeepSeek Harness。打开本地文件夹时使用本机 DSH，打开 Remote-SSH 文件夹时使用工作区机器的 DSH。两种模式都支持文件引用、选区、会话过滤和后台任务终端。

[下载 DSH Review 2.4.0](https://github.com/Tlyer233/dsh-vscode-review/raw/main/dist/dsh-review-vscode-2.4.0.vsix) · [使用指南](dsh-review-vscode/README.md) · [版本记录](dsh-review-vscode/CHANGELOG.md)

## 安装

在本机 VS Code 1.106 或更高版本中选择 **扩展 → 从 VSIX 安装**。也可以下载后在本机执行以下命令。

```sh
code --install-extension ./dsh-review-vscode-2.4.0.vsix
```

打开受信任的工作区，点击辅助侧栏中的 **DSH Review**。VSIX 已包含桥接包。Mac 和 Linux 的自动模式会在工作区机器上安装或更新桥接插件。升级后如果窗口已打开，执行 **Developer: Reload Window**。

| 工作区环境 | 行为 |
| --- | --- |
| DSH 0.3.0-rc.2 | 复用现有 Web 服务、账号、模型与会话 |
| DSH 0.2.2-rc.1 | 保留已有 CLI，使用旧版连接接口 |
| 其他版本 | 保留现有环境，提供原生 Web 入口 |
| 无 CLI、无历史数据 | 确认后按需安装 Node.js、pnpm 和 DSH 0.3.0-rc.2 |
| 仅有历史数据 | 提示恢复原 CLI，避免误用其他版本读取配置 |

自动模式使用默认 Web 配置和回环 HTTP。SSH 工作区需要本机 OpenSSH 可使用同一别名非交互连接，并允许转发到 Unix 套接字。连接失败时不会改连本机。DSH 使用自己的登录流程，VS Code 扩展无需读取 DSH 密钥文件。

DSH 后台服务由 launchd 或 systemd 管理。退出 VS Code 不会停止独立服务。主机休眠、退出系统账号或关闭服务器会影响任务执行。Linux 用户服务在最后一个登录会话退出后继续运行需要启用 linger。

## 项目结构

- [dsh-review-vscode](dsh-review-vscode) 是 VS Code 扩展根目录。包含扩展清单、入口、调试配置、图标、说明、许可证和变更日志。用 VS Code 打开此目录后可按 F5 调试。
- [dsh-review](dsh-review) 是 DSH 侧桥接插件源码。修改后运行 `node scripts/pack-bridge.cjs` 生成内置包及摘要。
- [test](test) 包含连接、权限、发布清单和安装回归测试。[dist](dist) 保存当前可安装 VSIX。

## 开发与打包

使用 Node.js 24.22.3 或更高的 24.x 版本，或者 Node.js 26.13.1 及以上版本。使用 npm 从锁文件恢复依赖。

```sh
cd dsh-review-vscode
npm ci
npm run vscode:prepublish
npm test
npm run package
```

打包自动执行 `vscode:prepublish`。产物包含桥接包和运行依赖。发布到 Marketplace 前请核实发布者账户 `dsn`、图标使用权限和扩展版本，确认测试与打包通过后单独发布。

## 手动维护

Windows 本机可使用 `install.ps1`。旧版双端安装脚本会调整桌面配置并清理 Shadow Git 存储。日常安装推荐使用 VSIX。移除 VS Code 扩展会保留工作区机器上的 DSH，如需单独移除桥接插件，在对应机器执行 `dsh plugin --profile web remove dsh-review`。

[MIT License](dsh-review-vscode/LICENSE)
