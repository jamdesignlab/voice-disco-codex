import { shader, meshes } from './geometry.js'
import { backVertex, background, objectVertex, objectFragment, lightVertex, lightFragment, projectionLens } from './shaders.js'
import { project, atmosphere } from './project.js'
import { compile } from '../core/score.mjs'

class GL {
  constructor(gl) {
    this.gl=gl
    this.items=meshes(gl)
    this.sky=shader(gl,backVertex,background)
    this.solid=shader(gl,objectVertex,objectFragment)
    this.sprites=shader(gl,lightVertex,lightFragment)
    this.lens=shader(gl,backVertex,projectionLens)
    this.picture=gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D,this.picture)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    this.locations=new Map()
    for (const program of [this.sky,this.solid,this.sprites]) {
      const uniforms={}
      for (const name of ['scene','pulse','aspect','focus','warm']) uniforms[name]=gl.getUniformLocation(program,name)
      this.locations.set(program,uniforms)
    }
  }
  draw(s,width,height) {
    const gl=this.gl
    const aspect=width/height
    const use=program=>{
      gl.useProgram(program)
      const u=this.locations.get(program)
      gl.uniform2f(u.focus,.5,.5)
      if (u.aspect) gl.uniform1f(u.aspect,aspect)
      if (u.warm) gl.uniform1f(u.warm,s.warm)
      return u
    }
    gl.viewport(0,0,width,height)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    const u=use(this.sky)
    gl.uniform4f(u.scene,aspect,height,s.time,s.warm)
    gl.uniform4f(u.pulse,s.clock,s.pulse,s.mic,s.bass)
    gl.drawArrays(gl.TRIANGLES,0,3)
    gl.enable(gl.DEPTH_TEST)
    use(this.solid)
    this.items.block.flush()
    this.items.disc.flush()
    this.items.bubble.flush()
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
    use(this.sprites)
    this.items.light.flush()
    gl.disable(gl.BLEND)
    if (this.skipLens) return
    gl.useProgram(this.lens)
    gl.bindTexture(gl.TEXTURE_2D,this.picture)
    const resized=this.w!==width || this.h!==height
    if(resized) {
      this.w=width
      this.h=height
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,width,height,0,gl.RGB,gl.UNSIGNED_BYTE,null)
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,width,height)
    if (resized && gl.getError()!==gl.NO_ERROR) {
      this.skipLens=true
      gl.canvas.dataset.lens='off'
      return
    }
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
}

// Same event geometry, sorted in camera depth, on older browsers without
// WebGL 2. This path trades reflections and bevels for compatibility.
class Canvas {
  solids=[]
  lights=[]
  items={
    block:{push:(...a)=>this.solids.push(['box',...a])},
    bubble:{push:(...a)=>this.solids.push(['orb',...a])},
    disc:{push:(...a)=>this.solids.push(['disc',...a])},
    light:{push:(...a)=>this.lights.push(a)}
  }
  constructor(canvas) {this.ctx=canvas.getContext('2d')}
  draw(scene,w,h) {
    const c=this.ctx
    const {warm,clock,bass}=scene
    c.setTransform(h,0,0,h,w/2,h/2)
    const bg=c.createLinearGradient(-.64,-.38,.58,.44)
    bg.addColorStop(0,'hsl('+(244+79*warm)+' 83% 51%)')
    bg.addColorStop(.54,'hsl('+(308+27*warm)+' 74% 53%)')
    bg.addColorStop(1,'hsl('+(266+95*warm)+' 89% 58%)')
    c.fillStyle=bg
    c.fillRect(-w/h,-1,2*w/h,2)
    if (bass) {
      const f=c.createLinearGradient(0,0,0,.5)
      f.addColorStop(0,'#68aaff00');f.addColorStop(1,'#00baffcf')
      c.fillStyle=f;c.beginPath();c.moveTo(0,0);c.lineTo(.32,.5);c.lineTo(-.32,.5);c.fill()
    }
    const circle=(x,y,r)=>{c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke()}
    c.strokeStyle='#beefffb0'
    c.lineWidth=1.5/h
    c.shadowColor=warm>.6?'white':'#64f6ff'
    c.shadowBlur=8
    for (const r of [.088,.112,.122,.158,.133/(1.1-(clock/6)%1),.133/(1.1-(clock/6+.5)%1)]) circle(0,0,r)
    c.shadowBlur=0
    for (const [kind,x,y,z,a,b,d,rx,ry,rz,r,g,blue] of this.solids.sort((a,b)=>b[3]-a[3])) {
      // A long chord can straddle the near plane. Its center may
      // already be behind the eye while its far edge is still visible.
      if(z<=.001) continue
      c.save()
      c.translate(x/z,-y/z);c.rotate(-rz)
      const col='rgb('+[r,g,blue].map(v=>Math.round(v*255)).join(',')+')'
      const f=c.createLinearGradient(0,-b/z,0,b/z)
      f.addColorStop(0,'#fff');f.addColorStop(.34,col);f.addColorStop(1,col)
      c.fillStyle=f;c.beginPath()
      if (kind==='box') {
        c.roundRect(-a/z,-b/z,2*a/z,2*b/z,.18*b/z)
        c.fill()
        c.globalAlpha=.37
        c.beginPath()
        c.moveTo(-a/z,b/z);c.lineTo(a/z,b/z)
        c.lineTo((x+a)/(z+d)-x/z,y/z-(y-b)/(z+d))
        c.lineTo((x-a)/(z+d)-x/z,y/z-(y-b)/(z+d))
      } else c.ellipse(0,0,a/z,b/z,0,0,Math.PI*2)
      c.fill();c.restore()
    }
    c.globalCompositeOperation='lighter'
    for (const [x,y,r,red,g,b,a] of this.lights) {
      if (a<0) {
        c.lineWidth=.9/h;c.strokeStyle='rgba(255,255,255,'+(-a*.44)+')'
        circle(x,-y,r*.85);circle(x,-y,r*.084)
      } else {
        const f=c.createRadialGradient(x,-y,0,x,-y,r)
        f.addColorStop(0,'rgba(210,243,255,'+a+')')
        f.addColorStop(1,'rgba(111,242,255,0)')
        c.fillStyle=f;c.fillRect(x-r,-y-r,2*r,2*r)
      }
    }
    c.globalCompositeOperation='source-over'
    this.solids.length=this.lights.length=0
  }
}

export class Stage {
  constructor(canvas) {
    this.canvas=canvas
    this.reduced=matchMedia('(prefers-reduced-motion: reduce)')
    this.prepare()
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true})
    canvas.addEventListener('webglcontextrestored',()=>{this.prepare();this.lost=false})
  }
  prepare() {
    const gl=this.canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,powerPreference:'high-performance'})
    this.renderer=gl?new GL(gl):new Canvas(this.canvas)
    this.canvas.dataset.renderer=gl?'WebGL2':'Canvas'
  }
  set(song) {
    this.song=song
    this.plan=compile(song)
    // Show one set of blocks per held bar. A two-bar chord remains
    // one sustained attack in the audio, with two visual measures.
    this.plan.segments=this.plan.events.flatMap(e=>{
      if(e.lane!=='chords'||e.length<=16||e.tone==='synth') return e
      return Array.from({length:Math.ceil(e.length/16)},(_,i)=>({
        ...e,at:e.at+i*16,length:Math.min(16,e.length-i*16)
      }))
    })
  }
  draw(step,time,live={}) {
    if (this.lost || !this.plan) return
    const target=this.canvas
    const w=target.clientWidth,h=target.clientHeight
    if (!w || !h) return
    const ratio=Math.min(2,window.devicePixelRatio||1,Math.sqrt(2880000/(w*h)))
    const width=Math.round(w*ratio),height=Math.round(h*ratio)
    if (target.width!==width || target.height!==height) {target.width=width;target.height=height}
    const still=this.reduced.matches
    const scene=atmosphere(this.song,step/4,still?2:time,live.level||0,still)
    project(scene,this.plan,still?1.2:step,this.renderer.items,width/height,live)
    this.renderer.draw(scene,width,height)
  }
}
