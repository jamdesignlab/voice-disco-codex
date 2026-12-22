import { Studio } from './studio.js'
import { Stage } from './stage.js'
import { $, icon, press, Mix, Trace, Session, addSuggestion } from './views.js'
import { previewSong, exampleLines } from '../core/program.mjs'
import { labels, stepSecs } from '../core/score.mjs'
import { NoteStream } from '../core/stream.mjs'
import { clamp } from '../core/pcm.mjs'

const params=new URLSearchParams(location.search)
const session=params.has('live')?new Session(params.get('voice')==='gpt'):null
const stage=new Stage($('stage'))
const studio=new Studio(update,{fromMic:!!session})
const mix=new Mix(code=>run(()=>studio.edit(code)))
const trace=new Trace()
const stream=new NoteStream()
const waves=[...document.querySelectorAll('.waves i')]
const intro=session?null:previewSong()
stage.set(intro??studio.song)

let lastInteraction=performance.now(), visibleRevision=-1, traceOpen=false
let notice='', kind='', until=0, level=0, lastPitch=0, exporting=false
let hasParts=false, lastBeatTime=0, hideAfter=2700
let confirmUntil=0
function show(text='',style='',ms=2400) {
  notice=text
  kind=style
  until=performance.now()+ms
  status()
}
function status() {
  let msg='',type=''
  const now=performance.now()
  if (traceOpen) trace.progress(studio,now)
  session?.clock(studio,now)
  const waiting=!!studio.turn && !studio.turn.preview
  if ($('indicator').classList.contains('waiting')!==waiting) $('indicator').classList.toggle('waiting',waiting)
  if(now<until && kind==='error') {msg=notice;type=kind}
  else if (studio.requesting) msg='Connecting microphone…'
  else if (studio.armed) {
    type='take'
    const lane=labels[studio.armed].toLowerCase()
    msg=studio.capturing?'Recording '+lane+' · Pause to finish':
      studio.armed==='vocal'?'Sing a phrase now':'Hum the '+lane+' now'
  } else if (studio.busy && now>=until) msg=studio.activeJobs.size||studio.oneShot?'Scoring your take…':
    studio.turn?.phase?.step==='voice'?'Codex is listening back…':
    studio.turn?.preview?'Playing preview · Codex is scoring…':'Codex is writing the score…'
  else if (now<until) {msg=notice;type=kind}
  else if (studio.live && !hasParts && !studio.capturing) msg=session?'Listening for the first cue':'Try “We want some disco chords”'
  else if (hasParts && !studio.song.playing) msg='Paused'
  if (!session && studio.live && document.body.classList.contains('immersive') && hasParts &&
      type!=='error' && studio.song.playing && (!studio.armed || studio.capturing && now-studio.armedAt>1200)) {
    msg=''
  }
  const node=$('message')
  if (node.textContent!==msg) node.textContent=msg
  if (node.dataset.kind!==type) node.dataset.kind=type
  if (node.hidden===!!msg) node.hidden=!msg
}
async function run(fn) {
  try {await fn()}
  catch(e) {show(e.message||'The studio could not start. Reload and try again.','error',7000)}
}
function refresh() {
  const {song,live,requesting,runningDemo,history,armed}=studio
  hasParts=!!Object.keys(song.layers).length
  $('keyLabel').textContent=song.key
  $('bpmLabel').textContent=song.bpm+' BPM'
  $('listen').querySelector('span').textContent=requesting?'Cancel':live?'Stop listening':'Start listening'
  press($('listen'),live)
  icon($('listen'),live||requesting?'stop':'mic')
  $('demo').hidden=!!session||(hasParts&&!runningDemo)||live||requesting
  $('demo').querySelector('span').textContent=runningDemo?'End demo':'Play demo'
  icon($('demo'),runningDemo?'stop':'play')
  $('undoButton').hidden=runningDemo||(!armed&&!history.length)
  $('transport').hidden=!hasParts||runningDemo
  icon($('transport'),song.playing?'pause':'play')
  const label=song.playing?'Pause':'Resume'
  $('transport').title=label+' (P)'
  $('transport').setAttribute('aria-label',label)
  $('hum').querySelector('span').textContent=armed==='lead'?'Cancel lead':'Hum a lead'
  $('sing').querySelector('span').textContent=armed==='vocal'?'Cancel vocal':'Sing vocals'
  $('hint').textContent=live?studio.oneShot?'Local recording · Pause to finish':'Listening with Codex · Wear headphones':
    hasParts?'Use M for the mixer and C for the live score':'Voice cues go to Codex · Headphones recommended'
  mix.set(song)
  $('reset').disabled=!hasParts&&!history.length
  if(exporting) $('export').disabled=true
  status()
}

function update(e) {
  if(e.type==='tick') {
    if(visibleRevision!==e.revision && studio.revision===e.revision) {
      stage.set(studio.song)
      visibleRevision=e.revision
      session?.update(studio.song,stage.plan,traceOpen)
    }
    mix.tick(e.step)
    if (traceOpen) trace.levels(e,stage.plan)
  } else if (e.type==='activity') {
    trace.add(e)
    if(e.program==='ignore') {
      if (!studio.live) show('No change. Try “Add a bass line.”')
      return
    }
    const msg=e.notes?labels[e.lane]+' · '+e.transcript:e.transcript||e.program
    if (msg) show(msg,e.notes?'take':'',e.source==='demo'?1850:2300)
  } else if (e.type==='level') {
    level=Math.max(level*.62,clamp(e.rms*9))
    if(e.open && e.confidence>.73 && e.rms>.0028) lastPitch=e.hz
    else if(level<.08) lastPitch=0
    // In a narrated session only guide an unarmed pitch when it holds
    // around a single note. Explicitly armed takes can sound immediately.
    const melodic=session?e.longHold:e.held
    const lane=studio.armed || (e.sustained && performance.now()<studio.pianoUntil?'piano':melodic?'lead':null)
    const note=stream.step(e,lane,studio.song)
    const guide=$('monitor').checked && lane && lane!=='vocal'
    studio.audio.monitor(e.open,level,guide?note?.guide:0,e.at)
    if(traceOpen) trace.pitch(e,lane,note,stream.notes)
    for (let i=0;i<waves.length;i++) {
      const gain=.55+.45*Math.sin(e.at*17+i%5*3.8)
      waves[i].style.height=(3+15*gain*level)+'px'
    }
  } else if(e.type==='state') {
    if (!studio.live) {lastPitch=level=0;stream.reset();trace.endPreview()}
    refresh()
  } else if(e.type==='clear') {
    show()
    trace.clear()
    close('mixer')
    wake()
  } else if(e.type==='fault') {
    trace.endPreview()
    wake()
    show(e.reason,'error',7500)
  }
}
function wake() {
  lastInteraction=performance.now()
  if (document.body.classList.contains('immersive')) {
    document.body.classList.remove('immersive')
    $('indicator').hidden=true
    $('wake').hidden=true
  }
}
function minimal(now) {
  const was=document.body.classList.contains('immersive')
  const canHide=(studio.live || hasParts && studio.song.playing) && !studio.requesting &&
    $('prompt').hidden && $('mixer').hidden && !$('guide').open &&
    !document.activeElement.matches('input,select,textarea,:focus-visible') && !(kind==='error'&&now<until)
  const hide=canHide && now-lastInteraction>hideAfter
  if (hide!==was) document.body.classList.toggle('immersive',hide)
  const indicator=hide && studio.live
  if ($('indicator').hidden===indicator) $('indicator').hidden=!indicator
  if ($('wake').hidden===hide) $('wake').hidden=!hide
  const pitch=traceOpen && (studio.live || now<trace.until || hasParts&&studio.song.playing&&!!studio.song.layers.bass)
  if ($('pitchPanel').hidden===pitch) $('pitchPanel').hidden=!pitch
  if (now>=confirmUntil && $('reset').textContent!=='Start over') $('reset').textContent='Start over'
}
let prior=0
const startedAt=performance.now()
function animate(now) {
  if (now-prior>60) {
    minimal(now)
    status()
    prior=now
  }
  const time=(now-startedAt)*.001
  const audition=intro && !hasParts && !studio.live && !studio.requesting && !studio.busy && !studio.revision
  if (audition) {
    if (stage.song!==intro) stage.set(intro)
    stage.draw(2+time/stepSecs(intro.bpm),1.4+time)
  } else {
    if (visibleRevision<0 && stage.song===intro) stage.set(studio.song)
    if (studio.song.playing) lastBeatTime=time
    const phase=studio.audio.step()
    stage.draw(phase,lastBeatTime,{hz:lastPitch,level,stream})
    session?.playhead(phase)
  }
  requestAnimationFrame(animate)
}
function close(id) {
  if (id==='guide') $('guide').close()
  else if (id==='trace') setTrace(false)
  else {
    $(id).hidden=true
    if (id==='mixer') {
      $('mixButton').classList.remove('current')
      confirmUntil=0
    }
  }
  wake()
}
function setTrace(value) {
  traceOpen=value
  $('trace').hidden=$('meterPanel').hidden=!value
  press($('codeButton'),value)
  session?.update(studio.song,stage.plan,value)
  if (value) {
    close('mixer')
    trace.progress(studio,performance.now())
    $('log').scrollTop=$('log').scrollHeight
  }
}
function toggleMix() {
  if (!$('mixer').hidden) return close('mixer')
  close('prompt')
  $('mixer').hidden=false
  $('mixButton').classList.add('current')
}
function toggleType() {
  if (!$('prompt').hidden) return close('prompt')
  close('mixer')
  $('prompt').hidden=false
  $('direction').focus()
}
function capture(lane=null) {
  close('mixer')
  show()
  if (studio.requesting) return studio.stopMic()
  run(()=>studio.startMic(lane))
}
function pause() {
  if (hasParts) run(()=>studio.edit(studio.song.playing?'pause':'resume',studio.song.playing?'Paused':'Playing'))
}
function undo() {
  if (studio.armed && studio.oneShot) return studio.stopMic()
  if (studio.history.length || studio.armed) studio.undo()
}
function full() {
  return run(async()=>{
    if(document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  })
}
function help() {
  close('mixer')
  close('prompt')
  $('guide').showModal()
}
$('listen').onclick=()=>capture()
$('demo').onclick=()=>run(()=>studio.showcase())
$('indicator').onclick=()=>{studio.stopMic();wake()}
$('typeButton').onclick=toggleType
$('transport').onclick=pause
$('undoButton').onclick=undo
$('mixButton').onclick=$('tempoButton').onclick=toggleMix
$('codeButton').onclick=()=>setTrace(!traceOpen)
$('helpButton').onclick=help
$('screenButton').onclick=full
$('screenButton').hidden=!document.fullscreenEnabled
$('wake').onclick=wake
$('hum').onclick=()=>capture('lead')
$('sing').onclick=()=>capture('vocal')
$('monitor').onchange=()=>{if(!$('monitor').checked)studio.audio.monitor()}
$('reset').onclick=()=>{
  if (studio.takes.size && performance.now()>confirmUntil) {
    $('reset').textContent='Delete takes?'
    confirmUntil=performance.now()+3500
    return
  }
  studio.clear()
}
$('export').onclick=()=>run(async()=>{
  if (exporting) return
  exporting=true
  const btn=$('export')
  const label=btn.querySelector('span')
  btn.disabled=true
  label.textContent='Saving…'
  try {
    const name='voice-disco-'+studio.song.bpm+'bpm.wav'
    const data=await studio.export()
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([data],{type:'audio/wav'}))
    link.download=name
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    show('Saved '+name)
  } finally {
    exporting=false
    label.textContent='Save WAV'
    refresh()
  }
})
$('codeForm').onsubmit=e=>{
  e.preventDefault()
  const code=$('codeInput').value.trim()
  if (code) run(async()=>{
    await studio.edit(code)
    $('codeInput').value=''
  })
}
$('prompt').onsubmit=e=>{
  e.preventDefault()
  const text=$('direction').value.trim()
  if (!text) return
  run(async()=>{
    show()
    await studio.type(text)
    $('direction').value=''
    close('prompt')
  })
}
for (const [n,lane] of [[0,'chords'],[3,'bass'],[5,'piano'],[6,'arp'],[8,'lead'],[9,'kick']]) {
  const [label,line]=exampleLines[n]
  addSuggestion(label,lane,()=>{
    close('guide')
    run(()=>studio.edit(line,label))
  })
}
for (const node of document.querySelectorAll('[data-close]')) node.onclick=()=>close(node.dataset.close)
$('guide').addEventListener('click',e=>{
  if(e.target!==$('guide')) return
  const r=e.target.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) close('guide')
})
$('stage').addEventListener('click',()=>{close('mixer');close('prompt')})
document.addEventListener('fullscreenchange',()=>{
  icon($('screenButton'),document.fullscreenElement?'shrink':'screen')
  if (document.fullscreenElement) lastInteraction=performance.now()-hideAfter
  else wake()
})
for (const evt of ['pointermove','pointerdown','focusin','wheel']) {
  document.addEventListener(evt,e=>{
    if(e.target.closest?.('#indicator') && evt!=='pointermove') return
    wake()
  },{passive:true})
}
document.addEventListener('keydown',e=>{
  const minimal=document.body.classList.contains('immersive')
  wake()
  if (e.metaKey||e.ctrlKey||e.altKey||e.repeat||e.isComposing||$('guide').open) return
  if(e.key==='Escape') {
    if (!$('prompt').hidden) close('prompt')
    else if (!$('mixer').hidden) close('mixer')
    else if (traceOpen) close('trace')
    else if (!minimal && studio.armed) studio.oneShot?studio.stopMic():studio.arm(null)
    return
  }
  if (e.target.matches('input,select,textarea,[contenteditable]')) return
  if (e.key===' ' && e.target.matches('button:focus-visible') && e.target!==$('listen')) return
  const handlers={' ':()=>capture(),'/':toggleType,p:pause,u:undo,c:()=>setTrace(!traceOpen),f:full,
    h:()=>capture('lead'),v:()=>capture('vocal'),m:toggleMix,'?':help}
  const key=e.key.toLowerCase()
  if (Object.hasOwn(handlers,key)) {
    e.preventDefault()
    handlers[key]()
  }
})
window.addEventListener('pagehide',()=>{
  studio.stopMic()
  void studio.audio.ctx?.suspend()
})
window.addEventListener('pageshow',e=>{if(e.persisted) void studio.audio.ctx?.resume()})
if (session) setTrace(true)
refresh()
requestAnimationFrame(animate)
