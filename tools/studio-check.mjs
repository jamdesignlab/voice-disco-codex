// Optional end-to-end checks using only an existing local browser and
// a synthesized microphone input. Run --codex for a single typed cue.
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { join } from 'node:path'
import { assertProjection } from './screen.mjs'
import { tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { OUTPUT as R, wav, pcm16 } from '../core/pcm.mjs'
import { createDisco } from '../server/index.mjs'

const require=createRequire(import.meta.url)
let chromium
try { ({chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright')) }
catch {
  console.error('Set PLAYWRIGHT_PATH to an existing Playwright module directory. The offline npm test suite can run without it.')
  process.exit(1)
}
const executablePath=process.env.CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined)
const codex=process.argv.includes('--codex')
const out='out/controls'
mkdirSync(out,{recursive:true})
const temp=mkdtempSync(join(tmpdir(),'disco-controls-'))
const file=join(temp,'notes.wav')
const pcm=new Float32Array(R*6)
for(const [i,hz] of [146.83,164.81,174.61].entries()) {
  for(let k=0;k<.41*R;k++) {
    const t=k/R
    const amp=Math.min(1,t*100,(.41-t)*114)
    const p=Math.PI*2*hz*t
    pcm[R+Math.round(i*.41*R)+k]=amp*(Math.sin(p)*.21+Math.sin(2*p)*.128)
  }
}
writeFileSync(file,wav(pcm16(pcm),R))
const faults=[],requests=[]
// Drive the streaming UI offline without contacting an account. When
// --codex is supplied the real adapter handles the one typed request.
const previewGate=Promise.withResolvers(),doneGate=Promise.withResolvers()
const simulation={
  async hear({text,preview}) {
    if(text!=='Start some disco chords and add a bass line.')throw Error('Unexpected cue')
    const program='play chords; play bass'
    await previewGate.promise
    preview(program)
    await doneGate.promise
    return {program,ms:550,transcript:text}
  },
  async close(){}
}
const server=createDisco(codex?{}:{codex:simulation})
let browser
const args=['--disable-background-timer-throttling','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+file+'%noloop']
const button=(page,name)=>page.getByRole('button',{name,exact:true})
async function visit({viewport,allow=true,live=false}={}) {
  const page=await browser.newPage({viewport:viewport||{width:1280,height:720},permissions:allow?['microphone']:[],acceptDownloads:true})
  page.on('pageerror',e=>faults.push(e.message))
  page.on('request',r=>{if(r.url().includes('/api/'))requests.push(new URL(r.url()).pathname)})
  page.on('response',r=>{if(r.status()>=400)faults.push(r.status()+' '+new URL(r.url()).pathname)})
  page.setDefaultTimeout(8000)
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+(live?'?live&voice=gpt':''))
  await assertProjection(page)
  return page
}
const screenshot=(p,name)=>p.screenshot({path:join(out,name+'.png')})
const edit=async(p,line)=>{
  const control=p.locator('#codeInput')
  await control.fill(line)
  await control.press('Enter')
  await p.waitForFunction(()=>document.querySelector('#codeInput').value==='')
  await control.blur()
}
const message=(p,pattern)=>p.locator('#message').filter({hasText:pattern}).waitFor({state:'visible'})
async function save(p,name) {
  const [item]=await Promise.all([p.waitForEvent('download',{timeout:20000}),p.locator('#export').click()])
  const path=join(out,name+'.wav')
  await item.saveAs(path)
  const result=readFileSync(path)
  assert.equal(result.toString('ascii',0,4),'RIFF')
  assert.equal(result.readUInt32LE(24),R)
  assert.equal(result.readUInt16LE(22),2)
  const words=new Int16Array(result.buffer,result.byteOffset+44,(result.length-44)/2)
  assert.ok(words.some(v=>Math.abs(v)>150))
  return words.length/2
}
async function modes(p) {
  const key=k=>p.keyboard.press(k)
  const click=id=>p.locator('#'+id).click()
  await click('demo')
  await button(p,'End demo').waitFor()
  await key('c')
  await p.locator('#log').filter({hasText:'compose.generate_harmony'}).waitFor()
  await edit(p,'tone chords organ; tone bass live; play piano; play arp; play drums')
  await p.waitForFunction(()=>document.querySelector('#laneTitle').textContent==='BASS')
  await checkLayout(p)
  await screenshot(p,'score')
  await key('m')
  await button(p,'Mute Bass').click()
  await p.waitForFunction(()=>document.querySelector('[aria-label="Mute Bass"]').getAttribute('aria-pressed')==='true')
  await button(p,'Solo Chords').click()
  await p.waitForFunction(()=>document.querySelector('[aria-label="Solo Chords"]').getAttribute('aria-pressed')==='true')
  await button(p,'Solo Chords').click()
  await p.locator('#speed').press('ArrowRight')
  await p.waitForFunction(()=>document.querySelector('#bpmLabel').textContent==='123 BPM')
  await button(p,'Close mixer').click()
  await key('u')
  await p.waitForFunction(()=>document.querySelector('#bpmLabel').textContent==='122 BPM')
  await key('p')
  await button(p,'Resume').waitFor()
  await key('p')
  await button(p,'Pause').waitFor()
  if (await p.evaluate(()=>document.fullscreenEnabled)) {
    await key('f')
    await p.waitForFunction(()=>!!document.fullscreenElement)
    await key('f')
    await p.waitForFunction(()=>!document.fullscreenElement)
  }
  await key('m')
  const frames=await save(p,'mix')
  assert.equal(frames,Math.round(R*960/122))
  await click('reset')
  await p.locator('#demo').waitFor()
  await p.locator('#codeButton').click()
  await screenshot(p,'cleared')
  console.log('Playback, scoring, mix, tempo, undo, pause, fullscreen, export and clear OK')
}
async function checkLayout(p) {
  const original=p.viewportSize()
  const sizes=[[1440,810],[1280,720],[1152,648],[1100,700],[1024,740],[980,770],[912,610],
    [840,560],[734,588],[701,541],[694,660],[560,570],[430,932],[390,844],[360,700],
    [320,568],[666,372],[844,390],[932,430]]
  for (const [width,height] of sizes) {
    await p.setViewportSize({width,height})
    // Keep the score and the dock on screen even on a slow renderer.
    await p.locator('#codeInput').focus()
    const collisions=await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
      const items=['#message','#dock','#trace','#pitchPanel','#meterPanel','nav','.brand','#hint']
        .map(id=>({id,...document.querySelector(id).getBoundingClientRect().toJSON()}))
        .filter(b=>b.width&&b.height)
      const issues=[]
      for (const [i,a] of items.entries()) {
        if(a.left<0||a.top<0||a.right>innerWidth+1||a.bottom>innerHeight+1) issues.push(a.id+' off screen')
        for(const b of items.slice(i+1))
          if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)issues.push(a.id+' over '+b.id)
      }
      resolve(issues)
    })))
    assert.deepEqual(collisions,[],width+' × '+height+' layout '+collisions.join(', '))
  }
  await p.setViewportSize(original)
  await p.locator('#codeInput').blur()
  console.log('Score, controls and note panels fit '+sizes.length+' viewport sizes')
}
async function microphone(p) {
  await p.keyboard.press('h')
  await message(p,/Hum the lead/)
  await p.keyboard.press('u')
  await p.waitForFunction(()=>document.querySelector('#listen').getAttribute('aria-pressed')==='false')
  await p.keyboard.press('c')
  await p.keyboard.press('v')
  await p.waitForFunction(()=>document.querySelector('#listen').getAttribute('aria-pressed')==='true')
  await p.locator('#log article.preview').waitFor()
  await p.waitForTimeout(520)
  const live=await p.locator('#log article.preview').textContent()
  assert.equal(JSON.parse(live).open,true)
  assert.ok(JSON.parse(live).notes.every(n=>n.beat && n.hz>0 && n.ms>0))
  await screenshot(p,'receiving')
  await p.waitForFunction(()=>document.querySelector('#listen').getAttribute('aria-pressed')==='false')
  await p.locator('#log').filter({hasText:'vocal.transcribe_notes'}).waitFor()
  assert.match(await p.locator('#log').textContent(),/D3\s+E3\s+F3/)
  assert.equal(await p.locator('#log article.preview').count(),0)
  assert.deepEqual(await p.locator('#log article').last().evaluate(el=>JSON.parse(el.textContent).notes.map(n=>n.note)),['D3','E3','F3'])
  await screenshot(p,'transcription')
  await p.keyboard.press('m')
  for (const option of ['studio','high','harmony','low','natural','coda']) {
    await p.locator('#timbre').selectOption(option)
    await p.waitForFunction(v=>document.querySelector('#log').textContent.includes('tone vocal '+v),option)
  }
  await screenshot(p,'vocal')
  await save(p,'vocal')
  await p.locator('#reset').click()
  assert.equal(await p.locator('#reset').textContent(),'Delete takes?')
  await p.locator('#reset').click()
  await p.waitForFunction(()=>document.querySelector('#log').textContent.includes('Ready for a cue'))
  assert.ok(!(await p.locator('#log').textContent()).includes('vocal.transcribe_notes'))
  assert.equal(await p.locator('#noteSequence').textContent(),'')
  console.log('Cancel, three synthetic pitches, six vocal choices, export, clear and erasure of the visible note history OK')
}
try {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  browser=await chromium.launch({headless:true,executablePath,args:[...args,'--enable-unsafe-swiftshader']})
  const p=await visit()
  assert.equal(await p.locator('#stage').getAttribute('data-renderer'),'WebGL2')
  await screenshot(p,'studio')
  await modes(p)
  await microphone(p)
  await p.close()
  const session=await visit({live:true,viewport:{width:1600,height:900}})
  assert.ok(await session.locator('#demo').isHidden())
  assert.ok(await session.locator('#arrangement').isHidden())
  assert.ok(await session.locator('#sessionVoice').isVisible())
  assert.ok(await session.locator('#log').isVisible())
  await edit(session,'play chords')
  await session.locator('#arrangement').waitFor()
  assert.equal(await session.locator('#partCount').textContent(),'1 PART')
  assert.equal(await session.locator('.trackLabels').textContent(),'Chords')
  const pos=await session.locator('.rollHead').evaluate(el=>el.style.transform)
  await session.waitForFunction(x=>document.querySelector('.rollHead').style.transform!==x,pos)
  await screenshot(session,'live')
  await session.close()
  console.log('Empty session, speech label, part count and moving score OK')
  const narrow=await visit({viewport:{width:390,height:844},allow:false})
  await screenshot(narrow,'mobile')
  await button(narrow,'How to play').click()
  await narrow.locator('#suggestions button').first().click()
  await button(narrow,'Mixer').click()
  await screenshot(narrow,'mobile-mix')
  await button(narrow,'Close mixer').click()
  await narrow.keyboard.press('h')
  await message(narrow,/Allow microphone access/)
  await narrow.close()
  assert.deepEqual(requests,[])
  console.log('Narrow layout, permission denial and no Codex calls during local use OK')
  {
    const typed=await visit()
    await typed.keyboard.press('c')
    await typed.keyboard.press('/')
    const line=typed.locator('#direction')
    await line.fill('Start some disco chords and add a bass line.')
    await line.press('Enter')
    if(!codex) {
      await typed.locator('#scoreState').filter({hasText:/CODEX [0-9]/}).waitFor()
      previewGate.resolve()
      await typed.locator('#cueProgram').filter({hasText:'play chords; play bass'}).waitFor()
      assert.ok(!(await typed.locator('#log').textContent()).includes('codex.turn'))
      await screenshot(typed,'preview')
      doneGate.resolve()
    }
    await typed.waitForFunction(()=>document.querySelector('#log').textContent.includes('codex.turn'),null,{timeout:26000})
    await typed.locator('#cueProgram').waitFor({state:'hidden'})
    assert.equal(await typed.locator('#log article').count(),2)
    await typed.keyboard.press('m')
    await button(typed,'Mute Bass').waitFor()
    await button(typed,'Mute Chords').waitFor()
    assert.deepEqual(requests,['/api/cue'])
    await typed.close()
    console.log(codex?'Typed Codex direction OK':'Simulated Codex stream, elapsed time, validated preview and final edit OK')
  }
  await browser.close()
  browser=await chromium.launch({headless:true,executablePath,args:[...args,'--disable-webgl']})
  const fallback=await visit({viewport:{width:1024,height:640}})
  assert.equal(await fallback.locator('#stage').getAttribute('data-renderer'),'Canvas')
  await fallback.keyboard.press('c')
  await edit(fallback,'play chords; play bass; play drums; play lead; play arp')
  await fallback.waitForTimeout(3700)
  await screenshot(fallback,'fallback')
  assert.deepEqual(faults,[])
  console.log('Canvas playback and console checks OK')
} finally {
  previewGate.resolve()
  doneGate.resolve()
  if (faults.length) console.log('Faults',faults)
  await browser?.close()
  server.close()
  server.closeAllConnections()
  rmSync(temp,{recursive:true,force:true})
}
