'use strict'
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const manifest = require('../bridge/manifest.json')
const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function workspaceHost(remote, folders) {
  const authorities = new Set(
    (folders || [])
      .map((f) => f.uri)
      .filter((u) => u.scheme === 'vscode-remote')
      .map((u) => u.authority)
  )
  if (!remote && !authorities.size) return ''
  if (remote !== 'ssh-remote' || authorities.size !== 1)
    throw Error('未识别 SSH 工作区。请打开远程文件夹，或手动连接 DSH。')
  const authority = [...authorities][0]
  if (!authority.startsWith('ssh-remote+')) throw Error('不支持此远程工作区')
  let id = decodeURIComponent(authority.slice('ssh-remote+'.length))
  if (/^7b(?:[0-9a-f]{2})+7d$/i.test(id)) {
    const item = JSON.parse(Buffer.from(id, 'hex').toString('utf8'))
    id = item.hostName
    if (item.user && !String(id).includes('@')) id = item.user + '@' + id
    if (item.port && Number(item.port) !== 22) throw Error('请将非默认 SSH 端口配置到 SSH 别名后重连')
  }
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,252}$/.test(id))
    throw Error('SSH 别名无效，请在 SSH config 中配置别名')
  return id
}
function workerSource() {
  // Only files shipped inside the VSIX are executable. Input (including the
  // bridge archive) travels as a separate JSON record, never as shell text.
  const modules = ['host-runtime', 'dsh-auth-proxy']
    .map((name) => JSON.stringify('./' + name) + ':(module,require)=>{\n' + read(name + '.js') + '\n}')
    .join(',\n')
  return (
    'const factories={' +
    modules +
    '};\n;(function(require){\n' +
    read('host-entry.js') +
    '\n})(name=>{if(name.startsWith("node:"))return require(name);const mod={exports:{}};factories[name](mod,require);return mod.exports})'
  )
}
const quote = (value) => "'" + value.replace(/'/g, "'\\''") + "'"
function command(host, action, windowPort, proof) {
  const args = ['-c', read('bootstrap.sh'), 'dsh-review', action, workerSource()]
  if (!host) return ['/bin/bash', args]
  // A per-window private Unix socket avoids publishing any authenticated
  // service on a remote TCP port. Verify the forwarding before showing it.
  return [
    'ssh',
    [
      '-T',
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=10',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=2',
      '-o',
      'ExitOnForwardFailure=no',
      '-o',
      'ControlPath=none',
      '-L',
      '127.0.0.1:' + windowPort + ':/tmp/dsh-review-' + proof + '/bridge.sock',
      '--',
      host,
      '/bin/bash ' + args.map(quote).join(' '),
    ],
  ]
}
function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}
function request(port, pathname) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, agent: false }, (res) => {
      let raw = ''
      res.on('data', (c) => {
        if (raw.length < 2048) raw += c
      })
      res.on('error', () => resolve(''))
      res.on('end', () => resolve(res.statusCode === 200 ? raw : ''))
    })
    req.on('error', () => resolve(''))
    req.setTimeout(3000, () => req.destroy())
  })
}
async function connect({
  host = '',
  frameId,
  port = 3080,
  action = 'connect',
  signal,
  onProgress = () => {},
  onClose = () => {},
} = {}) {
  if (!['connect', 'restart', 'install', 'stop'].includes(action)) throw Error('Unknown workspace action')
  if (
    host &&
    workspaceHost('ssh-remote', [{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+' + host } }]) !==
      host
  )
    throw Error('Invalid SSH destination')
  const windowPort = await allocatePort()
  const proof = crypto.randomBytes(16).toString('hex')
  const [bin, args] = command(host, action, windowPort, proof)
  const bridge = {
    ...manifest,
    archive: fs.readFileSync(path.join(__dirname, '../bridge/dsh-review.tgz')).toString('base64'),
  }
  if (signal?.aborted) throw Error('已取消')
  const child = spawn(bin, args, { cwd: require('node:os').homedir(), stdio: ['pipe', 'pipe', 'pipe'] })
  let closed = false,
    live = false,
    exited = false
  const close = () => {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', close)
    child.stdin.end()
    const killer = setTimeout(() => {
      if (!exited) child.kill()
    }, 1500)
    killer.unref()
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    const result = await new Promise((resolve, reject) => {
      let error = ''
      const timer = setTimeout(
        () => reject(Error('连接工作区超时，请检查 SSH 或软件源')),
        action === 'install' ? 1420000 : 360000
      )
      const finish = (err, value) => {
        clearTimeout(timer)
        err ? reject(err) : resolve(value)
      }
      child.once('error', (e) => finish(e))
      child.stderr.on('data', (b) => {
        error = (error + b).slice(-2048)
      })
      child.once('close', (code) => {
        exited = true
        if (!closed && live) onClose()
        const detail = /permission denied/i.test(error)
          ? '请检查 SSH 免交互登录'
          : /forwarding failed|cannot listen/i.test(error)
            ? '请检查 SSH 转发设置'
            : /Host key verification/i.test(error)
              ? '请先在终端核实 SSH 主机密钥'
              : '检查 SSH、Bash 和 Node 环境'
        finish(Error('无法连接 ' + (host || '本机') + ' (' + code + ')。' + detail))
      })
      const lines = require('node:readline').createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        if (!line.startsWith('DSH_REVIEW ')) return
        try {
          const value = JSON.parse(line.slice('DSH_REVIEW '.length))
          if (value.kind === 'progress') {
            onProgress(value.title)
            return
          }
          if (value.kind === 'error') finish(Error(value.message))
          else finish(null, value)
        } catch (e) {
          finish(e)
        }
      })
      child.stdin.on('error', () => {})
      child.stdin.write(JSON.stringify({ action, bridge, frameId, remote: !!host, port, windowPort, proof }) + '\n')
    })
    if (!['ready', 'native'].includes(result.kind)) {
      close()
      return result
    }
    const localPort = result.kind === 'native' && !host ? port : windowPort
    const url = 'http://127.0.0.1:' + localPort
    async function healthy() {
      if (closed || exited) return false
      try {
        const status = JSON.parse(await request(localPort, '/dsh-review/status'))
        return status.protocol === 1 && status.bridge === bridge.version
      } catch { return false }
    }
    if (result.kind === 'ready') {
      let verified = false
      for (let n = 0; n < 5 && !closed; n++) {
        if ((await request(localPort, '/.well-known/dsh-review-window')) === proof) {
          verified = true
          break
        }
        await sleep(240)
      }
      if (!verified) throw Error('工作区连接校验失败，请检查 SSH 的本地转发权限。')
      // During a cold start the login provider may not yet be registered.
      let ready=false
      for (let n=0; n<5 && !closed; n++) {
        ready = await healthy()
        if (ready) break
        await sleep(350)
      }
      if (!ready) result.kind='pending'
    }
    if (closed || (exited && (result.kind !== 'native' || host))) throw Error('工作区连接已断开')
    live = true
    return { ...result, port: localPort, url, close, healthy }
  } catch (e) {
    close()
    throw e
  }
}
module.exports = { connect, workspaceHost, command, manifest, request }
