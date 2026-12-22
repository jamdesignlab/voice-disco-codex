import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Engine } from '../core/engine.mjs'
import { OUTPUT as R, wav, pcm16 } from '../core/pcm.mjs'
import { newSong } from '../core/score.mjs'
import { interpret } from '../core/program.mjs'
import { unpack } from '../core/samples.mjs'
import { buildBank } from '../server/bank.mjs'

// Drive precisely the same renderer that runs in the AudioWorklet.
export function bounce(changes, total, {onTick,bank=unpack(buildBank()),tail=0}={}) {
  const engine=new Engine(bank,onTick)
  const output=new Float32Array(Math.round(total*R)*2)
  const left=new Float32Array(128),right=left.slice()
  let count=0
  for (let i=0;i<output.length/2;i+=128) {
    while (count<changes.length && Math.round(changes[count].time*R)<=i) {
      const {song,take,reset}=changes[count++]
      if (take) engine.setTake(take.id,take)
      engine.queue(song,count,reset)
    }
    engine.process(left,right)
    for(let j=0;j<128 && i+j<output.length/2;j++) {
      const fade=tail?Math.min(1,(output.length/2-i-j-1)/(R*tail)):1
      output[(i+j)*2]=fade*left[j]
      output[(i+j)*2+1]=fade*right[j]
    }
  }
  return output
}
export const encode = output => wav(pcm16(output),R,2)

export function demoBounce() {
  const beat=60/122
  const cues=[
    [0,'play chords'],[8,'tone chords organ'],[12,'play bass'],
    [16,'tone bass live'],[24,'play piano'],[32,'play arp'],
    [36,'play tambourine'],[40,'play lead'],[48,'play drums']
  ]
  let song = newSong()
  const changes=cues.map(([at,code])=>{
    song=interpret(song,code).song
    return {time:Math.max(0,at*beat-.025),song}
  })
  return bounce(changes,beat*80,{tail:1.8})
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  mkdirSync('out',{recursive:true})
  writeFileSync('out/voice-disco.wav',encode(demoBounce()))
  console.log('Wrote out/voice-disco.wav')
}
