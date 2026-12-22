// A passive probe installed in the recorder's isolated browser. It never
// queues music, changes a score, replies to a request or supplies notes.
export async function listenToSession(origin) {
  const {Studio}=await import('/web/studio.js')
  const {Stage}=await import('/web/stage.js')
  const start=Studio.prototype.start,draw=Stage.prototype.draw
  const events=[],clocks=[]
  let recording,write=Promise.resolve(),last=-1,phaseSong=null,pending=false
  let micAt=0,leadTake=false,rollStarted=false
  const now=()=>Math.round(performance.timeOrigin+performance.now()-origin)
  const record=(type,body={})=>{
    const ctx=recording?.audio?.ctx
    const audioFrame=ctx?Math.round((body.contextTime??ctx.currentTime)*ctx.sampleRate):undefined
    const event={type,t:now(),audioFrame,...body}
    events.push(event)
    return event
  }
  const levels=new Set()
  window.sessionReport=()=>({events,clocks,micAt,busy:!!recording?.busy})
  window.flushSession=async()=>{
    await write
    return window.sessionReport()
  }
  Studio.prototype.start=async function(...args) {
    if (recording)return start.apply(this,args)
    recording=this
    const empty=this.fromMic && !this.runningDemo && !this.revision && !Object.keys(this.song.layers).length
    record('start',{empty})
    if (!empty)throw Error('The recorder needs an empty live session.')
    const emit=this.emit,message=this.message,connect=this.audio.connect
    const deck=this.audio
    deck.tapLead=true
    this.emit=e=>{
      if (e.type==='tick') {
        if (last!==e.revision) {
          last=e.revision
          phaseSong=this.song
          const {layers,bpm,chords}=this.song
          const parts=Object.keys(layers)
          const voice=layers.vocal?.tone
          const loopMs=voice==='coda'?Math.round(layers.vocal.pattern.size*15000/bpm):undefined
          record('commit',{revision:last,step:e.step,bpm,chords,parts,voice,loopMs,
            contextTime:e.time,leadBeforeTake:!!layers.lead&&!leadTake})
        }
        for (const [lane,peak] of Object.entries(e.meters)) {
          if(peak>.001 && !levels.has(lane)) {
            levels.add(lane)
            record('audible',{lane,peak})
          }
        }
      } else if(e.type==='activity') {
        const {source,program,action,lane,notes,ms,voice,executor}=e
        if(source==='mic'&&lane==='lead'&&notes?.length)leadTake=true
        record('action',{revision:this.revision,source,program,action,lane,notes,ms,voice,executor})
      } else if(e.type==='phase'||e.type==='preview') {
        const {model,serviceTier,step,program,revision}=e
        record(e.type,{step,model,serviceTier,program,revision})
      } else if(e.type==='fault')record('fault',{reason:e.reason})
      else if(e.type==='guide')record('guide',{at:e.at,midi:e.midi})
      else if(e.type==='partition') {
        const i=events.findIndex(x=>x.type==='phrase'&&x.start===e.original)
        if (i>=0) {
          events.splice(i+1,0,{...events[i],start:e.start,automatic:false})
          events[i].end=e.start
          events[i].armed='piano'
        }
      }
      return emit(e)
    }
    this.message=e=>{
      if (e.type==='onset') {
        pending=true
        record('onset',{at:e.at})
      }
      if(e.type==='phrase'){
        const {start,end,at,armed,automatic}=e
        pending=false
        record('phrase',{start,end,at,armed,automatic})
      }
      return message.call(this,e)
    }
    const result=await start.apply(this,args)
    const ctx=deck.ctx
    await ctx.audioWorklet.addModule('/web/session-tap.js')
    const tap=new AudioWorkletNode(ctx,'session-tap',{numberOfInputs:3,numberOfOutputs:1,outputChannelCount:[1]})
    tap.port.onmessage=({data})=>{
      clocks.push(now()-Math.round(ctx.currentTime*1000))
      const bytes=new Uint8Array(data.samples.buffer)
      let text=''
      for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384))
      const payload=btoa(text)
      write=write.then(()=>window.saveSound(data.first,payload))
    }
    deck.master.connect(tap,0,0)
    deck.node.connect(tap,1,2)
    tap.connect(ctx.destination)
    deck.connect=function(...values) {
      const result=connect.apply(this,values)
      deck.input.mic.connect(tap,0,1)
      micAt=now()
      record('mic',{sampleRate:ctx.sampleRate})
      return result
    }
    return result
  }
  Stage.prototype.draw=function(phase,time,live) {
    const result=draw.call(this,phase,time,live)
    if (phaseSong===this.song) {
      record('draw',{revision:last})
      phaseSong=null
    }
    if (pending && live?.level>.02) {
      record('react')
      pending=false
    }
    if (leadTake&&!rollStarted&&document.querySelector('#arrangement .trackLabels')?.textContent.includes('Lead')) {
      rollStarted=true
      record('leadVisible')
    }
    return result
  }
}

// Match activities to the phrases in the browser queue. Timings are
// derived from this run only. A phrase that arms a take has no new beat.
export function timings(events) {
  const speech=events.filter(e=>e.type==='phrase')
  const actions=events.filter(e=>e.type==='action')
  const onsets=events.filter(e=>e.type==='onset')
  const visual=events.filter(e=>e.type==='react').map(e=>{
    const onset=onsets.findLast(s=>s.t<=e.t)
    return onset?e.t-onset.t:null
  }).filter(v=>v!=null)
  const edits=speech.map((p,i)=>{
    const a=actions[i]
    const start=onsets.find(o=>o.at>=p.start&&o.at<=p.end)
    const end=p.t-Math.round((p.at-p.end+.07)*1000)
    const guide=events.find(e=>e.type==='guide'&&e.at>=p.start&&e.at<=p.end)
    const found=type=>events.find(e=>e.type===type&&e.revision===a?.revision&&e.t>=p.t)
    const hit=found('commit'),draw=found('draw')
    const preview=events.find(e=>e.type==='preview'&&e.t>=p.t&&e.t<=a?.t)
    return {index:i+1,source:a?.source,cue:a?.program||a?.lane,revision:a?.revision,
      startMs:start?.t,endEstimateMs:end,endpointMs:p.t,
      guideMs:start&&guide?guide.t-start.t:undefined,replyMs:a?.ms,
      preview:preview?.program,previewSource:preview?.step,voiceMs:a?.voice?.ms,scoreMs:a?.executor?.ms,
      finishedMs:a?.t,finalMs:a?a.t-end:undefined,
      entryMs:hit?.t,commitMs:hit?hit.t-end:undefined,drawMs:draw?draw.t-end:undefined}
  })
  return {edits,visualMs:stats(visual),
    spokenMs:stats(edits.filter(e=>e.source==='Codex'&&e.commitMs!=null).map(e=>e.commitMs)),
    finalMs:stats(edits.filter(e=>e.source==='Codex'&&e.commitMs!=null).map(e=>e.finalMs)),
    replyMs:stats(edits.filter(e=>e.replyMs!=null).map(e=>e.replyMs))}
}

function stats(values) {
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y)
  const n=a.length
  if(n)return {n,min:a[0],median:Math.round((a[n>>1]+a[(n-1)>>1])/2),max:a.at(-1)}
}

// Use audio sample positions throughout when measuring from the mic.
// A busy compositor can stall independently of the audio clock. Retain
// the original wall times as well for comparison with the screencast.
export function sampleClock(events,firstFrame,offsetMs,rate=48000) {
  return events.map(e=>e.audioFrame==null?e:
    {...e,t:offsetMs+Math.round(1000*(e.audioFrame-firstFrame)/rate)})
}

// Measure the actual level in the captured mic channel. This complements
// the listener's event clock, which begins after onset detection. Use
// separated phrases for this test. Background sound can move either edge.
export function inputTimings({events,edits},mic,rate=48000) {
  const pos=ms=>Math.round(rate*ms/1000)
  const time=n=>Math.round(1000*n/rate)
  const rows=[]
  for (const e of edits) {
    if(!Number.isFinite(e.startMs))continue
    const start=Math.max(0,pos(e.startMs-280)),end=Math.min(mic.length,pos(e.endpointMs+150))
    let peak=0
    for(let i=start;i<end;i++) peak=Math.max(peak,Math.abs(mic[i]))
    if(!peak)continue
    const level=.018*peak
    let a=start,b=end-1
    while(a<b && Math.abs(mic[a])<=level) a++
    while(b>a && Math.abs(mic[b])<=level) b--
    const react=events.find(r=>r.type==='react'&&r.t>=e.startMs&&r.t<=e.endpointMs)
    rows.push({index:e.index,source:e.source,cue:e.cue,firstMs:time(a),lastMs:time(b),
      drawMs:react?react.t-time(a):undefined,
      guideMs:e.guideMs!=null?e.startMs+e.guideMs-time(a):undefined,
      entryMs:e.entryMs!=null?e.entryMs-time(b):undefined,
      finalMs:e.finishedMs!=null?e.finishedMs-time(b):undefined})
  }
  const scored=rows.filter(r=>r.source==='Codex'&&r.entryMs!=null)
  return {thresholdFraction:.018,rows,drawMs:stats(rows.map(r=>r.drawMs)),
    spokenMs:stats(scored.map(r=>r.entryMs)),finalMs:stats(scored.map(r=>r.finalMs))}
}

export function captureIssues(events) {
  const missed=events.filter(e=>e.type==='fault').map(e=>e.reason)
  if(!events.find(e=>e.type==='start')?.empty)missed.push('Nonempty start')
  if(!events.some(e=>e.type==='mic'))missed.push('No browser input')
  if(events.some(e=>e.leadBeforeTake))missed.push('Lead appeared without a microphone take')
  if(events.some(e=>e.type==='action'&&!['mic','Codex'].includes(e.source)))missed.push('Unexpected control or demo edit')
  if(events.filter(e=>e.type==='action').length!==events.filter(e=>e.type==='phrase').length)missed.push('Unpaired phrase or action')
  if(!events.some(e=>e.type==='audible'))missed.push('No audible parts')
  return missed
}
