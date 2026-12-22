import { nearest, registerShift } from './ear.mjs'
import { scaleNotes, hz } from './score.mjs'

// Provisional, causal notes for the projector. The completed phrase is
// transcribed again with both sides of each change available to the ear.
export class NoteStream {
  constructor() {this.reset()}
  reset() {
    this.notes=[]
    this.trail=[]
    this.lane=null
    this.now=0
    this.last=0
    this.shift=null
    this.candidate=null
    this.note=null
    this.pending=0
    this.peak=0
    this.lastInput=null
    this.until=0
  }
  step(frame,lane,song) {
    const {open,at,confidence,rms}=frame
    if (!open && at-this.last>.24) {
      this.reset()
      return
    }
    if (this.song!==song) {
      this.song=song
      this.scale=scaleNotes(song)
    }
    if (lane!==this.lane) {
      this.reset()
      this.lane=lane
    }
    this.now=at
    this.peak=Math.max(this.peak*.989,rms)
    const quiet=rms<Math.max(.0028,this.peak*.173)
    if (!open || confidence<.68 || quiet || frame.hz<70) {
      this.pending=0
      if (at-this.last>.123) this.note=null
      return
    }
    const raw=69+12*Math.log2(frame.hz/440)
    const previous=this.note
    const pitch=previous && Math.abs(previous.input-raw)<.533?previous.input:nearest(raw,this.scale)
    const leap=lane==='lead' && this.lastInput!==null && Math.abs(this.lastInput-pitch)>=8
    // A much quieter octave below a sung note is often bass leaking
    // through in the gap. A genuine leap can still settle and take over.
    if(leap && rms<.59*this.peak && at-this.last<.47) {
      this.pending=0
      if (at-this.last>.12) this.note=null
      return
    }
    if (pitch!==this.candidate) {
      this.candidate=pitch
      this.pending=1
    } else this.pending++
    const need=leap?4:previous||this.lastInput!==null?3:2
    if (this.pending>=need && (!previous || previous.input!==pitch)) {
      this.shift??=registerShift(lane,pitch)
      const midi=Math.min(96,Math.max(24,pitch+this.shift))
      this.lastInput=pitch
      this.note={input:pitch,midi,hz:hz(midi),start:at-.015-.03*(this.pending-1),duration:.045}
      this.notes.push(this.note)
      if (this.notes.length>40) this.notes.shift()
    }
    if (!this.note) return
    const n=this.note
    n.duration=at-n.start+.015
    if (pitch===n.input) this.last=at
    n.guide=confidence>.71 && at-this.last<.094 && (this.pending>=2||pitch===n.input)?n.midi:0
    if (lane && (at-(this.trail.at(-1)?.at??-1)>.056)) {
      this.trail.push({at,midi:n.midi,level:Math.min(1,rms*9)})
      if (this.trail.length>121) this.trail.shift()
    }
    return n
  }
}
