import {Engine} from '../core/engine.mjs'
import {unpack} from '../core/samples.mjs'
import {OUTPUT,pcm16,wav} from '../core/pcm.mjs'
import {duration,stepSecs} from '../core/score.mjs'
import {readBank} from './transport.js'

self.onmessage=async ({data:{song,take}})=>{
  try {
    const engine=new Engine(unpack(await readBank()))
    if (take) engine.setTake(take.id,take)
    const steps=duration(song)
    const frames=Math.round(steps*stepSecs(song.bpm)*OUTPUT)
    const data=new Float32Array(frames*2)
    const l=new Float32Array(128),r=l.slice()
    engine.queue({...song,playing:true})
    // Pre-roll a full loop for natural reverb across the seam.
    for (let i=0;i<2*frames;i+=128) {
      engine.process(l,r)
      for (let j=0;j<128;j++) {
        const p=i+j-frames
        if (p>=0 && p<frames) {data[2*p]=l[j];data[2*p+1]=r[j]}
      }
    }
    const bytes=wav(pcm16(data),OUTPUT,2)
    self.postMessage({bytes},[bytes.buffer])
  } catch(e) {self.postMessage({error:e.message})}
}
