'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const http = require('node:http')
const { spawnSync } = require('node:child_process')
const { workspaceHost, manifest, command, request } = require('../dsh-review-vscode/lib/connection')
const runtime = require('../dsh-review-vscode/lib/host-runtime')
const { setupHtml, screen } = require('../dsh-review-vscode/lib/setup-page')
const { startAuthProxy } = require('../dsh-review-vscode/lib/dsh-auth-proxy')
const folder = (alias) => ({ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+' + alias } })
test('a local workspace selects this computer', () => {
  assert.equal(workspaceHost(undefined, [{ uri: { scheme: 'file' } }]), '')
})
test('SSH resolves both VS Code authority formats, including a numeric alias', () => {
  assert.equal(workspaceHost('ssh-remote', [folder('3080')]), '3080')
  const encoded = Buffer.from('{"hostName":"3080"}').toString('hex')
  assert.equal(workspaceHost('ssh-remote', [folder(encoded)]), '3080')
  const [, args] = command('3080', 'connect', 42042, 'f'.repeat(32))
  assert.equal(args.at(-2), '3080')
  assert.match(args[args.indexOf('-L') + 1], /^127\.0\.0\.1:42042:\/tmp\/dsh-review-/)
})
test('no local fallback for unknown, mixed or unsafe remote targets', () => {
  for (const bad of ['', '-X', 'example;id', 'host\nx', 'bad%20name']) {
    assert.throws(() => workspaceHost('ssh-remote', [folder(bad)]))
  }
  assert.throws(() => workspaceHost('ssh-remote', []))
  assert.throws(() => workspaceHost('ssh-remote', [folder('a'), folder('b')]))
  assert.throws(() => workspaceHost('dev-container', [folder('x')]))
})
test('only verified releases are allowed to install a bridge', () => {
  assert(runtime.compatible('0.2.2-rc.1', manifest))
  assert.equal(manifest.dsh, '0.3.0-rc.2')
  assert(runtime.compatible('0.3.0-rc.2', manifest))
  for (const v of ['0.2.2', '0.2.2-rc.10', '0.3.0-rc.3', 'unknown']) assert(!runtime.compatible(v, manifest))
  assert(runtime.installed(path.resolve(__dirname, '../dsh-review'), manifest))
  assert.equal(screen({ kind: 'native', version: '0.3.0-rc.3' })[2].includes('install'), false)
  assert.match(setupHtml('SSH · 3080', { kind: 'missing' }), /安装并启动/)
  assert.doesNotMatch(setupHtml('a<b', { kind: 'error', message: '<img src=x>' }), /<img/)
})
test('macOS and Linux definitions start a loopback service independently of VS Code', () => {
  const spec = runtime.agentDefinition('/home/xi/bin/dsh', 3080)
  assert.deepEqual(spec.ProgramArguments.slice(-6), [
    'web',
    '--host',
    '127.0.0.1',
    '--port',
    '3080',
    '--no-open',
  ])
  assert.equal(spec.RunAtLoad, true)
  assert.match(runtime.unitText('/home/xi/bin/dsh', 3080), /WantedBy=default.target/)
})
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-review-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function trial(t, version, legacy = false, action = 'connect', stale = false) {
  const home = scratch(t)
  const lock = path.join(home, '.local/share/dsh-review/setup.lock')
  if (stale) {
    fs.mkdirSync(lock, { recursive: true })
    fs.writeFileSync(path.join(lock, 'worker-99999999'), '')
  }
  const dir = path.join(home, 'bin')
  fs.mkdirSync(dir)
  if (legacy) fs.mkdirSync(path.join(home, '.dsh/sessions'), { recursive: true })
  if (version)
    fs.writeFileSync(
      path.join(dir, 'dsh'),
      '#!/bin/sh\n[ "$1" = --version ] || exit 81\necho ' + version + '\n',
      { mode: 0o755 }
    )
  const input = JSON.stringify({ action, port: 65533, bridge: manifest }) + '\n'
  const script = path.resolve(__dirname, '../dsh-review-vscode/lib/host-entry.js')
  const r = spawnSync(process.execPath, [script], {
    cwd: home,
    input,
    encoding: 'utf8',
    timeout: 10000,
    env: { HOME: home, PATH: dir + ':/usr/bin:/bin', DSH_REVIEW_CLI: version ? path.join(dir, 'dsh') : '' },
  })
  assert.equal(r.stderr, '')
  assert.match(r.stdout, /^DSH_REVIEW /)
  if (stale) assert.equal(fs.existsSync(lock), false)
  return JSON.parse(r.stdout.slice('DSH_REVIEW '.length))
}
test('missing CLI waits for consent', (t) => assert.equal(trial(t, null).kind, 'missing'))
test('stop succeeds with no listener, even without a CLI or after an interrupted setup', t => {
  assert.equal(trial(t, null, true, 'stop').kind, 'stopped')
  assert.equal(trial(t, '0.3.0-rc.2', false, 'stop', true).kind, 'stopped')
})
test('incompatible CLI is preserved', (t) => assert.equal(trial(t, '0.3.0-rc.3').kind, 'unsupported'))
test('orphaned user data blocks an automatic downgrade', (t) =>
  assert.match(trial(t, null, true, 'install').message, /已有 DSH/))
test('offline package installs once and mismatched bytes fail verification', (t) => {
  const tmp = scratch(t)
  const bin = path.join(tmp, 'cli')
  const archive = fs
    .readFileSync(path.join(__dirname, '../dsh-review-vscode/bridge/dsh-review.tgz'))
    .toString('base64')
  fs.writeFileSync(
    bin,
    '#!/bin/sh\nset -eu\n[ "$1" = plugin ]\necho install >> "$DSH_HOME/calls"\nf="$DSH_HOME/profiles/web/node_modules/dsh-review"\nmkdir -p "$f"\ntar -xzf "$5" -C "$f" --strip-components 1\n',
    { mode: 0o755 }
  )
  const script =
    'const r=require("./dsh-review-vscode/lib/host-runtime");const b=JSON.parse(require("fs").readFileSync(0));const c=process.env.DSH_REVIEW_CLI; console.log(r.ensureBridge(c,b),r.ensureBridge(c,b))'
  const run = (b) =>
    spawnSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
      input: JSON.stringify(b),
      env: { ...process.env, DSH_HOME: tmp, DSH_REVIEW_CLI: bin },
    })
  const bad = run({ ...manifest, archive: 'YmFk' })
  assert.match(bad.stderr, /校验失败/)
  const r = run({ ...manifest, archive })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), 'true false')
  assert.equal(fs.readFileSync(path.join(tmp, 'calls'), 'utf8'), 'install\n')
})
test('window endpoint and jobs share one verified connection', async (t) => {
  const original = process.env.DSH_HOME
  process.env.DSH_HOME = scratch(t)
  t.after(() => {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
  })
  const target = http.createServer((req, res) => res.end(req.url))
  const { privateEndpoint } = await import('../dsh-review/gateway.js')
  await new Promise((done) => target.listen(privateEndpoint(18224), done))
  t.after(() => target.close())
  const tmp = http.createServer()
  await new Promise((done) => tmp.listen(0, '127.0.0.1', done))
  const port = tmp.address().port
  await new Promise((done) => tmp.close(done))
  await new Promise((resolve, reject) => {
    const proxy = startAuthProxy({
      listenPort: port,
      windowPort: port,
      targetPort: 18224,
      frameId: 'known',
      proof: 'test',
      onListening: resolve,
      onError: reject,
    })
    t.after(() => proxy.close())
  })
  assert.equal(await request(port, '/.well-known/dsh-review-window'), 'test')
  assert.equal(await request(port, '/dsh-review/jobs'), '/dsh-review/jobs')
  const response = await fetch('http://127.0.0.1:' + port + '/', {
    headers: { Origin: 'https://example.org' },
  })
  assert.equal(response.status, 403)
})

test('startup and reconnect show the local theme-aware whale without text or progress bars', () => {
  const { loadingMark } = require('../dsh-review-vscode/lib/loading')
  const logo = fs.readFileSync(path.join(__dirname, '../dsh-review-vscode/media/dsh.svg'), 'utf8').trim()
  for (const title of [undefined, '正在下载 DSH', '正在重启 DSH']) {
    const html = setupHtml('SSH · 3080', { kind: 'loading', title })
    assert(html.includes(loadingMark()))
    assert(html.includes(logo))
    assert.match(html, /--vscode-sideBar-background/)
    assert.match(html, /--vscode-foreground/)
    assert.match(html, /place-items: center/)
    assert.match(html, /role="status" aria-label="正在加载 DSH"/)
    assert.doesNotMatch(html, /<progress|<button|<h1|<script|SSH · 3080/)
  }
  for (const kind of ['error', 'stopped']) {
    const html = setupHtml('本机', { kind, message: 'old error' })
    assert.ok(html.includes(logo))
    assert.doesNotMatch(html, /<button|未连接到工作区|服务已停止|old error/)
  }
  for (const kind of ['missing', 'tooling', 'node', 'pending', 'unsupported', 'native']) {
    const html = setupHtml('本机', { kind })
    assert(!html.includes(logo))
    assert.match(html, /<button data-action=/)
  }
})

test('stop leaves unrelated listeners alone even if their page mentions DSH', async t => {
  const { execFile } = require('node:child_process')
  const exec = require('node:util').promisify(execFile)
  const home = scratch(t)
  const runtime = require.resolve('../dsh-review-vscode/lib/host-runtime')
  let text = 'Other application'
  const server = http.createServer((req, res) => res.end(text))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const port = server.address().port
  for (const body of ['Other application', 'DeepSeek Harness']) {
    text = body
    const { stdout } = await exec(process.execPath, ['-e',
      'require(process.argv[1]).prepare({action:"stop",port:Number(process.argv[2])}).then(()=>console.log("stopped"),()=>console.log("refused"))',
      runtime, String(port)], {
      env: { HOME: home, PATH: '/usr/bin:/bin', DSH_REVIEW_CLI: path.join(home, 'bin/dsh') },
      timeout: 10000,
    })
    assert.equal(stdout.trim(), 'refused')
    assert.equal(await request(port, '/'), body)
  }
})
