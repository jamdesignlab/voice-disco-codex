import { Engine } from '../core/engine.mjs'
import { Monitor } from '../core/monitor.mjs'
import { unpack } from '../core/samples.mjs'

class Transport extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.monitor=new Monitor()
    this.engine=new Engine(unpack(options.processorOptions),e=>{
      this.port.postMessage({...e,type:'tick',time:currentTime+(e.frame-this.startFrame)/sampleRate})
    })
    this.port.onmessage=({data})=>{
      if (data.type==='score') this.engine.queue(data.song,data.revision,data.reset)
      if (data.type==='take') this.engine.setTake(data.id,data.take)
      if (data.type==='monitor') this.monitor.update(data)
      if (data.type==='purge') this.engine.takes.clear()
    }
  }
  process(inputs,outputs) {
    this.startFrame=this.engine.frame
    this.engine.process(outputs[0][0],outputs[0][1],outputs[1]?.[0])
    const guide=this.monitor.process(outputs[0][0],outputs[0][1])
    if (guide) this.port.postMessage(guide)
    return true
  }
}

// The mic graph is separate from the output graph. Decimate with a
// binomial low-pass. A quiet input still emits ticks to end a phrase.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.x=new Float32Array(7)
    this.samples=new Float32Array(480)
    this.index=0
  }
  process(inputs,outputs) {
    const input=inputs[0]?.[0]
    const x=this.x
    for (let i=0;i<outputs[0][0].length;i++) {
      for (let j=0;j<6;j++) x[j]=x[j+1]
      x[6]=input?.[i]||0
      if (i%2) continue
      this.samples[this.index++]=(x[0]+x[6]+6*(x[1]+x[5])+15*(x[2]+x[4])+20*x[3])/64
      if (this.index===480) {
        this.port.postMessage(this.samples,[this.samples.buffer])
        this.samples=new Float32Array(480)
        this.index=0
      }
    }
    return true
  }
}
registerProcessor('disco-audio',Transport)
registerProcessor('disco-capture',Capture)
