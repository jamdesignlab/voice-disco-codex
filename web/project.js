import { mod, active } from '../core/score.mjs'
import { clamp } from '../core/pcm.mjs'

const tau=Math.PI*2
const {sin,cos,exp}=Math
export function atmosphere(song,beat,time,mic,still) {
  const bass=active(song,'bass')
  const clock=still ? 4.3 : beat
  const pulse=still ? .43 : exp(-mod(clock,1)*3.1)
  // Interleaved cycles are fitted to cool and warm projection stills.
  // They free-run on the musical clock, with no dependency on a clip.
  const moving=.36-.32*cos(tau*clock/38)+.17*sin(tau*clock/56-.13)
    -.375*sin(tau*clock/32-.23)
  const warm=song.palette==='warm'?1:song.palette==='cool'?0:
    clamp(moving*(bass?1:.075)+.035*mic)
  return {time,warm,clock,pulse,bass:bass?1:0,mic}
}

// Positions are in camera space. z decreases by the same distance on
// each sixteenth. Longer notes occupy more of the tunnel. Every lane
// is generated from the score, including custom patterns and mic input.
export function project(scene,plan,step,batches,aspect,live) {
  const {time,warm,pulse,clock}=scene
  const {block,bubble,light,disc}=batches
  const tight=clamp(aspect/1.48,.49,1)
  const flash=(x,y,z,r,intensity=1,hot=false)=>{
    if (z<2 || z>44) return
    const f=hot?1:warm
    light.push(x/z,y/z,r/z,.15+.85*f,.82-.27*f,1-.62*f,intensity)
  }
  for (let j=0;j<16;j++) {
    const az=tau*j/16+.013*sin(time*.35)
    const d=.374+.022*cos(time*.4+az*2)
    const size=j%4===0?.037:j%2===0?.024:.017
    const lum=.16+.63*clamp((.5+.5*cos(az-clock*.49))**8)
    light.push(cos(az)*d*tight,sin(az)*d,size,.8,.93,1,-lum)
  }
  for (const e of plan.segments??plan.events) {
    const behind=e.lane==='chords' && e.tone==='synth'?32:22
    const first=mod(e.at-step+behind,plan.span)-behind
    const n=e.pitches[0]
    const intensity=clamp(.5+e.velocity*.5+e.gain*.025,.35,1.15)
    for (let s=first;s<145;s+=plan.span) {
      if (e.lane==='chords' && step+s<-.01) continue
      const z=e.lane==='chords'?(e.tone==='synth'?8.14+s*.33:4.58+s*.384):4.05+s*(e.lane==='piano'?.421:.664)
      const depthExtent=e.lane==='chords'?Math.min(3.04,e.length*.19):
        e.lane==='lead'||e.lane==='vocal'?Math.min(9.4,e.length*.66):0
      if (z+depthExtent<1.32 || z>100) continue
      const glow=exp(-Math.abs(s)*.95)*intensity
      switch(e.lane) {
        case 'chords':
        case 'piano': {
          const pad=e.lane==='chords'
          const x=(2.89+sin(s*.037)*.075)*tight
          const y=1.077+sin(.093*s)*.071
          const count=e.pitches.length
          const spacing=pad?.132:.165
          const length=pad?Math.min(1.52,e.length*.095):.113+e.length*.061
          for (let j=0;j<count;j++) {
            const off=(j-(count-1)*.5)*spacing
            const u=x-off*.42, v=y+off
            const bright=j===count-1 ? .128 : .018
            block.push(u,v,z+(pad?length-.18:0),pad?.251:.267,pad?.067:.065,length,
              -.063,.025,-.67,1,(pad?.396:.78)+bright,(pad?.225:.65)+bright,.19,.63,.061+glow*.53+bright)
          }
          if (pad) {
            const edge=Math.max(z+.82,3.66)
            if(z+length*2>3.55&&z<8.2) {
              const a=.88*clamp((8.2-z)/3.65)*clamp((z+2*length-3.55)/.93)
              light.push((x-.22)/edge,(y+.293)/edge,1.06/edge,.11+.88*warm,.71+.172*warm,1-.27*warm,a*.99)
            }
          } else if (glow>.45) flash(x-.19,y+.185,z,.37,.19+.38*glow)
          break
        }
        case 'bass': {
          const x=(n%12*.033-.11+(n>=48?-.87:1.11))*tight
          const y=-1.52+.012*(n-40)
          const length=Math.min(.74,e.length*.212)
          block.push(x,y,z,.186,.051,length,-.04,0,-x*.19,.017+.3*warm,.697+.158*warm,1,.51,.68,.084+.31*glow)
          if (z<18) flash(x,y,z,.54,.081+.263*glow)
          break
        }
        case 'arp': {
          const x=-2.89*tight
          const y=1.387+.0125*(n-77)+.051*sin(s*.056)
          const width=.382+e.velocity*.049
          bubble.push(x,y,z,width,.026,.101,.14,.1,.216,.65+.32*warm,1,.357,0,.62,.16+.29*glow)
          if (z<14) light.push(x/z,y/z,.53/z,1,.95,.23,.19+.35*glow)
          break
        }
        case 'tambourine': {
          const x=-3.24*tight, y=.382+.095*(e.velocity-.55)
          bubble.push(x,y,z,.154,.222,.102,-.09,.46,.14,1,.69,.66-.34*warm,0,.21,.114+.24*glow)
          break
        }
        case 'snare': {
          const x=-3.15*tight,y=.023
          const spin=.48*cos(.35*step+e.at*.064)
          disc.push(x,y,z,.297,.432,.058,-.09,.44+spin,.13,1,.682,.142,0,.91,.21+.18*glow)
          if (glow>.17) flash(x+.08,y-.045,z,.39,.49*glow,true)
          break
        }
        case 'hat':
          bubble.push(-3.07*tight,-.678,z,.199,.345,.131,.12,-.53,-.38,.98,.361,.154,0,.55,.15+.36*glow)
          break
        case 'kick': {
          const y=-1.69
          bubble.push(0,y,z,.479,.301,.347,0,0,0,.16+.66*warm,.53+.35*warm,1,0,.83,.2+glow*.55)
          if (z<22) flash(0,y+.14,z,1.09,.27+.56*glow)
          break
        }
        case 'lead':
        case 'vocal': {
          const vocal=e.lane==='vocal'
          const slices=Math.min(24,Math.max(1,Math.ceil(e.length*1.68)))
          const flow=s*.099+time*.57+.69
          const side=vocal?1:-1
          for(let j=0;j<slices;j++){
            const dz=j*.392
            const depth=z+dz
            if(depth<1.32) continue
            const x=(side*(.12+.67*sin(flow+j*.071)+.024*(n-(vocal?52:76)))+(vocal?0:2.01*warm))*tight
            const y=1.93+.19*cos(flow+j*.081)+.011*(n-(vocal?52:76))
            const beam=clamp(warm*1.26+glow*.28+.11*sin(.16*s))
            if (vocal) {
              bubble.push(x,y,depth,.147,.156,.35,0,0,0,1,.53,.89,0,1,.34+.49*glow)
            } else {
              block.push(x,y,depth,.122+.057*warm,.254,.121,-.11,.05*side,.48*cos(flow+j*.03),
                .17+.68*beam,.12+.6*beam,.93,.41,.69,.041+.53*beam)
            }
            if (!(j%4)) flash(x,y,depth,.73,.072+beam*.28,vocal)
          }
          if (z<30) flash((side*(.12+.67*sin(flow))+(vocal?0:2.01*warm))*tight,1.94,z,.86,.27+.22*glow)
          break
        }
      }
    }
  }
  // Before the drums enter, pale pulses mark the bass runway. Once
  // there is a kick, the kick notes themselves take their place.
  if (scene.bass && !plan.events.some(e=>e.lane==='kick')) {
    for (let j=mod(-step+3,4)-3;j<96;j+=4) {
      const z=4.05+j*.664
      const a=clamp(.83-j*.025)
      const x=.021*sin(j*.16)
      const size=clamp((z-10.21)/3.58)
      if (!size) continue
      bubble.push(x,-1.69,z,.438*size,.147*size,.264*size,0,0,0,.046+.74*warm,.43+.47*warm,1,0,.57,.098+.32*warm)
      light.push(x/z,-1.63/z,.74/z,.22+.76*warm,.82,.99,(.08+a*.22)*size)
    }
  }
  // During capture the blue lead grows out of the vanishing point.
  // Position is taken from microphone time, even before playback starts.
  const stream=live?.stream
  if (stream?.trail?.length && stream.lane) {
    let i=0
    const first=stream.trail[0].at
    const voice=stream.lane==='vocal'
    for (const sample of stream.trail) {
      const age=stream.now-sample.at
      const length=Math.min(7,sample.at-first)
      const z=30-length*3.37+age*1.85
      const phase=.37*time+.056*i++
      const y=1.89+.22*cos(phase)+.021*(sample.midi-(voice?53:76))
      const x=(voice?1:-1)*(.37+.56*sin(phase)+.04*sin(2*phase))*tight
      const intensity=.09+.34*sample.level+.14*warm
      if (voice) bubble.push(x,y,z,.19,.18,.27,0,0,0,1,.44,.8,0,.72,intensity)
      else if (stream.lane==='piano') block.push(2.6*tight,1.28,z,.21,.079,.158,0,0,-.53,1,.81,.45,.2,.61,intensity)
      else block.push(x,y,z,.13,.239,.106,.01,.14,.34*sin(phase),.13+.59*warm,.1+.53*warm,.96,.4,.72,intensity)
      if (age<.095 && stream.lane!=='piano') flash(x,y,z,.78,.55+sample.level*.25,voice)
    }
  }
  if (live?.hz && live.level>.015) {
    const tilt=clamp(Math.log2(live.hz/220),-1.35,1.35)
    const x=.15*tilt*tight,y=.055+.031*sin(time*2)
    light.push(x,y,.075+.08*scene.mic,.7,1,1,.4+.56*pulse)
    bubble.push(x*5,y*5,5,.069,.069,.069,0,0,0,1,.97,.89,0,1,1)
  }
}
