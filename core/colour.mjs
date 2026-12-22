import { clamp } from './pcm.mjs'

// Radix-2 FFT and a Hann window for a short, offline voice take. The
// microphone and audio callback never block on this work.
function fourier(bits) {
  const N=1<<bits,half=N/2
  const sin=new Float64Array(half),cos=new Float64Array(half)
  const rev=new Uint16Array(N)
  for (let i=0;i<N;i++) {
    if (i<half) {
      sin[i]=Math.sin(2*Math.PI*i/N)
      cos[i]=Math.cos(2*Math.PI*i/N)
    }
    for (let j=0;j<bits;j++) rev[i]=(rev[i]<<1)|((i>>j)&1)
  }

  return function transform(x,y,inverse) {
    for (let i=0;i<N;i++) if (rev[i]>i) {
      const j=rev[i],a=x[i],b=y[i]
      x[i]=x[j];y[i]=y[j];x[j]=a;y[j]=b
    }
    for (let stride=1;stride<N;stride*=2) {
      const shift=half/stride
      for (let i=0;i<N;i+=2*stride) {
        for (let k=0;k<stride;k++) {
          const p=i+k,q=p+stride
          const a=cos[k*shift],b=(inverse?1:-1)*sin[k*shift]
          const u=x[q]*a-y[q]*b,v=y[q]*a+x[q]*b
          x[q]=x[p]-u;y[q]=y[p]-v
          x[p]+=u;y[p]+=v
        }
      }
    }
  }
}

const N=1024,H=96,half=N/2,transform=fourier(10)
const hann=n=>Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n))
const window=hann(N)

function frame(input,at,x,y) {
  for (let i=0;i<N;i++) {
    x[(i+half)%N]=(input[at+i]||0)*window[i]
    y[i]=0
  }
  transform(x,y,false)
}

// For a noisy or breathy syllable there may be no stable pitch marks.
// Use phase-locked spectral doubling, correcting the envelope down to a
// smaller formant shift. This keeps the timing of consonants intact.
export function octave(input,formant=1.17) {
  const out=new Float32Array(input.length)
  const bins=()=>new Float64Array(N)
  const x=bins(),y=bins(),mag=bins(),env=bins(),rotX=bins(),rotY=bins()
  const peaks=new Uint16Array(N)
  for (let at=-half;at<input.length-half;at+=H) {
    frame(input,at,x,y)
    for (let k=0;k<=half;k++) mag[k]=Math.hypot(x[k],y[k])
    let count=0,sum=0
    for (let k=-6;k<=half;k++) {
      const add=mag[k+6]
      sum+=add*add
      if (k>=7) sum-=mag[k-7]**2
      if (k<0) continue
      env[k]=Math.sqrt(Math.max(0,sum/13)+1e-5)
      if (k>0 && mag[k]>=mag[k-1] && mag[k]>mag[k+1]) peaks[count++]=k
    }
    if (!count) continue
    let peak=0
    for (let k=0;k<=half;k++) {
      while (peak+1<count && 2*k>peaks[peak]+peaks[peak+1]) peak++
      const p=peaks[peak]
      const f=2*k/formant, j=Math.floor(f)
      const shifted=env[j]+(f-j)*(env[j+1]-env[j])
      const mask=clamp((shifted/env[k])**.82,.15,4)*clamp((N/4-k)/34)
      const g=mask/Math.max(mag[p],1e-6)
      rotX[k]=x[p]*g;rotY[k]=y[p]*g
    }
    for (let k=0;k<=half;k++) {
      const re=x[k]*rotX[k]-y[k]*rotY[k]
      const im=x[k]*rotY[k]+y[k]*rotX[k]
      x[k]=re;y[k]=im
      if (k && k<half) {x[N-k]=re;y[N-k]=-im}
    }
    transform(x,y,true)
    for (let i=0;i<half;i++) {
      const dest=at+N/4+i
      if (dest>=0 && dest<out.length) out[dest]+=x[(i*2+half)%N]*window[i*2]*(2*H/(N*N*.375))
    }
  }
  return out
}
// A busy microphone signal needs a pitch estimate that can survive a
// bass drum or a second, stronger note in the room. Score the partials of
// potential fundamentals against the noise floor and the spaces between
// harmonics. A short window preserves the attacks of consonants.
const size=2048, width=1536, hop=256, df=24000/size, bins=size/2+1
const fft=fourier(11), analysis=hann(width)
const candidates=Array.from({length:277},(_,i)=>{
  const hz=80+i*1.5,off=Math.round(.39*hz/df)
  const partials=Array.from({length:20},(_,j)=>Math.round(hz*(j+1)/df))
  const weight=partials.map(k=>clamp(1.19-(k*df-470)*.00012,.02,1)*clamp((k*df-172)/272,.04,1))
  return {hz,midi:69+12*Math.log2(hz/440),partials,weight,off,gain:clamp((hz/142)**.28,.69,1.25)}
})

export function smooth(values,r) {
  return values.map((_,i)=>{
    let sum=0,w=0
    for(let j=-r;j<=r;j++) {
      const q=r+1-Math.abs(j)
      sum+=q*values[clamp(i+j,0,values.length-1)]
      w+=q
    }
    return sum/w
  })
}
const extend=(values,r)=>values.map((_,i)=>{
  let v=0
  for(let j=Math.max(0,i-r);j<=Math.min(values.length-1,i+r);j++)v=Math.max(values[j],v)
  return v
})

// Two passes find the best path to every candidate with cost proportional
// to distance in semitones. A second shallower slope admits real jumps.
// This avoids comparing every pair of pitches on every audio frame.
function transitions(previous,cost,best,path) {
  const n=candidates.length
  for(const direction of [1,-1]) {
    let source=direction===1?0:n-1
    for(let j=source;j>=0&&j<n;j+=direction) {
      const d=Math.abs(candidates[source].midi-candidates[j].midi)
      if(previous[source]-cost.slope*d<previous[j])source=j
      const next=previous[source]-cost.slope*Math.abs(candidates[source].midi-candidates[j].midi)-cost.jump
      if(next>best[j]){best[j]=next;path[j]=source}
    }
  }
}
function follow(spectrum,floor,register) {
  const n=spectrum.length,m=candidates.length
  const matrix=new Float32Array(n*m)
  const path=new Uint16Array(n*m)
  const level=new Float32Array(bins)
  let prev=new Float64Array(m),next=new Float64Array(m)
  for (let i=0;i<n;i++) {
    const row=spectrum[i]
    for(let k=0;k<bins;k++) {
      const white=Math.max(0,Math.log(row[k]/(floor[k]+.0013)))
      level[k]=Math.max(0,white**.8*clamp((row[k]/.03)**.55,.08,1.58)-.15)
    }
    next.fill(-Infinity)
    const links=path.subarray(i*m,(i+1)*m)
    transitions(prev,{slope:4.6,jump:0},next,links)
    transitions(prev,{slope:.62,jump:12},next,links)
    for(let j=0;j<m;j++) {
      const {partials,weight,gain,off,midi}=candidates[j]
      let value=0
      for(let h=0;h<partials.length;h++) {
        const k=partials[h]
        value+=(level[k]-.42*(level[k-off]+level[k+off]))*weight[h]
      }
      matrix[i*m+j]=value*gain
      next[j]+=value*gain-.064*Math.abs(midi-register)
    }
    const tmp=prev
    prev=next
    next=tmp
  }
  let j=prev.indexOf(Math.max(...prev))
  const frequency=new Float32Array(n), strength=new Float32Array(n)
  for (let i=n-1;i>=0;i--) {
    frequency[i]=candidates[j].hz
    strength[i]=matrix[i*m+j]
    j=path[i*m+j]
  }
  return {frequency,strength:smooth(strength,3)}
}

// Keep sibilants separate so they can pass through a pitch change without
// jumping an octave. The mask leaves some accompaniment with the singer.
// Bypass it entirely for clean, isolated or very short recordings.
export function softenBed(input,frames,register) {
  if (input.length<24000 || !frames.length) return
  const energies=Float32Array.from(frames,f=>f.rms).sort()
  const low=energies[Math.floor(.18*energies.length)],high=energies[Math.floor(.83*energies.length)]
  if (low<.24*high || frames.filter(f=>f.confidence>.87).length>.68*frames.length) return
  const n=1+Math.floor(input.length/hop)
  const x=new Float64Array(size),y=new Float64Array(size)
  const ax=x.slice(),ay=y.slice()
  const spectrum=[],hiss=new Float32Array(n)
  function read(i) {
    const start=i*hop-width/2
    for(let j=0;j<width;j++)x[j]=(input[start+j]||0)*analysis[j]
    x.fill(0,width); y.fill(0)
    fft(x,y,false)
  }
  for(let i=0;i<n;i++) {
    read(i)
    let low=0,high=0
    const row=new Float32Array(bins)
    for(let k=0;k<bins;k++){
      const a=row[k]=Math.sqrt(x[k]*x[k]+y[k]*y[k])*4/width
      if(k>=255&&k<417)high+=a*a
      if(k>=115&&k<230)low+=a*a
    }
    hiss[i]=clamp((Math.sqrt(high)*.58+Math.sqrt(low)*.41-.007)/.052,.02,1)**.77
    spectrum.push(row)
  }
  const floor=new Float32Array(bins),bed=floor.slice(),work=new Float32Array(n)
  for(let k=0;k<bins;k++) {
    for(let j=0;j<n;j++)work[j]=spectrum[j][k]
    work.sort()
    const quiet=work[Math.floor(n*.38)],mid=work[Math.floor(n*.61)]
    floor[k]=.48*mid+.60*quiet
    bed[k]=.82*quiet+.33*mid
  }
  const {frequency,strength}=follow(spectrum,floor,register)
  const crest=strength.slice().sort()[Math.floor(n*.92)]
  if(crest<1.8)return
  const threshold=clamp(crest*.265,1.16,2.19)
  const gate=smooth(extend(strength.map(v=>clamp((v-threshold)/2.9,.035,1)**.67),6),3)
  const fricative=extend(gate,10),noise=smooth(hiss,3)
  const voiced=new Float32Array(input.length),air=voiced.slice()
  for(let i=0;i<n;i++) {
    read(i)
    const row=spectrum[i],fundamental=frequency[i]
    const spread=Math.min(.22,33/fundamental)
    for(let k=0;k<bins;k++) {
      const f=k*df,ratio=f/fundamental
      const diff=Math.abs(ratio-Math.round(ratio))
      const proximity=Math.exp(-((diff/spread)**2))
      const clear=clamp(row[k]/(bed[k]+.00065)-.85,.018,1)
      const body=(.13+.87*proximity)*clear*Math.sqrt(.13+clamp((f-150)/180))*
        (1-.71*clamp((f-2000)/3200))*gate[i]
      const breath=clamp(row[k]/(bed[k]+.00015)-.9)*clamp((f-1600)/2400)*
        (.10+.57*clamp((diff-.12)/.26)+.55*clamp((f-4700)/1800))*noise[i]*(.19+1.49*fricative[i])
      ax[k]=x[k]*breath
      ay[k]=y[k]*breath
      x[k]*=body
      y[k]*=body
      if(k&&k<bins-1) {
        x[size-k]=x[k];y[size-k]=-y[k]
        ax[size-k]=ax[k];ay[size-k]=-ay[k]
      }
    }
    fft(x,y,true)
    fft(ax,ay,true)
    for(let j=0;j<width;j++) {
      const dest=i*hop-width/2+j
      if(dest<0||dest>=input.length)continue
      const factor=analysis[j]*(hop/(width*.375*size))
      voiced[dest]+=x[j]*factor
      air[dest]+=ax[j]*factor
    }
  }
  return {frequency,hop,voiced,air}
}
