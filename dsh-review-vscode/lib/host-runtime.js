'use strict'
// This module is also streamed over SSH. It uses only Node builtins on the host.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const os = require('node:os')
const net = require('node:net')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const home = os.homedir()
const data = process.env.DSH_HOME || path.join(home, '.dsh')
const base = path.join(home, '.local/share/dsh-review')
const profile = path.join(data, 'profiles/web')
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
function run(bin, args, timeout = 15000) {
  try {
    return execFileSync(bin, args, {
      timeout,
      cwd: home,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    }).trim()
  } catch (e) {
    // Package manager output can include registry URLs and private configuration.
    const reason = String(e.stderr || '').match(/\b(?:ERR_PNPM_[A-Z_]+|E[A-Z_]{3,})\b/)
    throw new Error(
      path.basename(bin) +
        ' ' +
        (args[0] || '') +
        ' 失败 (' +
        (reason?.[0] || e.code || e.signal || e.status) +
        ')'
    )
  }
}
function compatible(version, bridge) {
  return bridge.supported.includes(version)
}
function installed(dir, bridge) {
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return false
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return (
      pkg.version === bridge.version &&
      pkg.engines?.dsh === bridge.supported.join(' || ') &&
      Object.entries(bridge.files).every(
        ([file, digest]) => hash(fs.readFileSync(path.join(dir, file))) === digest
      )
    )
  } catch {
    return false
  }
}
function ensureBridge(cli, bridge) {
  const dir = path.join(profile, 'node_modules/dsh-review')
  if (installed(dir, bridge)) return false
  if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) {
    throw Error('检测到开发版软链接，已保留。请先切换为正式安装。')
  }
  const bytes = Buffer.from(bridge.archive, 'base64')
  if (hash(bytes) !== bridge.digest) throw Error('扩展内桥接包校验失败')
  const cache = path.join(profile, '.install-cache')
  fs.mkdirSync(cache, { recursive: true })
  const tgz = path.join(cache, 'dsh-review-' + bridge.version + '-' + bridge.digest.slice(0, 12) + '.tgz')
  if (!fs.existsSync(tgz)) fs.writeFileSync(tgz, bytes, { flag: 'wx', mode: 0o600 })
  if (hash(fs.readFileSync(tgz)) !== bridge.digest) throw Error('缓存的桥接包校验失败')
  run(cli, ['plugin', '--profile', 'web', 'add', tgz, '--force'], 180000)
  if (!installed(dir, bridge)) throw Error('桥接文件与安装包不一致，未重启 DSH')
  return true
}
const label = 'com.dsn.dsh-review.web'
function agentDefinition(cli, port) {
  const args = [cli, '--profile', 'web', '--host', '127.0.0.1', '--port', String(port), '--no-open']
  const env = { PATH: process.env.PATH, DSH_HOME: data }
  return {
    Label: label,
    ProgramArguments: args,
    EnvironmentVariables: env,
    WorkingDirectory: home,
    RunAtLoad: true,
    KeepAlive: { SuccessfulExit: false },
    ThrottleInterval: 15,
    StandardOutPath: path.join(base, 'web.log'),
    StandardErrorPath: path.join(base, 'web.err.log'),
  }
}
function unitText(cli, port) {
  const quote = (s) => {
    if (/[\0\r\n]/.test(s)) throw Error('不支持换行路径')
    return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%') + '"'
  }
  return [
    '[Unit]',
    'Description=DSH Review web host',
    '[Service]',
    'WorkingDirectory=%h',
    'Environment=' + quote('PATH=' + process.env.PATH),
    'Environment=' + quote('DSH_HOME=' + data),
    'ExecStart=' + agentDefinition(cli, port).ProgramArguments.map(quote).join(' '),
    'Restart=on-failure',
    'RestartSec=10',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}
// Use the listener, not the mere presence of a LaunchAgent or systemd unit.
// A user can start the same DSH from a terminal while another unit is idle.
function listener(port) {
  let pids
  try {
    const output = run(process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof',
      ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fp'])
    pids = [...output.matchAll(/^p(\d+)$/gm)].map(m => Number(m[1]))
  } catch {
    if (process.platform !== 'linux') return
    const output = run('ss', ['-H', '-ltnp', 'sport = :' + port])
    pids = [...output.matchAll(/\bpid=(\d+),/g)].map(m => Number(m[1]))
  }
  const [pid] = pids
  if (new Set(pids).size !== 1 || !(pid > 1) || pid === process.pid) return
  let ps
  try { ps = run('/bin/ps', ['-ww', '-p', String(pid), '-o', 'uid=', '-o', 'command=']) }
  catch { return }
  const match = /^(\d+)\s+(.+)$/.exec(ps)
  if (match && Number(match[1]) === process.getuid()) return { pid, command: match[2] }
}

function matchesCli(command, cli) {
  if (!cli) return false
  const candidates = new Set([cli])
  try { candidates.add(fs.realpathSync(cli)) } catch {}
  const entry = command.replace(/^(?:\/\S*\/)?node\s+/, '')
  for (const name of candidates) {
    if (entry !== name && !entry.startsWith(name + ' ')) continue
    const args = entry.slice(name.length).trim()
    const profileFlag = /(?:^|\s)--profile(?:=|\s+)(\S+)/.exec(args)
    if (profileFlag) return profileFlag[1] === 'web'
    return !args || /^(?:web(?:\s|$)|--)/.test(args)
  }
  return false
}

function launchAgent(id) {
  try {
    const info = run('/bin/launchctl', ['print', id])
    return { pid: Number(/^\s*pid = (\d+)$/m.exec(info)?.[1]) || undefined }
  } catch { return undefined }
}

function ownerOf(pid) {
  if (process.platform === 'darwin') {
    const id = 'gui/' + process.getuid() + '/' + label
    if (launchAgent(id)?.pid === pid) return id
  } else if (process.platform === 'linux') {
    // A shell wrapper is common. The actual Node process is in its unit's
    // cgroup even when it is not the service's MainPID.
    const groups = fs.readFileSync('/proc/' + pid + '/cgroup', 'utf8').split('\n')
    for (const unit of ['dsh-web.service', 'dsh-review-web.service']) {
      if (!groups.some(group => group.endsWith('/' + unit))) continue
      const group = run('systemctl', ['--user', 'show', unit, '-p', 'ControlGroup', '--value'])
      if (group && groups.some(line => line.endsWith(':' + group))) return unit
    }
  }
}

async function stopService(cli, port) {
  const before = await check(port)
  if (before === 'free') return
  if (before !== 'dsh') throw Error('端口 ' + port + ' 已被其他服务占用，未改动该服务')
  const target = listener(port)
  if (!target) {
    if ((await check(port)) === 'free') return
    throw Error('无法确认当前用户的 DSH 监听进程，未停止任何服务。')
  }
  const owner = ownerOf(target.pid)
  if (!owner && !matchesCli(target.command, cli)) throw Error('监听进程与当前 DSH 命令不匹配，未停止任何服务。')
  // Resolve again immediately before dispatch. Do not follow a recycled port.
  const live = listener(port)
  if (!live || live.pid !== target.pid || live.command !== target.command) {
    if ((await check(port)) === 'free') return
    throw Error('监听进程已变化，请重试。')
  }
  // Keep the LaunchAgent registered. DSH handles TERM as a clean exit, so
  // KeepAlive.SuccessfulExit=false leaves it idle until the next kickstart.
  const macAgent = owner && process.platform === 'darwin'
  if (macAgent) run('/bin/launchctl', ['kill', 'SIGTERM', owner])
  else if (owner) run('systemctl', ['--user', 'stop', owner], 45000)
  else {
    try { process.kill(target.pid, 'SIGTERM') }
    catch (err) { if (err.code !== 'ESRCH') throw err }
  }
  const deadline = Date.now() + 15000
  do {
    // The listening socket can close before launchd has reaped the old PID.
    if ((!macAgent || !launchAgent(owner)?.pid) && (await check(port)) === 'free') return owner
    await sleep(200)
  } while (Date.now() < deadline)
  throw Error('DSH 尚未完全退出，未启动第二个实例。')
}

function sameLaunchAgent(file, spec) {
  if (!fs.existsSync(file)) return false
  try {
    const saved = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]))
    // Each VS Code window may inherit a slightly different PATH. That alone
    // must not rewrite a background item with an unchanged launch target.
    return saved.Label === spec.Label &&
      JSON.stringify(saved.ProgramArguments) === JSON.stringify(spec.ProgramArguments) &&
      saved.EnvironmentVariables?.DSH_HOME === spec.EnvironmentVariables.DSH_HOME &&
      saved.KeepAlive?.SuccessfulExit === false && saved.RunAtLoad === true
  } catch { return false }
}

function startService(cli, port, previousOwner) {
  fs.mkdirSync(base, { recursive: true, mode: 0o700 })
  if (process.platform === 'darwin') {
    const domain = 'gui/' + process.getuid()
    const id = domain + '/' + label
    const file = path.join(home, 'Library/LaunchAgents', label + '.plist')
    if (launchAgent(id)) {
      run('/bin/launchctl', ['kickstart', id])
      return
    }
    const spec = agentDefinition(cli, port)
    if (!sameLaunchAgent(file, spec)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const xml = (val) => {
        if (typeof val === 'boolean') return val ? '<true/>' : '<false/>'
        if (typeof val === 'number') return '<integer>' + val + '</integer>'
        if (typeof val === 'string')
          return (
            '<string>' + val.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</string>'
          )
        if (Array.isArray(val)) return '<array>' + val.map(xml).join('') + '</array>'
        return (
          '<dict>' +
          Object.entries(val)
            .map(([k, v]) => '<key>' + k + '</key>' + xml(v))
            .join('') +
          '</dict>'
        )
      }
      fs.writeFileSync(
        file,
        '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">' + xml(spec) + '</plist>\n',
        { mode: 0o600 }
      )
      run('/usr/bin/plutil', ['-lint', file])
    }
    run('/bin/launchctl', ['bootstrap', domain, file])
    return
  }
  if (process.platform !== 'linux') throw Error('请用系统服务启动 DSH 后重新检测')
  const ctl = (...args) => run('systemctl', ['--user', ...args], 45000)
  let unit = previousOwner || 'dsh-web.service'
  const existing = ctl('show', unit, '-p', 'LoadState', '--value')
  if (existing !== 'loaded') {
    unit = 'dsh-review-web.service'
    const file = path.join(home, '.config/systemd/user', unit)
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, unitText(cli, port), { flag: 'wx', mode: 0o600 })
      ctl('daemon-reload')
      ctl('enable', unit)
    }
  }
  ctl('start', unit)
}
function check(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/', agent: false }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (x) => {
        if (body.length < 65536) body += x
      })
      res.on('end', () =>
        resolve(
          /dsh web authentication required|__DSH_BOOT__|DeepSeek Harness|__ModuleLoader__|dsh-device-pairing|DSH Login/i.test(body)
            ? 'dsh'
            : 'occupied'
        )
      )
      res.on('error', () => resolve('occupied'))
    })
    req.setTimeout(2200, () => req.destroy())
    req.on('error', (e) => resolve(e.code === 'ECONNREFUSED' ? 'free' : 'occupied'))
  })
}
async function withServiceLock(task) {
  fs.mkdirSync(base, { recursive: true, mode: 0o700 })
  const lock = path.join(base, 'setup.lock')
  const owner = path.join(lock, 'worker-' + process.pid)
  const release = () => {
    try {
      fs.unlinkSync(owner)
      fs.rmdirSync(lock)
    } catch {}
  }
  const deadline = Date.now() + 60000
  for (;;) {
    try {
      fs.mkdirSync(lock)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      try {
        const entries = fs.readdirSync(lock)
        const pid = entries.length === 1 && /^worker-(\d+)$/.exec(entries[0])?.[1]
        if (pid) {
          try { process.kill(Number(pid), 0) } catch (err) {
            if (err.code === 'ESRCH') {
              fs.unlinkSync(path.join(lock, entries[0]))
              fs.rmdirSync(lock)
            }
          }
        } else if (!entries.length && Date.now() - fs.statSync(lock).mtimeMs > 600000) {
          // Empty locks from older releases have no owner information.
          fs.rmdirSync(lock)
        }
      } catch (err) { if (!['ENOENT', 'ENOTEMPTY'].includes(err.code)) throw err }
      if (Date.now() > deadline) throw Error('另一个窗口正在配置 DSH，请稍后重试。')
      await sleep(250)
      continue
    }
    fs.writeFileSync(owner, '', { flag: 'wx', mode: 0o600 })
    break
  }
  // A window may be closed while its SSH worker is still starting DSH.
  process.once('exit', release)
  try { return await task() } finally {
    process.removeListener('exit', release)
    release()
  }
}

async function prepare({ action, port, bridge }, progress = () => {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('DSH 端口无效')
  let cli = process.env.DSH_REVIEW_CLI
  const privateCli = path.join(base, 'cli/node_modules/.bin/dsh')
  if (!cli && fs.existsSync(privateCli)) cli = privateCli
  if (action === 'stop') {
    await withServiceLock(() => stopService(cli, port))
    return { kind: 'stopped' }
  }
  const before = await check(port)
  if (before === 'occupied') throw Error('端口 ' + port + ' 已被其他服务占用，未改动该服务')
  if (!cli) {
    if (before === 'dsh') return { kind: 'native', version: '未知' }
    if (
      fs.existsSync(data) &&
      fs.readdirSync(data).some((name) => !['.DS_Store', 'logs', 'review'].includes(name))
    ) {
      throw Error('已有 DSH 数据但找不到 CLI。请恢复原 dsh 命令，避免旧版本读取现有数据。')
    }
    if (action !== 'install') return { kind: 'missing' }
    fs.mkdirSync(base, { recursive: true })
    progress('正在下载 DSH ' + bridge.dsh)
    run(
      'npm',
      [
        'install',
        '--prefix',
        path.join(base, 'cli'),
        '--no-audit',
        '--no-fund',
        '--prefer-offline',
        '@deepseek-ai/dsh@' + bridge.dsh,
      ],
      900000
    )
    cli = privateCli
  }
  const version = run(cli, ['--version']).split(/\s+/).pop().replace(/^v/, '')
  if (!compatible(version, bridge)) return { kind: before === 'dsh' ? 'native' : 'unsupported', version }
  const tools = path.join(base, 'tools')
  process.env.PATH += path.delimiter + path.join(tools, 'node_modules/.bin')
  if (!installed(path.join(profile, 'node_modules/dsh-review'), bridge)) {
    const pnpm = process.env.PATH.split(path.delimiter).some((dir) => {
      try {
        fs.accessSync(path.join(dir, 'pnpm'), fs.constants.X_OK)
        return true
      } catch {
        return false
      }
    })
    if (!pnpm) {
      if (action !== 'install') return { kind: 'tooling', version }
      progress('正在安装 pnpm')
      run(
        'npm',
        ['install', '--prefix', tools, '--no-audit', '--no-fund', '--prefer-offline', 'pnpm@11.21.0'],
        120000
      )
    }
  }
  if (!fs.existsSync(path.join(profile, 'package.json'))) {
    run(cli, ['--profile', 'web', '--dump-config'], 60000)
  }
  const dir = path.join(profile, 'node_modules/dsh-review')
  let changed = false
  if (!installed(dir, bridge) || before === 'free' || action === 'restart') {
    await withServiceLock(async () => {
      // Another window may already have started DSH while we waited.
      const now = await check(port)
      if (now === 'occupied') throw Error('端口 ' + port + ' 已被其他服务占用，未改动该服务')
      progress('正在校验和安装桥接插件')
      changed = ensureBridge(cli, bridge)
      if (now === 'free' || action === 'restart') {
        const owner = now === 'dsh' ? await stopService(cli, port) : undefined
        progress('正在等待 DSH 后台服务')
        startService(cli, port, owner)
        for (let n = 0; n < 90; n++) {
          if ((await check(port)) === 'dsh') break
          await sleep(500)
        }
        if ((await check(port)) !== 'dsh') throw Error('后台 DSH 尚未就绪，请检查服务后重新检测')
      }
    })
  }
  let linger
  if (process.platform === 'linux') {
    try {
      linger = run('loginctl', ['show-user', String(process.getuid()), '-p', 'Linger', '--value']) === 'yes'
    } catch {}
  }
  return { kind: 'ready', version, changed, linger, home, data }
}
module.exports = { prepare, compatible, installed, unitText, agentDefinition, ensureBridge, check, matchesCli }
