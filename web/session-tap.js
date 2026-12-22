// Loaded only by the explicit recording tool. Record the microphone
// and the stereo master plus dry lead on a common clock. Its own output
// stays silent so that the microphone never feeds back into the room.
class Tap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block=new Int16Array(4*12288)
    this.used=0
  }
  process(inputs,output) {
    const left=inputs[0][0],right=inputs[0][1]||left,mic=inputs[1][0],lead=inputs[2][0]
    if (this.start===undefined && !mic) return true
    const length=output[0][0].length
    for (let i=0;i<length;i++) {
      if (!this.used)this.start=currentFrame+i
      this.block[this.used++]=word(left?.[i]||0)
      this.block[this.used++]=word(right?.[i]||0)
      this.block[this.used++]=word(mic?.[i]||0)
      this.block[this.used++]=word(lead?.[i]||0)
      if (this.used===this.block.length) {
        this.port.postMessage({first:this.start,samples:this.block},[this.block.buffer])
        this.used=0
        this.block=new Int16Array(4*12288)
      }
    }
    return true
  }
}
function word(x) {return Math.max(-32768,Math.min(32767,Math.round(32768*x)))}
registerProcessor('session-tap',Tap)
