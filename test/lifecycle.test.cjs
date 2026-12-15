'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { runInNewContext } = require('node:vm')
const runtime = require('../dsh-review-vscode/lib/host-runtime')

// Use the actual workspace controller, replacing only VS Code and the network.
function sidebar(t, remote = false) {
  const trace = [], notices = [], commands = {}
  const view = { visible: true, webview: {} }
  const state = { dshView: view }
  const context = { subscriptions: [], workspaceState: { get() {} } }
  const authority = 'ssh-remote+3080'
  const env = remote ? { remoteName: 'ssh-remote' } : {}
  const vscode = {
    env,
    workspace: {
      isTrusted: true,
      getConfiguration: () => ({ get() {} }),
      workspaceFolders: remote ? [{ uri: { scheme: 'vscode-remote', authority } }] : [],
    },
    commands: {
      registerCommand(name, fn) { commands[name] = fn },
      async executeCommand(name) {
        assert.equal(name, 'workbench.action.closeAuxiliaryBar')
        trace.push('hide')
        view.visible = false
      },
    },
    window: {
      onDidOpenTerminal() {},
      async showWarningMessage(msg, options, confirm) { return confirm },
      async showErrorMessage(message) { notices.push(message) },
    },
  }
  const server = {
    active: true,
    async connect({ action, host }) {
      assert.equal(host, remote ? '3080' : '')
      trace.push(action)
      if (server.error) throw Error(server.error)
      if (action === 'stop') {
        server.active = false
        return { kind: 'stopped' }
      }
      server.active = true
      return { kind: 'ready', version: 'test', port: 1234, close() { trace.push('close') },
        healthy: async () => { trace.push('probe'); return server.active } }
    },
  }
  const entry = require.resolve('../dsh-review-vscode/lib/workspace')
  const local = createRequire(entry)
  const deps = {
    vscode,
    './connection': { ...local('./connection'), connect: server.connect },
    './remote-put': { remoteAuthority: () => remote ? authority : null },
    './dsh-process': {},
    './dsh-jobs': { connectDshJobs: () => ({ disconnect() {} }) },
    './dsh-browser': { state, setFrameBaseUrl() {}, dshComposerBootId: () => 'test',
      reloadDshWebview() { view.webview.html = 'chat'; trace.push('chat') } },
  }
  const module = {}
  runInNewContext(fs.readFileSync(entry, 'utf8'), {
    module, process: { platform: 'darwin' }, AbortController, require: id => deps[id] || local(id),
  })
  const controller = module.exports.installWorkspace(context, () => {})
  t.after(() => { for (const sub of context.subscriptions) sub?.dispose?.() })
  return { controller, view, trace, server, notices, stop: commands['dshReview.stopDsh'] }
}

for (const remote of [false, true]) {
  test((remote ? 'SSH' : 'Mac') + ' reuses live chat, stops once, resumes only after another reveal', async t => {
    const h = sidebar(t, remote)
    await h.controller.open()
    await h.controller.reveal()
    assert.deepEqual(h.trace, ['connect', 'chat', 'probe'])
    await h.stop()
    assert.equal(h.view.visible, false)
    assert.equal(h.server.active, false)
    assert.equal(h.controller.active(), false)
    assert.doesNotMatch(h.view.webview.html, /未连接到工作区|服务已停止/)
    assert.deepEqual(h.trace.slice(3), ['stop', 'close', 'hide'])
    h.view.visible = true
    await Promise.all([h.controller.reveal(), h.controller.reveal()])
    assert.deepEqual(h.trace.slice(6), ['connect', 'chat'])
    assert.equal(h.controller.active(), true)
    h.server.active = false
    await h.controller.reveal()
    assert.deepEqual(h.trace.slice(-4), ['probe', 'close', 'connect', 'chat'])
    assert.equal(h.notices.length, 0)
  })
}

test('failed stop keeps the original chat and reports the problem outside the webview', async t => {
  const h = sidebar(t)
  await h.controller.open()
  h.server.error = 'identity not confirmed'
  await h.stop()
  assert.equal(h.view.webview.html, 'chat')
  assert.ok(h.view.visible && h.server.active && h.controller.active())
  assert.equal(h.notices.length, 1)
  assert.match(h.notices[0], /identity not confirmed/)
})

test('a failed connection retries on reveal without parking an error page', async t => {
  const h = sidebar(t)
  h.server.error = 'offline'
  await h.controller.open()
  assert.equal(h.notices.length, 1)
  assert.doesNotMatch(h.view.webview.html, /<button|offline|未连接到工作区/)
  h.server.error = ''
  await h.controller.reveal()
  assert.equal(h.view.webview.html, 'chat')
})

test('a manual web listener must match the selected CLI and profile', () => {
  const cli = '/example/node/bin/dsh'
  for (const line of ['node ' + cli + ' --profile web --no-open', '/opt/node ' + cli + ' web', 'node ' + cli]) {
    assert.ok(runtime.matchesCli(line, cli))
  }
  for (const line of ['node ' + cli + '-other', 'node /tmp/site.js ' + cli, 'node ' + cli + ' --profile rescue',
    'node ' + cli + ' --profile=other', 'bash -c ' + cli + ' web']) {
    assert.ok(!runtime.matchesCli(line, cli))
  }
})

// Exercise the macOS service code on both platforms without touching launchd
// or the user's login items. A registered job can be idle and have no PID.
function macHost({ registered = true, running = true } = {}) {
  const commands = []
  const file = require.resolve('../dsh-review-vscode/lib/host-runtime')
  const cli = '/test/bin/dsh'
  const saved = runtime.agentDefinition(cli, 3080)
  saved.EnvironmentVariables.PATH = '/another/window'
  const execFileSync = (bin, args) => {
    if (bin === '/usr/sbin/lsof') return 'p14571'
    if (bin === '/bin/ps') return '501 node ' + cli + ' web'
    if (bin === '/usr/bin/plutil' && args[0] === '-convert') return JSON.stringify(saved)
    if (bin !== '/bin/launchctl') throw Error('unexpected system command')
    if (args[0] === 'print') {
      if (!registered) throw Error('not loaded')
      return running ? 'state = running\n  pid = 14571' : 'state = not running'
    }
    commands.push(args.join(' '))
    if (args[0] === 'kill') running = false
    if (args[0] === 'kickstart' || args[0] === 'bootstrap') running = true
    return ''
  }
  const module = {}
  const source = fs.readFileSync(file, 'utf8') +
    '\ncheck = probe; module.exports = {stopService, startService};'
  runInNewContext(source, {
    module, setTimeout,
    process: { platform: 'darwin', pid: 1234, getuid: () => 501, env: { PATH: '/bin', DSH_HOME: saved.EnvironmentVariables.DSH_HOME } },
    probe: async () => running ? 'dsh' : 'free',
    require: name => {
      if (name === 'node:child_process') return { execFileSync }
      if (name === 'node:fs') return { existsSync: () => true, mkdirSync() {}, writeFileSync() { throw Error('unexpected plist rewrite') } }
      return require(name)
    },
  })
  return { commands, stop: () => module.exports.stopService(cli, 3080), start: () => module.exports.startService(cli, 3080) }
}

test('macOS reuses its registered LaunchAgent across restart, stop and reopen', async () => {
  const h = macHost()
  const id = 'gui/501/com.dsn.dsh-review.web'
  for (let i = 0; i < 2; i++) {
    await h.stop()
    await h.stop()
    h.start()
  }
  const cycle = ['kill SIGTERM ' + id, 'kickstart ' + id]
  assert.deepEqual(h.commands, [...cycle, ...cycle])
})

test('macOS can register an existing plist without rewriting it for a different PATH', () => {
  const h = macHost({ registered: false, running: false })
  h.start()
  assert.equal(h.commands.length, 1)
  assert.match(h.commands[0], /^bootstrap gui\/501 .*com\.dsn\.dsh-review\.web\.plist$/)
})
