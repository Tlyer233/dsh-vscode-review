'use strict'
// This worker has no access to DSH login material. Only connect to the
// bridge on the workspace host, never to a browser-supplied address.
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const crypto = require('node:crypto')
const os = require('node:os')

function endpoint(port, data) {
  const root = path.join(data || process.env.DSH_HOME || path.join(os.homedir(),'.dsh'),'review')
  if (process.platform === 'win32') {
    const key = crypto.createHash('sha256').update(root).digest('hex').slice(0,24)
    return '\\\\.\\pipe\\dsh-review-' + key + '-' + port
  }
  return path.join(root,'ipc','web-'+port+'.sock')
}

function startAuthProxy(opts) {
  const socketPath = endpoint(opts.targetPort,opts.data)
  const authority = '127.0.0.1:' + opts.listenPort
  const url = 'http://' + authority
  const allowed = (req) => {
    if (req.headers.host!==authority || (req.headers.origin && req.headers.origin!==url)) return false
    if (req.headers['sec-fetch-dest']==='iframe') {
      // Only the exact, per-window VS Code handoff can load the application.
      if (!opts.frameId || req.method!=='GET' || !req.url.startsWith('/?')) return false
      return new URLSearchParams(req.url.slice(2)).get('_dshVscode')===opts.frameId
    }
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin') return false
    return true
  }
  const server=http.createServer((req,res)=>{
    if (!allowed(req)) {res.writeHead(403);res.end();return}
    if (opts.proof && req.url==='/.well-known/dsh-review-window') {
      res.writeHead(200,{'cache-control':'no-store'})
      res.end(opts.proof)
      return
    }
    const headers=req.headers['sec-fetch-dest']==='iframe'
      ? {accept:'text/html',host:authority} : {...req.headers}
    delete headers.cookie
    delete headers.authorization
    const up=http.request({socketPath,method:req.method,path:req.url,headers,agent:false},response=>{
      res.writeHead(response.statusCode,{...response.headers,'referrer-policy':'no-referrer'})
      response.on('error',()=>res.destroy())
      response.pipe(res)
    })
    up.on('error',()=>{
      if (!res.headersSent) res.writeHead(503)
      res.end('DSH bridge not ready')
    })
    res.on('close',()=>up.destroy())
    req.pipe(up)
  })
  server.on('upgrade',(req,socket,head)=>{
    if (!allowed(req) || req.headers.origin!==url) {socket.destroy();return}
    const up=net.connect(socketPath,()=>{
      const headers=Object.entries(req.headers).filter(([name])=>!['cookie','authorization'].includes(name))
      up.write('GET '+req.url+' HTTP/1.1\r\n'+headers.map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n')
      if (head.length) up.write(head)
      up.pipe(socket).pipe(up)
    })
    up.on('error',()=>socket.destroy())
    socket.on('error',()=>up.destroy())
    socket.on('close',()=>up.destroy())
  })
  server.on('error',e=>opts.onError?.(e))
  server.listen(opts.socketPath?{path:opts.socketPath}:{host:'127.0.0.1',port:opts.listenPort},()=>opts.onListening?.())
  return {url,close(){server.close()}}
}
module.exports={startAuthProxy,endpoint}
