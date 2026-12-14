# dsh-review-vscode

VS Code extension pairing with the `dsh-review` dsh plugin:

- Embeds `dsh web` in the secondary sidebar (`Cmd+Alt+D` / `Ctrl+Alt+D`) with automatic session-cookie auth proxy (`dsh-auth-proxy.js`)
- Sends editor selections (`Cmd+U` / `Cmd+L`), explorer files (`Cmd+Shift+L`), and terminal selections to the dsh composer
- Streams dsh background bash jobs into read-only VS Code terminals (`dsh-jobs.js`)
- Opens clicked chat file links and plan cards inside VS Code editors
- Optional CDP element-annotation forwarding (`anno-cdp.js` / `anno-heap.js`)

(Shadow git, phantom/ghost deleted lines, and inline diff review were removed in 2.2.0.)
