export const backVertex = '#version 300 es\n' + [
  'out vec2 uv;',
  'void main() {',
  '  uv = vec2((gl_VertexID<<1)&2,gl_VertexID&2);',
  '  gl_Position = vec4(uv*2.-1.,.999,1.);',
  '}'
].join('\n')

export const background = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform vec4 scene;   // aspect, pixels per unit, time, warmth
uniform vec4 pulse;   // beat, beat envelope, mic amplitude, bass
uniform vec2 focus;   // center in UV
uniform float still;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float cloud(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
}
float halo(float d,float w) {
  float x=d/w;
  return 1./(1.+x*x);
}
float line(float d,float w) {
  float px=1./scene.y;
  return (1.-smoothstep(max(0.,w-.55*px),w+.65*px,abs(d)));
}
float ring(float r,float radius,float sparkle,float gain,float thickness) {
  float d=abs(r-radius);
  float core=line(d,thickness*(1.+sparkle*.56));
  return gain*(core*(.53+sparkle*.5)+.22*halo(d,.004)+
    (.21+sparkle*.47)*halo(d,.011+sparkle*.009)+.055*halo(d,.041));
}
void main() {
  vec2 p=(uv-focus)*vec2(scene.x,1.);
  float t=scene.z, warm=scene.w;
  float beat=pulse.x, accent=pulse.y, mic=pulse.z;
  float r=length(p), a=atan(p.y,p.x);
  // Slowly swirling, softly lit projection field.
  vec2 q=p*vec2(1.3,1.18);
  vec2 u=vec2(.65*sin(.086*t),.7*cos(.123*t));
  float b=cloud(q+u)+.45*cloud(q*2.35-u)+.16*cloud(q*5.4+u*.45);
  float swirl=sin(a*2.-r*3.+.21*t)*smoothstep(0.,.4,r);
  float mixLight=clamp(.24+.55*b+.18*swirl+.21*sin(.29*t+p.x*4.3)-.26*r,0.,1.);
  vec3 cool=mix(vec3(.24,.115,.727),vec3(.54,.114,.805),mixLight);
  cool=mix(cool,vec3(.976,.211,.668),smoothstep(.21,.93,mixLight)*.79);
  vec3 hot=mix(vec3(.79,.06,.351),vec3(.899,.192,.564),mixLight);
  hot=mix(hot,vec3(1.,.316,.238),clamp(.76*b-.16-.15*swirl-.2*p.y,0.,1.));
  // A broad migrating wash sits underneath a finer cloud layer. Lifting
  // the darkest tones preserves the soft appearance on a projector.
  float wash=clamp(.51+.61*p.x*sin(t*.086)+.28*(b-.7)+.12*swirl,0.,1.);
  vec3 ink=mix(vec3(.412,.174,.794),vec3(.786,.255,.647),wash);
  vec3 sunset=mix(vec3(.855,.221,.593),vec3(.85,.274,.316),
    smoothstep(-.15,.83,-.62*p.x-.57*p.y+.07*sin(.12*t)));
  cool=mix(ink,cool,.172);
  if (pulse.w<.5) {
    float streak=smoothstep(-.19,.59,p.x+.24*p.y+.22*(b-.57));
    vec3 dawn=mix(vec3(.29,.164,.848),vec3(.885,.285,.737),streak);
    cool=mix(dawn,cool,.13);
  }
  hot=mix(sunset,hot,.223);
  vec3 color=mix(cool,hot,warm);
  color-=vec3(.052,.033,.021)*pulse.w*(1.-warm)*cos(t*.094-2.07);
  color+=vec3(.013,.031,-.019)*warm;
  color+=.056*vec3(b,b,b*1.13);
  color+=vec3(.039,.012,.031)*halo(r,.195);
  color*=1.-.056*smoothstep(.53,1.21,r);
  vec3 ice=mix(vec3(.27,.87,1.),vec3(1.,.86,.81),smoothstep(.31,.95,warm));
  // The bass runway is on the floor of the tunnel, below the note solids.
  if (p.y<-.006) {
    float depth=-p.y;
    float edge=abs(p.x)-depth*.642;
    float fade=smoothstep(.028,.203,depth);
    float outline=halo(edge,.00065)+.48*halo(p.x,.00052);
    float x=p.x/depth;
    float grid=(1.-smoothstep(.004,.019,abs(fract((x+.5)*13.)-.5)))*step(edge,0.);
    float lane=(1.-smoothstep(-.008,.065,edge))*pulse.w*fade;
    float sweep=pow(.5+.5*cos(5.55/(depth+.042)-beat*2.9),6.);
    vec3 floorColor=mix(vec3(0.,.39,.96),vec3(.037,.726,1.),.58+.084*cos(15.*x)+.09*sweep);
    floorColor=mix(floorColor,vec3(.889,.809,.901)+vec3(.041,.075,.037)*sin(4.51*x+depth*2.3),warm);
    color=mix(color,floorColor,lane*.95);
    color+=ice*(.151*outline+.079*grid*pulse.w*fade+.043*lane*sweep+.069*lane*warm);
    color+=ice*halo(edge,.028)*warm*.095*pulse.w*fade;
  }
  // Concentric calibrated circles, the four moving flares and two
  // expanding rings share the musical clock, including tempo changes.
  float quad=pow(abs(cos(2.*a)),46.);
  float drift=.003*sin(t*.95);
  float orbit=pow(max(0.,cos(a-t*.63)),18.);
  float narrow=pow(max(0.,cos(a+t*.89)),34.);
  float inner=.121+drift+.005*mic+.0028*accent;
  float dials=ring(r,inner,orbit,1.11,.00192);
  dials+=ring(r,inner-.009,quad,.23,.00068);
  dials+=ring(r,.155+drift*1.2,narrow,.34,.00069);
  dials+=ring(r,.083-drift*.85,0.,.14,.00052);
  float marks=abs(fract(a*3.183099+.5)-.5);
  dials+=.66*line(marks,.02)*line(r-(.155+drift*1.2),.0041);
  dials+=.57*line(marks,.048)*line(r-(.155+drift*1.2),.00074);
  float rings=0.;
  for (int i=0;i<3;i++) {
    // Slower, widely spaced circles behind the suspended opening pad.
    // With a bass line, send a new one down the tunnel on each bar.
    if(pulse.w<.5 && i==2)break;
    float openPhase=beat/17.72+float(i)*.5+.374;
    float phase=pulse.w<.5?fract(openPhase):
      fract(beat/12.+float(i)/3.+.251+.121*warm-.142*(1.-warm)*exp(-.052*beat));
    float radius=.162/(1.125-phase);
    float g=smoothstep(.19,.73,phase)*(1.-smoothstep(.826,1.,phase));
    float power=min(1.,g*(.42+.54*accent+.19*mic+.31*phase));
    rings+=ring(r,radius,quad,power,.00061+.00136*phase);
    rings+=quad*halo(r-radius,.001+.007*phase)*power;
    float arc=1.-smoothstep(.045,.348,abs(sin(2.*a)));
    rings+=arc*line(r-radius,(.003+.018*phase)*sqrt(arc))*power*.69;
    rings+=line(r-radius*1.046,.00055)*g*.105;
  }
  dials+=.11*line(r-.226,.0006)+.067*line(r-.617,.00071);
  float w=(dials+rings)*(.514+.39*warm);
  color=mix(color,ice,w/(.74+w));
  color+=ice*(.263*w);
  color+=vec3(.122,.093,.096)*max(w-.5,0.);
  float star=halo(r,.0017)*.57+.06*halo(r,.017)+.104*mic*halo(r,.108);
  color+=vec3(star);
  color+=.015*(hash(gl_FragCoord.xy)-.5);
  frag=vec4(color,1.);
}
`

export const objectVertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 center;
layout(location=3) in vec3 extent;
layout(location=4) in vec3 rotation;
layout(location=5) in vec3 color;
layout(location=6) in vec3 material;
uniform float aspect;
uniform vec2 focus;
out vec3 world;
out vec3 norm;
out vec3 tint;
out vec3 finish;
mat3 turn(vec3 a) {
  vec3 c=cos(a),s=sin(a);
  return mat3(c.z,s.z,0.,-s.z,c.z,0.,0.,0.,1.)
    *mat3(c.y,0.,-s.y,0.,1.,0.,s.y,0.,c.y)
    *mat3(1.,0.,0.,0.,c.x,s.x,0.,-s.x,c.x);
}
void main() {
  mat3 matrix=turn(rotation);
  float bevel=min(extent.x,min(extent.y,extent.z))*material.x;
  vec3 pos=vertex*(extent-vec3(bevel))+normal*bevel;
  world=center+matrix*pos;
  norm=matrix*(bevel>0.?normal:normal/extent);
  vec2 xy=world.xy*vec2(2./aspect,2.)+world.z*(focus*2.-1.);
  gl_Position=vec4(xy,.999*world.z-.27,world.z);
  tint=color;
  finish=material;
}
`
export const objectFragment = `#version 300 es
precision highp float;
in vec3 norm;
in vec3 world;
in vec3 tint;
in vec3 finish;
uniform float warm;
out vec4 frag;
void main() {
  vec3 n=normalize(norm), v=normalize(-world);
  if (dot(n,v)<0.) n=-n;
  vec3 sun=normalize(vec3(-.48,.92,-.53));
  vec3 fill=normalize(vec3(.23,.82,.74));
  float fres=pow(1.-max(0.,dot(n,v)),3.);
  float glint=pow(max(0.,dot(normalize(v+sun),n)),48.);
  float flash=pow(max(0.,dot(normalize(v+fill),n)),22.);
  float direct=max(0.,dot(n,sun));
  float shine=finish.y;
  vec3 base=tint*(vec3(.52,.38,.6)+vec3(.6,.74,.55)*direct);
  vec3 reflected=mix(vec3(.14,.58,1.),vec3(1.,.66,.47),warm);
  base+=reflected*max(0.,n.y)*.198;
  vec3 ray=reflect(-v,n);
  float stripe=pow(max(0.,1.-abs(ray.y*.83+ray.z*.49-.22)),11.);
  base+=tint*.22*stripe+vec3(.6,.71,.89)*stripe*shine*.55;
  base+=vec3(.78,.92,1.)*(glint+flash*.76)*shine;
  base+=mix(vec3(.93,.59,.82),reflected,.54)*(fres*.65*shine);
  base=mix(base,tint,.26)+finish.z*(tint*.42+vec3(.21,.19,.19));
  float fog=smoothstep(19.,137.,world.z);
  vec3 air=mix(vec3(.78,.26,.87),vec3(.98,.36,.51),warm);
  base=mix(base,air,.121+fog*.56);
  frag=vec4(base,1.);
}
`

export const lightVertex = `#version 300 es
precision highp float;
layout(location=0) in vec2 point;
layout(location=1) in vec3 position;
layout(location=2) in vec4 intensity;
uniform float aspect;
uniform vec2 focus;
out vec2 uv;
out vec4 tint;
void main() {
  uv=point;
  tint=intensity;
  vec2 xy=position.xy+position.z*point;
  gl_Position=vec4(xy*vec2(2./aspect,2.)+focus*2.-1.,0.,1.);
}
`
export const lightFragment = `#version 300 es
precision highp float;
in vec2 uv;
in vec4 tint;
out vec4 frag;
void main() {
  float r=length(uv);
  float a=0.;
  if (tint.a<0.) {
    float px=max(.014,fwidth(r));
    a=(.29*(1.-smoothstep(0.,px*1.3,abs(r-.83)))+.84*(1.-smoothstep(.075,.105+px,r)))*(-tint.a);
  } else {
    a=(exp(-4.8*r*r)*.34+exp(-23.*r*r)*.72+exp(-180.*r*r)*1.05)*tint.a;
  }
  float absorb=1.-smoothstep(.115,.15,tint.r);
  frag=vec4(tint.rgb*a,.81*smoothstep(.05,.8,a)*absorb);
}
`
// Optical diffusion of the rendered scene. A tight pass softens the
// edges of bright solids and wider samples spill light into the room.
// The HTML controls and text never pass through the projection lens.
export const projectionLens = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D picture;
out vec4 frag;
vec3 gather(vec2 d) {
  return .25*(texture(picture,uv+d).rgb+texture(picture,uv-d).rgb+
    texture(picture,uv+vec2(-d.x,d.y)).rgb+texture(picture,uv+vec2(d.x,-d.y)).rgb);
}
void main() {
  vec2 wh=vec2(textureSize(picture,0));
  vec2 pitch=clamp(wh.y/640.,.66,2.6)/wh;
  vec3 mainLight=texture(picture,uv).rgb;
  vec3 edge=gather(.71*pitch);
  vec3 room=gather(vec2(2.3,1.9)*pitch);
  vec3 haze=gather(vec2(4.8,5.6)*pitch);
  vec3 color=mix(mainLight,edge,.52);
  color=mix(color,room,.116);
  float brightness=dot(.65*room+.35*haze,vec3(.27,.59,.14));
  vec3 glow=.5*max(room+haze-1.06,vec3(0.));
  color+=.37*glow*smoothstep(.48,.91,brightness)*(1.-.83*color);
  color=min(color,vec3(.9)+max(vec3(0.),color-.9)*.84);
  frag=vec4(color,1.);
}
`
