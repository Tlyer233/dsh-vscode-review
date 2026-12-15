'use strict'

// Inline the packaged activity-bar icon so the first paint needs no network or service.
const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const whale = fs.readFileSync(path.join(__dirname, '..', 'media', 'dsh.svg'), 'utf8').trim()
const loadingStyle = `
  #dsh-loading {
    position: fixed;
    inset: 0;
    z-index: 1;
    display: grid;
    place-items: center;
    background: var(--vscode-sideBar-background, #1e1e1e);
    color: var(--vscode-foreground, #ccc);
  }
  #dsh-loading[hidden] { display: none; }
  #dsh-loading svg { display: block; width: 48px; height: 48px; opacity: .62; }
  @media (forced-colors: active) { #dsh-loading svg { opacity: 1; } }
`
function loadingMark(hidden = false) {
  return `<div id="dsh-loading" role="status" aria-label="正在加载 DSH"${hidden ? ' hidden' : ''}><span aria-hidden="true">${whale}</span></div>`
}
function loadingHtml() {
  const nonce = randomBytes(16).toString('hex')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'">
    <style nonce="${nonce}">body { margin: 0; }${loadingStyle}</style>
    </head><body>${loadingMark()}</body></html>`
}
module.exports = { loadingStyle, loadingMark, loadingHtml }
