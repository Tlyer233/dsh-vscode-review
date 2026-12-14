'use strict'

/**
 * Local authenticating reverse proxy for the dsh sidebar webview.
 *
 * dsh web requires a browser session (`dsh web authentication required`). The
 * sidebar is a cross-site iframe (its parent is `vscode-webview://`), so the
 * SameSite=Strict session cookie is never sent and `/api` would look
 * cross-site. This proxy listens on its own loopback authority, injects the
 * signed session cookie server-side, and forwards everything to dsh — so the
 * iframe talks to a same-origin endpoint that always authenticates.
 *
 * The cookie is signed with dsh's persisted browser-session secret
 * (`$DSH_HOME/.credentials.yaml`), so no launch token and no dsh restart is
 * needed, and it stays valid across dsh restarts (dsh keeps the secret).
 */

const http = require('node:http')
const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const COOKIE_PREFIX = 'dsh-auth-'
const PAYLOAD_VERSION = 1
/** Slightly under dsh's 30-day cookie lifetime. */
const MAX_AGE_MS = 29 * 24 * 60 * 60 * 1000
const SECRET_FILE = '.credentials.yaml'

/**
 * @param {Buffer|string} value
 * @returns {string}
 */
function b64url(value) {
  return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '')
}

/**
 * @returns {string}
 */
function credentialsPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, SECRET_FILE)
}

/**
 * Read the persisted browser-session signing secret.
 * @returns {Buffer}
 */
function readSecret() {
  const file = credentialsPath()
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    throw new Error('cannot read ' + file + ': ' + String((e && e.message) || e))
  }
  const m = text.match(/client-connection\/browser-session:[\s\S]{0,600}?\bsecret:\s*([A-Za-z0-9_-]{40,})/)
  if (!m) throw new Error('browser-session secret not found in ' + file)
  const secret = Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  if (secret.byteLength !== 32) throw new Error('browser-session secret in ' + file + ' has an unexpected size')
  return secret
}

/**
 * Mint the session cookie dsh accepts for one authority.
 * @param {string} authority host:port the browser sees.
 * @returns {string} `name=value`
 */
function mintCookie(authority) {
  const secret = readSecret()
  const issuedAt = Date.now()
  const payload = { version: PAYLOAD_VERSION, authority, issuedAt, expiresAt: issuedAt + MAX_AGE_MS }
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'))
  const signature = b64url(crypto.createHmac('sha256', secret).update(body).digest())
  const name = COOKIE_PREFIX + b64url(crypto.createHash('sha256').update(authority).digest())
  return name + '=v1.' + body + '.' + signature
}

/**
 * Start the proxy. Every VS Code window runs its own extension host, so the
 * requested port may already be held by another window's proxy: on EADDRINUSE
 * the next free port is taken, otherwise the second window would fall back to
 * the raw dsh URL and show "dsh web authentication required".
 * @param {{ listenPort: number, targetPort: number, log?: (msg: string) => void }} opts
 * @returns {{ url: string, close: () => void, refresh: () => void }}
 */
function startAuthProxy(opts) {
  const startPort = Number(opts.listenPort)
  const targetPort = Number(opts.targetPort)
  const listenHost = String(opts.listenHost || '127.0.0.1')
  const targetHost = String(opts.targetHost || '127.0.0.1')
  const log = typeof opts.log === 'function' ? opts.log : () => { }
  const maxPortAttempts = 12
  let authority = ''
  let url = ''
  let cookie = ''
  let server = null
  let closed = false
  let rebindTimer = null

  // dsh validates the cookie against the authority it sees in the Host header
  // (the TARGET address), not the proxy's own listen port. Mint for the target.
  const targetAuthority = targetHost + ':' + String(targetPort)

  const refresh = () => {
    cookie = mintCookie(targetAuthority)
    log('minted session cookie for ' + targetAuthority)
  }

  /**
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   */
  // The private bridge only accepts requests to this window's forwarded loopback address.
  const allowed = req => {
    if (!opts.windowPort) return true
    const expected = '127.0.0.1:' + opts.windowPort
    return req.headers.host === expected &&
      (!req.headers.origin || req.headers.origin === 'http://' + expected) &&
      !(req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-dest'] !== 'iframe')
  }
  const forward = (req, res) => {
    if (!allowed(req)) { res.writeHead(403); res.end(); return }
    if (opts.proof && req.url === '/.well-known/dsh-review-window') {
      res.writeHead(200, { 'cache-control': 'no-store' })
      res.end(opts.proof)
      return
    }
    const headers = Object.assign({}, req.headers)
    if (cookie) headers.cookie = cookie
    // 0.1.63: the sidebar webview keeps Electron's persistent cache, and after an upgrade it
    // only revalidated and got a 304 — so the plugin's client.js on the page stayed old for
    // every round (that is why the binding code never ran even though the file was new).
    // Drop the conditional request headers so upstream returns fresh bytes...
    delete headers['if-none-match']
    delete headers['if-modified-since']
    delete headers['if-unmodified-since']
    // dsh scopes the session cookie to the authority in the Host header; pin it
    // to the target so the minted target-authority cookie validates. The /api
    // browser-trust fence then needs an Origin that matches that authority
    // (loopback Origins pass on any port, non-loopback ones must match exactly).
    headers.host = targetAuthority
    if (headers.origin) headers.origin = 'http://' + targetAuthority
    const up = http.request({
      host: targetHost,
      port: targetPort,
      method: req.method,
      path: req.url,
      headers,
    }, (upRes) => {
      // A stale cookie (rotated secret / expired) is re-minted for later requests.
      if (upRes.statusCode === 401) {
        try {
          refresh()
        } catch (e) {
          log('re-mint failed: ' + String((e && e.message) || e))
        }
      }
      // ...and tell the page not to cache this response at all.
      const rh = Object.assign({}, upRes.headers)
      rh['cache-control'] = 'no-store'
      delete rh.etag
      delete rh['last-modified']
      res.writeHead(upRes.statusCode || 502, rh)
      upRes.pipe(res)
    })
    up.on('error', (e) => {
      log('upstream error: ' + String((e && e.message) || e))
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('dsh is not reachable on ' + targetAuthority + '\n')
    })
    req.pipe(up)
  }

  /** One listening attempt on `port`, retrying the next port while it is taken. */
  const attempt = (port, left) => {
    const candidate = http.createServer((req, res) => forward(req, res))

    // Upgrades (the Remote stream WebSocket) pass through with the same cookie.
    candidate.on('upgrade', (req, socket, head) => {
      if (!allowed(req)) { socket.destroy(); return }
      const up = net.connect(targetPort, targetHost, () => {
        const headers = Object.assign({}, req.headers)
        if (cookie) headers.cookie = cookie
        headers.host = targetAuthority
        if (headers.origin) headers.origin = 'http://' + targetAuthority
        const lines = [String(req.method) + ' ' + String(req.url) + ' HTTP/1.1']
        for (const key of Object.keys(headers)) lines.push(key + ': ' + String(headers[key]))
        up.write(lines.join('\r\n') + '\r\n\r\n')
        if (head && head.length) up.write(head)
        up.pipe(socket)
        socket.pipe(up)
      })
      up.on('error', () => socket.destroy())
      socket.on('error', () => up.destroy())
    })

    candidate.once('error', (e) => {
      try { candidate.close() } catch { /* noop */ }
      if (closed) return
      if (!opts.windowPort && e && e.code === 'EADDRINUSE' && left > 0) {
        log('port ' + String(port) + ' busy, trying ' + String(port + 1))
        attempt(port + 1, left - 1)
        return
      }
      opts.onError?.(e)
      log('listen failed: ' + String((e && e.message) || e))
    })

    candidate.listen(opts.socketPath ? { path: opts.socketPath } : { port, host: listenHost }, () => {
      if (closed) {
        try { candidate.close() } catch { /* noop */ }
        return
      }
      server = candidate
      authority = listenHost + ':' + String(port)
      url = 'http://' + authority
      try {
        refresh()
      } catch (e) {
        log('cannot mint session cookie: ' + String((e && e.message) || e))
      }
      opts.onListening?.()
      log('listening on ' + url + ' -> ' + targetAuthority)
      // A user-pinned forward (SSH LocalForward) targets the preferred port,
      // so when another window's proxy vacates it, climb back. Only sane for
      // the loopback default — an interface-bound direct proxy keeps its port.
      if (port !== startPort && listenHost === '127.0.0.1') scheduleRebind()
    })
  }
  attempt(startPort, maxPortAttempts)

  /** While parked on a fallback port, periodically try to take back `startPort`. */
  const scheduleRebind = () => {
    if (rebindTimer || closed) return
    rebindTimer = setInterval(() => {
      if (closed) return
      const probe = http.createServer()
      probe.once('error', () => { try { probe.close() } catch { /* noop */ } })
      probe.listen(startPort, '127.0.0.1', () => {
        if (closed) {
          try { probe.close() } catch { /* noop */ }
          return
        }
        const old = server
        server = probe
        authority = '127.0.0.1:' + String(startPort)
        url = 'http://' + authority
        try { refresh() } catch (e) {
          log('cannot mint session cookie on rebind: ' + String((e && e.message) || e))
        }
        log('listening on ' + url + ' -> 127.0.0.1:' + String(targetPort))
        clearInterval(rebindTimer)
        rebindTimer = null
        try { if (old) old.close() } catch { /* noop */ }
      })
    }, 10000)
    if (typeof rebindTimer.unref === 'function') rebindTimer.unref()
  }

  return {
    get url() { return url },
    refresh,
    close: () => {
      closed = true
      if (rebindTimer) { clearInterval(rebindTimer); rebindTimer = null }
      try { if (server) server.close() } catch { /* noop */ }
    },
  }
}

module.exports = { startAuthProxy, mintCookie }
