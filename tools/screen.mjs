// Sample a newly drawn frame in the animation callback, before WebGL
// discards its default drawing buffer. A mounted but blank canvas fails.
export async function assertProjection(page) {
  await page.waitForFunction(()=>{
    const surface=document.querySelector('#stage')
    if (!surface?.dataset.renderer || !surface.width || !surface.height)return false
    const probe=document.createElement('canvas')
    probe.width=24
    probe.height=14
    const ctx=probe.getContext('2d')
    ctx.drawImage(surface,0,0,probe.width,probe.height)
    const bytes=ctx.getImageData(0,0,probe.width,probe.height).data
    const colors=new Set()
    for(let i=0;i<bytes.length;i+=4) {
      const r=bytes[i],g=bytes[i+1],b=bytes[i+2]
      if (r+g+b>120)colors.add((r>>4)*256+(g>>4)*16+(b>>4))
    }
    return colors.size>=9
  },null,{timeout:6500})
  await page.evaluate(()=>{
    const canvas=document.querySelector('#stage')
    if(canvas.dataset.renderer!=='WebGL2')return
    const gl=canvas.getContext('webgl2')
    if (!gl || gl.isContextLost() || gl.getError()!==gl.NO_ERROR || canvas.dataset.lens==='off')
      throw Error('The 3D projection failed a graphics check.')
  })
}
