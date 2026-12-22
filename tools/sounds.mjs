// Optional reproducible preparation of the CC0 recordings. The studio
// uses the included bank. Rebuilding only needs Node and an existing FFmpeg.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { OUTPUT, pcm16 } from '../core/pcm.mjs'

const root=dirname(fileURLToPath(new URL('../package.json',import.meta.url)))
const get=(key,defaultValue)=>process.argv.includes(key)?process.argv[process.argv.indexOf(key)+1]:defaultValue
const folder=get('--out',join(root,'out','instruments'))
const input=get('--input',null)
const download=process.argv.includes('--fetch')
const sha=buf=>createHash('sha256').update(buf).digest('hex')
const sources=JSON.parse(readFileSync(join(root,'instruments','sources.json')))
if(!input&&!download) throw Error('Choose --fetch or --input DIR with the original recordings named by id.')
if(input&&download) throw Error('Choose one source for the recordings.')

async function content(item) {
  const url=new URL(item.url)
  if(item.license!=='CC0-1.0' || !/^[a-z0-9]+$/.test(item.id) ||
     url.origin!=='https://raw.githubusercontent.com' || !/\/[0-9a-f]{40}\//.test(url.pathname))
    throw Error('Check the source and licensing for '+item.id)
  let bytes
  if(input) bytes=readFileSync(join(input,item.id))
  else {
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(35000)})
    if(!response.ok) throw Error('Could not read '+item.id+' ('+response.status+')')
    bytes=Buffer.from(await response.arrayBuffer())
  }
  if(bytes.length!==item.bytes || sha(bytes)!==item.sha256)throw Error('Unrecognized recording '+item.id)
  const decode=spawnSync('ffmpeg',['-v','error','-protocol_whitelist','pipe','-i','pipe:0','-vn',
    '-ac','1','-ar',String(OUTPUT),'-f','f32le','pipe:1'],{input:bytes,maxBuffer:12*1024*1024})
  if(decode.status!==0)throw Error('FFmpeg could not decode '+item.id+'. '+(decode.error?.message||decode.stderr))
  const out=decode.stdout
  return new Float32Array(out.buffer,out.byteOffset,out.length/4)
}

// Retain a short lead-in before the transient, remove DC with a one-pole
// high pass, normalize the region and fade its right edge. The instrument
// player compensates for the RMS level of the first 150 milliseconds.
function prepare(x,kind) {
  const seconds={piano:2.16,fingerbass:1.92,strings:2.2,hat:.24,snare:.32,clap:.29}[kind]
  if(!seconds) throw Error('Unknown instrument '+kind)
  let peak=0
  for (let j=0;j<Math.min(x.length,OUTPUT*.48);j++)peak=Math.max(peak,Math.abs(x[j]))
  const slow=kind==='strings'
  const first=x.findIndex(a=>Math.abs(a)>peak*(slow?.113:.025))
  const trim=Math.max(0,first-(slow?96:14))
  const region=x.slice(trim,trim+Math.round(seconds*OUTPUT))
  const tail=Math.round(OUTPUT*(seconds>1?.084:.018))
  peak=0
  let dc=0
  for(let i=0;i<region.length;i++) {
    dc+=.00163*(region[i]-dc)
    const fade=Math.min(1,i/12,(region.length-1-i)/tail)
    const a=region[i]=(region[i]-dc)*fade
    peak=Math.max(peak,Math.abs(a))
  }
  if(peak<.0001)throw Error('Silent recording')
  let power=0
  const span=Math.min(region.length,Math.round(.15*OUTPUT))
  for(let i=0;i<region.length;i++){
    const v=region[i]*=.93/peak
    if(i<span)power+=v*v
  }
  return {samples:pcm16(region),trim,level:+Math.sqrt(power/span).toFixed(6)}
}

const table=[],regions=[]
let offset=0
for (const item of sources) {
  const {id,instrument,hz=0,root=0}=item
  const {samples,trim,level}=prepare(await content(item),instrument)
  const count=samples.byteLength/2
  table.push({id,instrument,root,hz,offset,count,trim,level})
  regions.push(samples)
  offset+=count
  console.log(id,count,'frames')
}
const bank=Buffer.concat(regions)
const index={rate:OUTPUT,sha256:sha(bank),table}
mkdirSync(folder,{recursive:true})
writeFileSync(join(folder,'players.bank'),bank)
writeFileSync(join(folder,'index.json'),JSON.stringify(index,null,2)+'\n')
console.log('SHA-256',index.sha256)
