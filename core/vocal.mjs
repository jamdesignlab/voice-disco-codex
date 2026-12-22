import { INPUT as R, clamp } from './pcm.mjs'
import { analyse, inspect, transcribe, nearest, HOP } from './ear.mjs'
import { hz, scaleNotes, stepSecs } from './score.mjs'
import { octave, softenBed, smooth } from './colour.mjs'
import { coda } from './coda.mjs'

function normalize(input) {
  const x=new Float32Array(input.length)
  let dc=0,peak=0
  for (let i=0;i<x.length;i++) {
    dc+=.016*(input[i]-dc)
    const v=input[i]-dc
    peak=Math.max(peak,Math.abs(v))
    x[i]=v
  }
  if (!Number.isFinite(peak) || peak<.004) throw Error('No vocal detected. Try a little closer to the mic.')
  const gain=Math.min(48,.75/peak)
  for(let i=0;i<x.length;i++) x[i]*=gain
  return x
}

// Find successive pitch marks by waveform similarity near the measured
// fundamental. Analysis never leaves this worker. The output grain rate
// sets pitch independently of the read speed inside each grain (formants).
function marksFor(x,start,end,note,frames) {
  const ref=R/hz(note.heard)
  let mark=start
  for (let i=start;i<Math.min(start+ref,end);i++) if (x[i]>x[mark]) mark=i
  const marks=[]
  let lastPeriod=ref
  while (mark<end) {
    const instant=frames[Math.max(0,Math.round((mark-576)/HOP))]
    const reliable=instant?.confidence>.59 && Math.abs(instant.midi-note.heard)<1.8
    const expected=reliable ? R/instant.hz : ref
    let best=-Infinity,period=Math.round(expected)
    const half=Math.floor(.58*expected)
    for (let gap=Math.floor(.82*expected);gap<=1.19*expected;gap++) {
      let ab=0,energy=1e-8
      for (let j=-half;j<=half;j+=2) {
        const a=x[mark+j]||0,b=x[mark+j+gap]||0
        ab+=a*b
        energy+=a*a+b*b
      }
      const similarity=2*ab/energy-1.4*(gap/expected-1)**2
      if (similarity>best) {best=similarity;period=gap}
    }
    marks.push({mark,period:(period+lastPeriod)/2,bend:reliable?instant.midi-note.heard:0})
    mark+=period
    lastPeriod=period
  }
  return marks
}

function grain(x,out,start,end,marks,target,formant,softness) {
  const len=end-start
  const sum=new Float32Array(len), weights=new Float32Array(len)
  const base=R/hz(target)
  let k=0
  for(let y=marks[0].mark-start;y<len;) {
    const at=y+start
    while (k+1<marks.length && marks[k+1].mark-at<at-marks[k].mark) k++
    const mark=marks[k]
    const step=base*2**(-softness*mark.bend/12)
    const spread=Math.ceil(Math.max(mark.period/formant,step)*1.07)
    const mid=Math.round(y)
    for (let j=Math.max(-mid,-spread);j<=Math.min(spread,len-mid-1);j++) {
      const u=mark.mark+j*formant
      const index=Math.floor(u)
      const a=x[index]||0,b=x[index+1]||0
      const v=a+(b-a)*(u-index)
      const w=.5+.5*Math.cos(Math.PI*j/spread)
      sum[j+mid]+=v*w
      weights[j+mid]+=w
    }
    y+=step
  }
  for (let i=0;i<len;i++) {
    const w=weights[i]
    if (w<.06) continue
    const blend=clamp(Math.min(i,len-1-i)/185)*clamp(w/.45)
    out[start+i]+=(sum[i]/w-out[start+i])*blend
  }
}

// A continuously moving pitch track avoids restarting the voice at a
// bass note that happens to cross a sung vowel in a noisy recording.
function trackedSounds({voiced,air,frequency,hop},scale,highShift,register) {
  const pitch=frequency.map(f=>69+12*Math.log2(f/440))
  const targets=smooth(pitch,2).map(note=>nearest(note,scale))
  function sample(values,t) {
    const i=Math.min(values.length-1,Math.floor(t/hop))
    const a=values[i]
    return a+((values[i+1]??a)-a)*(t/hop-i)
  }
  const marks=[]
  let center=Math.round(R/frequency[0])
  while(center<voiced.length) {
    const period=R/sample(frequency,center)
    const half=Math.floor(.72*period)
    let best=-Infinity,shift=Math.round(period)
    for(let d=Math.floor(.8*period);d<=1.2*period;d++) {
      let ab=0,power=1e-5
      for(let j=-half;j<=half;j+=2){
        const a=voiced[center+j]||0,b=voiced[center+d+j]||0
        ab+=a*b
        power+=a*a+b*b
      }
      const score=(2*ab+1e-5)/power-1.6*(1-d/period)**2
      if(score>best){best=score;shift=d}
    }
    marks.push({center,shift})
    center+=shift
  }
  function render(shift,color,volume,third=false) {
    const rate=smooth(targets.map((target,i)=>{
      const offset=third?(scale[scale.indexOf(target)+2]??target)-target:shift
      const time=i*hop/R
      return hz(.55*target+.45*pitch[i]+offset)*(1+.0045*Math.sin(time*32)+.002*Math.sin(time*83))
    }),1)
    const sum=new Float32Array(voiced.length),power=sum.slice()
    let k=0
    for(let t=marks[0].center;t<sum.length;t+=R/sample(rate,t)) {
      while(k+1<marks.length && Math.abs(marks[k+1].center-t)<Math.abs(marks[k].center-t))k++
      const mark=marks[k],p=Math.floor(t)
      const extent=Math.max(Math.floor(.9*mark.shift/color),Math.ceil(.64*R/sample(rate,t)))
      for(let j=Math.max(-extent,-p);j<=Math.min(extent,sum.length-p-1);j++) {
        const r=mark.center+color*j,q=Math.floor(r),a=voiced[q]||0,b=voiced[q+1]||0
        const w=.5+.5*Math.cos(j*Math.PI/extent)
        sum[p+j]+=(a+(b-a)*(r-q))*w
        power[p+j]+=w
      }
    }
    for(let i=0;i<sum.length;i++)sum[i]=volume*sum[i]/Math.max(power[i],.15)+air[i]
    return sum
  }
  return {studio:render(0,1,1.19),high:render(highShift,1.23,1.82),
    low:render(register>=55?-12:-5,.89,1.16),third:render(0,1.018,1.26,true)}
}

function finish(x,kind) {
  let low=0,mid=0,amp=.025
  const result=new Float32Array(x.length)
  for (let i=0;i<x.length;i++) {
    low+=.046*(x[i]-low)
    mid+=.49*(x[i]-mid)
    const bright=kind==='high'?.33:.15
    const value=x[i]+bright*(x[i]-mid)-(kind==='high'?.46:.19)*low
    const power=value*value
    amp+=(power-amp)*(power>amp?.003:.00027)
    const gain=clamp((.13/(.014+Math.sqrt(amp)))**.63,.44,2.5)
    const double=(x[i-411]||0)*.138+(x[i-933]||0)*.083
    const fade=clamp(Math.min(i/185,(x.length-1-i)/480))
    result[i]=fade*.57*Math.tanh(1.85*gain*(value+double))
  }
  return result
}

export function produceVocal(pcm,song,id) {
  if (!(pcm instanceof Float32Array) || pcm.length>R*14.5) throw Error('Vocal is too long.')
  const original=normalize(pcm)
  const frames=analyse(original)
  const detail=inspect(original,song,frames)
  const take=transcribe(original,song,'vocal',detail)
  const scale=scaleNotes(song)
  const byLength=detail.notes.map(n=>n.midi).sort((a,b)=>a-b)
  const register=byLength[byLength.length>>1]
  const highShift=register<=58?12:register<66?7:0
  const focus=softenBed(original,frames,register)
  const x=focus?.voiced??original
  const {studio,high,low,third}=focus?trackedSounds(focus,scale,highShift,register):
    {studio:x.slice(), high:highShift===12?octave(x):x.slice(), low:x.slice(), third:x.slice()}
  if(!focus)for (const n of detail.notes) {
    const start=Math.round(n.start*R),end=Math.round(n.end*R)
    const marks=marksFor(x,start,end,n,frames)
    if (marks.length<3) continue
    const goal=n.midi
    const harmony=scale[scale.indexOf(n.midi)+2]??goal
    grain(x,studio,start,end,marks,goal,1,.27)
    grain(x,third,start,end,marks,harmony,1.018,.29)
    if (highShift!==12 || n.confidence>.79 || (n.confidence>.606 && Math.abs(goal-register)<6))
      grain(x,high,start,end,marks,goal+highShift,1.167,.38)
    grain(x,low,start,end,marks,goal-(register>=55?12:5),.89,.35)
  }
  for (let i=0;i<x.length;i++) third[i]=studio[i]*.79+third[i]*.55
  const sounds={}
  const first=detail.notes[0],last=detail.notes.at(-1)
  // Include unvoiced onsets and final consonants. Do not cut a syllable
  // from a take just because its first stable pitch is late.
  const begin=Math.max(0,Math.round((first.start-.148)*R))
  const stop=Math.min(x.length,Math.round((last.end+.18)*R))
  const samplesPerStep=stepSecs(song.bpm)*R
  let size=take.size
  if (stop-begin>size*samplesPerStep*1.08 && size<64) size*=2
  const len=Math.min(stop-begin,Math.round(samplesPerStep*size)-24)
  for (const [kind,a] of Object.entries({studio,high,low,harmony:third,natural:original})) {
    sounds[kind]=finish(a.subarray(begin,begin+len),kind)
  }
  const ending=coda(song,x,detail.notes,begin,size,sounds)
  sounds.coda=ending.pcm
  return {...take,id,size,sounds,highShift,ending:ending.events,codaStart:ending.start}
}
