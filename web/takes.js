import { Listener } from '../core/listener.mjs'
import { transcribe } from '../core/ear.mjs'
import { produceVocal } from '../core/vocal.mjs'

const forward=event=>{
  self.postMessage(event,event.samples?[event.samples.buffer]:[])
}
let listener=new Listener(forward)
self.onmessage=({data:m})=>{
  try {
    switch (m.type) {
      case 'frames': listener.push(m.samples);break
      case 'reset': listener=new Listener(forward);listener.song=m.song;break
      case 'song': listener.song=m.song;break
      case 'arm': listener.arm(m.lane);break
      case 'rhythm': listener.expectRhythm();break
      case 'cancel': listener.cancel();listener.rhythmUntil=0;break
      case 'finish': listener.finish();break
      case 'process': {
        const take=m.lane==='vocal'?produceVocal(m.samples,m.song,m.id):transcribe(m.samples,m.song,m.lane)
        const transfers=Object.values(take.sounds||{}).map(p=>p.buffer)
        self.postMessage({type:'take',id:m.id,take},transfers)
        break
      }
    }
  } catch(e) {self.postMessage({type:'failure',id:m.id,reason:e.message})}
}
