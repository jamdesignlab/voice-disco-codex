import { OUTPUT as rate, clamp } from './pcm.mjs'
import { hz } from './score.mjs'

// A headphone guide for a provisional pitch. This synth receives only
// metering and note data, never microphone samples. It sits after the
// mix, so neither the guide nor automatic ducking can enter a WAV export.
export class Monitor {
  phase=0
  increment=0
  target=0
  level=0
  duck=1
  depth=1
  open=0
  expires=0
  midi=0
  event=null
  update({open=false,midi=0,level=0,at}) {
    this.depth=open?1-.29*clamp(level*4):1
    this.open=open?Math.round(rate*.2):0
    // Bridge one or two uncertain analysis frames between vowels.
    if (open && !midi && this.expires) {
      this.expires=Math.min(this.expires,Math.round(rate*.065))
      return
    }
    if (!open || !Number.isSafeInteger(midi) || midi<24 || midi>96) {
      this.midi=0
      this.event=null
      this.expires=this.target=0
      return
    }
    if (midi!==this.midi) this.event={type:'guide',midi,at}
    this.midi=midi
    this.expires=Math.round(rate*.145)
    this.increment=hz(midi)/rate
    this.target=.009+.018*clamp(level*1.9)
  }
  process(left,right) {
    if (!this.open && !this.expires && this.level===0 && this.duck===1) return
    for(let i=0;i<left.length;i++) {
      if (this.open && !--this.open) this.depth=1
      if (this.expires && !--this.expires) this.target=this.midi=0
      this.duck+=(this.depth-this.duck)*(this.depth<this.duck?.00122:.00025)
      this.level+=(this.target-this.level)*(this.target>this.level?.0037:.00114)
      if (this.level<1e-6 && !this.target) this.level=0
      this.phase+=this.increment
      if(this.phase>=1) this.phase--
      const sample=this.level*Math.sin(this.phase*2*Math.PI)
      left[i]=clamp(this.duck*left[i]+sample,-.99,.99)
      right[i]=clamp(this.duck*right[i]+sample,-.99,.99)
    }
    if (this.depth===1 && this.duck>.99999) this.duck=1
    if (this.event && this.level>.0005) {
      const note=this.event
      this.event=null
      return note
    }
  }
}
