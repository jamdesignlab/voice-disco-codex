import { newSong, layer, parseChord, lanes, drums, tones, gridNotes, sounding } from './score.mjs'

// A small score language, never JS or shell. Parse into a new value, so a
// bad last line cannot leave a half-applied change on a running transport.
export const grammar = [
  'play PART, mute PART, solo PART, restore, pause, resume, clear, undo',
  'tone PART SOUND (also brings that part in), gain PART DECIBELS (-24..9)',
  'progression Dm7 Dm7 Fmaj7 G (one chord per bar, repeat for holds, 1/2/4/8 bars)',
  'tempo BPM (55..196), key ROOT minor|major, style disco|funk|ambient, palette warm|cool|auto',
  'arm lead|piano|bass|vocal (capture the next sung part), finish, cancel',
  'grid PART followed by 16, 32 or 64 space-separated sixteenth notes. Pitch as D3 or F#4, ~ extends, . rests. For percussion x hits. Example grid bass D2 . . D3 . . A2 . D2 . . . A2 . D3 .',
  'ignore'
].join('\n')

function check(ok, reason = 'Check the score syntax.') {
  if (!ok) throw Error(reason)
}
const verbName = {
  play:'compose.play', tone:'compose.set_instrument', mute:'mix.mute', solo:'mix.solo', gain:'mix.gain',
  restore:'mix.restore', progression:'compose.set_progression', tempo:'compose.set_tempo',
  key:'compose.set_key', style:'compose.set_style', palette:'visuals.set_palette', grid:'compose.set_notes',
  clear:'session.clear', pause:'transport.pause', resume:'transport.play', ignore:'voice.prompt',
  undo:'session.undo', finish:'vocal.finish', cancel:'vocal.cancel', arm:'transcribe.vocal_melody'
}
export function interpret(song, source) {
  check(typeof source === 'string' && source.trim().length && source.length<=1150)
  const lines = source.trim().split(/[\n;]+/).map(v=>v.trim()).filter(Boolean)
  check(lines.length && lines.length<=12)
  const result = { song:structuredClone(song), actions:[], program:lines.join('; '), changed:false }
  const s = result.song
  for (const line of lines) {
    const [cmd, ...args] = line.split(/\s+/)
    const [part,arg] = args
    const count = args.length
    let action = verbName[cmd]
    check(Object.hasOwn(verbName,cmd))
    if (['undo','ignore','cancel','finish'].includes(cmd)) {
      check(lines.length === 1 && !count)
      result[cmd] = true
    } else if (cmd === 'arm') {
      check(count===1 && ['lead','vocal','bass','piano'].includes(part))
      result.arm = part
      if (part === 'vocal') action = 'vocal.capture'
    } else {
      result.changed = true
      if (cmd === 'clear') {
        check(!count && lines.length===1)
        result.song = newSong()
        result.clear = true
      } else if (cmd === 'pause' || cmd === 'resume') {
        check(!count)
        s.playing = cmd === 'resume'
      } else if (cmd === 'restore') {
        check(!count)
        s.solo = []
        for (const p of Object.values(s.layers)) p.muted = false
        s.playing = true
      } else if (cmd === 'tempo') {
        check(count===1 && /^\d{2,3}$/.test(part) && Number(part)>=55 && Number(part)<=196, 'Use 55 to 196 BPM.')
        s.bpm = Number(part)
      } else if (cmd === 'style') {
        check(count===1 && ['disco','funk','ambient'].includes(part))
        s.style = part
      } else if (cmd === 'palette') {
        check(count===1 && ['warm','cool','auto'].includes(part))
        s.palette = part
      } else if (cmd === 'progression') {
        check([1,2,4,8].includes(count), 'Use one, two, four or eight bars.')
        s.chords = args.map(c=>parseChord(c).name)
        s.layers.chords ??= layer('chords')
      } else if (cmd === 'key') {
        check(count===2 && /^[A-G][b#]?$/.test(part) && ['minor','major'].includes(arg))
        const from = parseChord(s.key.split(' ')[0]).root
        const delta = (parseChord(part).root-from+12)%12
        s.chords = s.chords.map(c => {
          const base = parseChord(c).root
          const name = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][(base+delta)%12]
          const suffix = c.replace(/^[A-G][b#]?/,'')
          return name + (base === from && s.key.split(' ')[1] !== arg ? (arg==='major'?'maj7':'m7') : suffix)
        })
        s.key = part+' '+arg
      } else {
        check(lanes.includes(part) || part==='drums', 'Unknown instrument.')
        const group = part === 'drums' ? drums : [part]
        if (cmd === 'play' && part === 'chords') action = 'compose.generate_harmony'
        if (cmd === 'play' && part === 'bass') action = 'compose.generate_bassline'
        if (cmd === 'play' && part === 'arp') action = 'compose.generate_arpeggio'
        if (cmd === 'solo') s.solo = group
        for (const key of group) {
          if (cmd === 'mute') {
            check(count === 1)
            if (s.layers[key]) s.layers[key].muted = true
            continue
          }
          check(key !== 'vocal' || s.layers.vocal, 'Sing a vocal first.')
          const present = !!s.layers[key]
          const track = s.layers[key] ??= layer(key)
          if (cmd === 'gain') {
            const db = Number(arg)
            check(count===2 && Number.isFinite(db) && db>=-24 && db<=9)
            track.gain = db
          } else {
            if (cmd === 'tone') {
              check(count===2 && tones[key].includes(arg),'Unknown sound for '+key+'.')
              if (present && track.tone===arg) action = 'compose.confirm_instrument'
              track.tone = arg
            } else if (cmd === 'grid') {
              check(!['drums','vocal','chords'].includes(part))
              track.pattern = gridNotes(part,args.slice(1))
              delete track.rhythm
              delete track.strikes
            } else check(count===1 && (cmd==='play'||cmd==='solo'))
            track.muted = false
            s.playing = true
            if (s.solo.length && !s.solo.includes(key)) s.solo = []
          }
        }
      }
    }
    result.actions.push({action, args})
  }
  return result
}

// A bounded description for a Codex turn. No take samples or prior
// transcripts are ever embedded here.
export function contextFor(song) {
  return {
    bpm:song.bpm, key:song.key, style:song.style, chords:song.chords,
    playing:song.playing, audible:sounding(song),
    sounds:Object.fromEntries(Object.entries(song.layers).map(([id,p])=>[id,p.tone])),
    motifs:Object.fromEntries(Object.entries(song.layers).filter(([,p])=>p.pattern).map(([id,p])=>
      [id,p.pattern.notes.slice(0,16).map(n=>[n.at,n.midi])]))
  }
}

export const exampleLines = [
  ['We want some disco chords', 'play chords; style disco'],
  ['Dm7 for two bars, Fmaj7, then G', 'progression Dm7 Dm7 Fmaj7 G'],
  ['Organ with a Leslie and phaser', 'tone chords organ'],
  ['Bring in a bass line', 'play bass'],
  ['Make it more live', 'tone bass live'],
  ['Classic house piano', 'play piano'],
  ['A sparkling arpeggio', 'play arp'],
  ['Bring in a tambourine', 'play tambourine'],
  ['I’ll sing a lead', 'arm lead'],
  ['Go live drums', 'play drums'],
  ['Let’s do vocals', 'arm vocal'],
  ['A higher female vocal', 'tone vocal high']
]

export const previewCode = 'tone chords organ; tone bass live; play piano; play arp; play tambourine; play drums; play lead'
export const previewSong = () => interpret(newSong(), previewCode).song
