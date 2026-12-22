import { OUTPUT as R, clamp } from './pcm.mjs'
import { volume, hz } from './score.mjs'
import { instrument } from './samples.mjs'

const N = 4096
function periodic(partials) {
  const table = new Float32Array(N+1)
  for (let n=0;n<N;n++) {
    for (let h=0;h<partials.length;h++) table[n]+=Math.sin(n*2*Math.PI*(h+1)/N)*partials[h]
  }
  return table
}
const sine = periodic([1])
const pad = periodic([.775,.515,.355,.282,.193,.154,.085,.054,.03,.017,.009,.005])
// Seven beating peaks recur around each fundamental of the opening
// Dm7. Keep each oscillator independent, including its initial phase.
const spread = Float64Array.from([-23,-13,-4,0,4,13,22],cents=>2**(cents/1200))
// 16', 5 1/3', 8', 4', 2 2/3', 2', 1 3/5', 1 1/3' and 1'
// drawbars, plus quieter leakage from upper tone wheels. Read at half
// the key frequency so the subharmonic ranks can speak independently.
const organ = periodic([.034,.681,.23,.711,0,.325,0,.851,0,.263,0,.223,0,.065,0,.204,0,.093,0,.081,0,.053,0,.062])
const mellow = periodic([1,.27,.15,.078,.041,.027,.012,.01])
const reed = periodic([1,.18,.28,.14,.11,.055,.063,.032,.025])
function at(table,p) {
  const k = p|0, j = k & (N-1)
  return table[j]+(p-k)*(table[j+1]-table[j])
}

const pan = {bass:0,kick:0,hat:.42,snare:-.12,tambourine:-.55,piano:.1,lead:.08,arp:-.2}
const room = {chords:.58,bass:.051,kick:.035,hat:.13,snare:.33,tambourine:.27,piano:.32,lead:.5,arp:.36}
const samples = {live:'fingerbass', piano:'piano', house:'piano', strings:'strings'}

// Individual gate per played pitch. Percussion has a free tail and
// pitched voices fade over edits, including edits halfway through a chord.
export class Voice {
  constructor(bank,e,midi,index,len,seed) {
    this.lane=e.lane
    this.tone=e.tone
    this.wet=room[e.lane]
    this.amp=volume(e)
    this.decay=1
    this.ratio=1
    this.stereo=0
    this.side=index%2===0?1:-1
    this.upper=midi>45
    this.age=0
    this.gate=Math.round(e.length*len)
    this.attack=150
    this.tail=1800
    this.fade=0
    this.cut=0
    this.noise=seed|1
    this.inc=hz(midi)*N/R
    this.p=(seed*13&4095)
    this.q=(seed*31&4095)
    this.r=(seed*71&4095)
    this.bright=1
    this.lp=this.hp=this.prev=this.prev2=0
    this.ended=false
    let x=pan[e.lane]||0
    if (e.pitches.length>1) {
      this.amp/=Math.sqrt(e.pitches.length)
      x+=(index-(e.pitches.length-1)/2)*.155
    }
    let sample=samples[e.tone]
    switch (e.lane) {
      case 'kick': {
        sample=null
        this.amp*=e.tone==='club' ? .33 : .139
        this.p=0
        this.inc=(e.tone==='club'?49:53)*N/R
        this.attack=12
        this.gate=.32*R
        this.tail=850
        this.decay=.999735
        break
      }
      case 'hat':
        sample='hat'
        this.amp*=e.tone==='splash'?.074:.035
        this.attack=12
        this.gate=e.tone==='closed'?900:Math.max(1300,this.gate)
        this.tail=460
        if (e.tone==='splash') {
          this.gate=R*.62
          this.tail=R*.15
          this.decay=.999897
          this.wet=.43
        }
        break
      case 'snare':
        sample='snare'
        this.attack=10
        if(e.tone==='tom') {
          this.gate=.232*R
          this.tail=.125*R
          this.amp*=.111
          this.p=this.q=0
          this.decay=.99963
          this.wet=.41
          x=(midi-51)*.103
          break
        }
        this.gate=.25*R
        this.tail=1050
        this.amp*=e.tone==='clap' ? .088 : .124
        this.clap=instrument(bank,'clap',midi,seed%4)
        break
      case 'tambourine':
        this.attack=52
        this.amp*=e.tone==='shaker' ? .044 : .047
        this.gate=.173*R
        this.tail=740
        this.decay=.99943
        break
      case 'chords':
        if (e.tone==='organ') {
          this.attack=.016*R
          this.tail=.17*R
          this.amp*=.0238
        } else if (sample) {
          this.attack=e.tone==='strings'?3800:50
          this.tail=.19*R
          this.amp*=.24
        } else {
          this.attack=.45*R
          this.tail=.39*R
          this.amp*=.0288
          this.wet=.382
          this.stack=Float64Array.from(spread,(_,i)=>(seed*(i*127+31)+i*i*37)&(N-1))
          this.rates=spread.map((v,i)=>this.inc*v*(1+.000156*Math.sin(i*4.77+index*1.72)))
        }
        break
      case 'piano':
        this.attack=116+index*37
        this.tail=.142*R
        this.amp*=e.tone==='organ' ? .052 : e.tone==='house'?.072:.12
        this.decay=.99996
        break
      case 'bass':
        this.p=0
        this.attack=e.tone==='round'?427:445
        this.tail=e.tone==='round'?2600:3040
        this.amp*=e.tone==='round' ? .071 : .158
        this.decay=e.tone==='round'?.999945:.999963
        this.wet=e.tone==='round'?.18:.021
        break
      case 'arp':
        this.attack=220
        this.tail=4800
        this.amp*=.026
        this.decay=.99972
        x+=(seed%15-7)*.041
        break
      case 'lead':
        this.scoop=e.scoop?Math.min(.47*R,this.gate*.45):0
        this.attack=sample?35:this.scoop?.202*R:1540
        this.tail=.235*R
        this.amp*=sample ? .19 : .0327
        this.decay=e.tone==='pluck'?.99981:.999994
        break
    }
    this.sample=sample?instrument(bank,sample,midi,seed):null
    if (this.sample && this.lane==='hat') this.sample.speed*=.995+(seed%7)*.014
    this.left=Math.sqrt(1-x)
    this.right=Math.sqrt(1+x)
    this.detune=.003
  }
  release(frames=740) {
    if (this.cut) return
    this.cut=frames
    this.fade=frames
  }
  tick() {
    const n=this.age++
    if (n>=this.gate+this.tail || (this.cut && this.fade<=0)) {
      this.ended=true
      return 0
    }
    let env=n<this.attack?n/this.attack:n<this.gate?1:1-(n-this.gate)/this.tail
    if (this.stack && n<this.attack) env=1-(1-env)**3
    if (this.cut) env*=this.fade--/this.cut
    if (n>this.gate) env*=env
    const amp=env*this.amp
    this.amp*=this.decay
    let value=0
    if (this.sample) {
      const pos=n*this.sample.speed, i=pos|0
      const a=this.sample.samples
      if (i+1<a.length) value=(a[i]+(pos-i)*(a[i+1]-a[i]))*this.sample.amp
      else if (this.lane!=='bass' && this.tone!=='splash' && this.tone!=='tom') {this.ended=true;return 0}
    }
    const p=this.p, inc=this.inc
    this.p+=inc
    switch(this.lane) {
      case 'kick': {
        this.p+=inc*3.7*this.bright
        this.bright*=.9972
        this.noise=(Math.imul(this.noise,1664525)+1013904223)|0
        return amp*(at(sine,p)+this.bright*(.22*at(sine,2.04*p)+.13*this.noise/2147483648))
      }
      case 'snare': {
        if (this.tone==='tom') {
          this.p+=.33*inc*this.bright
          this.q+=1.534*inc
          this.bright*=.99875
          const membrane=at(sine,p)+.263*at(sine,this.q)+.21*at(sine,p*2.19)
          return amp*(membrane+.64*value)
        }
        const extra=this.clap?(this.clap.samples[n]||0)*this.clap.amp:0
        const right=this.clap?(this.clap.samples[n-369]||0)*this.clap.amp:0
        this.lp+=.46*(value-this.lp)
        this.stereo=amp*(extra-right)*.52
        return amp*(this.lp+extra*(this.tone==='clap'?3.44:.34))
      }
      case 'hat': {
        if (this.tone!=='splash') return value*amp
        this.noise=(Math.imul(this.noise,1664525)+1013904223)|0
        const noise=this.noise/2147483648
        this.lp+=.52*(noise-this.lp)
        this.hp+=.28*(this.lp-this.hp)
        const metal=at(sine,n*341.6)+.64*at(sine,n*564.74)+.7*at(sine,n*709)
        this.stereo=amp*(this.hp-this.lp)*.24
        return amp*(value*.93+(noise-this.lp)*(.53+.173*metal))
      }
      case 'tambourine': {
        // Two short noise bursts and a bank of inharmonic jingles.
        this.noise=(Math.imul(this.noise,1664525)+1013904223)|0
        const rnd=this.noise/2147483648
        this.lp+=.61*(rnd-this.lp)
        const high=rnd-this.lp
        const step=n-875
        const ring=at(sine,n*414)+at(sine,n*578.8)+at(sine,n*662.4)+at(sine,n*820.2)
        const burst=1+.61*clamp(1-Math.abs(step)/600)
        return amp*burst*(1.5*high+(this.tone==='shaker'?0:.121)*ring*(.5+rnd))
      }
      case 'bass': {
        this.bright*=.99941
        const first=at(sine,p), second=at(sine,2*p)
        if (this.tone==='round') {
          const pluck=clamp(1-n/5900)
          if (this.upper) return amp*(.73*first+(.25+.84*pluck)*second+.19*pluck*at(sine,3*p))
          return amp*(.74*first+.49*second+pluck*(.98*at(sine,p*4)+.36*at(sine,p*3)))
        }
        if (this.tone==='sub') return amp*(first+.12*second)
        if (this.tone==='pluck') return amp*(.85*first+.57*second+.6*this.bright*at(reed,p*2))
        const accent=at(sine,4*p)+.71*at(sine,6*p)+.56*at(sine,8*p)
        const bloom=clamp(n/13000)
        const attack=clamp(1-n/8000)
        return amp*((.27+.23*bloom)*first+.778*second+.105*at(sine,3*p)+value*.53+
          (.059+.211*this.bright)*accent+(.047+.169*attack)*at(reed,6*p))
      }
      case 'arp': {
        this.bright*=.99913
        const mod=at(sine,p*(this.tone==='bell'?2.71:2.003))
        const ping=at(sine,p+mod*(138+this.bright*851))
        return amp*(.89*ping+.19*at(sine,p*2.01)+.11*at(sine,3*p)+this.bright*.21*at(sine,p*6.015))
      }
    }
    if (this.lane==='piano' && this.tone==='house') {
      // A second, stretched set of partials adds the bright struck edge
      // of a dance piano. Slightly different string pairs fan out across
      // the stereo image without adding a second strike in mono.
      const color=at(sine,p*3.006)*.164+at(sine,p*4.023)*.134+at(sine,p*6.062)*.11+
        at(sine,p*7.092)*.092+at(sine,p*8.155)*.118+at(sine,p*10.26)*.081
      const twin=at(sine,p*2.002)*.107+at(sine,p*4.008)*.107+at(sine,p*6.118)*.115+
        at(sine,p*8.109)*.128+at(sine,p*9.147)*.103
      this.noise=(Math.imul(this.noise,1664525)+1013904223)|0
      const rnd=this.noise/2147483648
      this.lp+=.58*(rnd-this.lp)
      const air=clamp(1-n/5790)*(rnd-this.lp)*.217
      this.bright*=.99986
      const shine=.51+.84*this.bright
      this.stereo=amp*this.side*(shine*(color-twin)*.56+air*.43)
      return amp*(value*1.12+shine*(color+twin)*.63+.119*at(sine,p)+air)
    }
    if (this.sample) return amp*value
    if (this.tone==='organ') {
      this.bright*=.99974
      return amp*(at(organ,p*.5)+.42*this.bright*at(reed,3*p))
    }
    if (this.tone==='bell') return amp*(at(sine,p)+.32*at(sine,p*2.76))
    if (this.tone==='flute') return amp*at(mellow,p)
    if (this.tone==='pluck') return amp*at(mellow,p)
    if (this.stack) {
      let total=0
      for(let i=0;i<7;i++) {
        total+=at(pad,this.stack[i])
        this.stack[i]+=this.rates[i]
      }
      return amp*.314*total
    }
    const vibrato=.0056*clamp((n-4300)/9200)*at(sine,n*.446)
    let bend=vibrato
    if (n<this.scoop) {
      const t=clamp((n/this.scoop-.155)/.845)
      bend-=.265*(1-t*t*(3-2*t))
    }
    this.q+=inc*(1+this.detune+bend)
    this.p+=inc*bend
    const wave=at(mellow,p),twin=at(reed,this.q)
    this.stereo=amp*.148*(wave-twin)
    return amp*(.725*wave+.313*twin)
  }
}
