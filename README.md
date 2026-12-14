# dsh-review

dsh 插件 + VS Code 扩展：VS Code 侧栏集成 dsh web、选区/文件/终端 chip 发送、后台任务终端与工作区隔离。

## Features

- VS Code 副边栏内嵌 dsh web（自动 cookie 代理，支持 Remote-SSH）
- 文件 / 代码选区 / 终端选区 / 浏览器元素批注发送到 dsh 输入框（ipynb 含块号：`nb.ipynb C3 L1~L5`）
- 当前工作区作用域守护、会话列表与搜索过滤、点击文件/计划在 VS Code 编辑器打开
- 后台 bash 任务输出转发到只读 VS Code 终端并支持 kill
- 仅 VS Code iframe 内启用桥接；独立浏览器不改原生对话 UI

## Install

macOS / Linux:

```bash
./install.sh
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

装了之后：完全退出 VS Code（Cmd+Q / File>Exit）再开，并重启 dsh web。

## Uninstall

```bash
./uninstall.sh
```

Windows:

```cmd
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

## Storage

```text
$DSH_HOME/review/
  settings.json             # 设置卡持久化
  plans/                    # 点击计划卡片导出的临时 markdown
```

## License

MIT
