'use strict'
// The parent keeps stdin open only for the lifetime of a sidebar connection.
// The service started by prepare() is owned by launchd/systemd, never by this pipe.
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const input = require('node:readline').createInterface({ input: process.stdin })
let socketDir
function finish(code) {
  if (socketDir) {
    try {
      fs.unlinkSync(path.join(socketDir, 'bridge.sock'))
    } catch {}
    try {
      fs.rmdirSync(socketDir)
    } catch {}
  }
  process.exit(code)
}
function say(result) {
  process.stdout.write('DSH_REVIEW ' + JSON.stringify(result) + '\n')
}
function fail(e) {
  say({ kind: 'error', message: e.message })
  finish(1)
}
let preparing = true
input.once('close', () => {
  if (!preparing) finish(0)
})
process.on('SIGTERM', () => finish(0))
process.on('SIGHUP', () => finish(0))
input.once('line', async (line) => {
  try {
    const spec = JSON.parse(line)
    const result = await require('./host-runtime').prepare(spec, (title) => say({ kind: 'progress', title }))
    if (result.kind === 'ready') {
      const endpoint = require('./dsh-auth-proxy').endpoint(spec.port,result.data)
      // DSH starts listening before Cordis finishes mounting the web profile.
      for (let n=0; n<30 && !fs.existsSync(endpoint); n++) await new Promise(resolve=>setTimeout(resolve,100))
    }
    if (!['ready', 'native'].includes(result.kind)) {
      say(result)
      finish(0)
      return
    }
    preparing = false
    if (input.closed) {
      finish(0)
      return
    }
    let socketPath
    if (spec.remote) {
      if (!/^[a-f0-9]{32}$/.test(spec.proof)) throw Error('Invalid workspace connection id')
      const dir = '/tmp/dsh-review-' + spec.proof
      fs.mkdirSync(dir, { mode: 0o700 })
      socketDir = dir
      socketPath = path.join(dir, 'bridge.sock')
    }
    if (result.kind === 'native') {
      // Unknown versions handle login in their own browser. No bridge or cookie injection.
      if (!socketPath) {
        say(result)
        finish(0)
        return
      }
      const server = net.createServer((client) => {
        const host = net.connect(spec.port, '127.0.0.1')
        host.on('error', () => client.destroy())
        client.on('error', () => host.destroy())
        client.pipe(host).pipe(client)
      })
      server.once('error', fail)
      server.listen(socketPath, () => say(result))
      return
    }
    require('./dsh-auth-proxy').startAuthProxy({
      targetPort: spec.port,
      frameId: spec.frameId, data:result.data,
      listenPort: spec.windowPort,
      windowPort: spec.windowPort,
      proof: spec.proof,
      socketPath,
      onListening: () => say(result),
      onError: fail,
    })
  } catch (e) {
    fail(e)
  }
})
