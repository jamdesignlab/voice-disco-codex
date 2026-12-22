// Mesh data stores unit core corners plus a unit normal. The vertex shader
// extrudes a fixed-radius bevel after scaling each instance to its gate.
function roundedBox() {
  const vertices=[],indices=[]
  const grid=[-1,-.55,0,0,.55,1],n=grid.length
  for (let d=0;d<3;d++) for (const side of [-1,1]) {
    const a=(d+1)%3,b=(d+2)%3,base=vertices.length/6
    for (let i=0;i<n;i++) for (let j=0;j<n;j++) {
      const p=[],v=[]
      p[d]=side;p[a]=i<n/2?-1:1;p[b]=j<n/2?-1:1
      v[d]=side;v[a]=grid[i];v[b]=grid[j]
      const mag=Math.hypot(...v)
      vertices.push(...p,...v.map(x=>x/mag))
      if (i && j) {
        const k=base+i*n+j
        indices.push(k,k-n,k-1,k-1,k-n,k-n-1)
      }
    }
  }
  return {vertices,indices}
}
function surface(segments,rings,point) {
  const vertices=[],indices=[]
  for (let j=0;j<=rings;j++) for (let i=0;i<=segments;i++) {
    vertices.push(...point(i*2*Math.PI/segments,j/rings))
    const k=j*(segments+1)+i
    if (i && j) indices.push(k,k-1,k-segments-1,k-1,k-segments-2,k-segments-1)
  }
  return {vertices,indices}
}
function ball() {
  return surface(20,12,(a,v)=>{
    const lat=Math.PI*(v-.5)
    const p=[Math.cos(a)*Math.cos(lat),Math.sin(lat),Math.sin(a)*Math.cos(lat)]
    return [...p,...p]
  })
}
function cymbal() {
  return surface(28,10,(a,v)=>{
    const r=.031+.969*v,c=Math.cos(a),s=Math.sin(a)
    const h=.15*r**3+.57*r+.46*Math.tanh(6*(r-.24))
    const grad=.45*r*r+.57+2.76/Math.cosh(6*(r-.24))**2
    return [r*c,r*s,h-.48,-grad*c,-grad*s,1]
  })
}

export function shader(gl,vs,fs) {
  const program=gl.createProgram()
  for (const [kind,text] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
    const stage=gl.createShader(kind)
    gl.shaderSource(stage,text)
    gl.compileShader(stage)
    const log=gl.getShaderInfoLog(stage)
    if (!gl.getShaderParameter(stage,gl.COMPILE_STATUS)) throw Error(log)
    gl.attachShader(program,stage)
    gl.deleteShader(stage)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  return program
}

class Batch {
  count=0
  constructor(gl,mesh,layout,fields,max) {
    this.gl=gl
    this.vao=gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    let loc=0
    const attrs=(values,perInstance)=>{
      const stride=values.reduce((a,b)=>a+b)
      let offset=0
      for (const size of values) {
        gl.enableVertexAttribArray(loc)
        gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride*4,offset*4)
        if (perInstance) gl.vertexAttribDivisor(loc,1)
        offset+=size
        loc++
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh.vertices),gl.STATIC_DRAW)
    attrs(layout,false)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(mesh.indices),gl.STATIC_DRAW)
    this.tris=mesh.indices.length
    this.stream=gl.createBuffer()
    this.stride=fields.reduce((a,b)=>a+b)
    this.data=new Float32Array(this.stride*max)
    gl.bindBuffer(gl.ARRAY_BUFFER,this.stream)
    gl.bufferData(gl.ARRAY_BUFFER,this.data.byteLength,gl.STREAM_DRAW)
    attrs(fields,true)
    gl.bindVertexArray(null)
  }
  push(...values) {
    if (this.count*this.stride===this.data.length) return
    this.data.set(values,this.count++*this.stride)
  }
  flush() {
    if (!this.count) return
    const gl=this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER,this.stream)
    gl.bufferSubData(gl.ARRAY_BUFFER,0,this.data,0,this.count*this.stride)
    gl.drawElementsInstanced(gl.TRIANGLES,this.tris,gl.UNSIGNED_SHORT,0,this.count)
    gl.bindVertexArray(null)
    this.count=0
  }
}

export function meshes(gl) {
  const solid=mesh=>new Batch(gl,mesh,[3,3],[3,3,3,3,3],1152)
  return {
    block:solid(roundedBox()), bubble:solid(ball()), disc:solid(cymbal()),
    light:new Batch(gl,{vertices:[-1,-1,1,-1,1,1,-1,1],indices:[0,1,2,0,2,3]},[2],[3,4],512)
  }
}
