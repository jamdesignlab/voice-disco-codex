import { clamp } from './pcm.mjs'

export const tones = Object.freeze({
  chords: ['synth', 'organ', 'piano', 'strings'],
  bass: ['round', 'live', 'sub', 'pluck'],
  piano: ['house', 'piano', 'organ', 'pluck'],
  arp: ['sparkle', 'bell', 'pluck', 'keys'],
  tambourine: ['tambourine', 'shaker'],
  lead: ['lead', 'flute', 'piano', 'pluck', 'bell', 'strings'],
  kick: ['live', 'club'], snare: ['live', 'clap'], hat: ['live', 'closed'],
  vocal: ['natural', 'studio', 'high', 'harmony', 'low', 'coda']
})
export const lanes = Object.keys(tones)
export const percussion = ['kick','snare','hat','tambourine']
export const drums = percussion.slice(0, 3)
export const labels = {
  chords:'Chords', bass:'Bass', piano:'House piano', arp:'Arpeggio',
  tambourine:'Tambourine', lead:'Lead', kick:'Kick', snare:'Snare', hat:'Hi-hat', vocal:'Vocals'
}
export const colors = {
  chords:'#ffa17b', bass:'#3ae8ff', piano:'#ffdfb2', arp:'#ffff76',
  tambourine:'#ffd284', lead:'#a5acff', kick:'#ff9343', snare:'#ffc153', hat:'#fff08b', vocal:'#ffb8eb'
}
export const midiName = midi => ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][midi % 12] + (Math.floor(midi / 12) - 1)
export const hz = midi => 440 * 2 ** ((midi - 69) / 12)
export const mod = (n, m) => ((n % m) + m) % m
export const stepSecs = bpm => 15 / bpm
export const active = (song, lane) => !!song.layers[lane] && !song.layers[lane].muted && (!song.solo.length || song.solo.includes(lane))
export const sounding = song => lanes.filter(k => active(song, k))
export const duration = song => Math.max(64, song.chords.length * 16)

export function newSong() {
  return {key:'D minor', bpm:122, style:'disco', chords:['Dm7','Dm7','Fmaj7','G'],
    layers:{}, solo:[], playing:true, palette:'auto'}
}

const offsets = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}
function pitch(letter, accidental) {
  return offsets[letter.toUpperCase()] + (accidental === 'b' ? -1 : accidental === '#' ? 1 : 0)
}
export function midiFor(value) {
  const match = /^([a-g])([b#]?)([1-7])$/i.exec(value)
  if (!match) throw Error('Use notes such as D3 or F#4.')
  const m = 12 * (1 + Number(match[3])) + pitch(match[1], match[2])
  if (m < 24 || m > 96) throw Error('Note out of range.')
  return m
}

const intervals = {
  '':[0,4,7], m:[0,3,7], m7:[0,3,7,10], maj7:[0,4,7,11], 7:[0,4,7,10],
  m9:[0,3,7,10,14], 9:[0,4,7,10,14], maj9:[0,4,7,11,14], dim:[0,3,6],
  sus2:[0,2,7], sus4:[0,5,7], 6:[0,4,7,9], m6:[0,3,7,9], add9:[0,4,7,14]
}
export function parseChord(text) {
  const m = /^([a-g])([b#]?)(m7|maj7|m9|maj9|m6|m|7|9|6|sus4|sus2|dim|add9)?$/i.exec(text)
  if (!m) throw Error('Use chord symbols such as Dm7 Fmaj7 G.')
  const quality = (m[3] || '').toLowerCase()
  const root = mod(pitch(m[1],m[2]),12)
  // Close inversions keep the Dm7 pad at A4, C5, D5, F5. Move organ
  // drawbars one octave down without moving the written progression.
  const voicing = intervals[quality].map(n => 69 + mod(root + n - 9,12)).sort((a,b) => a-b)
  return {root, voicing, name:m[1].toUpperCase() + m[2] + quality}
}
export function scaleNotes(song) {
  const [name, mode] = song.key.split(' ')
  const root = parseChord(name).root
  const steps = mode === 'minor' ? [0,2,3,5,7,8,10] : [0,2,4,5,7,9,11]
  // The G major turnaround in the demo supplies B natural (D Dorian).
  if (mode === 'minor' && song.chords.some(c => {
    const chord = parseChord(c)
    return chord.root === (root + 5) % 12 && chord.voicing.some(n => n % 12 === (root + 9) % 12)
  })) steps[5] = 9
  return Array.from({length:85},(_,i) => i + 18).filter(m => steps.includes(mod(m-root,12)))
}

export function layer(lane) {
  if (!lanes.includes(lane)) throw Error('Unknown part.')
  return {tone:tones[lane][0], muted:false, gain:0}
}

// All parts use the same sixteenth-note clock. A length is a gate, not
// a pre-rendered slice. Geometry, offline bounces and the worklet consume
// these same events.
export function compile(song) {
  const span = duration(song)
  const byStep = Array.from({length:span}, () => [])
  const events = []
  for (const lane of sounding(song)) {
    const track = song.layers[lane]
    const push = (at, notes, length, velocity = 1) => {
      const pitches = Array.isArray(notes) ? notes : [notes]
      const e = {lane, tone:track.tone, at:mod(at,span), length, pitches, velocity, gain:track.gain}
      byStep[e.at].push(e)
      events.push(e)
      return e
    }
    if (track.pattern) {
      const {size, notes, offset = 0} = track.pattern
      const ending=track.tone==='coda' && track.ending
      const line=ending?.length?[...notes.filter(n=>n.at<ending[0].at),...ending]:notes
      for (let cycle = 0; cycle < span; cycle += size) {
        for (const n of line) {
          const event=push(cycle + offset + n.at, n.midi, n.length, n.velocity)
          // Scoop up to a sustained opening note on the synth lead.
          if (lane==='lead' && n===line[0] && n.length>=5 && track.tone==='lead')
            event.scoop=true
        }
      }
      continue
    }
    for (let bar = 0; bar < span / 16; bar++) {
      const {root,voicing} = parseChord(song.chords[bar % song.chords.length])
      const bass = 36 + mod(root + 2,12) - 2
      const offset = bar * 16
      const hit = (s, note, gate, gain) => push(offset + s, note, gate, gain)
      const airy = song.style === 'ambient'
      const funk = song.style === 'funk'
      switch (lane) {
        case 'chords': {
          const notes = voicing.map(n => n - (track.tone === 'organ' ? 12 : 0))
          if (!bar || song.chords[bar % song.chords.length] !== song.chords[(bar-1) % song.chords.length]) {
            let count = 1
            while (bar + count < span/16 && song.chords[(bar+count) % song.chords.length] === song.chords[bar % song.chords.length]) count++
            hit(0, notes, count*16-.18, .96)
          }
          break
        }
        case 'bass': {
          // Muted octave figures give way to fingered short notes. Use
          // scale-relative pickups, including the walk down into bar one.
          const fills = [
            [[11,1.03,-2],[13,1.34],[15,1.02]],
            [[8,1.34,2],[13,1.35],[15,.9,-2]],
            [[11,1.66],[13,1.56],[15,.76]],
            [[9,.86,-5],[12,1.02],[13,2.69,-2]]
          ]
          const bassline = track.tone === 'round'
            ? [[0,2.58],[2,1.4,12],[4,2.6],[4,1.54,12],[6,1.45,12],[8,2.58],[10,1.4,12],[12,2.6],[12,1.45,12],[14,1.46,12]]
            : [[0,3.02],[3,1.37],[6,1.38],...fills[bar%4]]
          const groove = airy ? [[0,12],[14,1.75,7]] : funk ? [[0,2],[3,.8,12],[5,.7,7],[7,1.5,12],[10,1.4],[14,.8,7],[15,.7,12]] : bassline
          for (const [s,len,up=0] of groove) hit(s,bass+up,len,s===0?1:up && len<2?.79:.94)
          break
        }
        case 'piano': {
          // Put the keyboard around the singer's D4 instead of stacking
          // a second pad over the melody. The organ can carry the seventh.
          const notes = voicing.filter(n=>![10,11].includes(mod(n-root,12)))
            .map(n=>n>=71?n-12:n).sort((a,b)=>a-b)
          const rhythm = track.rhythm?.length ? track.rhythm : airy ? [0,10] : [0,3,6,9,12,14]
          for (const s of rhythm) {
            const recorded=track.strikes?.find(n=>n.at===s)
            const gate=recorded?clamp(recorded.length,.61,2.4):1.65
            const touch=recorded?.velocity??.94
            hit(s,notes,airy?5.8:gate,touch*(s===0?1:s>11?.78:.92))
          }
          break
        }
        case 'arp': {
          const arp = [...voicing, ...voicing.map(n=>n+12)]
          const order = [0,1,2,4,5,4,2,1,0,2,4,5,6,5,4,2]
          for (let s=0;s<16;s+=airy?2:1) hit(s,arp[order[s] % arp.length],.72,s%4?.73:1)
          break
        }
        case 'tambourine':
          for (const s of [0,2,3,4,6,7,8,10,11,12,14,15]) hit(s,54,.95,s%4===2?.99:s%2?.31:.58)
          break
        case 'lead':
          for (const [s,n,len] of [[0,2,4.9],[6,1,1.5],[8,0,3],[13,1,2]]) hit(s,voicing[n]+12,len,.86)
          break
        case 'kick': for (const s of (funk?[0,6,8,11]:[0,4,8,12])) hit(s,36,1.9,s?.92:1)
          break
        case 'snare': for (const s of (bar%4===3?[4,11,12,15]:[4,12])) hit(s,38,1.4,s%4?.21:.93)
          break
        case 'hat': for (let s=0;s<16;s+=2) hit(s,42,s%4?1.32:.55,s%4?.9:.35)
          break
      }
    }
  }
  return {span, byStep, events}
}

export function gridNotes(lane, cells) {
  if (![16,32,64].includes(cells.length)) throw Error('Patterns use 16, 32 or 64 sixteenth notes.')
  const notes = []
  for (const [at,cell] of cells.entries()) {
    if (cell === '.') continue
    if (cell === '~') {
      const last = notes.at(-1)
      if (!last || Math.ceil(last.at+last.length) !== at) throw Error('Tie a note before extending it.')
      last.length++
      continue
    }
    if (percussion.includes(lane) && !/^[xX]$/.test(cell)) throw Error('Use x for drum hits.')
    notes.push({at, midi:percussion.includes(lane) ? {kick:36,snare:38,hat:42,tambourine:54}[lane] : midiFor(cell),
      length:.86, velocity:cell==='X'?1:at%4?.83:.96})
  }
  if (!notes.length) throw Error('Empty pattern.')
  return {size:cells.length, notes}
}

export function atStep(pattern, step) {
  return pattern.byStep[mod(step,pattern.span)]
}

export function takeLayer(song, lane, take, step, tone) {
  const next = structuredClone(song)
  const track = next.layers[lane] ??= layer(lane)
  if (lane === 'piano') {
    // A sung rhythm can re-strike the same chord several times.
    track.rhythm = [...new Set(take.notes.map(n=>n.at%16))].sort((a,b)=>a-b)
    track.strikes = take.notes.map(({at,length,velocity})=>({at:at%16,length,velocity}))
    delete track.pattern
  } else {
    track.pattern = {notes:take.notes, size:take.size, offset:mod(step,take.size)}
  }
  if (lane === 'vocal') {
    track.take=take.id
    track.ending=take.ending
  }
  if (tones[lane].includes(tone)) track.tone = tone
  track.muted = false
  next.solo = []
  next.playing = true
  return next
}

export const volume = e => clamp(10**(e.gain/20),0,2.83)*e.velocity
