'use strict'

// VS Code selections are half-open. Selecting whole lines with Shift+Down
// commonly leaves the cursor at column zero on the following line.
function editorReference(vscode, editor, notebookEditor, sendMode) {
  const { document, selection: { start, end } } = editor
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line
  const uri = document.uri
  const cell = notebookEditor?.notebook?.getCells().find(c => c.document.uri.toString() === uri.toString())
  const file = cell ? notebookEditor.notebook.uri : uri
  const ref = {
    kind: 'selection',
    path: file.scheme === 'vscode-remote' ? file.path : file.fsPath,
    startLine: start.line + 1,
    endLine: last + 1,
    sendMode: sendMode === 'fence' ? 'fence' : 'pointer',
  }
  if (cell) Object.assign(ref, { notebook: true, cellStart: cell.index + 1, cellEnd: cell.index + 1 })
  // A pointer never needs to put the source text into the Webview.
  if (ref.sendMode === 'fence') {
    ref.content = document.getText(new vscode.Range(new vscode.Position(start.line, 0), document.lineAt(last).range.end))
  }
  return ref
}

// Explicit ranges come from our chips. Tool output can also use path:12-14
// or path#L12-L14. Never interpret a literal suffix twice.
function fileTarget(raw, options = {}) {
  let path = raw.trim()
  let { startLine, endLine } = options
  if (startLine === undefined) {
    const match = /^(.+?)(?::|#L?)(\d+)(?:[-–]L?(\d+))?$/.exec(path)
    if (match) {
      path = match[1]
      startLine = Number(match[2])
      endLine = Number(match[3] || match[2])
    }
  }
  endLine ??= startLine
  if (!Number.isSafeInteger(startLine) || startLine < 1 || !Number.isSafeInteger(endLine) || endLine < startLine) {
    return { path }
  }
  return { path, startLine, endLine }
}

async function showCode(vscode, uri, target, preserveFocus) {
  const doc = await vscode.workspace.openTextDocument(uri)
  const first = Math.min(doc.lineCount, target.startLine) - 1
  const last = Math.min(doc.lineCount, target.endLine) - 1
  const selection = new vscode.Range(doc.lineAt(first).range.start, doc.lineAt(last).range.end)
  const editor = await vscode.window.showTextDocument(doc, { preview: false, preserveFocus, selection })
  editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport)
}

module.exports = { editorReference, fileTarget, showCode }
