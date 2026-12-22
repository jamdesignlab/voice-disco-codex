import { readFileSync } from 'node:fs'
import { midiName } from '../core/score.mjs'

const template=new URL('./session-player.html',import.meta.url)
const title=lane=>lane[0].toUpperCase()+lane.slice(1)
const format=route=>route.model+' '+(route.serviceTier==='ultrafast'?'Ultrafast':'Fast')

// Include only playback information. Never copy prompts, paths, microphone
// samples or environment settings into the self-contained player page.
export function sessionData(report) {
  const stats=report.inputTimings
  const rows=report.edits.map(e=>{
    const mic=stats.rows.find(t=>t.index===e.index)
    return {
      start:mic?.firstMs??e.startMs??e.endpointMs,
      source:e.source||'Unpaired',cue:e.cue||'No edit',voiceMs:e.voiceMs,scoreMs:e.scoreMs,
      entry:e.entryMs,edit:mic?.entryMs,reply:e.source==='Codex'?mic?.finalMs:undefined
    }
  })
  const lead=report.leadStartMs
  const take=report.events.find(e=>e.type==='action'&&e.source==='mic'&&e.lane==='lead')
  const chapters=[{ms:0,title:'Empty score'}]
  for (const r of rows) {
    const local=r.source==='mic'
    chapters.push({ms:Math.max(0,r.start-130),title:local?'Microphone · '+title(r.cue):r.cue})
    if(local&&r.entry!=null){
      const start=r.cue==='lead'&&lead!=null?lead:r.entry
      chapters.push({ms:Math.max(0,start-30),title:title(r.cue)+' · Playback'})
    }
  }
  chapters.sort((a,b)=>a.ms-b.ms)
  const stages=report.events.filter(e=>e.type==='phase')
  const names=[...new Set(stages.map(format))]
  const vocal=report.mode==='Codex'
  const entry=vocal?stats.spokenMs?.median:rows[0]?.edit
  return {rows,chapters,lead,notes:take?.notes?.map(n=>midiName(n.midi))??[],
    ai:report.aiSpeech,visual:stats.drawMs?.median,entry,reply:stats.finalMs?.median,
    timingNote:vocal?'Median input to draw, then speech end to the first score edit and final reply. Hardware delay is excluded.':
      'The first draw follows input onset. The score edit follows the end of your hum. This local take needs no Codex reply.',
    description:vocal?names.join(' → '):'Local microphone take. No voice model or Codex turn.',
    warnings:[...report.issues,report.syncWarning,report.videoWarning].filter(Boolean)}
}
export function player(report) {
  // Escape script delimiters and use a replacer function to keep dollar
  // signs literal. The page uses textContent for every dynamic string.
  const data=JSON.stringify(sessionData(report)).replace(/</g,'\\u003c')
  return readFileSync(template,'utf8').replace('/*DATA*/',()=>data)
}
