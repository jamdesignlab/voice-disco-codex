import test from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../core/engine.mjs'
import { OUTPUT } from '../core/pcm.mjs'
import { unpack } from '../core/samples.mjs'
import { buildBank, digest } from '../server/bank.mjs'
import { newSong, stepSecs, takeLayer } from '../core/score.mjs'
import { interpret, previewSong } from '../core/program.mjs'
import { bounce, encode } from '../tools/bounce.mjs'

const recordings=buildBank()
const bank=unpack(recordings)
const energy=pcm=>Math.sqrt(pcm.reduce((a,x)=>a+x*x,0)/pcm.length)
const play=code=>interpret(newSong(),code).song

test('the selected instrument recordings are complete and their offsets are contiguous',()=>{
  assert.equal(digest(recordings.bytes),recordings.index.sha256)
  assert.deepEqual(Object.keys(bank).sort(),['clap','fingerbass','hat','piano','snare','strings'])
  let end=0
  for(const p of recordings.index.table) {
    assert.equal(p.offset,end)
    assert.ok(p.count>0)
    end+=p.count
  }
  assert.equal(end*2,recordings.bytes.length)
})

test('the sample clock rounds absolute boundaries with no drift or double ticks',()=>{
  const frames=[]
  const engine=new Engine(bank,e=>frames.push(e.frame))
  engine.queue(play('tempo 129; play kick'))
  const left=new Float32Array(343),right=left.slice()
  for (let i=0;i<993;i++) engine.process(left,right)
  assert.ok(frames.length>60)
  frames.forEach((frame,i)=>assert.equal(frame,Math.round(i*OUTPUT*stepSecs(129))))
})

test('a score edit is audible on the next sixteenth even during a held pad',()=>{
  const changes=[]
  const e=new Engine(bank,x=>changes.push(x))
  const work=n=>{const a=new Float32Array(n);e.process(a,a.slice());return a}
  e.queue(play('play chords'),1)
  work(4212)
  e.queue(play('tone chords organ'),2)
  assert.equal(e.revision,1)
  const output=work(15000)
  const applied=changes.find(t=>t.revision===2)
  assert.equal(applied.frame,Math.round(stepSecs(122)*OUTPUT))
  assert.equal(applied.step,1)
  assert.ok(energy(output.subarray(8100))>.001)
  assert.ok(e.voices.every(v=>v.rotary))
})

test('tempo, pause and resume keep the clock monotonic and release audio',()=>{
  const log=[]
  const e=new Engine(bank,c=>log.push(c))
  const fill=n=>{const a=new Float32Array(n);e.process(a,a.slice());return a}
  e.queue(play('play drums; play bass'),1)
  fill(27400)
  e.queue(play('play drums; play bass; tempo 100'),2)
  fill(23200)
  const [a,b]=log.filter(t=>t.revision===2)
  assert.equal(b.frame-a.frame,7200)
  e.queue(play('play drums; play bass; pause'),3)
  const silence=fill(20000)
  assert.ok(energy(silence.subarray(17500))<1e-7)
  const held=e.step
  fill(18000)
  assert.equal(e.step,held)
  e.queue(play('play drums; play bass; resume'),4)
  fill(100)
  assert.equal(e.step,held+1)
  assert.ok(log.every((e,i)=>!i||e.frame>log[i-1].frame))
})

test('mixing is bounded, stereo, deterministic and encoded at 48 kHz',()=>{
  const changes=[{time:0,song:previewSong()}]
  const a=bounce(changes,1.438,{bank})
  const b=bounce(changes,1.438,{bank})
  assert.deepEqual(a,b)
  assert.ok(energy(a)>.025)
  assert.ok(a.every(s=>Number.isFinite(s)&&Math.abs(s)<1))
  assert.ok(a.some((s,i)=>!(i%2)&&Math.abs(s-a[i+1])>.005))
  const file=Buffer.from(encode(a))
  assert.equal(file.readUInt32LE(24),48000)
  assert.equal(file.readUInt16LE(22),2)
  assert.equal(file.readUInt32LE(40),a.length*2)
})

test('every visible performance part has a real audio signal and mute removes new hits',()=>{
  const e=new Engine(bank)
  const levels={}
  e.onTick=t=>{for(const [id,v] of Object.entries(t.meters)) levels[id]=Math.max(levels[id]||0,v)}
  e.queue(previewSong())
  const l=new Float32Array(46080)
  e.process(l,l.slice())
  for(const [id,part] of Object.entries(previewSong().layers)) assert.ok(levels[id]>.001,id+' '+part.tone)
  e.queue(interpret(previewSong(),'mute piano').song)
  e.process(l,l.slice())
  assert.ok(e.voices.every(v=>v.lane!=='piano'))
})

test('a recorded vocal starts at its own offset, changes sound and can be removed',()=>{
  const e=new Engine(bank)
  const pcm=new Float32Array(22000).fill(.085)
  const take={id:9,bpm:122,notes:[{at:0,midi:57,length:5,velocity:1}],
    sounds:{natural:pcm,high:new Float32Array(22000).fill(-.085)},size:16}
  const song=takeLayer(newSong(),'vocal',take,0)
  e.setTake(take.id,take)
  e.queue(song)
  const render=()=>{const l=new Float32Array(10531);e.process(l,l.slice());return l.at(-1)}
  assert.ok(render()>.01)
  e.queue(interpret(song,'tone vocal high').song)
  assert.ok(render()<-.01)
  e.queue(newSong(),4,true)
  render()
  assert.equal(e.takes.size,0)
  assert.equal(e.singer,null)
})
test('adding the live kit late in a bar plays one fill that ends on the next downbeat',()=>{
  const e=new Engine(bank)
  const fired=[]
  const original=e.trigger.bind(e)
  e.trigger=note=>{if(['tom','splash'].includes(note.tone))fired.push([e.step,note.tone]);original(note)}
  const advance=to=>{
    const n=Math.round(to*OUTPUT*stepSecs(122))-e.frame
    const buffer=new Float32Array(n)
    e.process(buffer,buffer.slice())
    assert.ok(buffer.every(Number.isFinite))
  }
  e.queue(play('play chords'))
  advance(9.5)
  e.queue(play('play chords; play drums'))
  advance(32.2)
  assert.deepEqual(fired,[[10,'tom'],[11,'tom'],[13,'tom'],[14,'tom'],[15,'tom'],[16,'splash']])
  e.queue(play('play chords'))
  advance(40.3)
  e.queue(play('play drums; play chords'))
  advance(41.5)
  e.queue(play('play chords; play drums; mute hat'))
  advance(49.1)
  assert.equal(fired.filter(f=>f[1]==='splash').length,1)
})
test('the dry lead recording contains only the played lead and leaves stereo playback unchanged',()=>{
  const normal=new Engine(bank),recorded=new Engine(bank)
  const render=program=>{
    const song=play(program)
    const left=new Float32Array(17000),right=left.slice(),solo=left.slice()
    const l=left.slice(),r=left.slice()
    normal.queue(song)
    recorded.queue(song)
    normal.process(l,r)
    recorded.process(left,right,solo)
    assert.deepEqual(left,l)
    assert.deepEqual(right,r)
    assert.ok(energy(l)>.001)
    return solo
  }
  assert.equal(energy(render('play arp; play chords; play bass')),0)
  const lead=render('play arp; play chords; play bass; play lead')
  assert.ok(energy(lead)>.001)
  assert.equal(energy(lead.subarray(0,Math.round(3*stepSecs(122)*OUTPUT)-17000)),0)
})
