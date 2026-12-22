import test from 'node:test'
import assert from 'node:assert/strict'
import { INPUT, OUTPUT } from '../core/pcm.mjs'
import { stepSecs, hz, newSong, compile, takeLayer } from '../core/score.mjs'
import { rhythmLength } from '../core/listener.mjs'
import { transcribe } from '../core/ear.mjs'
import { Monitor } from '../core/monitor.mjs'
import { produceVocal } from '../core/vocal.mjs'
import { interpret } from '../core/program.mjs'
import { Studio } from '../web/studio.js'

function phrase(hits,song=newSong(),duration=3) {
  const step=stepSecs(song.bpm)
  const x=new Float32Array(Math.round(duration*INPUT))
  for(const at of hits){
    const start=Math.round((at*step+.097)*INPUT)
    const stop=Math.min(at>9?1.92:2.9,(hits.find(i=>i>at)??16)-at)*step
    for(let i=0;i<stop*INPUT && start+i<x.length;i++){
      const t=i/INPUT
      const pitch=Math.sin(t*hz(50)*2*Math.PI)
      const attack=.038*Math.sin(t*3751*2*Math.PI)*Math.exp(-t*74)
      x[start+i]=.17*(pitch+attack)*Math.min(1,t*454,(stop-t)*74)
    }
  }
  return x
}

test('the pitch guide sounds at the requested pitch even before transport starts and releases if data stops',()=>{
  const guide=new Monitor()
  const play=(seconds,value=0)=>{
    const a=new Float32Array(Math.round(seconds*OUTPUT)).fill(value)
    const b=a.slice()
    const event=guide.process(a,b)
    assert.deepEqual(a,b)
    return {event,pcm:a}
  }
  assert.equal(play(.05).pcm.every(v=>v===0),true)
  guide.update({open:true,midi:81,level:.2,at:.2})
  const {event,pcm}=play(.08)
  assert.deepEqual(event,{type:'guide',midi:81,at:.2})
  const cycles=pcm.filter((v,i)=>i && v>0 && pcm[i-1]<=0).length
  assert.ok(Math.abs(cycles/.08-880)<13)
  assert.ok(Math.max(...pcm)<.03)
  guide.update({open:true,midi:0,level:0})
  assert.ok(play(.021).pcm.some(v=>v>.001))
  play(.53)
  assert.ok(play(.07).pcm.every(v=>v===0))
  guide.update({open:true,midi:NaN,level:.5})
  assert.ok(play(.045,.5).pcm.at(-1)<.38)
  guide.update({})
  play(.98)
  assert.equal(play(.008,.5).pcm.at(-1),.5)
})

test('late piano cues recover one buffered rhythm with its touch, without treating ordinary speech as a bar',()=>{
  const rhythm=[0,3,6,9,12,14]
  const x=phrase(rhythm)
  for(const song of [newSong(),{...newSong(),bpm:106}]) {
    const samples=phrase(rhythm,song,4)
    const count=rhythmLength(samples,song)
    assert.ok(count>INPUT*16*stepSecs(song.bpm) && count<samples.length)
    const take=transcribe(samples.subarray(0,count),song,'piano')
    assert.deepEqual(take.notes.map(n=>n.at),rhythm)
    const plan=compile(takeLayer(song,'piano',take,0))
    assert.equal(plan.events[0].length,take.notes[0].length)
    assert.ok(plan.events[0].pitches.includes(62))
  }
  assert.equal(rhythmLength(x.subarray(0,18000),newSong()),0)
  assert.equal(rhythmLength(new Float32Array(x.length),newSong()),0)
  assert.equal(rhythmLength(phrase([0,3]),newSong()),0)
})

test('when the whole rhythm precedes a reply, only the trailing words go on to the next turn',async t=>{
  const x=phrase([0,3,6,9,12,14])
  const song=interpret(newSong(),'play piano').song
  const prefix=rhythmLength(x,song)
  const seen=[],processed=[],events=[]
  const studio=Object.assign(Object.create(Studio.prototype),{
    live:true,generation:1,history:[],activeJobs:new Map(),nextTake:0,revision:0,
    emit:e=>events.push(e),song,pianoUntil:performance.now()+7000,
    pending:[{samples:x,automatic:false,start:1,prefix}],
    audio:{next:()=>3,play:()=>{}},
    worker:{postMessage:e=>{
      if(e.type==='process') {
        processed.push([e.lane,e.samples.length])
        const take=transcribe(e.samples,song,e.lane)
        queueMicrotask(()=>studio.message({type:'take',id:e.id,take}))
      }
    }}
  })
  t.mock.method(globalThis,'fetch',async (path,init)=>{
    seen.push([path,Buffer.from(JSON.parse(init.body).pcm,'base64').length/2])
    return new Response(JSON.stringify({type:'done',program:'ignore',transcript:''})+'\n')
  })
  await studio.drain()
  assert.deepEqual(processed,[['piano',prefix]])
  assert.deepEqual(seen,[['/api/cue',x.length-prefix]])
  assert.deepEqual(studio.song.layers.piano.rhythm,[0,3,6,9,12,14])
  assert.deepEqual(events.filter(e=>e.type==='fault'),[])
  assert.equal(events.find(e=>e.type==='partition').start,1+prefix/INPUT)
  assert.equal(studio.busy,false)
})

test('the optional duet fits its own loop, follows the key, and leaves the original cut intact',()=>{
  const a=phrase([0,3,6,9,12,14])
  for (const [key,expected] of [['D minor',[57,55,53,52]],['E major',[59,57,56,54]]]) {
    const song=interpret(newSong(),'key '+key).song
    const take=produceVocal(a,song,11)
    assert.deepEqual(take.ending.map(n=>n.midi),expected)
    assert.ok(take.ending.every(n=>n.at>=0&&n.at<take.size))
    assert.ok(take.sounds.coda.every(n=>Number.isFinite(n)&&Math.abs(n)<1))
    assert.ok(take.sounds.coda.length<=take.size*stepSecs(take.bpm)*INPUT)
    const original=takeLayer(song,'vocal',take,0)
    const duet=interpret(original,'tone vocal coda').song
    assert.equal(original.layers.vocal.tone,'natural')
    assert.deepEqual(compile(duet).events.filter(e=>e.at<take.size).slice(-4).map(e=>e.pitches[0]),expected)
  }
})
test('a cancelled local capture cannot become a Codex audio cue',async t=>{
  const hit=t.mock.method(globalThis,'fetch',async ()=>{throw Error('Unexpected network call')})
  const events=[]
  const studio=Object.assign(Object.create(Studio.prototype),{
    oneShot:true,live:true,generation:0,micGeneration:0,armed:'lead',pending:[],
    emit:e=>events.push(e),worker:{postMessage(){}},audio:{disconnect(){}}
  })
  studio.apply('cancel')
  assert.equal(studio.live,false)
  assert.equal(studio.armed,null)
  studio.oneShot=studio.live=true
  studio.pending.push({samples:new Float32Array(14400),automatic:false,armed:null})
  await studio.drain()
  assert.equal(studio.live,false)
  assert.equal(hit.mock.callCount(),0)
  assert.ok(events.every(e=>e.type!=='fault'))
})
test('equal-spaced vocal percussion preserves short versus sustained syllables',()=>{
  const phraseSong=newSong(),step=stepSecs(phraseSong.bpm)
  const x=phrase([0,4,8,12],phraseSong,2.12)
  for(const hit of [0,8]) {
    const start=Math.round((.097+(hit+.88)*step)*INPUT)
    const end=Math.round((.097+(hit+3.5)*step)*INPUT)
    for(let j=start;j<end;j++)x[j]*=Math.exp(-(j-start)/(INPUT*.009))
  }
  const take=transcribe(x,phraseSong,'piano')
  assert.deepEqual(take.notes.map(n=>n.at),[0,4,8,12])
  assert.ok(take.notes[1].duration>1.5*take.notes[0].duration)
  assert.ok(take.notes[3].duration>1.3*take.notes[2].duration)
})
test('fragmented Codex previews affect the score once and disappear after the final transcript',async t=>{
  let stream
  const seen=[]
  const studio=Object.assign(Object.create(Studio.prototype),{
    pending:[{text:'Disco.'}],activeJobs:new Map(),history:[],generation:0,
    song:newSong(),revision:0,worker:{postMessage(){}},audio:{play(){}},
    emit:e=>seen.push(e)
  })
  const writer=new TextEncoder()
  const start=Promise.withResolvers()
  t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream({
    start(controller) {stream=controller;start.resolve()}
  })))
  const reply=studio.drain()
  await start.promise
  assert.ok(Number.isFinite(studio.turn.start))
  stream.enqueue(writer.encode('{"type":"preview","program":"play '))
  await new Promise(r=>setImmediate(r))
  assert.equal(studio.revision,0)
  stream.enqueue(writer.encode('chords"}\n'))
  await new Promise(r=>setImmediate(r))
  assert.equal(studio.turn.preview,'play chords')
  assert.equal(studio.revision,1)
  assert.equal(seen.some(e=>e.type==='activity'),false)
  const last=writer.encode('{"type":"done","program":"play chords","transcript":"Let’s disco."}\n')
  for(const byte of last)stream.enqueue(Uint8Array.of(byte))
  stream.close()
  await reply
  assert.equal(studio.revision,1)
  assert.equal(studio.history.length,1)
  assert.equal(studio.turn,null)
  assert.deepEqual(seen.filter(e=>e.type==='activity').map(e=>e.transcript),['Let’s disco.'])
})

test('a stopped turn cannot overwrite the following score with a stale reply',async t=>{
  const studio=Object.assign(Object.create(Studio.prototype),{
    pending:[{text:'Disco.'}],activeJobs:new Map(),history:[],generation:0,
    song:newSong(),revision:0,worker:{postMessage(){}},audio:{play(){}},emit(){}
  })
  const send=Promise.withResolvers()
  t.mock.method(globalThis,'fetch',()=>send.promise)
  const reply=studio.drain()
  assert.ok(studio.turn)
  studio.invalidate()
  studio.apply('play piano','','control')
  const done=JSON.stringify({type:'done',program:'play chords',transcript:'Disco.'})
  send.resolve(new Response('{"type":"preview","program":"play chords"}\n'+done+'\n'))
  await reply
  assert.equal(studio.turn,null)
  assert.equal(studio.busy,false)
  assert.deepEqual(Object.keys(studio.song.layers),['piano'])
  assert.equal(studio.revision,1)
})
test('a microphone-only session cannot start the preset arrangement and resets to a blank single chord',async t=>{
  class SilentWorker { postMessage(){} }
  const before=globalThis.Worker
  globalThis.Worker=SilentWorker
  t.after(()=>{if(before)globalThis.Worker=before;else delete globalThis.Worker})
  const live=new Studio(()=>{},{fromMic:true})
  assert.deepEqual(Object.keys(live.song.layers),[])
  assert.deepEqual(live.song.chords,['Dm7'])
  await assert.rejects(live.showcase(),/from the microphone/)
  assert.equal(live.runningDemo,false)
  assert.equal(live.revision,0)
  live.audio.play=()=>{}
  live.apply('play chords; progression Dm7 Dm7 Fmaj7 G')
  assert.equal(live.song.chords.length,4)
  live.clear()
  assert.deepEqual(live.song.chords,['Dm7'])
  assert.equal(compile(live.song).events.length,0)
})

test('the session recorder flags a preset lead, demo commands and missing edits',async()=>{
  const {captureIssues,timings}=await import('../tools/session.mjs')
  const events=[
    {type:'start',t:140,empty:true},{type:'mic',t:180},
    {type:'onset',t:1000,at:.8},{type:'react',t:1011},
    {type:'phrase',t:2800,start:.65,end:2.4,at:2.6},
    {type:'commit',revision:1,t:5550,parts:['chords']},
    {type:'draw',revision:1,t:5567},
    {type:'action',source:'Codex',program:'play chords',ms:2820,t:5620,revision:1},
    {type:'audible',lane:'chords',t:5650},
    {type:'onset',t:6000,at:5.8},{type:'guide',at:5.98,t:6190,midi:81},
    {type:'phrase',t:8800,start:5.65,end:8.24,at:8.6},
    {type:'action',source:'mic',lane:'lead',t:8828,revision:2},
    {type:'commit',revision:2,t:8900,parts:['chords','lead'],leadBeforeTake:false}
  ]
  assert.deepEqual(captureIssues(events),[])
  assert.match(captureIssues([...events,{type:'commit',leadBeforeTake:true}]).join(' '),/without a microphone/)
  assert.match(captureIssues([...events,{type:'action',source:'demo'}]).join(' '),/demo edit/)
  assert.match(captureIssues(events.slice(0,-2)).join(' '),/Unpaired/)
  const result=timings(events)
  assert.equal(result.edits[0].commitMs,3020)
  assert.equal(result.edits[1].guideMs,190)
  assert.equal(result.edits[1].commitMs,530)
  assert.equal(result.visualMs.median,11)
  assert.equal(result.replyMs.median,2820)
})
test('live sessions reject authored lead notes and retain the actual take across tone changes',()=>{
  const s=Object.assign(Object.create(Studio.prototype),{
    song:newSong(),fromMic:true,worker:{postMessage(){}},audio:{play(){}},emit(){},
    history:[],revision:0
  })
  assert.throws(()=>s.apply('play lead'),/Hum the lead/)
  assert.throws(()=>s.apply('tone lead piano'),/Hum the lead/)
  assert.throws(()=>s.checkedEdit('grid lead F5 ~ ~ ~ D5 ~ ~ ~ D5 ~ ~ ~ F5 ~ ~ ~'),/Hum the lead/)
  const performance={size:16,notes:[{at:0,length:3,midi:72,velocity:.95}]}
  s.set(takeLayer(s.song,'lead',performance,0))
  s.apply('tone lead flute')
  assert.deepEqual(s.song.layers.lead.pattern.notes,performance.notes)
  assert.throws(()=>s.apply('grid lead F5 ~ ~ ~ D5 ~ ~ ~ D5 ~ ~ ~ F5 ~ ~ ~'),/Hum the lead/)
})

test('a rejected or revised audio preview is rolled back before applying the final score',async t=>{
  const tt=[{type:'done',program:'play bass',transcript:'Bass'}, {type:'done',program:'ignore'}, {type:'error',error:'Try a new cue'}]
  const writer=new TextEncoder()
  t.mock.method(globalThis,'fetch',async()=>new Response(writer.encode([
    {type:'phase',step:'voice',model:'speech'},
    {type:'preview',step:'voice',program:'play arp'},
    {type:'phase',step:'score',model:'writer'},
    tt.shift()
  ].map(e=>JSON.stringify(e)+'\n').join(''))))
  for(const expected of ['bass','ignored','failed']){
    const seen=[]
    const s=Object.assign(Object.create(Studio.prototype),{
      song:newSong(),worker:{postMessage(){}},audio:{play(){}},emit:e=>seen.push(e),
      pending:[{samples:new Float32Array(9000)}],history:[],activeJobs:new Map(),generation:0,revision:0
    })
    await s.drain()
    assert.deepEqual(Object.keys(s.song.layers),expected==='bass'?['bass']:[])
    assert.equal(s.history.length,expected==='bass'?1:0)
    if(s.history.length)assert.deepEqual(Object.keys(s.history[0].layers),[])
    assert.ok(seen.some(e=>e.type==='preview'))
    assert.equal(seen.some(e=>e.type==='fault'),expected==='failed')
    assert.equal(s.busy,false)
  }
})

test('microphone timing includes the input samples that precede detection',async()=>{
  const {inputTimings}=await import('../tools/session.mjs')
  const signal=new Int16Array(10000)
  signal.fill(12345,970,1601)
  signal.fill(-200,151,956)
  const report={events:[{type:'react',t:1011}],
    edits:[{index:1,source:'Codex',startMs:1000,endpointMs:1900,entryMs:3900,finishedMs:5100}]}
  const r=inputTimings(report,signal,1000)
  assert.deepEqual(r.drawMs,{n:1,min:41,median:41,max:41})
  assert.equal(r.spokenMs.median,2300)
  assert.equal(r.finalMs.median,3500)
  assert.equal(inputTimings(report,new Int16Array(10000),1000).rows.length,0)
})
test('audio callback frames measure latency across display stalls without changing video times',async()=>{
  const {sampleClock}=await import('../tools/session.mjs')
  const events=[{t:100,audioFrame:4800},{t:280,audioFrame:9600},{t:282,audioFrame:9696}]
  const samples=sampleClock(events,4800,100)
  assert.deepEqual(samples.map(e=>e.t),[100,200,202])
  assert.deepEqual(events.map(e=>e.t),[100,280,282])
})
test('the offline player derives chapters from this performance and escapes cue text',async()=>{
  const {sessionData,player}=await import('../tools/playback.mjs')
  const {Script}=await import('node:vm')
  const report={mode:'local lead',leadStartMs:3330,events:[
    {type:'action',source:'mic',lane:'lead',notes:[{midi:74},{midi:77}],transcript:'Private content'}
  ],issues:[],edits:[{index:1,source:'mic',cue:'lead',startMs:1211,entryMs:3332}],inputTimings:{
    rows:[{index:1,firstMs:1173,entryMs:280}],drawMs:{median:42}
  }}
  const result=sessionData(report)
  assert.deepEqual(result.notes,['D5','F5'])
  assert.equal(result.entry,280)
  assert.equal(result.visual,42)
  assert.equal(result.chapters.at(-1).ms,3300)
  report.issues.push('</script><script>bad</script>')
  const page=player(report)
  assert.equal(page.includes('Private content'),false)
  assert.equal(page.includes('<script>bad'),false)
  assert.equal(page.includes('/*DATA*/'),false)
  assert.equal(page.includes('https://'),false)
  assert.doesNotThrow(()=>new Script(page.split('<script>')[1].split('</script>')[0]))
})
test('a failed voice request discards queued audio and keeps the original band playing',async t=>{
  const seen=[],sent=[]
  const response=new TextEncoder().encode([
    {type:'phase',step:'voice',model:'heard'},
    {type:'preview',program:'play drums',step:'voice'},
    {type:'error',error:'Codex took too long.'}
  ].map(m=>JSON.stringify(m)+'\n').join(''))
  const post=t.mock.method(globalThis,'fetch',async()=>new Response(response))
  const original=interpret(newSong(),'play chords; play bass').song
  const s=Object.assign(Object.create(Studio.prototype),{
    song:original,worker:{postMessage(){}},audio:{play:s=>sent.push(s),disconnect(){}},emit:e=>seen.push(e),
    pending:[{samples:new Float32Array(9000)},{samples:new Float32Array(30000)}],
    history:[],live:true,activeJobs:new Map(),micGeneration:1,generation:0,revision:0
  })
  await s.drain()
  assert.equal(post.mock.callCount(),1)
  assert.equal(s.live,false)
  assert.equal(s.pending.length,0)
  assert.equal(s.history.length,0)
  assert.equal(s.song,original)
  assert.equal(s.song.playing,true)
  assert.equal(sent.at(-1),original)
  assert.match(seen.find(e=>e.type==='fault').reason,/Listening stopped/)
})
