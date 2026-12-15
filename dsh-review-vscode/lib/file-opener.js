'use strict'

const path = require('node:path')
const os = require('node:os')
const { fileURLToPath } = require('node:url')
const { fileTarget, showCode } = require('./references')

// The UI extension and the workspace can run on different operating systems.
// A vscode-remote URI always uses slashes, even on a Windows client.
function fileHost(vscode, authority, state, platform = process.platform) {
  if (vscode.env.remoteName && !authority) throw Error('无法确定远程主机')
  const onHost = u => authority ? u.scheme === 'vscode-remote' && u.authority === authority : u.scheme === 'file'
  const roots = (vscode.workspace.workspaceFolders || []).map(f => f.uri)
    .filter(onHost)
    .map(u => authority ? u.path : u.fsPath)
  const home = state.hostHome || (!authority && os.homedir())
  const windows = authority ? /^\/?[a-z]:[\\/]/i.test(home || roots[0] || '') : platform === 'win32'
  const paths = windows ? path.win32 : path.posix

  function native(value) {
    if (typeof value !== 'string' || !value || /[\x00-\x1f]/.test(value)) throw Error('文件路径无效')
    // Decode URLs exactly once. Native file names can contain literal %20, ? or #.
    let p = /^file:\/\//i.test(value) ? fileURLToPath(value, { windows }) : value
    if (/[\x00-\x1f]/.test(p)) throw Error('文件路径无效')
    if (windows) p = p.replace(/^\/([a-z]:\/)/i, '$1')
    if (/^[a-z][\w+.-]*:/i.test(p) && !(windows && /^[a-z]:[\\/]/i.test(p))) throw Error('路径与工作区系统不匹配')
    if (!windows && /^(?:\\\\|\/\/|\/[a-z]:\/)/i.test(p)) throw Error('无法在此工作区打开 Windows 路径')
    if (windows && /^(?:[\\/]{2}[?.][\\/]|[\\/](?![\\/]))/.test(p)) throw Error('请指定 Windows 盘符或共享路径')
    if (p === '~' || p.startsWith('~/') || (windows && p.startsWith('~\\'))) {
      if (!home) throw Error('未识别主机用户目录')
      p = paths.join(home, p.slice(1))
    }
    return paths.normalize(p)
  }

  function uri(p) {
    if (!authority) return vscode.Uri.file(p)
    const remotePath = windows ? '/' + p.replace(/\\/g, '/') : p
    return vscode.Uri.from({ scheme: 'vscode-remote', authority, path: remotePath })
  }

  async function resolve(raw, cwd) {
    const p = native(raw)
    const absolute = paths.isAbsolute(p)
    const candidates = new Set()
    let preferred
    if (absolute) candidates.add(p)
    else {
      for (const root of [cwd, ...roots]) {
        if (!root) continue
        const dir = native(root)
        if (!paths.isAbsolute(dir)) continue
        const candidate = paths.resolve(dir, p)
        if (root === cwd) preferred = candidate
        candidates.add(candidate)
      }
    }
    const hits = []
    for (const name of candidates) {
      const u = uri(name)
      let stat
      try { stat = await vscode.workspace.fs.stat(u) } catch (err) {
        if (err.code && err.code !== 'FileNotFound' && err.code !== 'ENOENT') throw err
        continue
      }
      if (stat.type & vscode.FileType.Directory) throw Error('目标是目录')
      if (absolute || name === preferred) return u
      hits.push(u)
    }
    if (hits.length === 1) return hits[0]
    // Only a shortened label may need a search. Never substitute a different
    // file for a missing absolute path, or search the UI machine's temp dir.
    if (!hits.length && !absolute && roots.length && paths.basename(p) === p && !/[*?{}[\]]/.test(p)) {
      const matches = await vscode.workspace.findFiles('**/' + p, '**/node_modules/**', 2)
      hits.push(...matches.filter(onHost))
      if (hits.length === 1) return hits[0]
    }
    throw Error(hits.length ? '存在多个同名文件' : '找不到文件')
  }
  return { resolve, native, paths, uri }
}

async function openFile(vscode, host, raw, cwd, options = {}) {
  const preserveFocus = options.keepFocus !== false
  const target = options.literal ? { path: raw } : fileTarget(raw, options)
  const uri = await host.resolve(target.path, cwd)
  if (target.startLine && !/\.(png|jpe?g|gif|webp|bmp|avif|ico|pdf)$/i.test(target.path)) {
    return showCode(vscode, uri, target, preserveFocus)
  }
  // Let VS Code select the editor (images, notebooks, PDFs, text, ...).
  await vscode.commands.executeCommand('vscode.open', uri, { preview: false, preserveFocus })
}

module.exports = { fileHost, openFile }
