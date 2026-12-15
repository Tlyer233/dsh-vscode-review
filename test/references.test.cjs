'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { runInNewContext } = require('node:vm')
const test = require('node:test')
const { editorReference, fileTarget, showCode } = require('../dsh-review-vscode/lib/references')

// Exercise the same functions the DSH module loader uses. Expose them only in
// this VM, without adding test endpoints or globals to the packaged bridge.
const source = readFileSync(require.resolve('../dsh-review/client.js'), 'utf8')
function client() {
  const window = { __ModuleLoader__: { load({ factory }) { window.bridge = factory(() => ({})) } } }
  const expose = 'Object.assign(exports, { mintRefs, formatRefForSend, serializeRef, codeLinkRule, codeTarget });'
  runInNewContext(source.replace('exports.apply = apply;', expose), { window })
  const api = window.bridge
  return { ...api, mint: (...refs) => api.mintRefs(refs.map(api.formatRefForSend)) }
}
const path = '/project/Z_TEST_MODIFY.md'
const ref = { kind: 'selection', path, startLine: 10, endLine: 12, sendMode: 'pointer' }
const link = '[Z_TEST_MODIFY.md:10–12](</project/Z_TEST_MODIFY.md#L10-L12>)'

test('the native file chip keeps its @mention alongside a range chip and a terminal chip', async () => {
  const [file, code, term] = client().mint(
    { kind: 'file', path: '/project/new file.md' },
    ref,
    { kind: 'terminal', label: 'zsh', content: 'first\nsecond\n' },
  )
  assert.equal(file.source, 'reference')
  assert.equal(file.appearance, 'file')
  assert.equal(file.label, 'new file.md')
  assert.equal(file.ref, '@"/project/new file.md"')
  assert.equal(file.clipboardText, file.ref)
  assert.equal(code.source, 'vscode-ref')
  assert.equal(code.appearance, 'file')
  assert.equal(code.label, 'Z_TEST_MODIFY.md:10–12')
  assert.equal(code.clipboardText, link)
  assert.equal(term.label, 'zsh')
  const reloaded = client()
  assert.equal(await reloaded.serializeRef(code.ref), link)
  assert.equal(await reloaded.serializeRef(term.ref), '\n```\nfirst\nsecond\n```\n')
  assert.deepEqual({ ...reloaded.codeTarget(code.ref) }, {
    path, startLine: 10, endLine: 12, label: code.label,
  })
  assert.equal(reloaded.codeTarget(term.ref), undefined)
  await assert.rejects(reloaded.serializeRef('vs1'))
})

test('sent links match exact filename and lines, including spaces, brackets and URL punctuation', async () => {
  const c = client()
  const special = '/目录/a[b] #1%?.ts'
  const [chip] = c.mint({ ...ref, path: special, endLine: 10 })
  assert.equal(chip.label, 'a[b] #1%?.ts:10')
  const text = await c.serializeRef(chip.ref)
  assert.ok(text.endsWith('(</目录/a[b] %231%25%3F.ts#L10>)'))
  assert.equal(c.codeTarget(chip.ref).path, special)
  const message = '请看看' + text + ' 和 ' + link
  const first = c.codeLinkRule.match(message, 0)
  assert.equal(first.data.path, special)
  assert.equal(first.data.endLine, 10)
  const second = c.codeLinkRule.match(message, first.end)
  assert.equal(second.data.startLine, 10)
  assert.equal(second.data.endLine, 12)
  assert.equal(message.slice(second.start, second.end), link)
  assert.equal(c.codeLinkRule.match(message, second.end), undefined)
})

test('normal links, false labels, invalid ranges and literal terminal content stay untouched', () => {
  const c = client()
  for (const text of [
    '[web](<https://example.org#L2>)',
    '[a:2](</p/b#L2>)', '[a:2](</p/a#L3>)', '[a:5–1](</p/a#L5-L1>)',
    '[a:0](</p/a#L0>)', '[a:2](</p/%a#L2>)', '[a:1](<../a#L1>)',
    '```\n' + link + '\n```', '~~~js\n' + link + '\n~~~',
  ]) assert.equal(c.codeLinkRule.match(text, 0), undefined, text)
  const mixed = '```\n' + link + '\n```\n' + link
  assert.equal(c.codeLinkRule.match(mixed, 0).start, mixed.lastIndexOf(link))
})

test('snapshot mode keeps the clickable link, notebook rows are never disk line numbers', async () => {
  const c = client()
  const [snap, cell] = c.mint(
    { ...ref, sendMode: 'fence', content: 'a\nb' },
    { ...ref, notebook: true, cellStart: 3, cellEnd: 3, path: '/p/demo.ipynb' },
  )
  assert.equal(snap.clipboardText, link)
  assert.equal(await c.serializeRef(snap.ref), link + '\n```\na\nb\n```\n')
  assert.equal(cell.label, 'demo.ipynb C3 L10~L12')
  assert.match(await c.serializeRef(cell.ref), /C3 L10~L12/)
  assert.equal(c.codeTarget(cell.ref), undefined)
})

class Position {
  constructor(line, character) { Object.assign(this, { line, character }) }
}
class Range {
  constructor(start, end) { Object.assign(this, { start, end }) }
}
const doc = {
  uri: { scheme: 'vscode-remote', fsPath: '/wrong/path', path },
  lineCount: 20,
  lineAt(line) { return { range: new Range(new Position(line, 0), new Position(line, 7)) } },
  getText(range) { return [range.start.line, range.end.line].join('..') },
}
test('VS Code multi-line selection excludes a final empty column and uses the remote path', () => {
  const editor = { document: doc, selection: new Range(new Position(9, 2), new Position(12, 0)) }
  assert.deepEqual(editorReference({ Position, Range }, editor, undefined, 'pointer'), ref)
  const snap = editorReference({ Position, Range }, editor, undefined, 'fence')
  assert.equal(snap.content, '9..11')
  editor.selection.end.character = 1
  assert.equal(editorReference({ Position, Range }, editor).endLine, 13)
  editor.selection.end = new Position(9, 5)
  assert.equal(editorReference({ Position, Range }, editor).endLine, 10)
})

test('local and Remote-SSH jumps select complete lines without moving keyboard focus', async () => {
  const expected = { path, startLine: 10, endLine: 12 }
  for (const suffix of ['#L10-L12', ':10-12', ':10–12']) assert.deepEqual(fileTarget(path + suffix), expected)
  assert.deepEqual(fileTarget(path), { path })
  assert.deepEqual(fileTarget(path + '#L22', expected), { ...expected, path: path + '#L22' })
  for (const scheme of ['file', 'vscode-remote']) {
    const uri = { scheme, path }
    const active = new Range(new Position(9, 0), new Position(11, 7))
    let revealed = false
    await showCode({
      Range, TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
      workspace: { async openTextDocument(value) { assert.equal(value, uri); return doc } },
      window: { async showTextDocument(value, options) {
        assert.equal(value, doc)
        assert.deepEqual(options, { preview: false, preserveFocus: true, selection: active })
        return { revealRange(range, type) { assert.deepEqual(range, active); assert.equal(type, 2); revealed = true } }
      } },
    }, uri, expected, true)
    assert.ok(revealed)
  }
})

test('a terminal block with embedded Markdown ends before the next code reference', async () => {
  const c = client()
  const [term, code] = c.mint(
    { kind: 'terminal', label: 'shell', content: ['output', '```js', link, '```'].join('\n') }, ref,
  )
  const text = await c.serializeRef(term.ref) + ' ' + await c.serializeRef(code.ref)
  assert.equal(c.codeLinkRule.match(text, 0).start, text.lastIndexOf(link))
  assert.equal(c.codeLinkRule.match(text, text.length), undefined)
})

test('Windows code chips round trip drive and UNC paths with spaces and punctuation', async () => {
  const c = client()
  for (const path of ['D:/项目 1/a#.ts', '//server/share/new file.ts']) {
    const [chip] = c.mint({ ...ref, path: path.replaceAll('/', '\\') })
    assert.equal(c.codeTarget(chip.ref).path, path)
    assert.equal(c.codeLinkRule.match(await c.serializeRef(chip.ref), 0).data.endLine, 12)
  }
})
