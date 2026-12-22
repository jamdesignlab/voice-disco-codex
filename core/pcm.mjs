// The input clock is always 24 kHz. The output clock is always 48 kHz.
export const INPUT = 24000
export const OUTPUT = 48000
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))

export function pcm16(samples) {
  const view = new DataView(new ArrayBuffer(samples.length * 2))
  for (let i = 0; i < samples.length; i++) view.setInt16(2 * i, Math.round(clamp(samples[i], -1, 1) * 32767), true)
  return new Uint8Array(view.buffer)
}

export function decode16(bytes) {
  const src = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const dst = new Float32Array(bytes.length / 2)
  for (let i = 0; i < dst.length; i++) dst[i] = src.getInt16(2 * i, true) / 32768
  return dst
}

export function wav(pcm, rate = INPUT, channels = 1) {
  const out = new Uint8Array(44 + pcm.byteLength)
  const header = new DataView(out.buffer)
  const write = (offset, text) => out.set(new TextEncoder().encode(text), offset)
  write(0, 'RIFF')
  header.setUint32(4, out.length - 8, true)
  write(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, channels, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, 2 * channels * rate, true)
  header.setUint16(32, 2 * channels, true)
  header.setUint16(34, 16, true)
  write(36, 'data')
  header.setUint32(40, pcm.byteLength, true)
  out.set(pcm, 44)
  return out
}
