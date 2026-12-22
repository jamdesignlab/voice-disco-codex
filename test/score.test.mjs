import test from 'node:test'
import assert from 'node:assert/strict'
import { parseChord, midiName, midiFor, newSong, scaleNotes, compile, atStep, layer, duration,
  gridNotes, takeLayer, active, sounding, lanes, stepSecs } from '../core/score.mjs'
import { contextFor, interpret, previewSong, exampleLines } from '../core/program.mjs'

test('a silent studio starts on the stated key and clock',()=>{
  const song=newSong()
  assert.deepEqual([song.bpm,song.key,song.chords],[122,'D minor',['Dm7','Dm7','Fmaj7','G']])
  assert.equal(compile(song).events.length,0)
  assert.deepEqual(sounding(song),[])
  assert.equal(Math.round(stepSecs(122)*12*1000),1475)
  assert.deepEqual(parseChord('Dm7').voicing.map(midiName),['A4','C5','D5','F5'])
  assert.equal(parseChord('Bbmaj7').root,10)
  assert.ok(scaleNotes(song).includes(59))
  assert.ok(!scaleNotes(song).includes(58))
  for(let n=24;n<=96;n++)assert.equal(midiFor(midiName(n)),n)
})

test('a progression holds chords across bars and moves the bass with the harmony',()=>{
  const before=newSong()
  const prog=interpret(before,'progression Dm7 Dm7 Fmaj7 G; tone bass live; play piano')
  const plan=compile(prog.song)
  const chords=plan.events.filter(e=>e.lane==='chords')
  assert.deepEqual(chords.map(e=>e.at),[0,32,48])
  assert.deepEqual([0,16,32,48].map(i=>atStep(plan,i).find(e=>e.lane==='bass').pitches[0]),[38,38,41,43])
  assert.equal(atStep(plan,0),atStep(plan,64))
  assert.deepEqual(plan.events.filter(e=>e.lane==='piano'&&e.at<16).map(e=>e.at),[0,3,6,9,12,14])
  assert.deepEqual(before,newSong())
  assert.equal(duration(interpret(before,'progression F G Am Am F G Am C').song),128)
  assert.deepEqual(interpret(prog.song,'key E minor').song.chords,['Em7','Em7','Gmaj7','A'])
})

test('the example score edits build a complete arrangement',()=>{
  let song=newSong()
  for(const [,code] of exampleLines) {
    const result=interpret(song,code)
    song=result.song
    if (result.arm) song.layers[result.arm]=layer(result.arm)
  }
  assert.equal(song.layers.vocal.tone,'high')
  assert.deepEqual(sounding(song),lanes)
  assert.equal(interpret(song,'ignore').changed,false)
  assert.equal(interpret(song,'tone bass live').actions[0].action,'compose.confirm_instrument')
  assert.equal(interpret(newSong(),'tone piano house').actions[0].action,'compose.set_instrument')
})

test('bad programs cannot leave a partially applied score or run JS',()=>{
  const before=previewSong()
  const snapshot=structuredClone(before)
  for(const line of ['play piano; play x','mute bass; clear','play bass; tempo NaN','tempo 235','tone drums fire',
    'tone vocal high','key X major','progression Dm7 Dm7 G','gain chords -70','constructor','play __proto__',
    'grid bass D2 . . .','play drums\nprocess.exit()','eval("window")',';','ignore; play piano','x'.repeat(1200)]) {
    assert.throws(()=>interpret(before,line),line)
    assert.deepEqual(before,snapshot)
  }
})

test('solo and mute semantics are shared by the projector, the performer and the audio plan',()=>{
  const s=interpret(previewSong(),'solo drums').song
  assert.deepEqual(sounding(s),['kick','snare','hat'])
  assert.deepEqual([...new Set(compile(s).events.map(e=>e.lane))],sounding(s))
  const silent=interpret(s,'mute drums').song
  assert.equal(compile(silent).events.length,0)
  const next=interpret(silent,'restore; gain arp -4; palette cool').song
  assert.ok(active(next,'arp'))
  assert.equal(next.layers.arp.gain,-4)
  assert.equal(next.palette,'cool')
  assert.equal(interpret(next,'pause').song.playing,false)
  assert.deepEqual(interpret(next,'clear').song,newSong())
})

test('a custom playable grid is serialized as notes with ties, rests and repeating offsets',()=>{
  const source='grid bass C2 ~ ~ . G2 . C3 . C2 . Bb2 . G2 . . .'
  const s=interpret(newSong(),source).song
  assert.equal(s.layers.bass.pattern.notes[0].length,2.86)
  assert.equal(compile(s).events.filter(e=>e.at%16===0).length,4)
  assert.throws(()=>gridNotes('kick',Array(16).fill('D2')))
  assert.throws(()=>gridNotes('arp',Array(16).fill('~')))
  assert.throws(()=>gridNotes('lead',Array(16).fill('.')))
  const state=takeLayer(s,'lead',{notes:[{at:0,midi:81,length:2,velocity:1}],size:16},79)
  assert.deepEqual(compile(state).events.filter(e=>e.lane==='lead').map(e=>e.at),[15,31,47,63])
  assert.deepEqual(contextFor(state).motifs.lead,[[0,81]])
})

test('Codex receives musical context without recordings, personal notes or file paths',()=>{
  const s=previewSong()
  s.memo='private'
  s.layers.vocal={tone:'high',recording:'sensitive',take:70}
  const ctx=JSON.stringify(contextFor(s))
  assert.doesNotMatch(ctx,/sensitive|take|private|memo|recording/)
  assert.ok(ctx.length<3200)
})
