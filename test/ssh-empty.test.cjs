'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')
const { screen } = require('../dsh-review-vscode/lib/setup-page')
const source = readFileSync(require.resolve('../dsh-review-vscode/lib/remote-put'), 'utf8')
const remote = host => ({ scheme: 'vscode-remote', authority: 'ssh-remote+' + host, path: '/data' })
const terminal = cwd => ({ creationOptions: { cwd } })

function mount(...terminals) {
  const vscode = {
    env: { remoteName: 'ssh-remote' },
    workspace: {},
    window: { terminals: terminals.map(terminal), showWarningMessage() {} },
  }
  const module = {}
  runInNewContext(source, { module, Buffer, require: name => name === 'vscode' ? vscode : name === 'fs' ? {} : require(name) })
  return { vscode, ...module.exports }
}

test('an empty SSH window uses the terminal host without making its cwd a folder', () => {
  const h = mount(remote('3080'), '/tmp', remote('3080'), { scheme: 'file', path: '/tmp' })
  assert.equal(h.remoteAuthority(), 'ssh-remote+3080')
  assert.equal(h.vscode.workspace.workspaceFolders, undefined)
  h.vscode.window.terminals = []
  assert.equal(h.remoteAuthority(), 'ssh-remote+3080')
  h.vscode.env.remoteName = undefined
  assert.equal(h.remoteAuthority(), null)
})

test('an existing folder takes priority and the same server remains bound after closing it', () => {
  const h = mount(remote('another'))
  h.vscode.workspace.workspaceFolders = [{ uri: remote('3080') }]
  assert.equal(h.remoteAuthority(), 'ssh-remote+3080')
  h.vscode.workspace.workspaceFolders = []
  assert.equal(h.remoteAuthority(), 'ssh-remote+3080')
})

test('ambiguous SSH windows never guess a host or write locally, a remote directory resolves only the server', async () => {
  const h = mount(remote('3080'), remote('another'))
  assert.equal(h.remoteAuthority(), null)
  await assert.rejects(h.put('/not-a-local-destination', Buffer.from('')), /无法确定远端/)
  assert.deepEqual(screen({ kind: 'sshEmpty' })[2], ['identify', 'retry'])
  h.vscode.window.showOpenDialog = async () => [{ scheme: 'file', path: '/tmp' }]
  assert.equal(await h.chooseRemoteHost(), false)
  h.vscode.window.showOpenDialog = async () => [remote('3080')]
  assert.equal(await h.chooseRemoteHost(), true)
  assert.equal(h.remoteAuthority(), 'ssh-remote+3080')
  assert.equal(h.vscode.workspace.workspaceFolders, undefined)
})
