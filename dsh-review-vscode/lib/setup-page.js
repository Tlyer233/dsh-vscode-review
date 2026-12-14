'use strict'
const { randomBytes } = require('node:crypto')
const { dsh } = require('../bridge/manifest.json')
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const buttons = {
  install: '安装并启动',
  retry: '重新检测',
  restart: '重启并启用',
  native: '打开原生 DSH',
  manual: '手动连接',
}
function screen(s) {
  switch (s.kind) {
    case 'loading':
      return [
        s.title || '正在连接工作区',
        s.title?.startsWith('正在下载')
          ? '下载时间取决于网络速度。请保持窗口打开。'
          : '检查 DSH 服务和桥接版本…',
        [],
      ]
    case 'missing':
      return [
        '工作区未安装 DSH',
        '将为当前用户安装 DSH ' + dsh + ' 和桥接插件，并启动独立后台服务。退出 VS Code 后服务继续运行。',
        ['install', 'retry'],
      ]
    case 'tooling':
      return [
        '工作区缺少 pnpm',
        'DSH 需要 pnpm 来安装桥接插件。将安装到扩展专用目录，保留现有 DSH 版本。',
        ['install', 'retry'],
      ]
    case 'node':
      return [
        '工作区缺少可用的 Node.js',
        '安装专用 Node.js 24 运行环境。仅在未找到 DSH 和历史数据时安装 DSH ' + dsh + '。',
        ['install', 'retry'],
      ]
    case 'unsupported':
    case 'native':
      return [
        '使用原生 DSH',
        '当前版本 ' +
          s.version +
          ' 尚未适配。' +
          (s.kind === 'native' ? '继续在浏览器中使用原有配置和会话。' : '请先用原来的方式启动 DSH。') +
          ' 扩展不会安装桥接插件或降级。',
        s.kind === 'native' ? ['native', 'retry'] : ['retry', 'manual'],
      ]
    case 'pending':
      return [
        '等待桥接插件生效',
        '磁盘上的插件已经就绪。重启会中断正在执行的任务，若使用外部启动器，请在原处重启。',
        ['restart', 'retry'],
      ]
    case 'stopped':
      return ['服务已停止', '打开连接时将在工作区机器启动 DSH。', ['retry']]
    default:
      return ['未连接到工作区', s.message || '请检查工作区连接。', ['retry', 'manual']]
  }
}
function setupHtml(host, s) {
  const [headline, detail, actions] = screen(s)
  const nonce = randomBytes(16).toString('hex')
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-" +
    nonce +
    '\'">' +
    '<style>body{margin:0;color:var(--vscode-foreground,#e5e5e5);background:var(--vscode-sideBar-background,#181818);font:13px/1.6 var(--vscode-font-family,system-ui,sans-serif)}main{margin:clamp(32px,16vh,128px) auto 0;max-width:360px;padding:0 22px}small{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--vscode-descriptionForeground,#adadad);word-break:break-word}i{width:7px;height:7px;background:var(--vscode-textLink-foreground,#6aacf2);border-radius:50%}h1{font-size:18px;line-height:1.4;margin:14px 0 7px;font-weight:600}p{margin:0 0 22px;color:var(--vscode-descriptionForeground,#b0b0b0);overflow-wrap:anywhere}button{padding:6px 12px;margin:0 8px 8px 0;background:var(--vscode-button-background,#0078d4);color:var(--vscode-button-foreground,white);font:inherit;cursor:pointer;border:0;border-radius:4px}button+button{background:var(--vscode-button-secondaryBackground,#343434);color:var(--vscode-button-secondaryForeground,white)}button:hover{filter:brightness(1.15)}button:focus-visible{outline:1px solid var(--vscode-focusBorder,#52a5fa);outline-offset:3px}progress{width:100%;height:3px;accent-color:var(--vscode-progressBar-background,#0078d4)}</style></head>' +
    '<body><main><small><i></i>' +
    esc(host) +
    '</small><section role="status"><h1>' +
    esc(headline) +
    '</h1><p>' +
    esc(detail) +
    '</p></section>' +
    (actions.length
      ? actions.map((a) => '<button data-action="' + a + '">' + buttons[a] + '</button>').join('')
      : '<progress aria-label="连接中"></progress>') +
    '</main><script nonce="' +
    nonce +
    '">const api=acquireVsCodeApi();for(const b of document.querySelectorAll("button"))b.onclick=()=>api.postMessage({type:"setup",action:b.dataset.action})</script></body></html>'
  )
}
module.exports = { screen, setupHtml }
