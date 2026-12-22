import { OUTPUT as R } from './pcm.mjs'
import { compile, lanes, drums, active, mod, stepSecs, newSong, atStep } from './score.mjs'
import { Voice } from './voice.mjs'
import { Mixer } from './mixer.mjs'

const group = (song,id) => JSON.stringify([
  active(song,id) && song.playing, song.layers[id], song.bpm,
  song.style, song.layers[id]?.pattern?null:song.chords
])
const meters = () => Object.fromEntries(lanes.map(id=>[id,0]))

// The audio callback owns time. Floating point boundaries are rounded
// once per event, avoiding cumulative drift at non-integral tempos.
export class Engine {
  constructor(bank={}, onTick=()=>{}) {
    this.bank=bank
    this.onTick=onTick
    this.fx=new Mixer()
    this.voices=[]
    this.revision=0
    this.step=-1
    this.frame=0
    this.next=0
    this.meters=meters()
    this.song=newSong()
    this.plan=compile(this.song)
    this.running=false
    this.len=stepSecs(this.song.bpm)*R
    this.takes=new Map()
    this.organFocus=false
    this.organAmount=1
    this.organBlend=this.treble=this.warm=0
    this.singer=null
    this.gain=1
  }
  setTake(id,take) {
    this.takes.set(id,take)
    if (this.takes.size>6) this.takes.delete(this.takes.keys().next().value)
  }
  queue(song,revision=this.revision+1,reset=false) {
    this.pending={song,revision,reset:reset||!!this.pending?.reset,plan:compile(song)}
  }
  commit() {
    const {song,plan,revision,reset}=this.pending
    this.pending=null
    const changed=new Set(lanes.filter(id=>reset || group(song,id)!==group(this.song,id)))
    const enter=this.running && !reset && drums.every(id=>!active(this.song,id)&&active(song,id)) &&
      song.playing && song.layers.snare.tone==='live' && song.style==='disco'
    if(reset || !song.playing || drums.some(id=>!active(song,id))) this.pickup=null
    if(enter && mod(this.step+1,16)>=8) this.pickup=this.step+1+16-mod(this.step+1,16)
    for (const v of this.voices) if (changed.has(v.lane)) v.release()
    if (reset) {
      this.step=-1
      this.next=this.frame
      this.takes.clear()
      this.fading=this.singer=null
      this.voices.length=0
      this.fx=new Mixer()
    }
    this.revision=revision
    this.song=song
    this.plan=plan
    this.len=stepSecs(song.bpm)*R
    this.fx.setTempo(song.bpm)
    this.organFocus=active(song,'bass')&&song.layers.bass.tone==='round'
      && !active(song,'piano') && !active(song,'arp')
    this.organAmount=active(song,'piano')?.76:active(song,'bass')?.93:1
    if(reset)this.organBlend=this.treble=this.warm=0
    this.running=song.playing && plan.events.length>0
    if (!this.running || reset) this.meters=meters()
    if (!this.running) this.next=this.frame
    if (changed.has('vocal')) {
      if (this.singer) {
        this.fading=this.singer
        this.fading.end=1440
        this.singer=null
      }
      if (song.playing && active(song,'vocal')) {
        const spec=song.layers.vocal, take=this.takes.get(spec.take)
        if (take) this.singer={take,spec,age:0,gain:10**(spec.gain/20),pos:0}
      }
    }
    return changed
  }
  trigger(e) {
    if (e.lane==='vocal') return
    if (e.lane==='kick') this.fx.sidechain=1
    const seed=(this.step*1297+97) & 0x7fffffff
    for (let i=0;i<e.pitches.length;i++) {
      if (this.voices.length>=96) this.voices.shift()
      const v=new Voice(this.bank,e,e.pitches[i],i,this.len,seed+i*43)
      v.drum=['kick','hat','snare','tambourine'].includes(v.lane)
      v.rotary=v.tone==='organ'
      v.echo=v.lane==='lead'?.13:v.lane==='arp'?.171:v.lane==='piano'?.054:0
      this.voices.push(v)
    }
  }
  boundary() {
    const wasRunning=this.running
    const changed=this.pending && this.commit()
    if (this.running) {
      if (!wasRunning) this.next=this.frame
      this.step++
      this.next+=this.len
      const hit=atStep(this.plan,this.step)
      // Catch sustained notes immediately on a patch change. Waiting for
      // a fresh 2-bar pad attack would leave the performer in silence.
      if (changed) for (const e of this.plan.events) {
        if (!changed.has(e.lane) || e.lane==='vocal') continue
        const elapsed=mod(this.step-e.at,this.plan.span)
        if (elapsed>0 && e.length-elapsed>=.45) this.trigger({...e,length:e.length-elapsed})
      }
      for (const e of hit) this.trigger(e)
      if (this.pickup!=null) {
        const n=this.pickup-this.step
        // When a live kit joins in the second half of a bar, play
        // a short descending pickup, then settle into the main pattern.
        if ([7,6,5,3,2,1].includes(n)) {
          const velocity=[0,.68,.52,.75,0,.93,.65,.52][n]
          this.trigger({lane:'snare',tone:'tom',pitches:[45+Math.round(n*1.51)],
            length:1.28,velocity,gain:this.song.layers.snare.gain})
        } else if (n<=0) {
          this.trigger({lane:'hat',tone:'splash',pitches:[49],length:5,velocity:.75,gain:this.song.layers.hat.gain})
          this.pickup=null
        }
      }
      if (this.singer) {
        const {spec,take}=this.singer
        const ix=mod(this.step-spec.pattern.offset,spec.pattern.size)
        this.singer.pos=ix*stepSecs(take.bpm)*24000
        this.singer.speed=.5*this.song.bpm/take.bpm
      }
    }
    this.onTick({step:this.step,frame:this.frame,revision:this.revision,playing:this.running,
      meters:this.meters,bpm:this.song.bpm})
    this.meters=meters()
  }
  vocalSample(v) {
    const pcm=v.take.sounds[v.spec.tone]||v.take.sounds.studio
    const k=v.pos|0
    const f=v.pos-k
    v.pos+=v.speed
    if (k<0 || k+1>=pcm.length) return 0
    const fade=Math.min(1,++v.age/1440,(v.end??1440)/1440)
    return v.gain*fade*(pcm[k]+(pcm[k+1]-pcm[k])*f)
  }
  process(left,right,lead) {
    const fx=this.fx, voices=this.voices
    for (let i=0;i<left.length;i++,this.frame++) {
      if ((this.running && this.frame>=Math.round(this.next)) || (this.pending && (!this.running || this.pending.reset))) this.boundary()
      let l=0,r=0,dl=0,dr=0,organ=0,room=0,echo=0,solo=0
      const meter=(i&7)===0
      for (let j=voices.length-1;j>=0;j--) {
        const v=voices[j]
        const sample=v.tick()
        if (v.ended) {
          voices[j]=voices[voices.length-1]
          voices.pop()
          continue
        }
        if (v.drum) { dl+=sample*v.left+v.stereo;dr+=sample*v.right-v.stereo }
        else if (v.rotary) organ+=sample
        else { l+=sample*v.left+v.stereo;r+=sample*v.right-v.stereo }
        if (lead && v.lane==='lead') solo+=sample
        echo+=sample*v.echo
        if (!v.rotary) room+=sample*v.wet
        if (meter && Math.abs(sample)>this.meters[v.lane]) this.meters[v.lane]=Math.abs(sample)
      }
      // Tuck the brighter drawbars behind a muted octave bass figure.
      // Open them back up as the fingered bass and percussion come in.
      this.organBlend+=(Number(this.organFocus)-this.organBlend)*.00053
      this.treble+=.12*(organ-this.treble)
      this.warm+=.12*(this.treble-this.warm)
      organ=this.organAmount*(organ+this.organBlend*(1.24*this.warm-organ))
      room+=organ*.45
      let vocal=this.singer?this.vocalSample(this.singer):0
      if (this.fading) {
        vocal+=this.vocalSample(this.fading)
        if (--this.fading.end<=0) this.fading=null
      }
      if (meter && Math.abs(vocal)>this.meters.vocal) this.meters.vocal=Math.abs(vocal)
      if (this.singer?.spec.tone==='coda') {
        const fade=1-clampRamp(this.singer.pos-this.singer.take.codaStart,7250)
        l*=fade;r*=fade;organ*=fade;dl*=fade;dr*=fade;room*=fade;echo*=fade;solo*=fade
      }
      fx.tick(l,r,organ,dl,dr,room,echo,vocal)
      this.gain+=((this.running?1:0)-this.gain)*.0026
      left[i]=fx.l*this.gain
      right[i]=fx.r*this.gain
      // An optional dry tap for the recorder, before panning and effects.
      if (lead) lead[i]=solo*this.gain
    }
  }
}

function clampRamp(n,length) {return Math.min(1,Math.max(0,n/length))}
