const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePtr=matchMedia('(pointer: fine)').matches;
const watch=(el,fn,th=.2)=>new IntersectionObserver(es=>es.forEach(e=>fn(e.isIntersecting,e.target)),{threshold:th}).observe(el);

/* 1. SINGLE-QUAD WEBGL HERO LIGHT STREAMS (spring pointer parallax + off-screen pause) */
const cv=document.querySelector('#fx'),gl=cv.getContext('webgl',{antialias:false,alpha:false,powerPreference:'low-power'});
let seen=true,raf=0,t=calm?6:0,last=0,draw3=()=>{};
let mx=.5,my=.44,tmx=.5,tmy=.44;

if(gl){
  const fs=`precision highp float;
  uniform vec2 R; uniform float T; uniform vec2 M;
  float h(float n){return fract(sin(n*91.7)*4375.85);}
  void main(){
    vec2 u=vec2(gl_FragCoord.x/R.x,1.-gl_FragCoord.y/R.y);
    float tall=step(R.x,R.y);
    float cy=mix(.44,.30,tall)+(M.y-.44)*.07;
    float amp=mix(1.,.58,tall);
    float x=u.x+.12+(M.x-.5)*.04,k=max(0.,x/1.12),px=1./R.y;
    vec3 c=mix(vec3(.004,.032,.125),vec3(.006,.018,.08),u.y);
    for(int i=0;i<22;i++){
      float n=float(i),a=h(n+1.),b=h(n+7.),e=h(n+13.);
      float s=((n+.5)/22.-.5)*1.78+(a-.5)*.08; s*=amp;
      float y=cy+s*pow(k,2.08)+sin(k*3.2+T*.22+n)*.004*k;
      float sl=s*2.08*pow(max(k,.001),1.08)/1.12*R.y/R.x;
      float d=abs(u.y-y)/sqrt(1.+sl*sl);
      float w=px*.82+(.0014+.0085*b*b)*k*k;
      float line=exp(-d*d/(w*w)),halo=exp(-d/(w*3.6+.004));
      float fade=smoothstep(.10,.85,k);
      vec3 col=mix(vec3(.04,.18,1.),vec3(.36,.17,1.),e);
      if(e>.80)col=vec3(.06,.58,1.);
      c+=col*(line*.64+halo*.17)*fade*(.36+.64*a);
      float q=fract(k*(.64+.36*a)-T*(.12+.14*b)+e*7.)-.5;
      float p=exp(-q*q/(.002+.0038*b))*step(.33,a);
      vec3 pc=b>.46?vec3(1.,.34,.78):vec3(.12,.78,1.);
      float pw=w*1.9;
      c+=(pc*exp(-d*d/(pw*pw))+pc*.24*exp(-d/(pw*3.))+vec3(.55)*line*.6)*p*fade;
    }
    float o=1.-smoothstep(1.7,3.6,T);
    float dy=abs(u.y-cy);
    c+=o*(vec3(.12,.72,1.)*exp(-dy/(px*2.6))+vec3(.03,.18,.9)*exp(-dy*38.)*.7);
    float q=(u.x-(.72-fract(T*.6)*.7+.1))/.11,r=dy/.018;
    c+=o*mix(vec3(1.,.42,.74),vec3(.92,.96,1.),exp(-q*q*3.))*exp(-q*q-r*r)*1.15;
    c*=1.-.46*(1.-smoothstep(0.,.6,u.x))*smoothstep(.45,.75,u.y);
    gl_FragColor=vec4(c+(h(dot(gl_FragCoord.xy,vec2(.13,.71)))-.5)/255.,1.);
  }`;
  const sh=(type,src)=>{const o=gl.createShader(type);gl.shaderSource(o,src);gl.compileShader(o);return o};
  const pr=gl.createProgram();
  gl.attachShader(pr,sh(gl.VERTEX_SHADER,'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'));
  gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,fs));
  gl.linkProgram(pr);gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  const uR=gl.getUniformLocation(pr,'R'),uT=gl.getUniformLocation(pr,'T'),uM=gl.getUniformLocation(pr,'M');
  draw3=()=>{gl.uniform2f(uR,cv.width,cv.height);gl.uniform1f(uT,t);gl.uniform2f(uM,mx,my);gl.drawArrays(gl.TRIANGLES,0,3)};
}
const size=()=>{const d=Math.min(devicePixelRatio||1,innerWidth<700?1.25:1.15);cv.width=Math.max(1,cv.clientWidth*d);cv.height=Math.max(1,cv.clientHeight*d);gl&&gl.viewport(0,0,cv.width,cv.height);draw3()};
const loop=n=>{
  if(!last)last=n;
  t+=Math.min((n-last)/1000,.05);last=n;
  mx+=(tmx-mx)*.06;my+=(tmy-my)*.06;
  draw3();
  raf=seen?requestAnimationFrame(loop):0;
};
new ResizeObserver(size).observe(cv);
watch(cv,v=>{seen=v;if(v&&!raf&&!calm&&gl){last=0;raf=requestAnimationFrame(loop)}},0);
if(finePtr&&!calm){
  addEventListener('pointermove',e=>{tmx=e.clientX/innerWidth;tmy=e.clientY/innerHeight},{passive:true});
}
