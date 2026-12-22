import { INPUT, clamp } from './pcm.mjs'
import { Ear, HOP, WINDOW, energy, inspect, strikes } from './ear.mjs'
import { newSong, stepSecs } from './score.mjs'

const barFrames=song=>Math.round((16*stepSecs(song.bpm)+.205)*INPUT/HOP)*HOP
export function rhythmLength(samples,song) {
  const count=barFrames(song)
  if(samples.length<count)return 0
  const first=samples.subarray(0,count)
  const d=inspect(first,song)
  if(!d.automatic || strikes(first,d.frames).length<3) return 0
  const pitches=d.notes.map(n=>n.midi).sort((a,b)=>a-b)
  const center=pitches[pitches.length>>1]
  const span=d.notes.reduce((s,n)=>s+n.seconds,0)
  const repeated=d.notes.reduce((s,n)=>s+(Math.abs(n.midi-center)<=2?n.seconds:0),0)
  return span && repeated/span>=.82?count:0
}

// Frame numbers never depend on server round trips. Speech endpoints are
// provisional until enough quiet arrives. If a take is armed late the
// leading audio is already in the local phrase buffer.
export class Listener {
  position=0
  ring=new Float32Array(INPUT*16)
  window=new Float32Array(WINDOW)
  block=new Float32Array(HOP)
  fill=0
  ear=new Ear()
  floor=.0012
  peak=0
  consecutive=0
  quiet=0
  begin=-1
  last=0
  armed=null
  levels=new Float32Array(150)
  song=newSong()
  id=0
  stable=0
  lastPitch=0
  pitchFrames=0
  steady=0
  anchored=false
  earlyNote=false
  recentPeak=0
  rhythmUntil=0
  followUp=false
  crest=0
  constructor(emit=()=>{}) { this.emit=emit }
  push(x) {
    let i=0
    while (i<x.length) {
      const n=Math.min(HOP-this.fill,x.length-i)
      this.block.set(x.subarray(i,i+n),this.fill)
      i+=n
      this.fill+=n
      if (this.fill===HOP) {
        this.frame()
        this.fill=0
      }
    }
  }
  range(a,b) {
    const start=Math.max(0,a,this.position-this.ring.length)
    const stop=Math.min(this.position,b)
    const samples=new Float32Array(Math.max(0,stop-start))
    let i=0
    while(i<samples.length) {
      const offset=(start+i)%this.ring.length
      const n=Math.min(samples.length-i,this.ring.length-offset)
      samples.set(this.ring.subarray(offset,offset+n),i)
      i+=n
    }
    return samples
  }
  arm(target) {
    this.armed=target
    this.deadline=this.position+INPUT*11
  }
  expectRhythm() {
    this.rhythmUntil=this.position+INPUT*7.7
  }
  cancel() {
    this.armed=null
    this.followUp=false
    this.crest=0
    this.begin=-1
    this.consecutive=this.quiet=this.peak=this.stable=this.pitchFrames=this.steady=0
    this.anchored=false
  }
  // A short valley followed by a sustained step up in level can indicate
  // another speaker over a loud backing track. Only use this in a noisy
  // take. On a quiet mic the ordinary pause detector handles the handoff.
  handoff(f,activity) {
    if (this.armed!=='vocal' || this.position-this.begin<INPUT*1.65 ||
        this.floor<.014 || activity<this.floor*2.6 || this.pitchFrames<5) return
    const recent=k=>this.levels[(f-k+this.levels.length)%this.levels.length]
    const sorted=this.levels.slice().sort()
    if (sorted[20]<.014 || sorted[20]<.38*sorted[74]) return
    const loud=sorted[136]*1.53
    if ([0,1,2,3].filter(k=>recent(k)>loud).length<3) return
    let low=3
    for (let k=4;k<18;k++) if (recent(k)<recent(low)) low=k
    if (recent(low)<sorted[74]*.58) return this.position-low*HOP
  }
  // A sung piano rhythm occupies one bar. Check the buffered bar when the
  // instrumental request arrives, even if the performer has already sung it.
  rhythm() {
    if(this.armed || !this.rhythmUntil || this.position>this.rhythmUntil) return
    const end=this.begin+barFrames(this.song)
    if(this.position<end) return
    this.rhythmUntil=0
    if (!rhythmLength(this.range(this.begin,end),this.song)) return
    this.armed='piano'
    return end
  }
  split(at) {
    const peak=this.peak
    const followUp=this.armed==='vocal'
    this.last=at
    this.finish(at)
    if (at===this.position) return
    this.followUp=followUp
    this.begin=at
    this.last=this.position
    this.peak=peak
    this.emit({type:'onset',at:at/INPUT})
  }
  frame() {
    this.ring.set(this.block,this.position%this.ring.length)
    this.position+=HOP
    this.window.copyWithin(0,HOP)
    this.window.set(this.block,WINDOW-HOP)
    const f=this.position/HOP
    const rms=energy(this.block)
    const pitch=this.ear.measure(this.window)
    // Measure the voice band separately. A sustained bass note must not
    // keep the speaker's turn open after they have stopped talking.
    let low=0,band=0
    for (let i=WINDOW-HOP-42;i<WINDOW-HOP;i++) low+=this.window[i]
    for (let i=WINDOW-HOP;i<WINDOW;i++) {
      low+=this.window[i]-this.window[i-42]
      band+=(this.window[i-21]-low/42)**2
    }
    const activity=.8*Math.sqrt(band/HOP)+.2*rms
    this.recentPeak=Math.max(activity,this.recentPeak*.997)
    this.levels[f%this.levels.length]=activity
    if (f%15===0) {
      const low=this.levels.slice().sort()[22]
      this.floor=clamp(low,.0005,.044)
    }
    const open=this.begin>=0
    const floor=Math.max(clamp(this.floor*2.5,.0031,.10),this.recentPeak*.225)
    const endLevel=this.followUp?this.crest*.47:0
    const level=open ? Math.max(.0022,endLevel,Math.min(.05,this.peak*.20),Math.min(this.peak*.33,floor*.67)) : floor
    const loud=activity>level
    if (!open && this.armed && this.position>=this.deadline) {
      this.armed=null
      this.emit({type:'expired'})
    }
    if (!open && loud && ++this.consecutive>=3) {
      this.begin=Math.max(this.last,this.position-HOP*17)
      this.peak=activity
      this.quiet=this.stable=this.pitchFrames=this.steady=0
      this.anchored=false
      this.earlyNote=false
      this.emit({type:'onset', at:this.position/INPUT})
    }
    if (!loud) this.consecutive=0
    if (this.begin>=0) {
      this.peak=Math.max(this.peak*.999,activity)
      this.crest=Math.max(this.crest,activity)
      if (loud) this.last=this.position
      this.quiet=loud?0:this.quiet+1
      if (pitch.confidence>.795 && pitch.rms>level) {
        // A spoken vowel can glide many semitones with tiny steps.
        // Test a hold against its initial pitch, not just adjacent frames.
        if(!this.steady || Math.abs(this.anchor-pitch.midi)>.9) {
          this.anchor=pitch.midi
          this.steady=0
        }
        if(++this.steady>=29) this.anchored=true
        this.stable=Math.abs(this.lastPitch-pitch.midi)<.88?this.stable+1:0
        this.lastPitch=pitch.midi
        this.pitchFrames=Math.max(this.pitchFrames,this.stable)
        // A pitched entrance can sound in the headphones before a
        // preceding spoken cue completes. Later sustained speech still
        // needs the longer hold. This affects only the guide and trail.
        if(this.stable>=16 && this.position-this.begin<=.545*INPUT)this.earlyNote=true
      } else {
        this.stable=Math.max(0,this.stable-2)
        this.steady=Math.max(0,this.steady-3)
      }
      const singing=this.armed || this.pitchFrames>37
      // Give a lone syllable a little longer to turn into a request.
      // Longer spoken cues close quickly so the edit can reach Codex.
      const elapsed=(this.position-this.begin)/INPUT
      const pause=this.last-this.begin<INPUT*.445?49:clamp(Math.round(34-2.9*elapsed),24,29)
      const hang=this.followUp?18:singing?(this.armed==='vocal'?51:43):pause
      const limit=singing ? Math.min(14,960/this.song.bpm+.37) : 8.5
      const cut=this.handoff(f,activity) || this.rhythm()
      if (cut) this.split(cut)
      else if (this.quiet>=hang || this.position-this.begin>=INPUT*limit) this.finish()
    }
    if (f%3===0) this.emit({type:'level',rms,at:this.position/INPUT,open:this.begin>=0,
      hz:pitch.hz, confidence:pitch.confidence, sustained:this.stable>=12,
      held:this.begin>=0 && (this.earlyNote || this.pitchFrames>=43),
      longHold:this.begin>=0 && this.anchored && this.pitchFrames>=32})
  }
  finish(stop=this.position) {
    if (this.begin<0) return
    const start=this.begin,end=Math.min(stop,this.last+HOP*7)
    const armed=this.armed
    const samples=this.range(start,end)
    const peak=this.peak
    this.cancel()
    if (samples.length<.235*INPUT || peak<.004) {
      if (armed) this.arm(armed)
      this.emit({type:'quiet'})
      return
    }
    const data=inspect(samples,this.song)
    const auto=data.automatic && samples.length>=INPUT*.72
    const prefix=!armed && samples.length>barFrames(this.song)+INPUT*.23?rhythmLength(samples,this.song):0
    this.emit({type:'phrase',samples,start:start/INPUT,end:end/INPUT,at:this.position/INPUT,id:++this.id,
      armed,automatic:auto,coverage:data.coverage,prefix})
  }
}
