/**
 * DSH owns the browser login. Only the matching local OS user can reach
 * this IPC endpoint. Session material stays in the DSH process.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { ensureReviewRoot } from './workbench.js'

export function privateEndpoint(port) {
  const root = ensureReviewRoot()
  if (process.platform === 'win32') {
    const key = createHash('sha256').update(root).digest('hex').slice(0,24)
    return '\\\\.\\pipe\\dsh-review-' + key + '-' + port
  }
  const dir = path.join(root,'ipc')
  fs.mkdirSync(dir, {recursive:true,mode:0o700})
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) throw Error('Unsafe IPC directory')
  const socket = path.join(dir,'web-'+port+'.sock')
  if (Buffer.byteLength(socket) > 100) throw Error('DSH IPC path too long')
  return socket
}

function exchange(ctx, origin) {
  const entries = []
  if (typeof ctx.connection.authenticatedUrl === 'function') {
    entries.push({url:ctx.connection.authenticatedUrl(origin),open:true})
  } else {
    ctx.emit(ctx.webServer,'webserver/entry-url',origin,entries)
  }
  const entry = entries.find(x => x.open && new URL(x.url).origin === origin)
  if (!entry) throw Error('DSH did not provide an application entry')
  return new Promise((resolve,reject)=>{
    const login = http.get(entry.url, {agent:false}, res=>{
      res.resume()
      const cookies=(res.headers['set-cookie']||[]).map(c=>c.split(';')[0]).filter(c=>/^dsh-auth-[^=]+=.+/.test(c))
      if (res.statusCode!==303 || !cookies.length) return reject(Error('DSH login unavailable'))
      resolve(cookies.join('; '))
    })
    login.setTimeout(4000,()=>login.destroy())
    login.on('error',()=>reject(Error('DSH login failed')))
  })
}

export function installGateway(ctx) {
  const origin = new URL(ctx.webServer.getOrigin())
  if (!['127.0.0.1','localhost'].includes(origin.hostname) || origin.protocol!=='http:') {
    console.warn('[dsh-review] automatic mode requires a loopback HTTP listener')
    return
  }
  const socket = privateEndpoint(Number(origin.port))
  // Each active web listener has an exclusive port. Only remove a stale socket
  // after this DSH process has successfully bound that same port.
  if (process.platform !== 'win32' && fs.existsSync(socket)) {
    if (!fs.lstatSync(socket).isSocket()) throw Error('Unexpected IPC file')
    fs.unlinkSync(socket)
  }
  let session
  const sockets = new Set()
  async function forward(req, downstream, head) {
    const upgrade = head !== undefined
    const fail = () => {
      if (upgrade || downstream.headersSent) downstream.destroy()
      else { downstream.writeHead(502); downstream.end('DSH connection failed') }
    }
    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//')) return fail()
      session ??= exchange(ctx,origin.origin)
      const headers = {...req.headers,host:origin.host,cookie:await session}
      if (headers.origin) headers.origin=origin.origin
      delete headers['if-none-match']
      delete headers['if-modified-since']
      const up = http.request(origin,{method:req.method,path:req.url,headers,agent:false},res=>{
        if (res.statusCode===401) session=undefined
        if (upgrade) { res.resume(); fail(); return }
        const out={...res.headers,'cache-control':'no-store'}
        delete out['set-cookie']
        delete out.etag
        res.on('error',fail)
        downstream.writeHead(res.statusCode,out)
        res.pipe(downstream)
      })
      up.on('error',fail)
      downstream.on('close',()=>up.destroy())
      if (!upgrade) { req.pipe(up); return }
      up.once('upgrade',(res,peer,first)=>{
        const entries=Object.entries(res.headers).filter(([k])=>k!=='set-cookie')
        downstream.write('HTTP/1.1 101 Switching Protocols\r\n'+entries.map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n')
        if (first.length) downstream.write(first)
        if (head.length) peer.write(head)
        peer.on('error',()=>downstream.destroy())
        downstream.on('error',()=>peer.destroy())
        downstream.on('close',()=>peer.destroy())
        peer.pipe(downstream).pipe(peer)
      })
      up.end()
    } catch { session=undefined; fail() }
  }
  const server=http.createServer((req,res)=>void forward(req,res))
  server.on('upgrade',(req,sock,head)=>void forward(req,sock,head))
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))})
  server.on('error',e=>console.warn('[dsh-review] IPC error',e.code))
  server.listen(socket)
  ctx.effect(()=>()=>{for (const s of sockets) s.destroy(); server.close();session=undefined},'dsh-review:gateway')
}
