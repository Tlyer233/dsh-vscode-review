'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { fileHost, openFile } = require('../dsh-review-vscode/lib/file-opener')
const { attachmentPreviews } = require('../dsh-review-vscode/lib/attachment-preview')
const authority = 'ssh-remote+3080'
const remote = path => ({ scheme: 'vscode-remote', authority, path, fsPath: 'Z:\\wrong-host' })
const local = fsPath => ({ scheme: 'file', fsPath })

function fixture(platform, folders, files, ssh = false, home) {
  const calls = [], checked = []
  const vscode = {
    env: { remoteName: ssh ? 'ssh-remote' : undefined },
    commands: { async executeCommand(...args) { calls.push(args) } },
    Uri: { from: u => u, file: local }, FileType: { File: 1, Directory: 2 },
    workspace: {
      workspaceFolders: folders.map(uri => ({ uri })),
      fs: { async stat(uri) {
        checked.push(uri)
        if (!files.includes(uri.path || uri.fsPath)) throw Error('missing')
        return { type: 1, size: 7 }
      } },
      findFiles: async () => [],
    },
  }
  const host = fileHost(vscode, ssh ? authority : null, { hostHome: home }, platform)
  return { vscode, host, checked, calls, open: (...args) => openFile(vscode, host, ...args) }
}

for (const platform of ['darwin', 'linux']) {
  test(platform + ' opens native images and decodes file URLs exactly once', async () => {
    const path = '/p/截图 #1%20.png'
    const f = fixture(platform, [local('/p')], [path, '/p/a#L2'])
    await f.open('截图 #1%20.png', '')
    await f.open('file:///p/%E6%88%AA%E5%9B%BE%20%231%2520.png', '', { keepFocus: false })
    await f.open('/p/a#L2', '', { literal: true })
    assert.deepEqual(f.calls[0], ['vscode.open', local(path), { preview: false, preserveFocus: true }])
    assert.deepEqual(f.calls[1], ['vscode.open', local(path), { preview: false, preserveFocus: false }])
    assert.equal(f.calls[2][1].fsPath, '/p/a#L2')
    for (const foreign of ['C:\\p\\test.md', 'file://server/share/a', 'command:x', 'https://example.org/foo.txt', 'file:///a%00.txt']) {
      await assert.rejects(f.open(foreign, ''))
    }
    assert.equal(f.checked.length, 3)
  })
}

test('Windows drive paths, UNC, home, relative backslashes and file URLs stay native', async () => {
  const p = 'D:\\项目 A\\lib\\file #%.png'
  const share = '\\\\server\\share\\photo 1.jpeg'
  const f = fixture('win32', [local('D:\\项目 A')], [p, share, 'C:\\Users\\xi\\file'], false, 'C:\\Users\\xi')
  for (const input of [p, 'D:/项目 A/lib/file #%.png', '/D:/项目 A/lib/file #%.png',
    'file:///D:/项目%20A/lib/file%20%23%25.png', '.\\lib\\file #%.png']) {
    await f.open(input, '')
    assert.equal(f.calls.at(-1)[1].fsPath, p)
  }
  for (const input of [share, '//server/share/photo 1.jpeg', 'file://server/share/photo%201.jpeg']) {
    await f.open(input, '')
    assert.equal(f.calls.at(-1)[1].fsPath, share)
  }
  await f.open('~\\file', '')
  assert.equal(f.calls.at(-1)[1].fsPath, 'C:\\Users\\xi\\file')
  for (const input of ['C:relative.txt', '/home/other/test', '\\\\?\\C:\\foo', '\\\\.\\pipe\\file']) {
    await assert.rejects(f.open(input, ''))
  }
})

test('SSH from Windows or Mac resolves the Linux session first and never uses local fsPath', async () => {
  for (const platform of ['win32', 'darwin']) {
    const f = fixture(platform, [local('/local'), remote('/project'), remote('/other')],
      ['/project/x', '/other/x', '/project/sub/x', '/home/xi/x'], true, '/home/xi')
    await f.open('x', '/project/sub')
    assert.deepEqual(f.calls[0][1], { scheme: 'vscode-remote', authority, path: '/project/sub/x' })
    await f.open('~/x', '')
    assert.equal(f.calls[1][1].path, '/home/xi/x')
    await assert.rejects(f.open('x', ''), /同名/)
    await assert.rejects(f.open('/missing/x', ''), /找不到/)
    await assert.rejects(f.open('C:/foo.txt', ''), /不匹配/)
    f.vscode.workspace.findFiles = async () => [local('/local/logo.png')]
    await assert.rejects(f.open('logo.png', ''), /找不到/)
    assert.ok(f.checked.every(uri => uri.authority === authority && !uri.path.includes('wrong-host')))
    assert.throws(() => fileHost(f.vscode, null, {}), /远程主机/)
  }
})

test('attached images are read-only and uploaded files are resolved by ID on the current host', async () => {
  const hash = 'a'.repeat(64)
  const path = '/home/xi/.dsh/attachments/v1/files/aa/' + hash + '/中文.md'
  const f = fixture('darwin', [], [path], true, '/home/xi')
  let provider
  const v = f.vscode
  v.EventEmitter = class {}
  v.FileSystemError = { NoPermissions: () => Error('read-only') }
  v.workspace.registerFileSystemProvider = (scheme, value, opts) => {
    assert.equal(scheme, 'dsh-review-attachment')
    assert.equal(opts.isReadonly, true)
    provider = value
  }
  v.workspace.fs.readFile = async uri => {
    assert.equal(uri.path, path)
    assert.equal(uri.authority, authority)
    return Buffer.from('content')
  }
  const open = attachmentPreviews(v, { subscriptions: [] })
  const base64 = Buffer.from([1, 2, 3]).toString('base64')
  await open({ name: '截图', base64, mime: 'image/png' }, f.host, undefined, true)
  const uri = f.calls[0][1]
  assert.ok(uri.path.endsWith('/截图.png'))
  assert.deepEqual(Array.from(provider.readFile(uri)), [1, 2, 3])
  assert.throws(() => provider.writeFile(uri), /read-only/)
  await open({ id: 'sha256:' + hash, name: '中文.md' }, f.host, '/home/xi/.dsh', false)
  assert.equal(provider.readFile(f.calls[1][1]).toString(), 'content')
  for (const name of ['..', '../a', '..\\a', 'C:bad']) {
    await assert.rejects(open({ id: 'sha256:' + hash, name }, f.host, '/home/xi/.dsh'))
  }
  assert.equal(f.calls.length, 2)
})
