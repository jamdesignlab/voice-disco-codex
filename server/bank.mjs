import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { OUTPUT } from '../core/pcm.mjs'

const folder = new URL('../instruments/',import.meta.url)
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Only the compact, verified regions are sent to the audio engine.
// The signed-in user's computer never has to download instruments.
export function buildBank() {
  const bytes = readFileSync(new URL('players.bank',folder))
  const index = JSON.parse(readFileSync(new URL('index.json',folder)))
  const sources = JSON.parse(readFileSync(new URL('sources.json',folder)))
  if (index.rate!==OUTPUT || digest(bytes)!==index.sha256) throw Error('Instrument bank is damaged.')
  const credits=new Map(sources.map(s=>[s.id,s]))
  let offset=0
  for(const p of index.table) {
    const source=credits.get(p.id)
    if(!source || source.instrument!==p.instrument || source.license!=='CC0-1.0')
      throw Error('Missing recording credit for '+p.id)
    if(p.offset!==offset || !Number.isSafeInteger(p.count) || p.count<1 || !(p.level>0))
      throw Error('Invalid instrument region.')
    offset+=p.count
    credits.delete(p.id)
  }
  if(2*offset!==bytes.length || credits.size!==0) throw Error('Incomplete instrument bank.')
  return {bytes,index,sources}
}
