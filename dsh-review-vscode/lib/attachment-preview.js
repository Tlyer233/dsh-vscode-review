'use strict'

const { createHash } = require('node:crypto')

const scheme = 'dsh-review-attachment'
const maxBytes = 32 * 1024 * 1024
const imageTypes = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/bmp': 'bmp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/x-icon': 'ico' }

// Draft attachments and pasted images often only have a browser blob URL.
// Keep a read-only copy in this window, never in the workspace or DSH store.
function attachmentPreviews(vscode, context) {
  const files = new Map()
  const changed = new vscode.EventEmitter()
  const get = uri => {
    const file = files.get(uri.path)
    if (!file) throw vscode.FileSystemError.FileNotFound(uri)
    return file
  }
  const deny = () => { throw vscode.FileSystemError.NoPermissions() }
  const provider = {
    onDidChangeFile: changed.event,
    watch() { return new vscode.Disposable(() => {}) },
    stat(uri) {
      const { bytes, time } = get(uri)
      return { type: vscode.FileType.File, ctime: time, mtime: time, size: bytes.length }
    },
    readFile(uri) { return get(uri).bytes },
    readDirectory: deny, createDirectory: deny, writeFile: deny, delete: deny, rename: deny,
  }
  context.subscriptions.push(changed, vscode.workspace.registerFileSystemProvider(scheme, provider, { isReadonly: true }))

  return async function open(data, host, root, preserveFocus) {
    let bytes
    let name = String(data.name || 'attachment')
    if (data.id) {
      // DSH 0.3.0 file cards carry a content ID, not a workspace path.
      const hash = /^sha256:([a-f0-9]{64})$/.exec(data.id)?.[1]
      if (!hash || !root || !name || /[\\/:\x00-\x1f]/.test(name) || /^\.{1,2}$/.test(name)) throw Error('附件地址无效')
      const address = host.paths.join(host.native(root), 'attachments', 'v1', 'files', hash.slice(0, 2), hash, name)
      const uri = host.uri(address)
      if ((await vscode.workspace.fs.stat(uri)).size > maxBytes) throw Error('附件超过 32 MiB')
      bytes = await vscode.workspace.fs.readFile(uri)
    } else {
      if (typeof data.base64 !== 'string' || data.base64.length > 4 * Math.ceil(maxBytes / 3)) throw Error('附件无效或超过 32 MiB')
      bytes = Buffer.from(data.base64, 'base64')
    }
    if (bytes.length > maxBytes) throw Error('附件超过 32 MiB')
    name = name.split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g, '_').slice(-180)
    if (!name || /^\.+$/.test(name)) name = 'attachment'
    const ext = imageTypes[data.mime]
    if (ext && !name.toLowerCase().endsWith('.' + ext) && !(ext === 'jpg' && /\.jpeg$/i.test(name))) name += '.' + ext
    const hash = createHash('sha256').update(bytes).digest('hex')
    const uri = vscode.Uri.from({ scheme, path: '/' + hash + '/' + name })
    if (!files.has(uri.path)) {
      // Bound resident data even when several large attachment tabs stay open.
      let size = bytes.length
      for (const f of files.values()) size += f.bytes.length
      if (size > 128 * 1024 * 1024) {
        const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs)
        // Native image editors can be opaque to the tab API. Keep matching
        // labels when no URI is exposed.
        const opened = new Set(tabs.map(tab => tab.input?.uri?.path || tab.label))
        for (const [key, f] of files) {
          if (opened.has(key) || opened.has(key.split('/').pop())) continue
          files.delete(key)
          size -= f.bytes.length
        }
        if (size > 128 * 1024 * 1024) throw Error('请先关闭部分附件标签页')
      }
      files.set(uri.path, { bytes, time: Date.now() })
    }
    await vscode.commands.executeCommand('vscode.open', uri, { preview: false, preserveFocus })
  }
}

module.exports = { attachmentPreviews }
