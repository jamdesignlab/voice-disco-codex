import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createDisco } from './index.mjs'

const host='127.0.0.1'
const port=47392
const url='http://'+host+':'+port+'/'
const open=base=>{
  const address=base+'?live'
  console.log('Voice Disco   '+address)
  const child=spawn('/usr/bin/open',[address],{stdio:'ignore'})
  child.on('error',()=>console.log('Open the link above in your browser.'))
  child.unref()
}

let running=false
try {
  const reply=await fetch(url+'health',{redirect:'error',signal:AbortSignal.timeout(650)})
  running=reply.ok && (await reply.json()).app==='voice-disco-codex'
} catch {}
if (running) {
  open(url)
} else {
  const server=createDisco()
  try {
    server.listen(port,host)
    await once(server,'listening')
  } catch(e) {
    if(e.code!=='EADDRINUSE') throw e
    server.listen(0,host)
    await once(server,'listening')
  }
  open('http://'+host+':'+server.address().port+'/')
  console.log('Keep this window open to play. Press Control-C to stop.')
  for(const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>{
    server.close()
    server.closeAllConnections()
  })
}
