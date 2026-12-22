import { lanes, colors, labels, active, sounding, midiName, hz, atStep, stepSecs } from '../core/score.mjs'
import { clamp } from '../core/pcm.mjs'

export const $=id=>document.getElementById(id)
export const icon=(node,name)=>node.querySelector('use').setAttribute('href','#'+name)
export const press=(node,value)=>node.setAttribute('aria-pressed',String(!!value))

function element(tag,content,cls) {
  const node=document.createElement(tag)
  if (cls) node.className=cls
  if (content!==undefined) node.textContent=content
  return node
}
function swatch(lane) {
  const dot=element('i')
  dot.style.background=colors[lane]
  return dot
}

export function addSuggestion(label,lane,choose) {
  const button=element('button')
  const arrow=$('demo').querySelector('svg').cloneNode(true)
  icon(arrow,'arrow')
  button.append(swatch(lane),document.createTextNode(label),arrow)
  button.onclick=choose
  $('suggestions').append(button)
}

export class Mix {
  rows=new Map()
  bar=-1
  constructor(edit) {
    this.edit=edit
    $('speed').oninput=e=>$('tempoNumber').value=e.target.value+' BPM'
    $('speed').onchange=e=>edit('tempo '+e.target.value)
    $('timbre').onchange=e=>edit('tone vocal '+e.target.value)
  }
  row(lane) {
    const row=element('div',undefined,'mixrow')
    const label=element('label',labels[lane],'trackName')
    label.prepend(swatch(lane))
    const range=element('input')
    range.type='range'
    range.min=-24
    range.max=9
    range.id=label.htmlFor='volume-'+lane
    range.oninput=()=>{range.title=range.value+' dB'}
    range.onchange=()=>this.edit('gain '+lane+' '+range.value)
    const toggles=['Mute','Solo'].map(verb=>{
      const button=element('button',verb[0])
      button.title=verb+' '+labels[lane]
      button.setAttribute('aria-label',button.title)
      button.onclick=()=>{
        const on=button.getAttribute('aria-pressed')==='true'
        this.edit(verb==='Mute'?(on?'play ':'mute ')+lane:on?'restore':'solo '+lane)
      }
      return button
    })
    row.append(label,range,...toggles)
    return {row,range,mute:toggles[0],solo:toggles[1]}
  }
  set(song) {
    $('speed').value=song.bpm
    $('tempoNumber').value=song.bpm+' BPM'
    if (song.chords.join()!==this.chords) {
      this.chords=song.chords.join()
      $('chordStrip').replaceChildren(...song.chords.map(c=>element('span',c)))
      this.bar=-1
    }
    const ids=lanes.filter(key=>song.layers[key])
    const changed=ids.join()!==this.order
    this.order=ids.join()
    for (const id of ids) {
      const track=song.layers[id]
      if (!this.rows.has(id)) this.rows.set(id,this.row(id))
      const {row,range,mute,solo}=this.rows.get(id)
      range.value=track.gain
      range.title=track.gain+' dB'
      row.classList.toggle('muted',!active(song,id))
      press(mute,track.muted)
      press(solo,song.solo.includes(id))
    }
    if (changed) {
      if (ids.length) $('layers').replaceChildren(...ids.map(id=>this.rows.get(id).row))
      else $('layers').replaceChildren(element('p','Add a part by voice, type a cue, or play the demo.','empty'))
    }
    $('vocalFx').hidden=!song.layers.vocal
    if (song.layers.vocal) $('timbre').value=song.layers.vocal.tone
    $('export').disabled=!sounding(song).length
  }
  tick(step) {
    const chips=$('chordStrip').children
    const next=Math.floor(step/16)%chips.length
    if (next===this.bar) return
    this.bar=next
    for (let i=0;i<chips.length;i++) chips[i].classList.toggle('current',i===next)
  }
}

const stems=[
  ['VOX',['vocal']],['BAS',['bass']],['DRM',['kick','snare','hat','tambourine']],
  ['SYN',['chords','lead','arp','piano']]
]
// Serialize first, then highlight text nodes. A transcript can contain
// quotes, newlines or markup, and must round-trip as data.
function jsonLine(text) {
  const row=element('div',undefined,'json')
  let start=0
  for(const {0:token,index} of text.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false|null/g)) {
    if(index>start) row.append(text.slice(start,index))
    start=index+token.length
    const kind=token[0]!=='"'?'number':text[start]===':'?'key':
      /"note":\s*$/.test(text.slice(0,index))?'pitch':
      /"beat":\s*$/.test(text.slice(0,index))?'beat':
      /^"(?:voice|compose|mix|transcribe|vocal|session|demo|transport|score)\./.test(token)?'action':'value'
    row.append(element('span',token,kind))
  }
  row.append(text.slice(start))
  return row
}
const units=new Map([[1,'1/16'],[2,'1/8'],[3,'3/16'],[4,'1/4'],[6,'3/8'],[8,'1/2'],[12,'3/4'],[16,'1 bar']])
const measures=[...units.keys()]
const unitFor=fraction=>measures.reduce((a,b)=>Math.abs(fraction-a)<Math.abs(fraction-b)?a:b)
const beat=(seconds,bpm)=>units.get(unitFor(seconds/stepSecs(bpm)))
const noteRow=(n,seconds,bpm)=>({note:midiName(n.midi),ms:Math.round(seconds*1000),beat:beat(seconds,bpm),hz:+n.hz.toFixed(1)})
function blockFor(data,notes) {
  const block=element('article')
  const lines=Object.entries(data).filter(([,v])=>v!==undefined)
  for (const [i,[k,v]] of lines.entries()) {
    block.append(jsonLine((i===0?'{ ':'  ')+JSON.stringify(k)+': '+JSON.stringify(v)+
      (i<lines.length-1||notes?',':' }')))
  }
  if(notes) {
    block.append(jsonLine('  "notes": ['))
    for(const [i,n] of notes.entries()) block.append(jsonLine('    '+JSON.stringify(n)+(i<notes.length-1?',':'')))
    block.append(jsonLine('  ] }'))
  }
  return block
}
const modelName=route=>{
  if(!route)return ''
  const name=route.model.replace(/^gpt-/,'').replace(/-([a-z])/g,(_,s)=>' '+s.toUpperCase())
  return name+(route.serviceTier==='ultrafast'?' Ultrafast':' Fast')
}
export class Trace {
  lastNote=0
  until=0
  bpm=122
  constructor() {
    const log=$('log')
    // The pitch panel can appear after the first bass or input frame,
    // changing the log height. Keep the newest JSON visible unless the
    // player is reading an earlier instruction.
    let follow=true
    log.addEventListener('scroll',()=>{follow=log.scrollHeight-log.scrollTop-log.clientHeight<3})
    new ResizeObserver(()=>{if(follow)log.scrollTop=log.scrollHeight}).observe(log)
    this.meters=stems.map(([name,ids])=>{
      const el=element('div',undefined,'meter')
      const line=element('div')
      const bars=Array.from({length:23},()=>element('i'))
      line.append(...bars)
      const value=element('span','0%')
      el.append(element('b',name),line,value)
      $('meters').append(el)
      return {bars,value,ids,env:0}
    })
    this.clear()
  }
  clear() {
    this.epoch=performance.now()
    this.endPreview()
    $('cueProgram').textContent=''
    $('cueProgram').hidden=true
    $('log').replaceChildren(blockFor({event:'session.init',session:'D minor',bpm:122,transport:'Ready for a cue'}))
    this.until=0
    this.lastNote=0
    this.meters.forEach(m=>{
      m.env=0
      m.value.textContent='0%'
      m.bars.forEach(bar=>bar.classList.remove('lit'))
    })
    $('laneTitle').textContent='MIC'
    $('noteName').textContent='–'
    $('length').textContent='0.00s'
    $('noteMs').textContent='Waiting'
    $('noteSpan').style.width='0'
    $('hzLabel').textContent='Listening'
    $('midiLabel').textContent='MIDI –'
    $('velocityLabel').textContent='VEL –'
    $('noteSequence').textContent=''
  }
  endPreview() {
    this.preview?.remove()
    this.preview=this.liveNote=null
  }
  progress(studio,now) {
    // Show the client clock, never an invented completion percentage.
    const {turn,live,activeJobs,capturing,inputAt,oneShot,runningDemo}=studio
    const elapsed=from=>' '+Math.max(0,(now-from)/1000).toFixed(1)+'s'
    const role=turn?.phase?.step==='voice'?'VOICE':turn?.phase?'SCORE':'CODEX'
    const label=turn?role+elapsed(turn.start):activeJobs.size?'SCORING':
      capturing?'INPUT'+elapsed(inputAt):oneShot?'LOCAL':live?'LISTENING':runningDemo?'DEMO':'READY'
    const state=$('scoreState')
    if (state.textContent!==label) {
      state.textContent=label
      state.dataset.state=turn?'codex':(live||activeJobs.size)?'mic':'idle'
    }
    const preview=$('cueProgram')
    const program=turn?.preview||turn?.phase?.transcript||''
    if (preview.textContent!==program) {
      preview.textContent=program
      preview.hidden=!program
      $('log').scrollTop=$('log').scrollHeight
    }
  }
  add(e) {
    if(e.notes || e.source==='Codex') this.endPreview()
    const gate=n=>n.length*stepSecs(e.bpm||this.bpm)
    const data={
      t:+((e.time-this.epoch)/1000).toFixed(2),
      event:e.notes?e.action:e.source==='demo'?'demo.cue':e.source==='Codex'?'voice.prompt':e.action,
      transcript:e.transcript||undefined,
      intent:e.actions??(e.source==='demo'?[{action:e.action}]:undefined),
      program:e.program,track:e.lane,
      'voice.ms':e.voice?.ms,'score.ms':e.executor?.ms,'codex.turn':e.ms
    }
    const block=blockFor(data,e.notes?.map(n=>({...noteRow(n,gate(n),e.bpm||this.bpm),at:n.at})))
    if (e.notes) {
      $('laneTitle').textContent=labels[e.lane].toUpperCase()
      this.until=performance.now()+2900
      this.showNote({...e.notes.at(-1),duration:gate(e.notes.at(-1))})
      $('noteSequence').textContent=e.notes.map(n=>midiName(n.midi)).join('  ')
    }
    const log=$('log')
    log.append(block)
    while(log.children.length>55) log.firstElementChild.remove()
    log.scrollTop=log.scrollHeight
  }
  showNote(note,source='mic') {
    if (!note) return
    const name=midiName(note.midi)
    if ($('noteName').textContent!==name)
      $('noteName').replaceChildren(document.createTextNode(name.slice(0,-1)),element('sub',name.slice(-1)))
    $('pitchPanel').dataset.source=source
    const seconds=note.duration||0
    const fraction=seconds/stepSecs(this.bpm)
    const unit=unitFor(fraction)
    $('length').textContent=seconds.toFixed(2)+'s'
    $('noteMs').textContent=Math.round(seconds*1000)+' ms  ·  '+units.get(unit)
    $('noteSpan').style.width=Math.min(100,fraction/unit*100)+'%'
    $('hzLabel').textContent='FREQ '+(note.hz??hz(note.midi)).toFixed(1)+' Hz'
    $('midiLabel').textContent='MIDI #'+note.midi
    $('velocityLabel').textContent='VEL '+Math.round(clamp(note.velocity??0)*100)+'%'
  }
  pitch(e,armed,note,notes) {
    if (!note) return
    this.lastNote=performance.now()
    $('laneTitle').textContent=armed?labels[armed].toUpperCase():'MIC'
    this.showNote({...note,hz:armed?note.hz:e.hz,velocity:e.rms*6})
    $('noteSequence').textContent=notes.slice(-12).map(n=>midiName(n.midi)).join('  ')
    if(!armed) return
    if (note!==this.liveNote) {
      this.endPreview()
      this.liveNote=note
      this.preview=blockFor({event:'vocal.transcribe_notes',track:armed,open:true},notes.slice(-8).map(n=>noteRow(n,n.duration,this.bpm)))
      this.preview.classList.add('preview')
      $('log').append(this.preview)
      $('log').scrollTop=$('log').scrollHeight
    } else {
      const row=this.preview.lastElementChild.previousElementSibling
      row.querySelector('.number').textContent=Math.round(note.duration*1000)
      row.querySelector('.beat').textContent=JSON.stringify(beat(note.duration,this.bpm))
    }
  }
  levels(e,plan) {
    this.bpm=e.bpm
    const now=performance.now()
    if (now-this.lastNote>460 && now>this.until && plan && e.playing) {
      const bass=atStep(plan,e.step).find(n=>n.lane==='bass')
      if(bass) {
        $('laneTitle').textContent='BASS'
        $('noteSequence').textContent=''
        this.showNote({midi:bass.pitches[0],duration:bass.length*stepSecs(e.bpm),velocity:bass.velocity},'bass')
      }
    }
    for (const m of this.meters) {
      const level=Math.max(0,...m.ids.map(id=>e.meters[id]||0))
      m.env=Math.max(m.env*.6,clamp(Math.sqrt(level)*1.27))
      const n=Math.round(m.env*m.bars.length)
      m.bars.forEach((bar,i)=>bar.classList.toggle('lit',i<n))
      m.value.textContent=Math.round(m.env*100)+'%'
    }
  }
}
// The live view only reads the running transport. It has no preview
// song, expected notes, timing hints or access to the recorder's input.
export class Session {
  began=null
  constructor(aiSpeech) {
    document.body.classList.add('liveSession')
    document.querySelector('header').classList.remove('chrome')
    $('setInfo').hidden=false
    $('sessionVoice').hidden=!aiSpeech
  }
  clock(studio,time) {
    if (studio.live && this.began===null) this.began=time
    if (!studio.live) this.began=null
    const seconds=this.began==null?0:Math.floor((time-this.began)/1000)
    const two=n=>String(n).padStart(2,'0')
    const text=two(Math.floor(seconds/60))+':'+two(seconds%60)
    const timer=$('sessionClock')
    if (timer.textContent!==text) timer.textContent=text
    const flag=$('sessionFlag')
    const name=studio.live?(studio.oneShot?'LOCAL MIC':'CODEX'):'CODEX'
    if (flag.textContent!==name)flag.textContent=name
    if(this.routes!==studio.routes || this.running!==studio.live) {
      this.routes=studio.routes
      this.running=studio.live
      const models=$('sessionModels')
      models.hidden=!studio.live||!studio.routes
      if(!models.hidden)models.textContent=modelName(this.routes.voice)+' → '+modelName(this.routes.executor)
    }
    const isLive=!!studio.live
    if(flag.classList.contains('active')!==isLive)flag.classList.toggle('active',isLive)
  }
  update(song,plan,visible) {
    const rows=$('arrangementRows')
    rows.replaceChildren()
    this.cursor=null
    const parts=lanes.filter(k=>plan.events.some(e=>e.lane===k))
    $('arrangement').hidden=!visible||!parts.length
    if (!visible || !parts.length) return
    this.span=plan.span
    $('partCount').textContent=parts.length+(parts.length===1?' PART':' PARTS')
    const names=element('div',undefined,'trackLabels')
    const grid=element('div',undefined,'roll')
    const chords=element('div',undefined,'rollChords')
    names.append(element('span',''))
    for(let i=0;i<plan.span/16;i++)chords.append(element('span',song.chords[i%song.chords.length]))
    grid.append(chords)
    const tags={piano:'Piano',arp:'Arp',tambourine:'Tamb.',hat:'Hats',vocal:'Vocal'}
    for (const lane of parts) {
      const events=plan.events.filter(e=>e.lane===lane)
      const line=element('div',undefined,'rollLine')
      const name=element('span',tags[lane]||labels[lane])
      line.style.color=name.style.color=colors[lane]
      name.title=labels[lane]+' · '+song.layers[lane].tone
      names.append(name)
      const pitches=events.flatMap(e=>e.pitches)
      const min=Math.min(...pitches),max=Math.max(...pitches)
      const add=(at,len,pitch)=>{
        const block=element('i')
        block.style.left=100*at/this.span+'%'
        block.style.width='max(2px, calc('+100*len/this.span+'% - 1px))'
        block.style.bottom=(max===min?42:12+62*(pitch-min)/(max-min))+'%'
        line.append(block)
      }
      for (const e of events) for(const note of e.pitches) {
        add(e.at,Math.min(e.length,this.span-e.at),note)
        if(e.at+e.length>this.span)add(0,e.at+e.length-this.span,note)
      }
      grid.append(line)
    }
    this.cursor=element('div',undefined,'rollHead')
    grid.style.setProperty('--cell',100*16/this.span+'%')
    grid.append(this.cursor)
    rows.append(names,grid)
  }
  playhead(phase) {
    if(!this.cursor)return
    this.cursor.style.transform='translateX('+100*(phase%this.span)/this.span+'%)'
  }
}
