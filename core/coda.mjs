import { INPUT as rate, clamp } from './pcm.mjs'
import { hz, parseChord, stepSecs } from './score.mjs'

const tau=Math.PI*2
const ease=t=>{const x=clamp(t);return x*x*(3-2*x)}

// Estimate a vowel's harmonic envelope from several periods of the
// recorded take. No phonemes, lyrics or other person's voice are stored.
function spectrum(input,note,where) {
  const width=rate/hz(note.heard)
  const length=Math.round(width*6)
  const count=18
  const power=new Float64Array(count)
  for (const fraction of [where-.071,where,where+.071]) {
    const center=(note.start+note.seconds*fraction)*rate
    const start=Math.round(center-length/2)
    for(let j=0;j<count;j++) {
      const increment=tau*(j+1)/width
      let re=0,im=0
      for (let k=0;k<length;k++) {
        const v=(input[start+k]||0)*(.5-.5*Math.cos(tau*k/length))
        re+=v*Math.cos(increment*k)
        im-=v*Math.sin(increment*k)
      }
      power[j]+=Math.sqrt(re*re+im*im)/length
    }
  }
  const peak=Math.max(...power,1e-6)
  const breath=[1,.54,.14,.085,.04,.045,.033,.026,.031,.021,.013,.009,.008,.006,.005,.004,.003,.002]
  return power.map((a,i)=>(.66*(a/peak)**1.12+.34*breath[i])/(1+.04*i*i))
}

// Vary the mouth resonances through the held note. Moving a single
// wavetable by an octave would also move its resonances by an octave.
function vowelTable(harmonics,frequency,register,position) {
  const table=new Float32Array(2049)
  const weights=[]
  const peak=(d,w)=>1/(1+(d/w)**2)
  const closure=ease((position-.77)/.23)
  const low=(register?424:311)-(register?79:24)*position
  const mid=(register?962:897)-156*position
  for(let i=0;i<harmonics.length;i++) {
    const h=i+1, f=h*frequency
    const nasal=peak(f-246,97)*.8+peak(f-1230,112)*.18
    const bottom=(register?.56:.51)*peak(f-low,105)
    const upper=(register?.52-.32*position:.13)*peak(f-mid,173)
    const edge=.039*peak(f-2670,357)+.015*peak(f-3811,329)
    const source=(harmonics[i]||0)*(.24+.087*(1-position))
    const vowel=(h===1?(register?.32:.58):0)+bottom+upper+edge+source
    weights.push((vowel*(1-.82*closure)+nasal*.86*closure)/(1+.008*i*i))
  }
  let energy=0
  for(let j=0;j<2048;j++) {
    let v=0
    for(let i=0;i<weights.length;i++) {
      const h=i+1
      v+=Math.sin(tau*h*j/2048+.53*i*i+.83*register*i)*weights[i]
    }
    energy+=v*v
    table[j]=v
  }
  return table.map(v=>v/Math.sqrt(energy/2048))
}

const positions=[0,.273,.506,.675,1]
function singer(source,offset,time,notes,colors,register,delay,amount) {
  const increment=2048/rate
  let phase=947*register
  const changes=positions.slice(1,-1).map(v=>v*time)
  const tables=colors.map((h,i)=>vowelTable(h,hz(notes[Math.min(3,i)]+12*register),register,i/4))
  let random=(918701+register*837)|0
  let noise=0,low=0
  for(let i=offset;i<source.length;i++) {
    const t=(i-offset)/rate
    if(t>=time) break
    random=(Math.imul(random,1664525)+1013904223)|0
    const air=random/2147483648
    noise+=.48*(air-noise)
    low+=.22*(noise-low)
    let melody=notes[0], boundary=1, age=t-delay
    for (let k=0;k<changes.length;k++) {
      const dt=t-delay-changes[k]+.026*Math.sin(2*k+register)
      const glide=.093+.023*((k+register)%3)
      melody+=(notes[k+1]-notes[k])*ease(dt/glide+.5)
      boundary=Math.min(boundary,Math.abs(dt)/.091)
      if (dt>0) age=dt
    }
    const vibrato=(.032+.095*ease(age/.21))*Math.sin(tau*(4.7+.41*register)*t+register+.89*Math.sin(t*7.2))
    const bend=-2.47*(1-ease((t-delay)/.211))+.103*Math.sin(t*4.1+register)+.087*Math.sin(9*t+register)
      -2.134*ease((t-time+.462)/.47)-.137*(1-ease(age/.135))-.141*(1-register)*ease((t-.55)/.117)
      +.04*register+.061*Math.sin(t*22.9+register*1.05)+.021*Math.sin(t*91.33+register*1.3)
    const midi=melody+register*12+vibrato+bend
    const attack=ease((t-delay)/.136)
    const decay=1-ease((t-.703*time)/(.297*time))
    const lead=register?.84+.34*ease((t-.37)/1.17):.78+.39*(1-ease((t-1.14)/.74))
    const envelope=lead*attack*decay*(.851+.102*Math.sin(t*3.8+register)+.094*Math.sin(9*t+register*1.5))*(.73+.27*ease(boundary))
    phase=(phase+hz(midi)*increment)%2048
    const p=Math.floor(phase)
    const movement=clamp(t/time+.027*Math.sin(t*4.92-register)+.025*Math.cos(t*7.3))*(tables.length-1)
    const q=Math.min(tables.length-2,Math.floor(movement))
    const a=tables[q],b=tables[q+1]
    const x=a[p]+(a[p+1]-a[p])*(phase-p)
    const y=b[p]+(b[p+1]-b[p])*(phase-p)
    source[i]+=amount*envelope*(x+(y-x)*(movement-q)+(.063+.086*ease((t-time+.72)/.54))*(noise-low))
  }
}

// A playable choice for a held, two-register ending. The run uses scale
// degrees five to two of the current key and the singer's own final vowel.
export function coda(song,input,notes,begin,size,sounds) {
  const step=stepSecs(song.bpm)
  const end=Math.round(step*size*rate)-24
  const pcm=new Float32Array(end)
  const center=notes.map(n=>n.midi).sort((a,b)=>a-b)[notes.length>>1]
  const options=notes.filter(n=>n.seconds>=.18 && Math.abs(n.midi-center)<8 && n.confidence>.6)
  const chosen=options.at(-1)??notes.at(-1)
  const start=Math.round(clamp(chosen.start+chosen.seconds*.37-begin/rate,.06,.79*end/rate)*rate)
  const seconds=Math.min((end-start)/rate,26.1*step)
  const root=parseChord(song.key.split(' ')[0]).root
  const base=root+12*Math.round((center-root-1)/12)
  const row=[7,5,song.key.endsWith('minor')?3:4,2].map(v=>v+base)
  const harmonics=[.18,.35,.53,.7,.83].map(where=>spectrum(input,chosen,where))
  for(let i=0;i<Math.min(end,sounds.studio.length);i++) {
    const blend=1-ease((i-start)/(.193*rate))
    const pitched=(sounds.high[i-206]||0)*.67
    pcm[i]=blend*(sounds.studio[i]*.72+pitched)
  }
  singer(pcm,start,seconds,row,harmonics,0,0,.077)
  singer(pcm,start,seconds,row,harmonics,1,.054,.052)
  const events=row.map((midi,i)=>({at:Math.round((start/rate+positions[i]*seconds)/step),midi,
    length:(positions[i+1]-positions[i])*seconds/step,velocity:.86}))
  return {pcm,start,events}
}
