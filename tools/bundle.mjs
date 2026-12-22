import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, lstatSync,
  writeFileSync, chmodSync, utimesSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBank, digest } from '../server/bank.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const out=join(root,'out')
const folder='Voice Disco'
const archive='Voice-Disco-Codex.zip'
const set=(dir,list,extension='')=>list.split(' ').map(id=>dir+'/'+id+extension)
// Explicit file list. Local clicks, microphone takes, model responses,
// screenshots of other windows, settings and project histories stay out.
const files=[
  'package.json','README.md','Open Voice Disco.command','.gitignore','.gitattributes',
  'CONTRIBUTING.md','LICENSE','LICENSES/CC0-1.0.txt',
  ...set('core','coda colour ear engine listener mixer monitor pcm program samples score stream vocal voice','.mjs'),
  ...set('server','bank codex index launch orchestrator','.mjs'),
  ...set('web','export geometry main project session-tap shaders stage studio takes transport views worklet','.js'),
  ...set('web','index.html main.css mark.svg'),
  ...set('test','engine input live score server release','.test.mjs'),
  ...set('tools','bounce bundle check-codex playback record-live screen session sounds studio-check','.mjs'),
  'tools/session-player.html',
  ...set('docs','instruments.md session.md'),
  'docs/media/demo-preview.gif',
  ...set('instruments','index.json sources.json players.bank')
].sort()
const stable=new Date('2000-01-01T00:00:00Z')
const hashes=[]
function save(relative,bytes) {
  const path=join(scratch,folder,relative)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,bytes)
  chmodSync(path,relative.endsWith('.command')?0o755:0o644)
  utimesSync(path,stable,stable)
  hashes.push(digest(bytes)+'  '+relative)
}

buildBank()
mkdirSync(out,{recursive:true})
const scratch=mkdtempSync(join(out,'.pack-'))
try {
  const names=new Set()
  for (const file of files) {
    const path=join(root,file)
    if(names.has(file)||!lstatSync(path).isFile())throw Error('Expected a regular source file for '+file)
    names.add(file)
    const bytes=readFileSync(path)
    if(!/\.(bank|gif)$/.test(file) && /(?:\/Users\/|\/home\/|\x5cUsers\x5c|-----BEGIN \w* ?PRIVATE KEY-----)/i.test(bytes.toString()))
      throw Error('Remove machine-specific or private information from '+file)
    save(file,bytes)
  }
  save('SHA256SUMS',hashes.join('\n')+'\n')
  const entries=[...files,'SHA256SUMS'].map(s=>folder+'/'+s)
  const zip=spawnSync('zip',['-X','-9','-q',archive,...entries],
    {cwd:scratch,encoding:'utf8',env:{PATH:process.env.PATH,TZ:'UTC'}})
  if(zip.status!==0)throw Error('Could not write the local archive. '+(zip.error?.message||zip.stderr))
  renameSync(join(scratch,archive),join(out,archive))
  console.log(join(out,archive))
  console.log(entries.length+' members · SHA-256 '+digest(readFileSync(join(out,archive))))
} finally {
  rmSync(scratch,{recursive:true,force:true})
}
