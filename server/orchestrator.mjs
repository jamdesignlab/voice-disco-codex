// Read the signed-in account's catalog on each fresh app-server connection.
// Speed is requested per ephemeral thread. Never change the user's settings.
const voices=['gpt-6.3-astra']
const writers=['gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna','gpt-6.2-astra','gpt-6.3-astra']
function route(models,order,modality) {
  const usable=models.filter(m=>m.inputModalities?.includes(modality) && !m.hidden)
  const candidates=order.map(name=>usable.find(m=>m.model===name)).filter(Boolean)
  if(modality==='text') candidates.push(...usable.filter(m=>!order.includes(m.model)))
  for (const serviceTier of ['ultrafast','priority']) {
    const chosen=candidates.find(m=>m.serviceTiers?.some(t=>t.id===serviceTier))
    if (chosen) return {model:chosen.model,serviceTier}
  }
}
export function chooseRoutes(models) {
  const voice=route(models,voices,'audio')
  const executor=route(models,writers,'text')
  if (!executor) throw Error('Codex needs a text model with Fast or Ultrafast access. Local playing still works.')
  return {model:voice?.model||executor.model,audio:!!voice,voice,executor}
}
const timer=()=>performance.now()
const elapsed=start=>Math.round(timer()-start)

// A voice turn may suggest a reversible edit for immediate audition.
// Only the executor receives the final say. It gets the words and the
// original score, never the audio, an example answer or the suggestion.
export async function orchestrate(routes,run,{pcm,text,context,signal,preview,phase}) {
  const start=timer()
  if (pcm&&!routes.voice) throw Error('No audio-capable GPT-6.3 Astra with Fast access. Type a cue or capture a melody locally.')
  signal?.throwIfAborted()
  let transcript=text,voice,heard
  if(pcm) {
    const route=routes.voice
    phase?.({step:'voice',...route})
    const reply=await run({step:'voice',route,pcm,context,signal,preview:program=>{
      // Keep recording, transport, solo, gain and custom patterns under
      // the executor's control. A preview cannot create a lead.
      if (program.split(';').every(p=>/^\s*(play|tone|style|progression|palette)\s/.test(p)) &&
          !/\blead\b/.test(program)) {
        heard=program
        preview?.(program,'voice')
      }
    }})
    voice={...route,ms:elapsed(start)}
    transcript=reply.transcript
    signal?.throwIfAborted()
    if (!transcript) return {program:'ignore',transcript:'',ms:elapsed(start),model:route.model,voice}
  }
  const begin=timer()
  const route=routes.executor
  phase?.({step:'score',...route,transcript,voice})
  const reply=await run({step:'score',route,text:transcript,context,signal,
    preview:heard?undefined:program=>preview?.(program,'score')})
  signal?.throwIfAborted()
  const executor={...route,ms:elapsed(begin)}
  return {program:reply.program,transcript,voice,executor,ms:elapsed(start),model:route.model}
}
