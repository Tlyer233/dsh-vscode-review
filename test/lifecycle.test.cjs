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
