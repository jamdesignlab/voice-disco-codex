import { decode16 } from './pcm.mjs'
import { hz } from './score.mjs'

export function unpack({index, bytes}) {
  const data = decode16(bytes)
  const groups = {}
  for (const p of index.table) {
    const list = groups[p.instrument] ??= []
    list.push({...p, samples:data.subarray(p.offset,p.offset+p.count)})
  }
  return groups
}

export function instrument(bank,name,midi,variation=0) {
  const set = bank[name]
  if (!set?.length) return
  let choice = set[variation%set.length]
  if (choice.hz) for (const p of set) {
    if (Math.abs(p.root-midi)<Math.abs(choice.root-midi)) choice=p
  }
  return {samples:choice.samples, speed:choice.hz?hz(midi)/choice.hz:1,
    amp:Math.min(6,.45/Math.max(.05,choice.level))}
}
