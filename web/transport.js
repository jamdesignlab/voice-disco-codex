import { OUTPUT, pcm16 } from '../core/pcm.mjs'
import { stepSecs } from '../core/score.mjs'
import { contextFor } from '../core/program.mjs'

const checked=async url=>{
  const response=await fetch(url)
  if (!response.ok) throw Error('The local instrument bank is unavailable.')
  return response
}
export async function readBank() {
  const [index,bytes]=await Promise.all([
    checked('/bank/index').then(r=>r.json()),
    checked('/bank/audio').then(r=>r.arrayBuffer())
  ])
  return {index,bytes:new Uint8Array(bytes)}
}

async function request(url, body, signal) {
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Disco':'1'},
    body:JSON.stringify(body),signal})
  if (!response.ok) throw Error((await response.json()).error||'Reconnect to the local server.')
  return response
}
const base64=bytes=>{
  let str=''
  for (let i=0;i<bytes.length;i+=16384) str+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(str)
}
export const ready=()=>request('/api/ready',{}).then(r=>r.json())
export async function ask(song,source,preview,signal,phase) {
  const body={context:contextFor(song)}
  if (typeof source==='string') body.text=source
  else body.pcm=base64(pcm16(source))
  const response=await request('/api/cue',body,signal)
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
  let tail=''
  for (;;) {
    const {done,value}=await reader.read()
    if (done) throw Error('Connection lost before Codex finished.')
    const lines=(tail+value).split('\n')
    tail=lines.pop()
    for(const line of lines) {
      const data=JSON.parse(line)
      if (data.type==='error') throw Error(data.error)
      if (data.type==='phase') phase?.(data)
      if (data.type==='preview') preview(data.program,data.step)
      if (data.type==='done') return data
    }
  }
}

export class AudioDeck {
  ticks=[]
  outputLatency=0
  constructor(onTick,onError) {
    this.onTick=onTick
    this.onError=onError
  }
  async start() {
    if (!this.ctx) {
      // Start within a user gesture, including before mic permission resolves.
      this.ctx=new AudioContext({sampleRate:OUTPUT,latencyHint:'interactive'})
      this.loading=this.load()
    }
    await this.ctx.resume()
    await this.loading
  }
  async load() {
    const context=this.ctx
    try {
      const [bank]=await Promise.all([readBank(),context.audioWorklet.addModule('/web/worklet.js')])
      const channels=this.tapLead?[2,1]:[2]
      const node=new AudioWorkletNode(context,'disco-audio',{
        numberOfInputs:0,numberOfOutputs:channels.length,outputChannelCount:channels,processorOptions:bank
      })
      node.onprocessorerror=()=>this.onError('Audio stopped. Reload the studio to restart it.')
      this.master=context.createGain()
      this.master.gain.value=.86
      node.connect(this.master).connect(context.destination)
      this.node=node
      node.port.onmessage=({data})=>{
        if (data.type==='guide') return this.onTick(data)
        if (data.type!=='tick') return
        if (this.ticks.length>48) this.ticks.shift()
        this.ticks.push(data)
        this.onTick(data)
      }
    } catch(e) {
      await context.close()
      this.ctx=null
      throw e
    }
  }
  step() {
    if (!this.ctx || !this.ticks.length) return 0
    const t=this.ctx.currentTime-(this.ctx.outputLatency||this.ctx.baseLatency||0)
    const tick=this.ticks.findLast(e=>e.time<=t)??this.ticks[0]
    if (!tick.playing || tick.step<0) return Math.max(tick.step,0)
    return tick.step+Math.max(0,Math.min(1.5,(t-tick.time)/stepSecs(tick.bpm)))
  }
  next() {return Math.max(0,(this.ticks.at(-1)?.step??-1)+1)}
  play(song,revision,reset) {
    this.node.port.postMessage({type:'score',song,revision,reset})
  }
  remember(take) {
    this.node.port.postMessage({type:'take',id:take.id,take})
  }
  monitor(open=false,level=0,midi=0,at=0) {
    this.node?.port.postMessage({type:'monitor',open,level,midi,at})
  }
  connect(stream,onData,onEnd) {
    this.disconnect()
    const mic=this.ctx.createMediaStreamSource(stream)
    const node=new AudioWorkletNode(this.ctx,'disco-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]})
    node.port.onmessage=({data})=>onData(data)
    node.onprocessorerror=onEnd
    stream.getAudioTracks()[0].onended=onEnd
    const zero=this.ctx.createGain()
    zero.gain.value=0
    mic.connect(node).connect(zero).connect(this.ctx.destination)
    this.input={stream,mic,node,zero}
  }
  disconnect() {
    this.monitor()
    if (!this.input) return
    const {stream,mic,node,zero}=this.input
    this.input=null
    for (const track of stream.getTracks()) {
      track.onended=null
      track.stop()
    }
    node.port.close()
    node.disconnect()
    mic.disconnect()
    zero.disconnect()
  }
}
