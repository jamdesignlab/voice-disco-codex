import test from 'node:test'
import assert from 'node:assert/strict'
import { INPUT, pcm16, decode16, wav } from '../core/pcm.mjs'
import { newSong, takeLayer, stepSecs, hz } from '../core/score.mjs'
import { analyse, transcribe, inspect, Ear, WINDOW } from '../core/ear.mjs'
import { Listener } from '../core/listener.mjs'
import { NoteStream } from '../core/stream.mjs'
import { produceVocal } from '../core/vocal.mjs'

const pi=Math.PI
const silence=n=>new Float32Array(Math.round(n*INPUT))
function pitched(h,duration,volume=.16) {
  const data=silence(duration)
  for (let i=0;i<data.length;i++) {
    const a=2*pi*h*i/INPUT
    const envelope=Math.min(1,i/183,(data.length-i-1)/180)
    data[i]=volume*envelope*(.8*Math.sin(a)+.29*Math.sin(2*a+.2)+.16*Math.sin(3*a))
  }
  return data
}
function concat(...parts) {
  const x=new Float32Array(parts.reduce((s,a)=>s+a.length,0))
  let start=0
  for(const p of parts) {x.set(p,start);start+=p.length}
  return x
}

test('PCM clipping, little endian format and WAV container agree',()=>{
  const data=pcm16([-3,-.1,0,.1,3])
  const file=Buffer.from(wav(data))
  assert.equal(file.toString('ascii',0,4),'RIFF')
  assert.equal(file.readUInt32LE(4)+8,file.length)
  assert.equal(file.readUInt16LE(22),1)
  assert.equal(file.readUInt32LE(24),INPUT)
  assert.equal(file.readUInt32LE(40),10)
  const values=decode16(file.subarray(44))
  assert.equal(values[0],-32767/32768)
  assert.ok(Math.abs(values[1]+.1)<.0001)
  assert.equal(values[4],32767/32768)
})

test('the 48 ms pitch window handles low notes, treble and rests',()=>{
  const ear=new Ear()
  assert.equal(ear.measure(silence(.1)).confidence,0)
  for(const note of [82.41,110,130.813,146.832,217.1,293.67,440,554,698]) {
    const f=ear.measure(pitched(note,.18),WINDOW)
    assert.ok(Math.abs(f.hz-note)<note*.008,note+' → '+f.hz)
    assert.ok(f.confidence>.92)
  }
})

test('the provisional stream emits an input-driven trail and releases after a pause',()=>{
  const stream=new NoteStream(), song=newSong()
  let note
  for(let i=1;i<14;i++) note=stream.step({at:i*.03,open:true,hz:218.5,confidence:.94,rms:.09},'lead',song)
  assert.equal(note.midi,81)
  assert.ok(note.duration>.3)
  assert.ok(stream.trail.length>=5)
  stream.step({at:.8,open:false},'lead',song)
  assert.equal(stream.trail.length,0)
  assert.equal(stream.note,null)
})

test('different melodies give different scores with timing and rests preserved',()=>{
  const song=newSong()
  const step=stepSecs(song.bpm)
  const a=concat(pitched(220,4*step),pitched(196,2*step),silence(2*step),pitched(175,3*step))
  const b=concat(pitched(146.83,4*step),pitched(164.81,2*step),pitched(174.61,3*step))
  const one=transcribe(a,song,'lead')
  const two=transcribe(b,song,'lead')
  assert.deepEqual(one.notes.map(n=>n.midi%12),[9,7,5])
  assert.deepEqual(one.notes.map(n=>n.at),[0,4,8])
  assert.deepEqual(two.notes.map(n=>n.midi%12),[2,4,5])
  assert.equal(one.size,16)
  assert.notDeepEqual(one.notes,two.notes)
  assert.throws(()=>transcribe(silence(2),song,'lead'))
  assert.ok(inspect(a,song).automatic)
  const score=takeLayer(song,'lead',one,17)
  assert.equal(score.layers.lead.pattern.offset,1)
})

test('buffered listener has no dependency on worklet block size and can arm in mid phrase',()=>{
  const x=concat(silence(.19),pitched(220,.87),pitched(196,.36),silence(.71))
  function collect(size) {
    const events=[]
    const l=new Listener(e=>{if(e.type!=='level')events.push(e)})
    let armed=false
    for(let i=0;i<x.length;i+=size) {
      if (!armed && i>INPUT*.94) {l.arm('lead');armed=true}
      l.push(x.subarray(i,i+size))
    }
    const take=events.find(e=>e.type==='phrase')
    assert.ok(take)
    assert.ok(take.start<.15)
    assert.ok(take.at-take.end<.52)
    assert.equal(take.armed,'lead')
    assert.equal(take.automatic,true)
    assert.deepEqual(transcribe(take.samples,l.song,'lead').notes.map(n=>n.midi%12),[9,7])
    return events
  }
  assert.deepEqual(collect(480),collect(197))
})

test('long silence wraps the ring, times out a take, and makes no phantom phrase',()=>{
  const rows=[]
  const l=new Listener(e=>{if(e.type!=='level')rows.push(e.type)})
  l.arm('vocal')
  l.push(silence(17.63))
  assert.deepEqual(rows,['expired'])
  l.push(concat(pitched(166,.69),silence(.8)))
  assert.deepEqual(rows,['expired','onset','phrase'])
  assert.equal(l.armed,null)
})

test('a bright vocal shifts a held note and keeps the duration of the recording',()=>{
  const input=concat(silence(.04),pitched(hz(50),.84),silence(.043))
  const take=produceVocal(input,newSong(),7)
  assert.equal(take.id,7)
  assert.equal(take.highShift,12)
  const {high,natural,studio,harmony,low}=take.sounds
  for(const a of [high,natural,studio,harmony,low]) {
    assert.equal(a.length,natural.length)
    assert.ok(a.every(v=>Number.isFinite(v)&&Math.abs(v)<1))
  }
  const center=a=>analyse(a)[36].hz
  assert.ok(Math.abs(center(natural)-hz(50))<2)
  assert.ok(Math.abs(center(high)-hz(62))<3)
  assert.notDeepEqual(natural,harmony)
  assert.throws(()=>produceVocal(silence(1),newSong(),4))
  assert.throws(()=>produceVocal(silence(15),newSong(),4))
})
test('a steady entrance starts a provisional lead while a slow spoken edit is still in flight',()=>{
  const observations=[]
  const l=new Listener(e=>observations.push(e))
  l.push(concat(silence(.2),pitched(220,.94),silence(.65)))
  const onset=observations.find(e=>e.type==='onset')
  const guide=observations.find(e=>e.type==='level' && e.held)
  const phrase=observations.find(e=>e.type==='phrase')
  assert.ok(onset && guide && phrase)
  assert.ok(guide.at-onset.at<.36)
  assert.ok(guide.at<phrase.end)
  assert.equal(phrase.automatic,true)
  assert.ok(!observations.at(-1).held)
})

test('the accompanied vocal filter keeps finite output and bypasses a clean solo',async()=>{
  const {softenBed}=await import('../core/colour.mjs')
  const voice=pitched(176,1.76)
  assert.equal(softenBed(voice,analyse(voice),53),undefined)
  let seed=1031
  const band=voice.map((v,i)=>{
    const t=i/INPUT
    seed=(Math.imul(1664525,seed)+1013904223)|0
    const noise=seed/2147483648
    const harmonic=[1,2,3,4,5,6].reduce((s,h)=>s+Math.sin(2*pi*h*(176*t+.04*Math.sin(t*20)))/h,0)
    const phrase=t>.39&&t<1.12?.19*harmonic:0
    return .12*Math.sin(2*pi*91*t)+.054*Math.sin(2*pi*327*t)+noise*.069+phrase
  })
  const result=softenBed(band,analyse(band),53)
  assert.ok(result)
  assert.equal(result.voiced.length,band.length)
  assert.ok(result.voiced.every(Number.isFinite)&&result.air.every(Number.isFinite))
  const core=Array.from(result.frequency.slice(47,86)).sort((a,b)=>a-b)
  assert.ok(Math.abs(core[19]-176)<6)
  const energy=a=>Math.sqrt(a.reduce((n,s)=>n+s*s,0)/a.length)
  assert.ok(energy(result.voiced.subarray(12000,22000))>energy(result.voiced.subarray(1000,4500))*2)
})
test('a sliding speech vowel does not lock the automatic guide, while a held note does',()=>{
  let heard=false
  const ear=new Listener(e=>{if(e.type==='level'&&e.longHold)heard=true})
  let phase=0
  const slide=Float32Array.from(silence(.84),(_,i)=>{
    phase+=2*pi*hz(60-13*i/INPUT)/INPUT
    return .15*Math.sin(phase)
  })
  ear.push(concat(silence(.22),slide,silence(.8)))
  assert.equal(heard,false)
  ear.push(pitched(196,.77))
  assert.equal(heard,true)
})
