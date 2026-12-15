# DSH Review

在 VS Code 辅助侧栏使用 DeepSeek Harness（DSH）。本地窗口连接本机 DSH，Remote-SSH 窗口连接远端 DSH。扩展包已包含 DSH 桥接插件，只需在本机 VS Code 安装一次。

[下载 2.6.3 VSIX](https://github.com/Tlyer233/dsh-vscode-review/raw/main/dist/dsh-review-vscode-2.6.3.vsix) · [更新记录](CHANGELOG.md) · [提交问题](https://github.com/Tlyer233/dsh-vscode-review/issues)

## 安装与升级

1. 在 VS Code 1.106 或更高版本中，打开扩展视图，从右上角 **…** 菜单选择 **从 VSIX 安装**，选中下载的文件。
2. 打开受信任的本地或 Remote-SSH 工作区，点击 **DSH Review**。首次连接时，扩展会在工作区所在机器安装或更新桥接插件。
3. 已经打开的窗口请运行 **Developer: Reload Window**。如果侧栏提示重启 DSH，先确认正在进行的任务可以中断。

也可用命令行安装下载的文件。

```sh
code --install-extension ./dsh-review-vscode-2.6.3.vsix
```

## 如何切换会话

点击聊天区右上角的**会话列表按钮**，工作区和会话会浮在聊天区上方。点击会话即可进入对话。再次点击按钮、点击面板外的聊天区或按 `Esc` 可收起。展开和收起都保留聊天区原有宽度。

VS Code 内固定使用浮动会话列表、当前窗口过滤和按需新建工作区。DSH 设置页不再提供这三项开关，旧设置不会覆盖这些规则。

右侧工作区面板会按侧栏缩放后的可用宽度切换布局。小于 900 像素时，面板铺满整个 DSH 侧栏，点击右上角的收起按钮即可回到聊天。拉宽侧栏后可以继续分栏查看和拖动分隔条。

### 当前窗口能看到什么

- **打开了文件夹**时，会话列表、搜索和输入框的工作区选择器只显示这些目录及其子目录下已有的 DSH 工作区和会话。
- **没有打开文件夹**时，显示所连接 DSH 的全部工作区和会话，扩展不会自动新建工作区。
- **普通浏览器**中直接打开 DSH 仍保留原生导航和全部工作区。侧栏过滤只影响当前 VS Code 窗口，不会删除、移动或归档其他会话。

### 默认打开哪个工作区

启动或更改文件夹列表时，按 VS Code 资源管理器里的根目录顺序，用完整路径查找 DSH 工作区。找到第一个完全匹配的目录后，优先打开其中最近的非空、未归档主会话。没有这样的会话时，打开该目录的新会话。所有根目录都没有完全匹配时，只为第一个根目录创建工作区。之后可以在可见范围内自由切换。

假设 VS Code 按顺序打开了 `A`、`B`、`C` 三个文件夹。

| 已有的 DSH 工作区 | 侧栏可见 | 默认进入 | 自动新建 |
| --- | --- | --- | --- |
| A、B、C、D | A、B、C | A | 无 |
| C、B、D | B、C | B | 无 |
| C、D | C | C | 无 |
| D、E 或空 | A | A | A |
| A/sub | A、A/sub | A | A |
| A/sub、B | A/sub、B | B | 无 |

例如，打开 `/project/A` 能看到 `/project/A/sub` 的会话。父目录 `/project`、相邻目录 `/project/AB` 和其他位置的同名目录 `/other/A` 都不会显示。单独打开 `/project/A/sub` 时也不会显示父目录 A 的会话。

## 引用文件、代码和终端

| 来源 | 输入框 | 发送后 |
| --- | --- | --- |
| 资源管理器中的文件 | 文件名标签 | DSH 原生文件标签，点击打开文件 |
| 编辑器选区 | 带行号的文件标签，例如 `main.ts:10–12` | 可点击的行号链接 |
| 终端选区 | 终端名称标签 | 选中内容，保留原有的代码围栏 |

代码选区默认只发送 Markdown 链接，例如 `[main.ts:10–12](</project/main.ts#L10-L12>)`。在 VS Code 设置中将 `dshReview.snippetSend` 改为 `fence`，还会附上插入时选中的整行原文，适合尚未保存的修改。Notebook 沿用单元格和行号标记。

### 在编辑器中打开文件

在 DSH Review 侧栏点击文件、图片或代码引用，都会在当前 VS Code 窗口的编辑器中打开。代码引用会选中对应行。单击保留输入焦点，按住 `Alt`（Mac 上为 `Option`）单击可切换到编辑器。这是固定行为，旧版的关闭设置不再生效。独立浏览器中的 DSH 仍使用原生预览。

相对路径先从会话当前目录解析，再检查当前窗口的工作区目录。支持 macOS 和 Linux 路径、Windows 盘符和 UNC 共享路径，以及 `file://` 链接。Remote-SSH 窗口只打开当前远程主机上的文件。文件缺失或无法确定唯一目标时会提示。

粘贴的截图和上传的附件使用只读临时标签页，单个附件最大 32 MiB。重载窗口后可在对话中重新点击打开。磁盘上的普通文件和图片不受此限制。

## 常用操作

| 操作 | macOS | Linux / Windows |
| --- | --- | --- |
| 打开或切换 DSH Review | ⌘⌥D | Ctrl+Alt+D |
| 添加编辑器选区 | ⌘U | Ctrl+Alt+U |
| 添加资源管理器中的文件 | ⌘⇧L | Ctrl+Shift+L |
| 添加终端选区 | 连按两次 ⌘U | 连按两次 Ctrl+Alt+U |
| 重载聚焦中的侧栏 | Ctrl+R | Ctrl+R |

在 DSH 的插件设置中可以调整文件和代码片段的引用方式、配置文件链接的打开位置，或开启后台任务终端。需要结束任务时，在命令面板运行 **DSH Review: 停止 dsh 后台任务**。

## 连接与兼容性

| 工作区机器上的环境 | 扩展行为 |
| --- | --- |
| DSH `0.3.0-rc.2` 或 `0.2.2-rc.1` | 复用原有 CLI、Web 配置、模型和会话 |
| 其他版本 | 保留原有版本。若原生 Web 服务正在运行，可直接打开 |
| 未安装且没有历史数据 | 经确认后，按需安装 Node.js、pnpm 和 DSH `0.3.0-rc.2` |
| 有历史数据但找不到 CLI | 提示恢复原 CLI，避免不同版本误读配置 |

- 自动安装支持 macOS 和 Linux 的 x64、arm64 环境，需要 Bash、curl、tar 和用户级 launchd 或 systemd。首次下载需能访问 npm 和 Node.js 官方站点。Windows 本地可使用手动连接。
- Remote-SSH 使用本机 OpenSSH 连接同一台主机，需要 SSH 别名支持非交互登录和 Unix 套接字转发。空窗口可以从已有终端识别主机。若提示 **识别远程主机**，选择该主机上的任一目录即可。该目录不会加入工作区，侧栏仍会显示全部会话。远程连接失败时不会切换到本机。
- 关闭 VS Code 只断开侧栏连接。独立服务在主机保持运行时仍可执行定时任务。休眠或关机会影响执行。Linux 用户服务若要在最后一个登录会话退出后继续运行，需要启用 linger。

## 数据和权限

自动模式使用默认 Web 配置和回环地址，DSH 在工作区机器上处理登录。扩展管理的运行环境位于 `~/.local/share/dsh-review`，桥接插件设置保存在 `$DSH_HOME/review/settings.json`。工作区过滤是界面功能，文件访问权限仍由 DSH 和操作系统控制。

浏览器元素批注默认关闭。启用 `dshReview.annotationBridge` 后，扩展可通过本机 CDP 读取 VS Code 窗口中的批注和相关附件。此功能需要手动开启本机调试端口以及 DSH 的对应设置。

## 常见问题

**刚升级还看到旧侧栏**　重载 VS Code 窗口，并检查 DSH Review 是否提示重启工作区机器上的 DSH。

**找不到某个会话**　先检查当前窗口打开的根目录及 SSH 主机。要查看其他项目，打开对应目录或在空窗口中连接同一 DSH。

**需要移除桥接插件**　在工作区机器上运行 `dsh plugin --profile web remove dsh-review`。如果再次打开自动连接，扩展会重新安装桥接插件。

## 开发与打包

| 目录 | 用途 |
| --- | --- |
| [dsh-review-vscode](dsh-review-vscode) | VS Code 扩展根目录。用 VS Code 打开此目录并按 F5 调试 |
| [dsh-review](dsh-review) | DSH Web 桥接插件，包含会话范围和浮层逻辑 |
| [scripts](scripts) | 生成离线桥接包、文件摘要和兼容清单 |
| [test](test) | 窗口范围、连接、安装、权限与发布回归测试 |
| [dist](dist) | 可直接安装的 VSIX |

使用 Node.js 24.22.3 或更高的 24.x 版本，或者 Node.js 26.13.1 及以上版本。从仓库根目录执行以下命令。

```sh
cd dsh-review-vscode
npm ci
npm run vscode:prepublish
npm test
npm run package
```

修改桥接源码后需重新生成内置包再测试。打包命令会再次执行 `vscode:prepublish`，将 VSIX 写入 `dist/`。

[MIT License](dsh-review-vscode/LICENSE)
