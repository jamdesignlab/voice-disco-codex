import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Codex } from './codex.mjs'
import { buildBank } from './bank.mjs'
import { INPUT } from '../core/pcm.mjs'

const assets=()=> {
  const files=new Map()
  for (const dir of ['web','core']) {
    const root=new URL('../'+dir+'/', import.meta.url)
    for (const file of readdirSync(root)) {
      if (!/^[a-z0-9-]+\.(js|mjs|css|svg|html)$/.test(file)) continue
      files.set('/'+dir+'/'+file,new URL(file,root))
    }
  }
  files.set('/',files.get('/web/index.html'))
  return files
}
const types={js:'text/javascript',mjs:'text/javascript',css:'text/css',html:'text/html',svg:'image/svg+xml'}
const json=JSON.stringify
const failure=(error,reason)=>error?.message?.length<168 && /^(Codex |No audio-|This Codex |Cancelled\.)/.test(error.message) ? error.message : reason

async function readBody(req) {
  let length=0
  const chunks=[]
  for await (const b of req) {
    length+=b.length
    if (length>960000) throw Error('Large request.')
    chunks.push(b)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function cue(body) {
  if (!body?.context || json(body.context).length>3200) throw Error('Invalid context.')
  const {text,pcm,context}=body
  if (typeof text==='string' && text.length>=1 && text.length<=700 && !pcm) return {text,context}
  if (typeof pcm==='string' && !text && /^[A-Za-z0-9+/]+=*$/.test(pcm)) {
    const bytes=Buffer.from(pcm,'base64')
    if (bytes.length>=2400 && bytes.length<=INPUT*2*14.5 && !(bytes.length%2)) return {pcm:bytes,context}
  }
  throw Error('Invalid cue.')
}

export function createDisco({codex=new Codex(),bank=buildBank()}={}) {
  const files=assets()
  let requests=0
  const server=createServer({requestTimeout:15000,keepAliveTimeout:5000},async (req,res)=>{
    const host=req.headers.host
    const port=server.address()?.port
    const answer=(code,data,type='application/json')=>{
      if (res.destroyed) return
      res.writeHead(code,{'Content-Type':type})
      res.end(Buffer.isBuffer(data)?data:json(data))
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Permissions-Policy','camera=(), microphone=(self), geolocation=()')
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self'; media-src blob:; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    if (!['127.0.0.1:'+port,'localhost:'+port].includes(host)) return answer(403,{})
    const path=req.url.split('?')[0]
    if (req.method==='GET') {
      if (path==='/bank/index') return answer(200,bank.index)
      if (path==='/bank/audio') return answer(200,bank.bytes,'application/octet-stream')
      if (path==='/health') return answer(200,{app:'voice-disco-codex',version:1})
      const file=files.get(path)
      if (!file) return answer(404,{})
      try {return answer(200,readFileSync(file),types[file.pathname.split('.').pop()]+'; charset=utf-8')}
      catch {return answer(404,{})}
    }
    if (req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-disco']!=='1') return answer(403,{})
    if (path==='/api/ready') {
      try {return answer(200,await codex.ready())}
      catch(e){return answer(503,{error:failure(e,'Codex could not start. Local playback is available.')})}
    }
    if (path!=='/api/cue') return answer(404,{})
    if (requests>=3) return answer(429,{error:'Finish a cue before adding another.'})
    let request
    try {request=cue(await readBody(req))} catch {return answer(400,{error:'Invalid cue.'})}
    if (res.destroyed || requests>=3) return answer(429,{error:'Try again in a moment.'})
    requests++
    const abort=new AbortController()
    req.socket.setNoDelay(true)
    res.on('close',()=>{if(!res.writableEnded)abort.abort()})
    res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Accel-Buffering':'no'})
    res.flushHeaders()
    const send=o=>{if (!res.destroyed) res.write(json(o)+'\n')}
    try {
      const result=await codex.hear({...request,signal:abort.signal,
        phase:state=>send({type:'phase',...state}),
        preview:(program,step)=>send({type:'preview',program,step})})
      send({type:'done',...result})
    } catch(e) {send({type:'error',error:failure(e,'Could not read the cue. Try again.')})}
    finally { requests--; res.end() }
  })
  server.on('close',()=>void codex.close())
  return server
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const port=Number(process.argv[2]??47392)
  if (!Number.isSafeInteger(port)||port<1024||port>65535) throw Error('Expected a port between 1024 and 65535.')
  const server=createDisco()
  server.on('error',e=>{
    console.error(e.code==='EADDRINUSE'?'That port is already in use. Run node server/index.mjs with another port.':e.message)
    process.exitCode=1
  })
  server.listen(port,'127.0.0.1',()=>console.log('Voice Disco   http://127.0.0.1:'+port+'/?live'))
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{
    server.close()
    server.closeAllConnections()
  })
}
