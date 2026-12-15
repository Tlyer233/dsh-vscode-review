# dsh-review

DSH Review 的 Web 桥接插件。常规安装只需在本机 VS Code 安装 [DSH Review](https://github.com/Tlyer233/dsh-vscode-review#安装与升级)。扩展会为受支持的工作区安装桥接包。

插件使用 DSH 的 Web 登录接口，在工作区机器上处理登录。侧栏、文件引用、后台任务和设置通过同一连接工作。设置保存在 `$DSH_HOME/review/settings.json`。

## 手动维护

从仓库根目录构建，并在工作区机器的 Web 配置中安装。

```sh
node scripts/pack-bridge.cjs
dsh plugin --profile web add ./dsh-review-vscode/bridge/dsh-review.tgz --force
```

如需移除，执行 `dsh plugin --profile web remove dsh-review`。
