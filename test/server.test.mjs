import test from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { createDisco } from '../server/index.mjs'
import { Codex, parseReply, previewLine, startOptions, cliArgs } from '../server/codex.mjs'
import { contextFor } from '../core/program.mjs'
import { newSong } from '../core/score.mjs'

function mockCli({audio=true,hang=false,accountType='chatgpt',downgrade=false,isolated=true,approvalPolicy='never'}={}) {
  const p=new EventEmitter()
  const requests=[]
  const send=msg=>p.stdout.write(JSON.stringify(msg)+'\n')
  const ok=(id,result)=>send({id,result})
  let seq=0
  const respond=({method,id,params})=>{
    switch(method) {
      case 'initialized':return
      case 'account/read':return ok(id,{account:{type:accountType}})
      case 'model/list':return ok(id,{data:[
        {model:'gpt-6.2-sol',inputModalities:['text'],serviceTiers:[{id:'priority'},{id:'ultrafast'}]},
        {model:'gpt-6.3-astra',isDefault:true,inputModalities:audio?['text','audio']:['text'],serviceTiers:[{id:'priority'}]}
      ]})
      case 'thread/start':return ok(id,{thread:{id:'test'+(++seq)},model:params.model,serviceTier:downgrade?null:params.serviceTier,isolatedDynamicTools:isolated,approvalPolicy})
      case 'turn/start': {
        const {threadId}=params
        ok(id,{turn:{id:'turn1'}})
        send({method:'item/tool/call',id:1001,params:{threadId}})
        if(hang) return
        const notify=(method,body)=>send({method,params:{threadId,...body}})
        notify('item/agentMessage/delta',{delta:'{"program": "play'})
        notify('item/agentMessage/delta',{delta:' bass", "transcript":'})
        notify('item/agentMessage/delta',{delta:'"Add bass."}'})
        notify('turn/completed',{turn:{status:'completed'}})
        break
      }
      default:if(method) ok(id,{})
    }
  }
  p.stdout=new PassThrough()
  p.stdin=new Writable({write(chunk,encoding,cb){
    const msg=JSON.parse(chunk)
    requests.push(msg)
    queueMicrotask(()=>respond(msg))
    cb()
  }})
  p.kill=()=>{p.stdout.end();p.emit('exit',0)}
  const client=new Codex((command,args,options)=>{
    assert.ok(args.includes('app-server'))
    assert.equal(options.env.OPENAI_API_KEY,undefined)
    return p
  })
  return {client,requests}
}

test('only complete, playable, reversible replies can preview',()=>{
  assert.equal(previewLine('{"program":"play bass'),undefined)
  assert.equal(previewLine('{"program":"play bass",'), 'play bass')
  assert.equal(previewLine('{"program":"clear","transcript":""}'),undefined)
  assert.equal(previewLine('{"program":"arm vocal",'),undefined)
  assert.equal(previewLine('{"program":"not-valid",'),undefined)
  assert.equal(parseReply('{"transcript":"  Ok ","program":" tone vocal high "}').program,'tone vocal high')
  for (const raw of ['','{}','{"program":"echo","transcript":""}','{"program":"play chords","transcript":null}'])
    assert.throws(()=>parseReply(raw),/unplayable/)
})

test('Codex hears audio in Astra Fast and writes the score in a separate, text-only Sol Ultrafast turn',async t=>{
  const {client,requests}=mockCli()
  t.after(()=>client.close())
  const early=[]
  const audio=new Uint8Array(12000)
  const reply=await client.hear({pcm:audio,context:contextFor(newSong()),preview:p=>early.push(p)})
  assert.deepEqual(early,['play bass'])
  assert.equal(reply.program,'play bass')
  assert.equal(reply.transcript,'Add bass.')
  const [thread,score]=requests.filter(q=>q.method==='thread/start')
  assert.deepEqual(thread.params,startOptions('gpt-6.3-astra','priority','voice'))
  assert.deepEqual(score.params,startOptions('gpt-6.2-sol','ultrafast'))
  assert.equal(reply.voice.serviceTier,'priority')
  assert.equal(reply.executor.serviceTier,'ultrafast')
  assert.equal(thread.params.ephemeral,true)
  assert.equal(thread.params.isolatedDynamicTools,true)
  assert.deepEqual(thread.params.environments,[])
  assert.deepEqual(thread.params.dynamicTools,[])
  assert.ok(cliArgs.includes('shell_tool')&&cliArgs.includes('hooks')&&cliArgs.includes('plugins'))
  const input=requests.find(q=>q.method==='turn/start').params.input
  assert.deepEqual(input.map(x=>x.type),['text','audio'])
  assert.ok(input[1].url.startsWith('data:audio/wav;base64,UklGR'))
  assert.equal(Buffer.from(input[1].url.split(',')[1],'base64').length,audio.length+44)
  const turns=requests.filter(q=>q.method==='turn/start').map(q=>q.params)
  assert.deepEqual(turns.map(o=>o.serviceTier),['priority','ultrafast'])
  assert.deepEqual(turns.map(o=>o.effort),['low','low'])
  assert.equal(turns[1].input.length,1)
  assert.deepEqual(JSON.parse(turns[1].input[0].text),{score:contextFor(newSong()),cue:'Add bass.'})
  assert.ok(requests.some(q=>q.id===1001 && q.error?.code===-32601))
  assert.ok(requests.some(q=>q.method==='thread/unsubscribe'))
})

test('a text-only account does not receive microphone recordings',async t=>{
  const {client,requests}=mockCli({audio:false})
  t.after(()=>client.close())
  assert.equal((await client.ready()).audio,false)
  await assert.rejects(client.hear({pcm:new Uint8Array(12000),context:{}}),/audio-capable/)
  assert.ok(!requests.some(q=>q.method==='turn/start'))
  assert.equal((await client.hear({text:'Add bass',context:{}})).program,'play bass')
})

test('cancelling interrupts an active turn and drops its ephemeral thread',async t=>{
  const {client,requests}=mockCli({hang:true})
  t.after(()=>client.close())
  const abort=new AbortController()
  const reply=client.hear({text:'Add bass',context:{},signal:abort.signal})
  await new Promise(resolve=>{
    function wait(){if(requests.some(q=>q.method==='turn/start')) resolve();else setImmediate(wait)}
    wait()
  })
  abort.abort()
  await assert.rejects(reply,/Cancelled/)
  assert.ok(requests.some(q=>q.method==='turn/interrupt'))
  assert.ok(requests.some(q=>q.method==='thread/unsubscribe'))
})

async function service(t) {
  const {client,requests}=mockCli()
  const server=createDisco({codex:client,bank:{index:{rate:48000},bytes:Buffer.from([1,2,3])}})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const root='http://127.0.0.1:'+server.address().port
  t.after(async()=>{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    await client.close()
  })
  const post=(path,data,origin=root)=>fetch(root+path,{method:'POST',headers:{
    'Content-Type':'application/json','X-Disco':'1','Origin':origin},body:JSON.stringify(data)})
  return {root,requests,post}
}

test('only public web assets and the selected bank are served by the loopback server',async t=>{
  const {root}=await service(t)
  const main=await fetch(root)
  assert.equal(main.status,200)
  assert.match(main.headers.get('content-security-policy'),/frame-ancestors 'none'/)
  assert.match(await main.text(),/Voice Disco/)
  for(const uri of ['/web/stage.js','/core/ear.mjs','/web/mark.svg','/bank/index','/bank/audio'])
    assert.equal((await fetch(root+uri)).status,200,uri)
  for(const uri of ['/.env.local','/server/codex.mjs','/out/verification/report.json','/private/reference/disco.mp4','/README.md','/../package.json'])
    assert.equal((await fetch(root+uri)).status,404,uri)
})

test('a cue needs the page origin and a bounded payload with one input modality',async t=>{
  const {root,requests,post}=await service(t)
  assert.equal((await post('/api/ready',{},'https://example.com')).status,403)
  assert.equal((await fetch(root+'/api/cue',{method:'POST'})).status,403)
  for(const data of [{},{text:'cue'},{text:'',context:{}},{pcm:'?malformed',context:{}},
    {context:{},text:'too long'.repeat(140)},{text:'cue',pcm:'aa',context:{}},{text:'cue',context:'x'.repeat(4000)}])
    assert.equal((await post('/api/cue',data)).status,400)
  assert.equal(requests.length,0)
  assert.equal((await post('/api/ready',{})).status,200)
  const res=await post('/api/cue',{context:{},text:'bass'})
  assert.equal(res.status,200)
  const rows=(await res.text()).trim().split('\n').map(line=>JSON.parse(line))
  assert.deepEqual(rows.map(x=>x.type),['phase','preview','done'])
  assert.equal(rows[0].step,'score')
  assert.ok(rows.slice(1).every(x=>x.program==='play bass'))
})
test('accounts without a ChatGPT session or the selected speed and isolation settings cannot submit a turn',async t=>{
  for (const options of [{accountType:'apiKey'},{accountType:'gcp'},{downgrade:true},{isolated:false},{approvalPolicy:'on-request'}]) {
    const {client,requests}=mockCli(options)
    t.after(()=>client.close())
    await assert.rejects(client.hear({pcm:new Uint8Array(12000),context:{}}),/sign-in|requested fast|tool isolation/)
    assert.ok(!requests.some(q=>q.method==='turn/start'))
  }
})

test('route selection requires a compatible input and a fast tier',async()=>{
  const {chooseRoutes}=await import('../server/orchestrator.mjs')
  const m=(model,modes,...ids)=>({model,inputModalities:modes.split(','),serviceTiers:ids.map(id=>({id}))})
  const terra=m('gpt-6.1-terra','text','priority')
  const luna=m('gpt-6-luna','text','priority')
  const sol=m('gpt-6.2-sol','text','priority','ultrafast')
  const voice=m('gpt-6.3-astra','text,audio','priority','ultrafast')
  assert.equal(chooseRoutes([luna,terra]).executor.model,terra.model)
  assert.equal(chooseRoutes([luna]).executor.model,luna.model)
  assert.equal(chooseRoutes([terra,sol]).audio,false)
  assert.equal(chooseRoutes([voice,sol]).voice.serviceTier,'ultrafast')
  assert.equal(chooseRoutes([{...sol,hidden:true},terra]).executor.model,terra.model)
  assert.throws(()=>chooseRoutes([m('any','text,audio')]),/Fast/)
})

test('audio and score stages stay independent and an interrupted transcript cannot reach the second model',async()=>{
  const {orchestrate}=await import('../server/orchestrator.mjs')
  const routes={voice:{model:'speech'},executor:{model:'score'}}
  const calls=[],heard=[]
  const run=async q=>{
    calls.push(q)
    if(q.step==='voice') {
      q.preview('play lead')
      q.preview('tone chords organ; play lead')
      q.preview('grid bass D3 . . . . . . . . . . . . . . .')
      q.preview('play bass')
      return {program:'play bass',transcript:'Please add an organ'}
    }
    return {program:'tone chords organ'}
  }
  const out=await orchestrate(routes,run,{pcm:new Uint8Array(12),context:{},preview:p=>heard.push(p)})
  assert.deepEqual(heard,['play bass'])
  assert.equal(out.program,'tone chords organ')
  assert.equal(calls[1].text,'Please add an organ')
  assert.equal(calls[1].pcm,undefined)
  const ctrl=new AbortController()
  let count=0
  await assert.rejects(orchestrate(routes,async()=>{
    count++
    ctrl.abort()
    return {transcript:'Hello'}
  },{pcm:new Uint8Array(12),signal:ctrl.signal}),{name:'AbortError'})
  assert.equal(count,1)
})
