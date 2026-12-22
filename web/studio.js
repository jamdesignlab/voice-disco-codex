import { AudioDeck, ready, ask } from './transport.js'
import { interpret } from '../core/program.mjs'
import { newSong, takeLayer, midiName, sounding } from '../core/score.mjs'
import { INPUT } from '../core/pcm.mjs'

const demo = [
  [0,'play chords; style disco','Start with some disco chords'],
  [16,'progression Dm7 Dm7 Fmaj7 G','Dm7 for two bars, then Fmaj7 and G'],
  [32,'tone chords organ','Put a Leslie and phaser on the organ'],
  [48,'play bass','Bring in a bass line'],
  [64,'tone bass live','Make the bass more live'],
  [96,'tone piano house','Give it a classic house piano'],
  [128,'play arp','Something sparkling on top'],
  [144,'play tambourine','Add a tambourine'],
  [192,'play lead','Play the lead line'],
  [224,'play drums','Go live drums']
]
const onlyLocal = new Set(['lead','vocal','bass','piano'])
const clock = ()=>performance.now()

export class Studio {
  song=newSong()
  revision=0
  history=[]
  level={}
  takes=new Map()
  pending=[]
  live=false
  requesting=false
  armed=null
  busy=false
  capturing=false
  oneShot=false
  runningDemo=false
  micGeneration=0
  generation=0
  nextTake=0
  activeJobs=new Map()
  armedAt=0
  turn=null
  inputAt=0
  constructor(emit,{fromMic=false}={}) {
    this.emit=emit
    this.fromMic=fromMic
    if (fromMic) this.song.chords=['Dm7']
    this.audio=new AudioDeck(e=>this.tick(e),e=>this.fail(e))
    this.worker=new Worker('/web/takes.js',{type:'module'})
    this.worker.onmessage=({data})=>this.message(data)
    this.worker.onerror=()=>{
      const error=Error('Voice analysis stopped. Reload to restart it.')
      for(const job of this.activeJobs.values()) job.reject(error)
      this.activeJobs.clear()
      this.stopMic()
      this.fail(error)
    }
  }
  notify() {this.emit({type:'state'})}
  fail(error) {this.emit({type:'fault',reason:typeof error==='string'?error:error.message})}
  event(action,transcript,extra={}) {
    this.emit({type:'activity',action,transcript,time:clock(),...extra})
  }
  async start() {
    await this.audio.start()
    if (!this.started) {
      this.started=clock()
      this.notify()
    }
  }
  tick(e) {
    this.emit(e)
    if (!this.runningDemo || !e.playing) return
    const item=demo[this.demoIndex]
    if (item && e.step+1===item[0]) {
      this.demoIndex++
      this.apply(item[1],item[2],'demo')
    }
    if (e.step>=256) {
      this.runningDemo=false
      this.notify()
    }
  }
  set(song,{save=true,reset=false}={}) {
    const before=this.song.layers.vocal, after=song.layers.vocal
    if (save && before && after?.pattern && before.take===after.take && before.tone!==after.tone) {
      // Audition the new voice from its first syllable on the next grid
      // tick, even if the previous playhead has reached the silent tail.
      after.pattern.offset=this.audio.next()%after.pattern.size
    }
    if (save && JSON.stringify(song)!==JSON.stringify(this.song)) {
      this.history.push(this.song)
      if (this.history.length>40) this.history.shift()
    }
    this.song=song
    this.revision++
    this.audio.play(song,this.revision,reset)
    this.worker.postMessage({type:'song',song})
    this.notify()
  }
  async showcase() {
    if (this.fromMic) throw Error('This session starts from the microphone. Open the home page for the instrumental demo.')
    if (this.runningDemo) {
      this.clear()
      return
    }
    await this.start()
    if (this.live) this.stopMic()
    this.invalidate()
    this.runningDemo=true
    this.demoIndex=1
    const [,line,label]=demo[0]
    this.set(interpret(newSong(),line).song,{reset:true})
    this.event('compose.generate_harmony',label,{program:line,source:'demo'})
  }
  clear() {
    if (this.oneShot) this.stopMic()
    this.runningDemo=false
    this.invalidate()
    this.arm(null)
    this.history=[]
    this.takes.clear()
    const blank=newSong()
    if(this.fromMic) blank.chords=['Dm7']
    this.set(blank,{save:false,reset:true})
    this.emit({type:'clear'})
  }
  undo() {
    this.runningDemo=false
    this.invalidate()
    if (this.armed) return this.cancelTake()
    const song=this.history.pop()
    if (song) {
      if (song.layers.vocal) {
        const take=this.takes.get(song.layers.vocal.take)
        if (take) this.audio.remember(take)
      }
      this.set(song,{save:false})
      this.event('session.undo','Last change undone')
    }
  }
  invalidate() {
    this.generation++
    this.request?.abort()
    this.rollbackPreview()
    this.turn=null
    this.pending=[]
  }
  rollbackPreview() {
    const test=this.turn?.audition
    if (!test) return
    this.turn.audition=null
    if(this.song!==test.edit.song) return
    this.history=test.history
    this.set(test.base,{save:false})
  }
  checkedEdit(code,base=this.song) {
    const action=interpret(base,code)
    if(this.fromMic && action.song.layers.lead &&
       (!base.layers.lead || JSON.stringify(base.layers.lead.pattern)!==JSON.stringify(action.song.layers.lead.pattern)))
      throw Error('Hum the lead into the microphone in this session. Press H to begin.')
    return action
  }
  async edit(code,label='') {
    await this.start()
    this.apply(code,label,'control')
  }
  apply(code,label='',source='Codex',extra={}) {
    const action=this.checkedEdit(code)
    if (source!=='demo' && code!=='ignore') this.runningDemo=false
    if (action.clear) return this.clear()
    if (action.undo) return this.undo()
    if (action.cancel) return this.cancelTake()
    if (action.finish) {if(this.armed)this.worker.postMessage({type:'finish'});return}
    if (action.changed) this.set(action.song)
    if (action.arm) {
      if (this.live) this.arm(action.arm)
      else void this.startMic(action.arm).catch(e=>this.fail(e))
    }
    this.event(action.actions[0].action,label,{program:action.program,source,actions:action.actions,...extra})
    if (source==='control' && /\b(?:play|tone) piano\b/.test(code)) this.expectRhythm()
    return action
  }
  expectRhythm() {
    this.pianoUntil=clock()+7700
    if (this.live) this.worker.postMessage({type:'rhythm'})
  }
  cancelTake() {
    if (this.oneShot) return this.stopMic()
    this.arm(null)
  }
  arm(lane) {
    this.armed=lane
    this.armedAt=clock()
    this.worker.postMessage(lane?{type:'arm',lane}:{type:'cancel'})
    this.notify()
  }
  async startMic(lane=null) {
    if (this.requesting) return
    if (this.live) {
      if (!lane) this.stopMic()
      else if (this.armed===lane) this.oneShot?this.stopMic():this.arm(null)
      else this.arm(lane)
      return
    }
    if (lane && !onlyLocal.has(lane)) throw Error('Unknown microphone mode.')
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Open the loopback link in Chrome to use a microphone.')
    this.requesting=true
    this.runningDemo=false
    const stamp=++this.micGeneration
    this.notify()
    let stream
    try {
      const access=navigator.mediaDevices.getUserMedia({audio:{
        echoCancellation:true, noiseSuppression:false, autoGainControl:false, channelCount:1
      }}).then(s=>{
        if (stamp!==this.micGeneration) for(const t of s.getTracks()) t.stop()
        else this.openingStream=stream=s
      })
      const caps=lane?null:ready().then(info=>{
        if (!info.audio) throw Error('Spoken directions need GPT-6.3 Astra Fast. Local humming and singing are available.')
        return info
      })
      const [,,status]=await Promise.all([this.start(),access,caps])
      if (stamp!==this.micGeneration || !stream) return
      this.model=status?.model
      this.routes=status
      this.oneShot=!!lane
      this.live=true
      this.arm(lane)
      this.audio.connect(stream,a=>{
        if (this.live && stamp===this.micGeneration) this.worker.postMessage({type:'frames',samples:a},[a.buffer])
      },()=>{
        this.stopMic()
        this.fail('The microphone was disconnected.')
      })
      this.openingStream=null
    } catch(e) {
      if (stamp===this.micGeneration) {
        this.stopMic()
        if (stream) for(const t of stream.getTracks()) t.stop()
        const problem=e.name==='NotAllowedError'?'Allow microphone access in the browser or type a cue.':
          e.name==='NotFoundError'?'No microphone found. Connect one or type a cue.':e.message
        throw Error(problem)
      }
    } finally {
      if (stamp===this.micGeneration) this.requesting=false
      this.notify()
    }
  }
  stopMic() {
    this.micGeneration++
    if (this.openingStream) {
      for (const track of this.openingStream.getTracks()) track.stop()
      this.openingStream=null
    }
    this.live=this.oneShot=this.capturing=this.requesting=false
    this.level={}
    this.pianoUntil=0
    this.audio.disconnect()
    this.invalidate()
    this.arm(null)
    this.worker.postMessage({type:'reset',song:this.song})
  }
  message(e) {
    if (e.type==='take'||e.type==='failure') {
      const job=this.activeJobs.get(e.id)
      if (!job) return
      this.activeJobs.delete(e.id)
      if (e.type==='take') job.resolve(e.take)
      else job.reject(Error(e.reason))
      return
    }
    if (!this.live) return
    if (e.type==='expired') {
      this.arm(null)
      if (this.oneShot) this.stopMic()
      return this.fail('No take heard. Try humming a little closer to the mic.')
    }
    if (e.type==='level') {
      this.level=e
      this.emit(e)
      return
    }
    if (e.type==='onset'||e.type==='quiet'||e.type==='phrase') {
      this.capturing=e.type==='onset'
      if (this.capturing) this.inputAt=clock()
      this.notify()
    }
    if (e.type==='phrase') this.enqueue(e)
  }
  async type(text) {
    if (!text.trim()) return
    await this.start()
    this.enqueue({text:text.trim()})
  }
  enqueue(cue) {
    if (this.pending.length>=6) return this.fail('Let the current cues finish first.')
    this.pending.push(cue)
    void this.drain()
  }
  async drain() {
    if (this.busy) return
    this.busy=true
    this.notify()
    try {
      while (this.pending.length) {
        const cue=this.pending.shift()
        const turn=this.generation
        try {
          let lane=cue.samples && (this.armed||cue.armed)
          // No captured audio from a local-only session can fall through
          // to the remote cue path, including on cancellation or expiry.
          if (cue.samples && this.oneShot && !lane) {
            this.stopMic()
            continue
          }
          // If a spoken piano request took longer than the next entire
          // phrase, recover a buffered bar without swallowing the words
          // that followed it. No audio needs to be submitted twice.
          if (!lane && cue.prefix && clock()<this.pianoUntil) {
            const start=cue.start+cue.prefix/INPUT
            const tail={...cue,samples:cue.samples.slice(cue.prefix),start,prefix:0,automatic:false}
            this.pending.unshift(tail)
            this.emit({type:'partition',original:cue.start,start})
            cue.samples=cue.samples.slice(0,cue.prefix)
            lane='piano'
          }
          if (!lane && cue.automatic) lane=clock()<this.pianoUntil?'piano':'lead'
          if (lane) {
            if (lane==='piano') this.pianoUntil=0
            this.armed=null
            this.worker.postMessage({type:'arm',lane:null})
            const {samples}=cue
            const id=++this.nextTake
            const job=Promise.withResolvers()
            this.activeJobs.set(id,job)
            this.worker.postMessage({type:'process',id,lane,song:this.song,samples},[samples.buffer])
            const take=await job.promise
            if (turn!==this.generation) continue
            if (lane==='vocal') {
              this.audio.remember(take)
              this.takes.set(id,take)
              while (this.takes.size>6) this.takes.delete(this.takes.keys().next().value)
              this.history=this.history.filter(s=>!s.layers.vocal || this.takes.has(s.layers.vocal.take))
            }
            const song=takeLayer(this.song,lane,take,this.audio.next())
            this.set(song)
            this.event('vocal.transcribe_notes',take.notes.map(n=>midiName(n.midi)).join('  '),
              {source:'mic',lane,notes:take.notes,bpm:take.bpm})
            if (this.oneShot) this.stopMic()
          } else {
            this.request=new AbortController()
            this.turn={start:clock(),preview:''}
            const reply=await ask(this.song,cue.text||cue.samples,(program,step)=>{
              if (turn!==this.generation || this.turn.audition) return
              let edit
              try {edit=this.checkedEdit(program)} catch {return}
              if (edit.changed && !edit.arm && !edit.clear && !edit.undo) {
                this.turn.audition={base:this.song,history:this.history.slice(),edit}
                this.turn.preview=program
                this.runningDemo=false
                this.set(edit.song)
                this.emit({type:'preview',step,program,revision:this.revision})
              }
            },this.request.signal,data=>{
              if(turn!==this.generation)return
              this.turn.phase=data
              const {step,model,serviceTier}=data
              this.emit({type:'phase',step,model,serviceTier})
              this.notify()
            })
            if (turn!==this.generation) continue
            const label=reply.transcript||cue.text||''
            const test=this.turn.audition
            const timing={ms:reply.ms,voice:reply.voice,executor:reply.executor}
            const final=test&&this.checkedEdit(reply.program,test.base)
            if(test && final.changed && !final.arm && !final.clear &&
               (final.program===test.edit.program || JSON.stringify(test.edit.song)===JSON.stringify(final.song))) {
              this.turn.audition=null
              this.event(final.actions[0].action,label,{program:reply.program,source:'Codex',...timing,actions:final.actions})
            } else {
              this.rollbackPreview()
              this.apply(reply.program,label,'Codex',timing)
            }
            if (/\b(?:play|tone) piano\b/.test(reply.program)) this.expectRhythm()
          }
        } catch(e) {
          if (turn===this.generation) {
            this.rollbackPreview()
            // The missing command could have armed a local take. Never
            // guess that a queued performance is another spoken direction.
            const missedVoice=this.live && !!cue.samples && !!this.turn
            if (this.oneShot || missedVoice) this.stopMic()
            this.fail(missedVoice?Error(e.message+' Listening stopped. Press Space to reconnect.'):e)
          }
        } finally {
          this.turn=null
        }
      }
    } finally {
      this.busy=false
      this.notify()
    }
  }
  async export() {
    if (!sounding(this.song).length) throw Error('Add a part first.')
    const worker=new Worker('/web/export.js',{type:'module'})
    const take=this.takes.get(this.song.layers.vocal?.take)
    try {
      const {promise,resolve,reject}=Promise.withResolvers()
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.bytes)
      worker.onerror=()=>reject(Error('Could not render the loop.'))
      worker.postMessage({song:this.song,take})
      return await promise
    } finally {worker.terminate()}
  }
}
