import { INPUT as R, clamp } from './pcm.mjs'
import { hz, scaleNotes, stepSecs } from './score.mjs'

export const HOP = 240
export const WINDOW = 1152
const N = WINDOW/3
const minLag = 9, maxLag = 107
const median = a => a.slice().sort((x,y)=>x-y)[a.length>>1]

export function energy(x) {
  let e=0
  for (let i=0;i<x.length;i++) e+=x[i]*x[i]
  return Math.sqrt(e/x.length)
}

// Low-pass before decimation, then attenuate the sub-bass. The strongest
// short-lag normalized correlation estimates the fundamental even when
// a vowel's second harmonic is louder than the note being sung.
export class Ear {
  x = new Float32Array(N)
  corr = new Float64Array(maxLag+2)
  measure(samples, offset=0) {
    const {x,corr}=this
    let low=0, power=0, raw=0, prev=0, lp=0
    for (let i=0;i<N;i++) {
      const j=offset+i*3
      const a=samples[j], b=samples[j+1], c=samples[j+2]
      const filtered=(a+2*b+c)*.25
      raw+=filtered*filtered
      low+=.122*(filtered-low)
      const high=filtered-low
      lp+=.15*(high-lp)
      x[i]=high-.62*lp-.22*prev
      prev=high
      power+=x[i]*x[i]
    }
    const rms=Math.sqrt(raw/N)
    if (rms<.0016) return {rms,hz:0,midi:0,confidence:0}
    let left=power,right=power
    for (let lag=1;lag<=maxLag+1;lag++) {
      left-=x[N-lag]**2
      right-=x[lag-1]**2
      if (lag<minLag-1) continue
      let dot=0
      for (let i=0;i<N-lag;i++) dot+=x[i]*x[i+lag]
      corr[lag]=2*dot/(left+right+1e-14)
    }
    let best=0, pick=0, confidence=0
    for (let lag=minLag;lag<=maxLag;lag++) {
      const a=corr[lag-1],b=corr[lag],c=corr[lag+1]
      if (b<a || b<=c || b<.34) continue
      const delta=.5*(a-c)/(a+c-2*b)
      const q=b+.25*(c-a)*delta
      // Resolve octave aliases in favor of the shorter credible period.
      if (q>best+.092) {pick=lag+delta;best=q;confidence=Math.min(1,q)}
    }
    if (!pick) return {rms,hz:0,midi:0,confidence:0}
    const frequency=R/(3*pick)
    return {rms,hz:frequency,midi:69+12*Math.log2(frequency/440),confidence}
  }
}

// Ten millisecond frames serve both live read-out and take transcription.
export function analyse(x) {
  const ear=new Ear(), frames=[]
  for (let i=0;i+WINDOW<=x.length;i+=HOP) frames.push({...ear.measure(x,i),center:i+WINDOW/2})
  return frames
}
export const nearest = (n,scale) => scale.reduce((m,c)=>Math.abs(n-c)<Math.abs(n-m)?c:m,scale[0])

export function registerShift(lane,medianMidi) {
  if (lane==='bass') return 12*Math.round((38-medianMidi)/12)
  if (lane==='lead') return 12*clamp(Math.round((76-medianMidi)/12),-1,2)
  if (lane==='piano') return 12*clamp(Math.round((62-medianMidi)/12),-1,2)
  return 0
}

function stableFrames(frames) {
  const floor=Math.max(.0028,...frames.map(f=>f.rms*.046))
  return frames.map((frame,i)=>{
    const freq=[]
    for (let j=Math.max(0,i-3);j<=Math.min(frames.length-1,i+3);j++) {
      const f=frames[j]
      if (f.confidence>=.53 && f.rms>floor) freq.push(f.midi)
    }
    if (freq.length<3 || frame.rms<floor*.76) return 0
    return median(freq)
  })
}

export function inspect(x, song, frames=analyse(x)) {
  const pitch=stableFrames(frames)
  const scale=scaleNotes(song)
  const groups=[]
  let last
  for (let i=0;i<pitch.length;i++) {
    const value=pitch[i]
    if (!value) continue
    const frame=frames[i]
    const midi=nearest(value,scale)
    const sustain=last && i-last.end<=7 && (midi===last.midi || Math.abs(value-last.midi)<.64)
    if (sustain) {
      last.end=i
      last.values.push(value)
      last.level=Math.max(last.level,frame.rms)
      last.strength+=frame.confidence
    } else {
      last={start:i,end:i,midi,values:[value],level:frame.rms,strength:frame.confidence}
      groups.push(last)
    }
  }
  const kept=[]
  for (const g of groups) {
    const n=g.values.length
    if (n<5) continue
    const previous=kept.at(-1)
    g.measured=median(g.values)
    g.midi=nearest(g.measured,scale)
    if (previous && previous.midi===g.midi && g.start-previous.end<12) {
      const bridge=frames.slice(previous.end,g.start).every(f=>f.rms>Math.min(previous.level,g.level)*.15)
      if (bridge) {
        previous.values.push(...g.values)
        previous.end=g.end
        previous.measured=median(previous.values)
        previous.strength+=g.strength
        previous.level=Math.max(g.level,previous.level)
        continue
      }
    }
    kept.push(g)
  }
  const voiced = kept.filter(g=>g.values.length>=8)
  const notes = voiced.map((g,i)=>{
    const begin=Math.round(Math.max(0,frames[g.start].center-HOP))
    const end=Math.min(frames[g.end].center+HOP,x.length,frames[voiced[i+1]?.start]?.center-HOP || x.length)
    return {midi:g.midi,heard:g.measured,level:g.level,confidence:g.strength/g.values.length,
      start:begin/R,end:end/R,seconds:(end-begin)/R}
  })
  const coverage=notes.reduce((s,n)=>s+n.seconds,0)/(x.length/R)
  const steady=notes.filter(n=>n.confidence>.815 && n.seconds>.145)
  const longest=steady.reduce((s,n)=>Math.max(s,n.seconds),0)
  // Speech often contains one long vowel. Require stable pitch across
  // a substantial portion of the phrase before bypassing Codex.
  const tonal=steady.reduce((s,n)=>s+n.seconds,0)/(x.length/R)
  const automatic=coverage>.725 && ((longest>.46 && tonal>.385) || (steady.length>=3 && tonal>.76))
  return {notes,frames,coverage,automatic}
}

// Repeated syllables need fresh attacks even at one pitch. A smoothed
// high-frequency envelope emphasizes the consonant at each re-strike.
export function strikes(x,frames) {
  const curve=frames.map(f=>{
    let power=0
    for (let j=f.center-360;j<f.center+360;j++) {
      const slope=x[j]-2*x[j-1]+x[j-2]
      power+=slope*slope
    }
    return Math.sqrt(power/720)
  })
  const peaks=[], top=Math.max(0,...curve)
  for (let i=0;i<curve.length;i++) {
    const level=curve[i]
    if (level<.22*top || level<.00014) continue
    const start=Math.max(0,i-9)
    if (level<Math.max(...curve.slice(start,i+10))) continue
    // Ignore a much softer breath or mouth noise just before a fresh
    // attack. Equally articulated sixteenths can still both get through.
    if (level<.61*Math.max(...curve.slice(i+10,i+17))) continue
    if (peaks.length && (i-peaks.at(-1)<13 || level<1.52*Math.min(...curve.slice(peaks.at(-1),i)))) continue
    peaks.push(i)
  }
  return peaks.map(i=>frames[i].center/R)
}

// Estimate the key release from the voiced middle of each syllable.
// A fixed fraction of the interval loses the difference between an
// accented stab and a longer hold. Roll off bass and the sharp consonant,
// then look for two frames below one third of the attack's energy.
function strikeLengths(x,frames,peaks,step) {
  const power=frames.map(f=>{
    let low=0,low2=0,high=0,high2=0,square=0
    for (let j=f.center-420;j<f.center+420;j++) {
      const v=x[j]
      low+=.085*(v-low)
      low2+=.085*(v-low-low2)
      high+=.303*(v-low-low2-high)
      high2+=.303*(high-high2)
      square+=high2*high2
    }
    return square
  })
  const index=t=>Math.round((t*R-WINDOW/2)/HOP)
  return peaks.map((t,i)=>{
    const start=Math.max(0,index(t)-2)
    const end=peaks[i+1]===undefined?power.length:Math.max(start+1,index(peaks[i+1])-2)
    let top=start
    for(let j=start+1;j<Math.min(end,start+10);j++)if(power[j]>power[top])top=j
    const threshold=power[top]/3
    let j=top
    while(j+1<end && (power[j]>threshold || power[j+1]>threshold))j++
    const delta=j>top && power[j-1]>threshold && power[j]<threshold?
      (threshold-power[j])/(power[j-1]-power[j]):0
    return clamp((j-start+2-delta)*HOP/R,.61*step,2.4*step)
  })
}

export function transcribe(x,song,lane,analysis=inspect(x,song)) {
  const step=stepSecs(song.bpm)
  const detected=analysis.notes
  const top=Math.max(0,...detected.map(n=>n.level))
  const center=median(detected.map(n=>n.midi))
  const candidates=detected.filter((n,i)=>{
    const before=detected[i-1],after=detected[i+1]
    const outlier=before && after && n.seconds<.34 && before.midi-n.midi>7 && after.midi-n.midi>7
    const lowLeak=center-n.midi>=8 && n.level<top*.61 && (n.confidence<.8||outlier||
      (lane==='lead' && n.seconds<.18 && n.confidence<.89))
    return n.level>top*.12 && n.confidence>.56 && !lowLeak
  })
  const good=[]
  for(const n of candidates) {
    const last=good.at(-1)
    if (lane==='lead' && last?.midi===n.midi && n.start-last.end<.057 && Math.min(last.seconds,n.seconds)<.145) {
      last.end=n.end
      last.seconds=last.end-last.start
      last.level=Math.max(last.level,n.level)
    } else good.push({...n})
  }
  // A faint backing note in the 140 ms input pre-roll can precede the
  // singer. Only reject a short, quiet pickup followed by a held note.
  if (lane==='lead' && good.length>1 && good[0].seconds<.149 &&
    good[0].level<.39*good[1].level && good[1].seconds>.34) good.shift()
  // A note peeking into the window after four full bars belongs to
  // the next phrase. Do not squeeze the preceding bars to include it.
  if (lane==='lead' && good.length>1 && good.at(-1).start-good[0].start>=64*step &&
      good.at(-1).seconds<1.25*step) good.pop()
  if (!good.length || good.reduce((s,n)=>s+n.seconds,0)<.17) throw Error('No sustained note. Try again closer to the mic.')
  const register=median(good.map(n=>n.midi))
  const shift=registerShift(lane,register)
  if (lane==='piano') {
    const peaks=strikes(x,analysis.frames)
    if (peaks.length>=3) {
      const notes=[]
      const lengths=strikeLengths(x,analysis.frames,peaks,step)
      const midi=clamp(register+shift,24,96)
      for (const [i,time] of peaks.entries()) {
        const pos=(time-peaks[0])/step
        // If two flanking hits agree on an even span, resolve a close
        // midpoint tie in favor of the steady rhythm.
        let at=Math.round(pos)
        if (i && peaks[i+1] && notes.length) {
          const midpoint=(notes.at(-1).at+Math.round((peaks[i+1]-peaks[0])/step))/2
          if (Number.isInteger(midpoint)&&Math.abs(pos-midpoint)<.61) at=midpoint
        }
        if (at>=16 || notes.at(-1)?.at===at) continue
        const duration=lengths[i]
        notes.push({at,midi,length:duration/step,velocity:.91,heard:register,hz:hz(midi),duration})
      }
      return {size:16, notes,bpm:song.bpm,shift,coverage:analysis.coverage}
    }
  }
  const notes=[]
  let end=0
  const from=good[0].start
  const length=(good.at(-1).end-from)/step
  // Gently fit a phrase just past a bar line. Preserve rests within it.
  const size=[16,32,64].find(span=>length<=span*1.10) || 64
  const factor=Math.min(1,size/length)
  const positions=good.map(g=>factor*(g.start-from)/step)
  // Prefer eighths for sustained melodic phrases if the onsets group
  // around them. Keep sixteenths for syncopation and quick ornaments.
  const onEighth=positions.filter(v=>Math.abs(v-2*Math.round(v/2))<.76).length
  const grid=lane==='lead' && good.length>=4 && onEighth>=.7*good.length &&
    good.every(g=>g.seconds>1.38*step)?2:1
  for (const g of good) {
    const at=Math.max(0,grid*Math.round(factor*(g.start-from)/(grid*step)))
    if (at>=size) break
    const previous=notes.at(-1)
    if (previous?.at===at) {
      if (previous.duration>=g.seconds) continue
      notes.pop()
    }
    const last=notes.at(-1)
    if (last) last.length=Math.min(last.length,at-last.at)
    const midi=clamp(g.midi+shift,24,96)
    const scale=grid===2?.5:4
    end=Math.min(size,at+Math.max(grid===2?2:.55,Math.round(factor*g.seconds/step*scale)/scale))
    notes.push({at,midi,length:end-at,velocity:.68+.32*Math.sqrt(g.level/top),
      heard:g.heard,hz:hz(midi),duration:g.seconds})
  }
  return {size,notes,bpm:song.bpm,shift,coverage:analysis.coverage}
}
