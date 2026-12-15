'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { runInNewContext } = require('node:vm')
const test = require('node:test')

const webviewOrigin = 'vscode-webview://test-window'
const dshOrigin = 'http://127.0.0.1:43127'
const host = {}
const noop = () => {}

// Run the Webview script shipped by the extension. Desktop VS Code sends
// messages from another WindowProxy with the Webview's own origin.
function sidebar(paths, zoom = 1) {
  const file = require.resolve('../dsh-review-vscode/lib/dsh-browser')
  const local = createRequire(file)
  const folders = paths.map(path => ({ uri: { scheme: 'vscode-remote', path, fsPath: '/wrong-host' } }))
  const vscode = { workspace: { workspaceFolders: folders } }
  const html = runInNewContext(readFileSync(file, 'utf8') + '\ndshWebviewHtml(url, {chrome:{zoom}})', {
    require: id => id === 'vscode' ? vscode : id === './remote-put.js' ? {} : local(id),
    module: {}, Buffer, URL, url: dshOrigin, zoom,
  })
  const scripts = Array.from(html.matchAll(/<script [^>]+>([\s\S]*?)<\/script>/g))
  assert.equal(scripts.length, 1)
  const sent = [], replies = []
  const child = { postMessage(msg, origin) { sent.push({ msg, origin }) } }
  const frame = { style: {}, contentWindow: child, src: dshOrigin, focus: noop }
  const timers = new Set()
  const listeners = {}
  const win = { innerWidth: 1141, innerHeight: 694, location: { origin: webviewOrigin },
    addEventListener(name, fn) { listeners[name] = fn } }
  const doc = {
    body: { style: {} }, hidden: false,
    addEventListener(name, fn) { if (name === 'visibilitychange') listeners[name] = fn },
    getElementById: id => id === 'dsh-frame' ? frame : { classList: { add: noop, remove: noop } },
  }
  runInNewContext(scripts[0][1], {
    URL, window: win, document: doc,
    clearTimeout: fn => timers.delete(fn),
    setTimeout(fn, ms) { if (ms < 1000) timers.add(fn); return fn },
    acquireVsCodeApi: () => ({ postMessage(msg) { replies.push(msg) } }),
  })
  const send = (data, source = host, origin = webviewOrigin) => listeners.message({ data, source, origin })
  const request = () => send({ type: 'dshScopeRequest' }, child, dshOrigin)
  const resize = (width, height) => {
    win.innerWidth = width
    win.innerHeight = height
    listeners.resize()
  }
  const hide = hidden => { doc.hidden = hidden; listeners.visibilitychange() }
  const settle = () => { for (const fn of timers) fn(); timers.clear() }
  return { sent, replies, send, request, child, frame, html, resize, hide, settle, size: doc.body.style }
}

test('tab switching never resizes the DSH frame to the temporary Chromium viewport', () => {
  const w = sidebar([], 1.1)
  const full = { width: '1141px', height: '694px' }
  assert.deepEqual(w.size, full)
  // VS Code reports "visible" through the whole 300x150 -> full transition.
  w.resize(300, 150)
  assert.deepEqual(w.size, full)
  w.resize(1141, 694)
  w.settle()
  assert.deepEqual(w.size, full)
  w.hide(true)
  w.resize(0, 0)
  w.resize(250, 110)
  w.hide(false)
  assert.deepEqual(w.size, { width: '250px', height: '110px' })
  w.resize(300, 150)
  w.settle()
  assert.deepEqual(w.size, { width: '300px', height: '150px' })
  w.resize(680, 970)
  assert.deepEqual(w.size, { width: '680px', height: '970px' })
})

test('the initial handshake carries all four window roots even if the first extension message was missed', () => {
  const roots = ['/p/dsh_custom', '/p/dsh-claude-style', '/p/dsh-review-plugin', '/p/new-dsh-claude-style']
  const w = sidebar(roots)
  w.send({ type: 'dshBridgeHello' }, w.child, dshOrigin)
  const scope = w.sent.find(x => x.msg.type === 'dshSetScope')
  assert.equal(scope.origin, dshOrigin)
  assert.deepEqual(Array.from(scope.msg.paths), roots)
  assert.deepEqual(Array.from(scope.msg.rawPaths), roots)
  const applied = { type: 'dshScopeApplied', folders: 4, visible: 3, selected: true }
  w.send(applied, w.child, dshOrigin)
  assert.equal(w.replies.at(-1), applied)
})

test('a same-origin VS Code wrapper updates the iframe, including a transition to zero roots', () => {
  const w = sidebar(['/old'])
  for (const paths of [['/project/B', '/project/A'], [], ['/project/C']]) {
    w.send({ type: 'dshSetScope', paths, rawPaths: paths })
    assert.deepEqual(w.sent.at(-1).msg.paths, paths)
    assert.equal(w.sent.at(-1).origin, dshOrigin)
    w.request()
    assert.deepEqual(w.sent.at(-1).msg.paths, paths)
  }
})

test('foreign origins, unrelated frames and the DSH frame itself cannot replace the host scope', () => {
  const w = sidebar(['/allowed'])
  const msg = { type: 'dshSetScope', paths: [] }
  w.send(msg, {}, 'https://example.org')
  w.send(msg, {}, 'null')
  w.send(msg, {}, dshOrigin)
  w.send(msg, w.child, webviewOrigin)
  w.send(msg, w.child, dshOrigin)
  w.send({ type: 'dshScopeApplied' }, {}, dshOrigin)
  assert.equal(w.sent.length + w.replies.length, 0)
  w.request()
  assert.deepEqual(Array.from(w.sent.at(-1).msg.paths), ['/allowed'])
})

test('folder names survive HTML script serialization', () => {
  const paths = ['/<custom>&"\\foo', '/p/</script><script id="x">bad()</script>']
  const w = sidebar(paths)
  w.request()
  assert.deepEqual(Array.from(w.sent.at(-1).msg.paths), paths)
})

test('fixed sidebar behavior has no legacy controls or settings, unrelated preferences remain', () => {
  const client = readFileSync(require.resolve('../dsh-review/client.js'), 'utf8')
  const schema = readFileSync(require.resolve('../dsh-review/index.js'), 'utf8')
  assert.doesNotMatch(client + schema, /sidebarFloat|sidebarSide|autoWorkspace|scopeFilter|openFilesInVscode/i)
  assert.doesNotMatch(client, /dshr-(rail-side|sidebar-float|auto-workspace|scope-filter|open-files-vs)/)
  for (const key of ['file-send', 'snippet-send', 'jobs-terminal', 'annotation-to-dsh']) {
    assert.ok(client.includes('id: "dshr-' + key + '"'))
  }
})

test('Webview zoom is applied to the iframe once, including live changes', () => {
  const w = sidebar([], 1.1)
  assert.match(w.html, /_dshFrameZoom=1/)
  assert.match(w.html, /iframe \{[^}]*width:100%; height:100%;[^}]*zoom:1\.1;/)
  for (const [value, expected] of [[0.8, 0.8], [1.2, 1.2], [1, 1], [6, 2], [0.1, 0.5]]) {
    w.send({ type: 'dshChromeState', zoom: value }, w.child, dshOrigin)
    assert.equal(w.frame.style.zoom, String(expected))
  }
  w.send({ type: 'dshChromeState', zoom: 1.8 }, {}, 'https://example.org')
  assert.equal(w.frame.style.zoom, '0.5')
})
