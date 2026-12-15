'use strict'
/**
 * (2.1.0) Shared remote-aware file writer.
 * Local window: plain node fs. SSH window: vscode.workspace.fs with a
 * vscode-remote URI built from the open workspace's authority — i.e. the
 * ALREADY-authenticated VS Code ssh channel (no scp, no extra sshd, no keys).
 * Same road annoPut proved live for annotation delivery (2.0.2).
 */
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')

// The SSH connection belongs to the window, even after its last folder
// is removed. Never use a file from an unrelated editor to pick a host.
let windowAuthority
function sshAuthority(uri) {
  return uri?.scheme === 'vscode-remote' && uri.authority?.startsWith('ssh-remote+') ? uri.authority : null
}

function remoteAuthority() {
  if (vscode.env.remoteName !== 'ssh-remote') return null
  const folders = vscode.workspace.workspaceFolders || []
  const bound = sshAuthority(folders[0]?.uri) || sshAuthority(vscode.workspace.workspaceFile)
  if (bound) windowAuthority = bound
  if (!folders.length && !windowAuthority) {
    // In an empty SSH window VS Code can still supply the remote URI of
    // the terminal's starting directory. Only the authority is relevant.
    const terminals = vscode.window.terminals.map(t => sshAuthority(t.creationOptions?.cwd)).filter(Boolean)
    const hosts = new Set(terminals)
    if (hosts.size === 1) windowAuthority = terminals[0]
  }
  return windowAuthority || null
}

async function chooseRemoteHost() {
  const folders = await vscode.window.showOpenDialog({
    title: '选择远程目录以识别 SSH 主机（不会添加到工作区）',
    canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
    openLabel: '仅使用此主机',
  })
  if (!folders?.length) return false
  const authority = sshAuthority(folders[0])
  if (!authority) {
    void vscode.window.showWarningMessage('请选择当前 SSH 主机上的远程目录。')
    return false
  }
  windowAuthority = authority
  return true
}

function remoteUri(p, auth) {
  return vscode.Uri.from({ scheme: 'vscode-remote', authority: auth, path: p })
}

/**
 * Write content (Buffer or readable LOCAL source path) to targetPath.
 * targetPath is interpreted on the machine that will run the agent:
 * remote window -> a Linux path written through the ssh channel;
 * local window -> a path written with node fs.
 * @param {string} targetPath posix-style destination
 * @param {Buffer|string} content buffer, or local file path to read
 * @returns {Promise<string>} the final reference path (== targetPath)
 */
async function put(targetPath, content) {
  const buf = Buffer.isBuffer(content) ? content : fs.readFileSync(content)
  const auth = remoteAuthority()
  if (!auth) {
    if (vscode.env.remoteName) throw Error('无法确定远端工作区，未写入文件。')
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, buf)
    return targetPath
  }
  await vscode.workspace.fs.createDirectory(remoteUri(path.posix.dirname(targetPath), auth))
  await vscode.workspace.fs.writeFile(remoteUri(targetPath, auth), buf)
  return targetPath
}

module.exports = { remoteAuthority, chooseRemoteHost, put }
