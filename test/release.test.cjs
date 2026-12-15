'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const crypto = require('node:crypto')
const { once } = require('node:events')
const root = path.resolve(__dirname, '../dsh-review-vscode')
const pkg = require('../dsh-review-vscode/package.json')
const bridge = require('../dsh-review-vscode/bridge/manifest.json')
const { startAuthProxy } = require('../dsh-review-vscode/lib/dsh-auth-proxy')
const { check } = require('../dsh-review-vscode/lib/host-runtime')
test('Marketplace metadata, commands, and visible assets are consistent', () => {
  assert.equal(pkg.publisher + '.' + pkg.name, 'dsn.dsh-review-vscode')
  assert.equal(pkg.enabledApiProposals, undefined)
  assert.equal(pkg.capabilities.untrustedWorkspaces.supported, false)
  for (const name of [pkg.main, pkg.icon, 'LICENSE', 'README.md', 'CHANGELOG.md']) {
    assert(fs.statSync(path.join(root, name)).isFile(), name)
  }
  const png = fs.readFileSync(path.join(root, pkg.icon))
  assert.equal(png.toString('ascii', 1, 4), 'PNG')
  assert(png.readUInt32BE(16) >= 128 && png.readUInt32BE(20) >= 128)
  const ids = pkg.contributes.commands.map((c) => c.command)
  assert.equal(new Set(ids).size, ids.length)
  for (const item of [...pkg.contributes.keybindings, ...Object.values(pkg.contributes.menus).flat()]) {
    assert(ids.includes(item.command), item.command)
  }
  assert(
    !JSON.stringify(require('../dsh-review-vscode/.vscode/launch.json')).includes('--enable-proposed-api')
  )
})
test('the VSIX and bundled bridge each match their release metadata', () => {
  assert.equal(pkg.version, require('../dsh-review-vscode/package-lock.json').version)
  assert.equal(require('../dsh-review/package.json').version, bridge.version)
  assert.equal(bridge.dsh, '0.3.0-rc.2')
  assert.equal(bridge.supported.join(' || '), require('../dsh-review/package.json').engines.dsh)
  const tar = fs.readFileSync(path.join(root, 'bridge/dsh-review.tgz'))
  assert.equal(crypto.createHash('sha256').update(tar).digest('hex'), bridge.digest)
  assert(!require('../dsh-review/package.json').dsh.client.inject.some((x) => x.endsWith('settings-plugins')))
})
test('DSH login page is detected without accepting arbitrary occupied ports', async (t) => {
  const host = http.createServer((req, res) =>
    res.end('<title>Connect to this Host</title><div id="dsh-device-pairing"></div>')
  )
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  t.after(() => host.close())
  assert.equal(await check(host.address().port), 'dsh')
  host.removeAllListeners('request')
  host.on('request', (req, res) => res.end('unrelated web application'))
  assert.equal(await check(host.address().port), 'occupied')
})
test('private gateway keeps login on the host and rejects a different iframe', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsht-'))
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(() => {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const { installGateway, privateEndpoint } = await import('../dsh-review/gateway.js')
  const host = http.createServer((req, res) => {
    if (req.url === '/?test-login') {
      res.writeHead(303, { 'set-cookie': 'dsh-auth-test=fixture; HttpOnly', location: '/' })
      res.end()
    } else {
      res.setHeader('set-cookie', 'test=unused')
      res.end(req.headers.cookie === 'dsh-auth-test=fixture' ? 'ok' : 'denied')
    }
  })
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  t.after(() => host.close())
  const port = host.address().port
  const origin = 'http://127.0.0.1:' + port
  installGateway({
    webServer: { getOrigin: () => origin },
    connection: {},
    emit(_server, event, base, entries) {
      assert.equal(event, 'webserver/entry-url')
      assert.equal(base, origin)
      entries.push({ open: true, url: origin + '/?test-login' })
    },
    effect(fn) {
      t.after(fn())
    },
  })
  if (process.platform !== 'win32')
    assert.equal(fs.statSync(path.dirname(privateEndpoint(port))).mode & 0o077, 0)
  const pick = http.createServer()
  pick.listen(0, '127.0.0.1')
  await once(pick, 'listening')
  const listenPort = pick.address().port
  await new Promise((resolve) => pick.close(resolve))
  await new Promise((resolve, reject) => {
    const relay = startAuthProxy({
      listenPort,
      targetPort: port,
      frameId: 'expected',
      onListening: resolve,
      onError: reject,
    })
    t.after(() => relay.close())
  })
  const read = (id) =>
    new Promise((resolve, reject) => {
      http
        .get(
          {
            host: '127.0.0.1',
            port: listenPort,
            path: '/?_dshVscode=' + id,
            headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'iframe' },
          },
          (res) => {
            let body = ''
            res.on('data', (chunk) => (body += chunk))
            res.on('end', () => resolve([res.statusCode, res.headers['set-cookie'], body]))
          }
        )
        .on('error', reject)
    })
  assert.equal((await read('wrong'))[0], 403)
  assert.deepEqual(await read('expected'), [200, undefined, 'ok'])
})
