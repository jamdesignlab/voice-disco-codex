// A local preflight and an opt-in Codex round trip. No film, account
// details, transcript, credential or recording is saved by this tool.
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildBank } from '../server/bank.mjs'
import { Codex } from '../server/codex.mjs'
import { contextFor, interpret } from '../core/program.mjs'
import { newSong, active } from '../core/score.mjs'
import { INPUT, OUTPUT } from '../core/pcm.mjs'
import { bounce } from './bounce.mjs'

const args=process.argv.slice(2)
const doctor=args.length===1 && args[0]==='--doctor'
const file=args.length===2 && args[0]==='--audio' && args[1]
if (args.length && !doctor && !file)
  throw Error('Use --doctor for a preflight or --audio FILE to send your recording of the bass cue.')
function readAudio(file) {
  const input=resolve(file)
  if (!statSync(input).isFile()) throw Error('Choose a local audio file.')
  const decoded=spawnSync('ffmpeg',['-nostdin','-loglevel','error','-protocol_whitelist','file',
    '-i',input,'-t','15','-vn','-ac','1','-ar',String(INPUT),'-f','s16le','pipe:1'])
  if (decoded.status!==0) throw Error('Choose an audio file that an existing FFmpeg installation can read.')
  if (decoded.stdout.length<INPUT*.4||decoded.stdout.length>INPUT*28)
    throw Error('Use a short cue between 0.2 and 14 seconds.')
  return decoded.stdout
}

const bridge=new Codex()
try {
  const {index}=buildBank()
  console.log('Node '+process.versions.node+' · '+index.table.length+' instrument regions verified')
  const {voice,executor}=await bridge.ready()
  const describe=r=>r.model+' · '+(r.serviceTier==='ultrafast'?'Ultrafast':'Fast')
  console.log('Codex score writer · '+describe(executor))
  if (voice) console.log('Codex voice input · '+describe(voice))
  else console.log('Spoken cues require GPT-6.3 Astra Fast. Local humming and singing still work.')
  if (!doctor) {
    const song=interpret(newSong(),'play chords').song
    const input=file?{pcm:readAudio(file)}:{text:'Please bring in a live finger bass and keep the chords.'}
    console.log('Sending one '+(file?'recorded':'typed')+' bass cue to your signed-in Codex account.')
    const reply=await bridge.hear({...input,context:contextFor(song)})
    const result=interpret(song,reply.program).song
    if(!active(result,'bass') || !active(result,'chords') || !result.playing)
      throw Error('Expected the bass to join the chords. Try the example bass cue again.')
    const render=bounce([{time:0,song:result}],.5)
    if (render.length!==OUTPUT || !render.every(Number.isFinite) || !render.some(x=>Math.abs(x)>.003))
      throw Error('Could not render the updated band.')
    console.log('Passed · chords and bass · '+reply.ms+' ms · 48 kHz stereo render')
  }
} catch(e) {
  console.error(e.message)
  process.exitCode=1
} finally {
  await bridge.close()
}
