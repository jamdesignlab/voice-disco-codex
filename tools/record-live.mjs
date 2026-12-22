// Capture a real browser performance from a local recording. The only
// controls touched are Start listening (or H in local mode) and the
// audio input selector exposed by Chromium's file-backed test device.
import { spawn,spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { openSync,writeSync,readSync,closeSync,writeFileSync,readFileSync,
  mkdtempSync,rmSync,mkdirSync,existsSync,statSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createDisco } from '../server/index.mjs'
import { assertProjection } from './screen.mjs'
import { listenToSession,timings,sampleClock,inputTimings,captureIssues } from './session.mjs'
import { player } from './playback.mjs'

const require=createRequire(import.meta.url)
const args=process.argv.slice(2)
const flags=new Set(args)
const opt=(name,initial)=>flags.has(name)?args[args.indexOf(name)+1]:initial
const codex=flags.has('--codex')
if (!opt('--input')||codex===flags.has('--local-lead')) {
  throw Error('Use --input FILE and choose --codex for a voice session or --local-lead for a single offline take.')
}
const input=resolve(opt('--input'))
const out=resolve(opt('--out','out/session'))
const width=Number(opt('--width',1600))
const height=width*9/16,fps=25
if(!Number.isInteger(width)||width%32||width<1024||width>1920)throw Error('Use a width of 1024–1920 divisible by 32.')
const media=join(out,'performance.mp4')
if(!statSync(input).isFile())throw Error('Supply a local microphone recording.')
if(['performance.mp4','performance.json','index.html','music.wav','microphone.wav','lead.wav'].some(n=>existsSync(join(out,n))))
  throw Error('Choose a new --out folder for this take.')
let chromium
try { ({chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')) }
catch {throw Error('Set PLAYWRIGHT_PATH to an existing Playwright module.')}
const executablePath=process.env.CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined)
const inspect=spawnSync('ffprobe',['-v','error','-protocol_whitelist','file','-show_entries','format=duration','-of','csv=p=0',input],{encoding:'utf8'})
const length=Number(inspect.stdout)
if(inspect.status!==0||!(length>.5&&length<=360))throw Error('Use FFmpeg and a local input between 0.5 seconds and six minutes.')
const ai=flags.has('--ai-voice')
const timeCode=t=>(t/1000).toFixed(2)+' s'
const hash=b=>createHash('sha256').update(b).digest('hex')
const save=(file,info)=>writeFileSync(file,JSON.stringify(info,null,2)+'\n')
mkdirSync(out,{recursive:true})
const dir=mkdtempSync(join(out,'.session-'))
const mic=join(dir,'input.wav'),raw=join(dir,'channels.s16'),shots=join(dir,'screen.mjpg')
const ready=spawnSync('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file','-i',input,'-vn',
  '-ac','1','-ar','48000','-c:a','pcm_s16le',mic])
if(ready.status!==0)throw Error('Could not prepare the local microphone input.')
if(codex)console.log('File-backed microphone · spoken phrases use the signed-in Codex account.')
const frames=[]
const issues=[]
const server=createDisco()
let browser,devtools,file,sound,snapshot,origin,end,duration,first,expected=0,version,renderer,turns=0,leadFrame
const captureFrame=({sessionId,data,metadata})=>{
  devtools.send('Page.screencastFrameAck',{sessionId}).catch(()=>{})
  const at=metadata.timestamp*1000
  const prev=frames.at(-1)
  if(prev&&at-prev.at<13)return
  const bytes=Buffer.from(data,'base64')
  const size=writeSync(file,bytes)
  frames.push({at,offset:prev?prev.offset+prev.size:0,size})
}
function captureSound(begin,b64) {
  const chunk=Buffer.from(b64,'base64')
  // Attaching the test device can change the audio clock during
  // startup. Anchor to the first non-silent block. The encoder restores
  // all leading silence from that block's absolute sample position.
  if(first==null&&chunk.every(b=>b===0))return
  if(first==null){first=begin;expected=begin}
  if(begin!==expected)issues.push('Audio clock expected '+expected+', received '+begin+' after first frame '+first)
  if (leadFrame==null) {
    for(let i=6;i<chunk.length;i+=8) {
      if (chunk[i]||chunk[i+1]) {leadFrame=begin+((i-6)/8);break}
    }
  }
  expected=begin+chunk.length/8
  writeSync(sound,chunk)
}
async function capture() {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/?live'+(ai?'&voice=gpt':'')
  browser=await chromium.launch({headless:true,executablePath,args:['--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding',
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture='+mic+'%noloop']})
  version=browser.version()
  const page=await browser.newPage({viewport:{width,height}})
  page.on('pageerror',e=>issues.push(e.message))
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/cue')turns++})
  await page.goto(url)
  await assertProjection(page)
  renderer=await page.locator('#stage').getAttribute('data-renderer')
  await page.exposeFunction('saveSound',captureSound)
  devtools=await page.context().newCDPSession(page)
  file=openSync(shots,'wx')
  sound=openSync(raw,'wx')
  devtools.on('Page.screencastFrame',captureFrame)
  await devtools.send('Page.startScreencast',{format:'jpeg',quality:94,maxWidth:width,maxHeight:height,everyNthFrame:2})
  await wait(660)
  origin=Date.now()
  await page.evaluate(listenToSession,origin)
  await wait(1040)
  if(codex)await page.locator('#listen').click()
  else await page.keyboard.press('h')
  await page.mouse.move(width*.56,height*.61)
  await page.waitForFunction(()=>window.sessionReport().micAt||window.sessionReport().events.some(e=>e.type==='fault'),null,{timeout:18000})
  snapshot=await page.evaluate(()=>window.sessionReport())
  if(!snapshot.micAt)throw Error(snapshot.events.find(e=>e.type==='fault')?.reason||'The microphone did not attach.')
  let seen=0,finalEnd
  const finish=snapshot.micAt+Math.round(length*1000)
  for(;;) {
    await wait(320)
    snapshot=await page.evaluate(()=>window.sessionReport())
    for(const e of snapshot.events.slice(seen)) {
      if(e.type==='action')console.log(timeCode(e.t),e.source,e.program||e.lane,e.ms?e.ms+' ms':e.notes?.length+' notes')
      if(e.type==='fault')console.error(timeCode(e.t),e.reason)
      if(e.type==='commit'&&e.loopMs&&flags.has('--end-on-duet')&&!finalEnd)finalEnd=e.t+e.loopMs-85
    }
    seen=snapshot.events.length
    const now=Date.now()-origin
    if(finalEnd&&now>finalEnd+580){end=finalEnd;break}
    if(!finalEnd&&now>=finish+820&&(!snapshot.busy||now>=finish+20000)) {
      end=Math.min(now-430,Math.max(finish,snapshot.events.findLast(e=>e.type==='action')?.t+2700||0))
      break
    }
    // Stop consuming account turns if this attempt has already failed.
    if(snapshot.events.some(e=>e.type==='fault')) {
      end=now
      break
    }
  }
  duration=Math.floor(end*fps/1000)/fps
  await devtools.send('Page.stopScreencast')
  devtools.off('Page.screencastFrame',captureFrame)
  snapshot=await page.evaluate(()=>window.flushSession())
}
try {await capture()} finally {
  await browser?.close()
  if(file!=null)closeSync(file)
  if(sound!=null)closeSync(sound)
  server.close()
  server.closeAllConnections()
}
if(!frames.length||first==null||!snapshot.clocks.length)throw Error('Incomplete browser capture.')
const offsets=snapshot.clocks.slice().sort((a,b)=>a-b)
const audioOffsetMs=Math.round(offsets[offsets.length>>1]+1000*first/48000)
const clockSpread=offsets[Math.floor(offsets.length*.95)]-offsets[Math.floor(offsets.length*.05)]
const report={duration,width,height,fps,version,renderer,turns,aiSpeech:ai,mode:codex?'Codex':'local lead',
  deviceSHA256:hash(readFileSync(mic)),inputSeconds:length,microphoneMs:snapshot.micAt,audioOffsetMs,clockSpread,
  firstSample:first,clockStartMs:snapshot.clocks[0],clockEndMs:snapshot.clocks.at(-1),
  ...timings(snapshot.events),events:snapshot.events,
  issues:[...issues,...captureIssues(snapshot.events)]}
if(!codex&&turns)report.issues.push('Unexpected remote call during local capture')
if(codex&&!turns)report.issues.push('No Codex commands were received')
if(flags.has('--end-on-duet') &&
  snapshot.events.findLast(e=>e.type==='commit')?.voice!=='coda')report.issues.push('Missing requested duet ending')
const leadTake=snapshot.events.find(e=>e.type==='action'&&e.lane==='lead'&&e.source==='mic')
const leadCommit=snapshot.events.find(e=>e.type==='commit'&&e.parts.includes('lead'))
if (leadFrame!=null) {
  report.leadStartMs=audioOffsetMs+Math.round((leadFrame-first)/48)
  if (!leadTake||!leadCommit||leadFrame<Math.round(leadCommit.contextTime*48000))
    report.issues.push('Lead signal before microphone commit')
} else if (leadTake || !codex) report.issues.push('No lead signal from the microphone take')
const reportFile=join(out,'performance.json')
save(reportFile,report)
save(join(dir,'frames.json'),{frames,origin,duration,audioOffsetMs})
console.log('Captured',timeCode(duration*1000),'·',frames.length,'screen updates · audio offset',audioOffsetMs,'ms')
console.log('Speech to commit',report.spokenMs,'· input to draw',report.visualMs)
console.log('Issues',report.issues)
async function encode() {
  // The mic is only in the listening copy of the movie. The three WAVs
  // are direct, time-matched taps, without a monitor or a gain change.
  const delay=audioOffsetMs>=0?'adelay='+audioOffsetMs+':all=1':'atrim=start='+(-audioOffsetMs/1000)+',asetpts=PTS-STARTPTS'
  const filters=[
    '[1:a]'+delay+',apad,atrim=duration='+duration+',asplit=4[a][b][c][d]',
    '[a]pan=stereo|c0=c0|c1=c1[music]',
    '[b]pan=mono|c0=c2[voice]',
    '[d]pan=mono|c0=c3[lead]',
    '[c]pan=stereo|c0=1.5*c0+0.86*c2|c1=1.5*c1+0.86*c2,alimiter=limit=0.94:level=false:latency=true[mix]'
  ]
  const movie=spawn('ffmpeg',['-nostdin','-loglevel','error','-filter_threads','1','-framerate',String(fps),
    '-f','image2pipe','-vcodec','mjpeg','-threads','2','-i','pipe:0','-f','s16le','-ar','48000','-ac','4','-channel_layout','quad','-i',raw,
    '-filter_complex',filters.join(';'),'-map','0:v','-map','[mix]','-vf','scale=in_range=full:out_range=tv,format=yuv420p',
    '-c:v','libx264','-threads','4','-crf','16','-preset','fast','-c:a','aac','-b:a','256k','-movflags','+faststart',media,
    '-map','[music]','-c:a','pcm_s16le',join(out,'music.wav'),
    '-map','[voice]','-c:a','pcm_s16le',join(out,'microphone.wav'),
    '-map','[lead]','-c:a','pcm_s16le',join(out,'lead.wav')],{stdio:['pipe','ignore','inherit']})
  const done=once(movie,'close')
  let error
  movie.stdin.on('error',e=>{error=e})
  const source=openSync(shots,'r')
  let current=0,last=-1,unique=0,maxLag=0,bytes
  try {
    for(let n=0;n<Math.round(duration*fps);n++) {
      const at=origin+1000*n/fps
      while(current+1<frames.length&&frames[current+1].at<=at)current++
      const frame=frames[current]
      if(current!==last) {
        last=current
        bytes=Buffer.allocUnsafe(frame.size)
        if(readSync(source,bytes,0,frame.size,frame.offset)!==frame.size)throw Error('Incomplete captured frame.')
        unique++
      }
      maxLag=Math.max(maxLag,at-frame.at)
      if(error||movie.stdin.destroyed)throw Error('The movie encoder stopped.')
      if(!movie.stdin.write(bytes))await once(movie.stdin,'drain')
      if(n&&n%(fps*30)===0)console.log('Encoded '+n/fps+' s')
    }
  }finally{closeSync(source);movie.stdin.end()}
  const [code]=await done
  if(code!==0||error)throw Error('Could not encode the session.')
  const micBytes=readFileSync(join(out,'microphone.wav'))
  let dataAt=12
  while(dataAt+8<=micBytes.length && micBytes.toString('ascii',dataAt,dataAt+4)!=='data') {
    const size=micBytes.readUInt32LE(dataAt+4)
    dataAt+=8+size+(size%2)
  }
  if(dataAt+8>micBytes.length)throw Error('Missing microphone PCM data.')
  const part=new DataView(micBytes.buffer,micBytes.byteOffset+dataAt+8,micBytes.readUInt32LE(dataAt+4))
  const pcm=new Int16Array(part.byteLength/2)
  for(let i=0;i<pcm.length;i++)pcm[i]=part.getInt16(i*2,true)
  const events=sampleClock(snapshot.events,first,audioOffsetMs)
  report.inputTimings=inputTimings({events,edits:timings(events).edits},pcm)
  report.inputTimings.clock='Web Audio at 48000 Hz'
  if(clockSpread>30)report.syncWarning='Audio and display clocks varied by '+clockSpread+' ms between the 5th and 95th percentiles.'
  if(report.inputTimings.drawMs?.min<0)report.issues.push('Check detected input times against the recording.')
  console.log('Mic signal to draw',report.inputTimings.drawMs,'· speech end to first edit',report.inputTimings.spokenMs,
    '· to final reply',report.inputTimings.finalMs)
  report.recording={frames:Math.round(duration*fps),unique,maxLagMs:Math.round(maxLag),
    movieSHA256:hash(readFileSync(media)),musicSHA256:hash(readFileSync(join(out,'music.wav'))),
    microphoneSHA256:hash(micBytes),leadSHA256:hash(readFileSync(join(out,'lead.wav')))}
  if(unique<report.recording.frames*.90 || maxLag>450)
    report.videoWarning='Slow screen capture. '+unique+' distinct frames out of '+report.recording.frames+
      ', longest frame delay '+Math.round(maxLag)+' ms. Try a smaller --width or a quieter machine.'
  for(const warning of [report.videoWarning,report.syncWarning]) if(warning)console.warn(warning)
  save(reportFile,report)
  writeFileSync(join(out,'index.html'),player(report))
  console.log('Wrote',media)
}
await encode()
if(!flags.has('--keep-raw'))rmSync(dir,{recursive:true,force:true})
if(report.issues.length)process.exitCode=1
