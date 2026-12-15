'use strict'
const vscode = require('vscode')
const { connect, workspaceHost, manifest } = require('./connection')
const { setupHtml, screen } = require('./setup-page')
const { connectDshJobs } = require('./dsh-jobs')
const { setFrameBaseUrl, reloadDshWebview, dshComposerBootId, state } = require('./dsh-browser')
const legacy = require('./dsh-process')
const { remoteAuthority, chooseRemoteHost } = require('./remote-put')
const { startAuthProxy } = require('./dsh-auth-proxy')

function installWorkspace(context, log) {
  let controller,
    result,
    jobs,
    pending,
    checking,
    current,
    disposed = false
  const manualKey = 'dshReview.endpoint'
  const cfg = () => vscode.workspace.getConfiguration('dshReview')
  const remote = () => vscode.env.remoteName || ''
  function windowHost() {
    const folders = vscode.workspace.workspaceFolders
    const authority = remoteAuthority()
    if (!folders?.length && authority) {
      // An authority identifies the server only. The UI still gets zero roots.
      return workspaceHost(remote(), [{ uri: { scheme: 'vscode-remote', authority } }])
    }
    return workspaceHost(remote(), folders)
  }
  const label = () => {
    const host = windowHost()
    return host ? 'SSH · ' + host : '本机'
  }
  function reset() {
    const previous = controller
    controller = null
    previous?.abort()
    jobs?.disconnect()
    jobs = null
    result?.close?.()
    result = null
    state.hostHome = state.hostData = undefined
    setFrameBaseUrl('')
  }
  function show(s) {
    current = s
    const view = state.dshView
    if (!view || disposed) return
    let place
    try {
      place = label()
    } catch {
      place = '远程工作区'
    }
    view.description = s.kind === 'loading' ? '' : place
    view.webview.html = setupHtml(place, s)
  }
  function open(url, description) {
    current = { kind: 'active', description }
    setFrameBaseUrl(url)
    reloadDshWebview(true)
  }
  function notify(message) {
    log(message)
    const token = controller
    void vscode.window.showErrorMessage('DSH Review · ' + message, '重试').then(choice => {
      if (choice === '重试' && !disposed && token === controller) void run()
    })
  }
  function failed(message) {
    show({ kind: 'error' })
    if (state.dshView?.visible) notify(message)
  }
  async function stopped() {
    reset()
    // Clear the old iframe before hiding it. Only a new reveal may reconnect.
    show({ kind: 'stopped' })
    if (state.dshView?.visible) await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar')
  }
  function run(action = 'connect') {
    if (disposed) return Promise.resolve()
    if (!pending) pending = perform(action).finally(() => { pending = undefined })
    return pending
  }
  async function perform(action) {
    const stopping = action === 'stop'
    // A refused stop must leave a working connection and draft intact.
    if (!stopping) reset()
    controller ??= new AbortController()
    const token = controller
    try {
      if (!vscode.workspace.isTrusted) throw Error('请先信任当前工作区。')
      if (!stopping) show({ kind: 'loading' })
      const selected = context.workspaceState.get(manualKey)
      // Keep local Windows installs and existing manual desktop setups usable.
      const legacyLocal =
        !remote() && (process.platform === 'win32' || cfg().get('connectionMode') === 'manual')
      if (action === 'connect' && (selected || legacyLocal || cfg().get('connectionMode') === 'manual')) {
        const url = selected || cfg().get('webviewUrl') || cfg().get('webUrl')
        const target = new URL(url)
        if (
          !/^https?:$/.test(target.protocol) ||
          target.username ||
          target.password ||
          target.search ||
          target.hash
        )
          throw Error('仅支持不带凭据的 HTTP(S) 服务地址')
        if (legacyLocal && !selected && !cfg().get('webviewUrl') && target.hostname === '127.0.0.1') {
          const proxy = startAuthProxy({
            targetPort: legacy.dshPort(),
            frameId: dshComposerBootId(),
            listenPort: Number(cfg().get('authProxyPort') || 3081),
            onListening: () => {
              if (controller !== token) return
              jobs = connectDshJobs({ port: Number(new URL(proxy.url).port), log })
              open(proxy.url, '本机 · 传统模式')
            },
            onError: () => {
              if (controller === token) failed('本机代理无法启动。')
            },
          })
          result = proxy
        } else open(target.href, '手动 · ' + target.host)
        return
      }
      if (remote() === 'ssh-remote' && !vscode.workspace.workspaceFolders?.length && !remoteAuthority()) {
        show({ kind: 'sshEmpty' })
        return
      }
      const host = windowHost()
      const port = Number(cfg().get('dshPort') || 3080)
      log('工作区 ' + label() + ' · ' + action)
      const r = await connect({
        frameId: dshComposerBootId(),
        host,
        port,
        action,
        signal: token.signal,
        onProgress: (title) => {
          if (token === controller) log(title)
        },
        onClose: () => {
          if (token !== controller || disposed) return
          reset()
          failed('连接已断开。请检查工作区服务。')
        },
      })
      if (token !== controller || disposed) {
        r.close?.()
        return
      }
      log('DSH ' + (r.version || '') + ' ' + r.kind)
      if (r.kind === 'stopped') return await stopped()
      if (stopping) {
        r.close?.()
        throw Error('无法确认服务已停止，请检查工作区运行环境。')
      }
      result = r
      if (r.kind !== 'ready') {
        show(r)
        return
      }
      state.hostHome = r.home
      state.hostData = r.data
      jobs = connectDshJobs({ port: r.port, host: host || undefined, log })
      open(r.url, label() + ' · ' + r.version + ' · 已连接')
      if (r.linger === false && !context.workspaceState.get('lingerShown')) {
        void context.workspaceState.update('lingerShown', true)
        void vscode.window.showWarningMessage(
          'Linux 未启用 linger。最后一个登录会话退出后，用户服务可能停止，定时任务会延后。'
        )
      }
    } catch (e) {
      if (disposed || token !== controller) return
      if (stopping && current?.kind === 'active') {
        log(e.message)
        void vscode.window.showErrorMessage('DSH Review · ' + e.message)
      } else failed(e.message)
    }
  }
  // A retained Webview is resolved only once. Probe the existing bridge on
  // each reveal without rebuilding a healthy chat or losing its draft.
  async function reveal() {
    if (disposed || pending) return pending
    if (current?.kind !== 'active') return run()
    if (!result?.healthy) return // Explicit manual URL.
    if (checking) return checking
    const token = controller
    const live = result
    checking = live.healthy().then(ok => {
      if (!ok && token === controller && !disposed && state.dshView?.visible) return run()
    }).finally(() => { checking = undefined })
    return checking
  }
  async function manual() {
    const value = await vscode.window.showInputBox({
      title: '仅连接此工作区的 DSH',
      prompt: '输入已信任的侧栏地址。此操作不重启服务。',
      placeHolder: 'http://127.0.0.1:13081',
    })
    if (!value) return
    let u
    try {
      u = new URL(value)
    } catch {}
    if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || u.hash || u.search) {
      void vscode.window.showErrorMessage('请输入不带凭据的 HTTP(S) 服务地址。')
      return
    }
    await context.workspaceState.update(manualKey, u.href)
    await run()
  }
  async function control(action) {
    if (pending) await pending
    if (disposed) return
    if (
      context.workspaceState.get(manualKey) ||
      cfg().get('connectionMode') === 'manual' ||
      (!remote() && process.platform === 'win32')
    ) {
      if (remote() || context.workspaceState.get(manualKey))
        return vscode.window.showInformationMessage('手动连接的服务请在原机器上管理。')
      if (action !== 'stop') return legacy.restartDsh()
      await legacy.stopDsh()
      return stopped()
    }
    const verb = action === 'restart' ? '重启' : '停止'
    const ok = await vscode.window.showWarningMessage(
      verb + ' ' + label() + ' 的 DSH 会中断正在运行的任务。',
      { modal: true },
      verb
    )
    if (ok === verb) {
      if (pending) await pending
      await run(action)
    }
  }
  function register(id, callback) {
    context.subscriptions.push(vscode.commands.registerCommand('dshReview.' + id, callback))
  }
  register('setDshUrl', manual)
  register('followWorkspace', async () => {
    await context.workspaceState.update(manualKey, undefined)
    if (cfg().get('connectionMode') === 'manual')
      await cfg().update('connectionMode', 'workspace', vscode.ConfigurationTarget.Global)
    await run()
  })
  register('restartDsh', () => control('restart'))
  register('stopDsh', () => control('stop'))
  for (const [id, cmd] of [
    ['restartDshProxy', legacy.restartDshProxy],
    ['restartDshBili', legacy.restartDshBili],
  ]) {
    register(id, () =>
      !remote() && cfg().get('connectionMode') === 'manual' && !context.workspaceState.get(manualKey)
        ? cmd()
        : vscode.window.showInformationMessage('自定义本机重启命令仅在本机手动模式可用。')
    )
  }
  register('killDshJob', async (id) => {
    if (!jobs) return vscode.window.showInformationMessage('请先连接增强模式。')
    if (typeof id !== 'string') id = ''
    if (!id && jobs.killActive()) return
    if (!id) id = await vscode.window.showInputBox({ prompt: '输入要停止的后台任务 ID' })
    if (id) jobs?.kill(id)
  })
  // A restored terminal may arrive after the extension has activated.
  context.subscriptions.push(vscode.window.onDidOpenTerminal(() => {
    if (current?.kind === 'sshEmpty' && remoteAuthority()) void run()
  }))
  context.subscriptions.push({
    dispose() {
      disposed = true
      reset()
    },
  })
  return {
    open: () => run(),
    reveal,
    timeout() {
      if (current?.kind === 'active' && state.dshView?.visible) notify('侧栏加载超时。')
    },
    active: () => current?.kind === 'active',
    ready(view) {
      if (view === state.dshView && current?.kind === 'active') view.description = current.description
    },
    async handle(action) {
      if (!current || current.kind === 'active' || !screen(current)[2].includes(action)) return
      if (action === 'native' && result?.kind === 'native')
        return vscode.env.openExternal(vscode.Uri.parse(result.url))
      if (action === 'restart') return control('restart')
      if (action === 'manual') return manual()
      if (action === 'identify') {
        if (await chooseRemoteHost()) await run()
        return
      }
      if (action === 'install') {
        const ok = await vscode.window.showInformationMessage(
          '在 ' + label() + ' 安装所需组件并启动用户服务？',
          {
            modal: true,
            detail:
              '使用独立安装目录，按需下载 Node.js、pnpm 和 DSH ' +
              manifest.dsh +
              '。已有 DSH 不会被升级或降级。',
          },
          '安装'
        )
        if (ok === '安装') await run('install')
      } else await run()
    },
  }
}
module.exports = { installWorkspace }
