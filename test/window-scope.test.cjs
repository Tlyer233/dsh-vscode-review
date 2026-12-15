'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../dsh-review/client.js'), 'utf8')
const turn = () => new Promise(resolve => setImmediate(resolve))
const array = rows => Array.from(rows)
const project = name => '/project/' + name

// Run the shipped DSH client with in-memory controller snapshots. All scope
// changes enter through the iframe message listener, including initial load.
function mount(names, { browser = false, phase = 'ready', create, frame = null, sidebarRight } = {}) {
  const raw = { phase, items: [], archivedSessionIds: [], pinnedSessionIds: [] }
  const all = { phase, ids: [], byId: {} }
  const calls = [], messages = [], listeners = new Set()
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
  const invalidate = () => { for (const fn of listeners) fn() }
  const ws = { getSnapshot: () => ({ ...raw }), subscribe, invalidate }
  const ss = { getSnapshot: () => all, subscribe, set(value) { Object.assign(all, value) } }
  function add(name) {
    const row = { path: project(name), workspaceId: name, sessionIds: [name] }
    raw.items.push(row)
    all.ids.push(name)
    all.byId[name] = { id: name, displayTitle: 'same title', updatedAt: all.ids.length }
    return row
  }
  names.forEach(add)
  const workspaces = {
    list: ws,
    async create({ path }) {
      calls.push(['create', path])
      await create?.(path)
      const w = add(path.slice('/project/'.length))
      w.sessionIds = []
      invalidate()
      return w
    },
  }
  const uiWorkspace = {
    openSession(id) { calls.push(['open', id]); this.mainReference = { sessionId: id } },
    openWorkspace(id) { calls.push(['workspace', id]) },
    startSession(id) { calls.push(['new', id]) },
    clearMain() { this.mainReference = undefined },
  }
  const sessions = {
    list: ss,
    async search() { return { ok: true, value: { items: all.ids.map(sessionId => ({ sessionId })) } } },
  }
  const parent = { postMessage: msg => messages.push(msg) }
  let receive, plugin, dispose, removeRouter, click
  const noop = () => {}
  const el = { classList: { toggle: noop, add: noop, contains: () => false }, appendChild: noop,
    addEventListener: noop, setAttribute: noop, removeEventListener: noop }
  const styles = []
  const document = { ...el, documentElement: el, body: el, head: el,
    createElement(tag) {
      if (tag !== 'style') return el
      const sheet = { ...el, dataset: {} }
      styles.push(sheet)
      return sheet
    },
    querySelector: selector => selector === '[data-slot="root"] > *' ? frame : null,
    querySelectorAll: () => [], getElementById: () => null }
  const window = { parent, __ModuleLoader__: { load({ factory }) { plugin = factory(() => ({})) } },
    addEventListener(name, fn) { if (name === 'message') receive = fn; if (name === 'click') click = fn }, removeEventListener: noop }
  if (browser) window.parent = window
  const store = { getItem: () => null, setItem: noop }
  vm.runInNewContext(source, {
    window, document, console: { log: noop, warn: noop }, sessionStorage: store, localStorage: store,
    URL, location: { search: '?_dshVscode=test', origin: 'http://test' }, queueMicrotask, setTimeout, clearTimeout, URLSearchParams,
    MutationObserver: class {
      constructor(fn) { this.fn = fn }
      observe(target) { if (target && target === frame) target.notify = this.fn }
      disconnect() {}
    },
  })
  function inject(keys, bind) {
    if (keys.includes('sidebarRight') && sidebarRight) bind({ sidebarRight, effect(fn) { removeRouter = fn() } })
  }
  plugin.apply({ uiWorkspace, sessions, workspaces, inject, effect(fn) { dispose = fn() } })
  async function send(names, rawNames = names, from = parent) {
    receive({ source: from, data: { type: 'dshSetScope', paths: names.map(project), rawPaths: rawNames.map(project) } })
    await turn()
  }
  return { send, calls, messages, raw, all, ws, ss, uiWorkspace, sessions, workspaces, styles, window, click, removeRouter,
    visible: () => Array.from(ws.getSnapshot().items, w => w.workspaceId), invalidate, dispose }
}

for (const [existing, visible, target] of [
  [['D', 'C', 'B', 'A'], ['A', 'B', 'C'], 'A'],
  [['B', 'C', 'D'], ['B', 'C'], 'B'],
  [['C', 'D'], ['C'], 'C'],
  [['D', 'E'], ['A'], undefined],
  [[], ['A'], undefined],
  [['A/sub', 'AB', 'A/sub/deep', 'X/A'], ['A', 'A/sub', 'A/sub/deep'], undefined],
  [['A/sub', 'C', 'B'], ['A/sub', 'B', 'C'], 'B'],
]) {
  test('A B C with ' + (existing.join(', ') || 'no DSH workspaces'), async t => {
    const h = mount(existing)
    t.after(h.dispose)
    await h.send(['A', 'B', 'C'])
    await h.send(['A', 'B', 'C'])
    assert.deepEqual(h.visible().sort(), visible)
    assert.deepEqual(h.calls, target ? [['open', target]] : [['create', project('A')], ['workspace', 'A']])
  })
}

test('raw alias keeps first place, trailing slashes and path components respect boundaries', async t => {
  const h = mount(['B', 'Link', 'Link/sub', 'Link2', 'Link/../D'])
  t.after(h.dispose)
  await h.send(['A', 'B'], ['Link/', 'B'])
  assert.deepEqual(h.visible(), ['B', 'Link', 'Link/sub'])
  assert.deepEqual(h.calls, [['open', 'Link']])
})

test('scoped chats, pins, search, new session and user navigation survive repeated messages', async t => {
  const h = mount(['D', 'A', 'A/sub', 'B'])
  t.after(h.dispose)
  h.raw.pinnedSessionIds = ['D', 'A']
  h.raw.archivedSessionIds = ['D', 'B']
  await h.send(['A', 'B'])
  assert.deepEqual(array(h.ws.getSnapshot().pinnedSessionIds), ['A'])
  assert.deepEqual(array(h.ws.getSnapshot().archivedSessionIds), ['B'])
  assert.deepEqual(array(h.ss.getSnapshot().ids), ['A', 'A/sub', 'B'])
  assert.deepEqual((await h.sessions.search()).value.items.map(hit => hit.sessionId), ['A', 'A/sub', 'B'])
  h.uiWorkspace.openSession('A/sub')
  await h.send(['A', 'B'])
  h.invalidate()
  await turn()
  h.uiWorkspace.startSession()
  h.uiWorkspace.openSession('D')
  h.uiWorkspace.startSession('D')
  await assert.rejects(h.workspaces.create({ path: '/outside' }))
  assert.deepEqual(h.calls, [['open', 'A'], ['open', 'A/sub'], ['new', 'A/sub']])
  const visible = h.ss.getSnapshot()
  h.ss.set({ ...visible, byId: { ...visible.byId } })
  await h.send([])
  assert.equal(h.ss.getSnapshot().ids.length, 4)
  assert.ok(h.ss.getSnapshot().byId.D)
  assert.deepEqual(h.visible(), ['D', 'A', 'A/sub', 'B'])
  assert.equal((await h.sessions.search()).value.items.length, 4)
  h.uiWorkspace.openSession('D')
  assert.deepEqual(h.calls.at(-1), ['open', 'D'])
})

test('an empty window, standalone browser or unrelated sender cannot force a selection', async t => {
  for (const browser of [false, true]) {
    const h = mount(['D'], { browser })
    t.after(h.dispose)
    await h.send([])
    await h.send(['A'], ['A'], browser ? undefined : {})
    assert.deepEqual(h.calls, [])
    assert.deepEqual(h.visible(), ['D'])
  }
})

test('wait for hydration, ignore a late create after switching windows, never duplicate it', async t => {
  let finish
  const h = mount(['B'], { phase: 'pending', create: () => new Promise(resolve => { finish = resolve }) })
  t.after(h.dispose)
  await h.send(['A'])
  assert.deepEqual(h.calls, [])
  h.raw.phase = h.all.phase = 'ready'
  h.invalidate()
  await turn()
  h.invalidate()
  await h.send(['A'])
  await h.send(['B'])
  finish()
  await turn()
  assert.deepEqual(h.calls, [['create', project('A')], ['open', 'B']])
  assert.deepEqual(h.visible(), ['B'])
})

test('skip archived, blank and subagent sessions when selecting an existing root', async t => {
  const h = mount(['A'])
  t.after(h.dispose)
  for (const [id, extra] of Object.entries({ archived: {}, blank: { blank: true }, child: { origin: 'subagent' } })) {
    h.raw.items[0].sessionIds.push(id)
    h.all.byId[id] = { id, ...extra, updatedAt: 25 }
  }
  h.raw.archivedSessionIds = ['archived']
  await h.send(['A'])
  assert.deepEqual(h.calls, [['open', 'A']])
})

test('give the chat both left tracks without changing the native drawer or drag calculation', t => {
  // At 1060px DSH budgets 280px for navigation and 400px for chat.
  // Its 960px drawer preference can only claim 380px. Zeroing the first
  // track would instead reserve 660px and leave a 280px empty strip.
  const columns = '280px minmax(400px, 1fr) minmax(0px, 960px)'
  const style = { gridTemplateColumns: columns }
  const frame = { style, hasAttribute: () => false }
  const h = mount([], { frame })
  t.after(h.dispose)
  const sheet = h.styles.find(s => s.id === 'dsh-review-iframe-sidebar')
  assert.ok(sheet.textContent.includes(':has(+ [data-rightbar-col]) { grid-column: 1 / 3 !important; }'))
  assert.equal(style.gridTemplateColumns, columns)
  const resized = '56px minmax(400px, 1fr) minmax(0px, 364px)'
  style.gridTemplateColumns = resized
  frame.notify()
  assert.equal(style.gridTemplateColumns, resized)
})

test('standalone DSH keeps its layout, and the obsolete narrow-panel warning is absent', t => {
  const frame = { style: { gridTemplateColumns: '56px 1fr 0px' } }
  const h = mount([], { frame, browser: true })
  t.after(h.dispose)
  assert.equal(frame.style.gridTemplateColumns, '56px 1fr 0px')
  assert.equal(frame.notify, undefined)
  assert.ok(!h.styles.some(s => s.id === 'dsh-review-iframe-sidebar'))
  assert.doesNotMatch(source, /侧栏太窄|rightbarToastCooldown/)
})

test('a narrow Webview gets a full-width drawer with the native close action', t => {
  const h = mount([])
  t.after(h.dispose)
  const css = h.styles.find(s => s.id === 'dsh-review-iframe-sidebar').textContent
  assert.match(css, /@media \(width < 900px\)/)
  assert.match(css, /--dsh-sidebar-right-panel-width: 100vw !important/)
  assert.match(css, /\[data-side="rightbar"\].*display: none/)
  assert.doesNotMatch(css, /\[data-sidebar-right-toggle\].*display: none/)
  assert.ok(css.includes('[data-sidebar-right-open]:not([hidden] *)'))
})

test('file navigation hooks cover chat and file tree, then release the original DSH methods', t => {
  const native = []
  const proto = { openResource(...args) { native.push(args) }, openResourceIn(...args) { native.push(args) } }
  const sidebarRight = Object.create(proto)
  const h = mount(['A'], { sidebarRight })
  t.after(h.dispose)
  h.all.byId.A.projectionValues = { workingDirectory: '/project/A/sub' }
  h.window.event = { altKey: true, target: { closest: () => ({ textContent: 'foo #1.js:2–4' }) } }
  sidebarRight.openResource('dsh-resource://file/session/A/foo%20%231.js', { params: { line: 2 } })
  assert.deepEqual({ ...h.messages.at(-1) }, { type: 'dshOpenFile', path: 'foo #1.js', cwd: '/project/A/sub',
    startLine: 2, endLine: 4, literal: false, keepFocus: false })
  h.window.event = undefined
  for (const [address, path] of [
    ['session/A//home/xi/p%2520.png', '/home/xi/p%20.png'],
    ['absolute/Volumes/img.jpg', '/Volumes/img.jpg'],
    ['absolute/C:/folder/pic.png', 'C:/folder/pic.png'],
    ['absolute//server/share/a.png', '//server/share/a.png'],
  ]) {
    sidebarRight.openResourceIn('A', 'dsh-resource://file/' + address)
    assert.equal(h.messages.at(-1).path, path)
    assert.equal(h.messages.at(-1).keepFocus, true)
  }
  assert.equal(native.length, 0)
  sidebarRight.openResource('dsh-resource://plan/session/A')
  assert.equal(native.length, 1)
  h.removeRouter()
  assert.equal(Object.hasOwn(sidebarRight, 'openResource'), false)
  assert.equal(sidebarRight.openResourceIn, proto.openResourceIn)
  const browser = mount([], { browser: true, sidebarRight })
  t.after(browser.dispose)
  assert.equal(sidebarRight.openResource, proto.openResource)
})

test('clicks route local thumbnails, change rows and file chips without hijacking unrelated buttons or links', t => {
  const h = mount([])
  t.after(h.dispose)
  const button = { getAttribute() {}, querySelector() {}, matches() { return false }, closest() {} }
  const click = (btn, chip) => {
    let stopped = false
    const target = { closest(selector) {
      if (selector.startsWith('button,')) return btn
      if (selector.startsWith('[data-ref-chip=')) return chip
    } }
    h.click({ target, preventDefault() {}, stopImmediatePropagation() { stopped = true } })
    return stopped
  }
  assert.equal(click({ ...button, textContent: 'project.js', title: '/other' }), false)
  assert.equal(click({ ...button, getAttribute: () => 'https://example.org/test.png' }), false)
  assert.equal(click(button, { title: '@"C:\\demo path\\img.png"' }), true)
  assert.equal(h.messages.at(-1).path, 'C:\\demo path\\img.png')
  const src = 'http://test/api/file?path=%2Fhome%2Fxi%2Fa%20%23.png&v=1'
  assert.equal(click({ ...button, querySelector: () => ({ getAttribute: () => src }) }), true)
  assert.equal(h.messages.at(-1).path, '/home/xi/a #.png')
})
