import { OUTPUT as R, clamp } from './pcm.mjs'

// Four diffuse delay lines with a normalized Hadamard feedback matrix.
// All delay buffers are allocated before playback begins.
class Room {
  constructor() {
    this.lines=[1499,1789,2029,2309].map(n=>new Float32Array(n))
    this.index=[0,0,0,0]
    this.low=[0,0,0,0]
    this.l=this.r=0
  }
  sample(send, decay) {
    const lines=this.lines,i=this.index,z=this.low
    const a=z[0],b=z[1],c=z[2],d=z[3]
    const plus=a+b,minus=a-b,side=c+d,rev=c-d
    const feed=decay*.5
    lines[0][i[0]]=send+feed*(plus+side)
    lines[1][i[1]]=send+feed*(minus+rev)
    lines[2][i[2]]=send+feed*(plus-side)
    lines[3][i[3]]=-send+feed*(minus-rev)
    for (let k=0;k<4;k++) {
      if (++i[k]===lines[k].length) i[k]=0
      z[k]+=.625*(lines[k][i[k]]-z[k])
    }
    this.l=(a+b-c)*.38
    this.r=(c+d-a)*.38
  }
}

class Rotary {
  constructor() {
    this.delay=new Float32Array(1024)
    this.stages=new Float64Array(6)
    this.sweep=this.x=this.l=this.r=0
    this.slow=this.fast=0
  }
  sample(signal) {
    // Slowly sweep six all-pass stages, then a faster rotary horn.
    if ((this.x&15)===0) {
      this.sweep=.867+.087*Math.sin(this.x*.000041)
      this.fast=Math.sin(this.x*.000795)
      this.slow=Math.sin(this.x*.000118)
    }
    let y=signal
    for (let i=0;i<6;i++) {
      const next=this.stages[i]-this.sweep*y
      this.stages[i]=y+this.sweep*next
      y=next
    }
    this.delay[this.x&1023]=signal+.62*y
    const mod=this.fast*14+this.slow*11
    const near=this.x+975+mod
    const far=this.x+975-mod
    const q=near|0,p=far|0,d=this.delay
    this.l=(d[q&1023]+(d[(q+1)&1023]-d[q&1023])*(near-q))*(.75+.21*this.fast)+.103*signal
    this.r=(d[p&1023]+(d[(p+1)&1023]-d[p&1023])*(far-p))*(.75-.21*this.fast)+.103*signal
    this.x++
  }
}

const soft = x => {
  const a=Math.abs(x)
  return a<=.78 ? x : Math.sign(x)*(.78+.205*(1-Math.exp(-4.88*(a-.78))))
}
export class Mixer {
  constructor() {
    this.room=new Room()
    this.organ=new Rotary()
    this.delayL=new Float32Array(R)
    this.delayR=new Float32Array(R)
    this.i=this.echoL=this.echoR=0
    this.power=0
    this.gain=1
    this.l=this.r=0
    this.sidechain=this.vocal=0
    this.send=0
    this.setTempo(122)
  }
  setTempo(bpm) { this.tape=Math.round(45*R/bpm) }
  tick(l,r,organ,drumsL,drumsR,send,echo,singer) {
    const m=this.organ
    m.sample(organ)
    const d=1-this.sidechain*.23-this.vocal*.24
    this.sidechain*=.99959
    this.vocal=Math.max(Math.min(1,Math.abs(singer)*6),this.vocal*.99976)
    const tape=this.tape
    const j=this.i>=tape?this.i-tape:this.i+R-tape
    this.echoL+=.384*(this.delayL[j]-this.echoL)
    this.echoR+=.384*(this.delayR[j]-this.echoR)
    this.delayL[this.i]=echo+this.echoR*.285+singer*.123
    this.delayR[this.i]=echo*.19+this.echoL*.41
    if (++this.i===R) this.i=0
    this.room.sample(send+.33*singer+.09*(this.echoL+this.echoR),.774)
    const left=(l+m.l+this.room.l+this.echoL)*d+drumsL+singer
    const right=(r+m.r+this.room.r+this.echoR)*d+drumsR+singer
    const energy=.5*(left*left+right*right)
    this.power+=(energy-this.power)*(energy>this.power?.0019:.00019)
    if ((this.i&31)===0) this.send=clamp((.032/(this.power+.001))**.29,.42,1.18)
    this.gain+=(this.send-this.gain)*(this.send<this.gain?.004:.00036)
    this.l=soft(left*this.gain)
    this.r=soft(right*this.gain)
  }
}
