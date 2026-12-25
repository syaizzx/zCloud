(()=>{
document.documentElement.classList.add('js');
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePtr=matchMedia('(pointer: fine)').matches;
const watch=(el,fn,th=.2)=>new IntersectionObserver(es=>es.forEach(e=>fn(e.isIntersecting,e.target)),{threshold:th}).observe(el);

/* 1. SINGLE-QUAD WEBGL HERO LIGHT STREAMS (spring pointer parallax + off-screen pause) */
const cv=$('#fx'),gl=cv.getContext('webgl',{antialias:false,alpha:false,powerPreference:'low-power'});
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

/* 2. UNIFIED LIGHTWEIGHT SCROLL PIPELINE (progress + nav + hero parallax + word reveal + active link) */
const prog=$('#progress'),nav=$('#nav'),hmain=$('#hmain');
const p=$('#words');
p.innerHTML=p.textContent.trim().split(/\s+/).map((w,i)=>`<span class="${i>=9&&i<=14?'hot':''}">${w}</span>`).join(' ');
const sp=[...p.children];
const navLinks=$$('#navLinks a');
const secIds=['fitur','pantau','deploy','paket','faq','instalasi'].map(id=>({id,el:$('#'+id)}));

let scrollTick=false;
const onScroll=()=>{
  scrollTick=false;
  const sy=scrollY,maxS=Math.max(1,document.documentElement.scrollHeight-innerHeight);
  prog.style.transform=`scaleX(${Math.min(1,sy/maxS)})`;
  nav.classList.toggle('scrolled',sy>60);

  if(!calm&&sy<innerHeight*1.2){
    const k=Math.min(1,sy/(innerHeight*.85));
    hmain.style.transform=`translate3d(0,${k*26}px,0)`;
    hmain.style.opacity=String(1-k*.55);
  }

  const r=p.getBoundingClientRect(),wk=(innerHeight*.88-r.top)/(innerHeight*.48+r.height*.42);
  sp.forEach((e,i)=>e.classList.toggle('on',i<wk*sp.length));

  let cur='';
  for(const s of secIds){if(s.el&&s.el.getBoundingClientRect().top<innerHeight*.45)cur=s.id}
  navLinks.forEach(a=>a.classList.toggle('active',a.getAttribute('href')==='#'+cur));
};
addEventListener('scroll',()=>{if(!scrollTick){scrollTick=true;requestAnimationFrame(onScroll)}},{passive:true});
onScroll();

/* 3. SPECULAR SHEEN + MAGNETIC BUTTONS (fine pointer only) */
if(finePtr&&!calm){
  $$('.sheen').forEach(el=>{
    el.addEventListener('pointermove',e=>{
      const r=el.getBoundingClientRect();
      el.style.setProperty('--mx',(e.clientX-r.left)+'px');
      el.style.setProperty('--my',(e.clientY-r.top)+'px');
    },{passive:true});
  });
  $$('.mag').forEach(btn=>{
    btn.addEventListener('pointermove',e=>{
      const r=btn.getBoundingClientRect();
      const dx=(e.clientX-(r.left+r.width/2))*.16;
      const dy=(e.clientY-(r.top+r.height/2))*.22;
      btn.style.transform=`translate3d(${dx}px,${dy}px,0)`;
    });
    btn.addEventListener('pointerleave',()=>{btn.style.transform=''});
  });
  const iso=$('#isoStack'),isoIn=$('#isoInner');
  iso.addEventListener('pointermove',e=>{
    const r=iso.getBoundingClientRect();
    const rx=((e.clientY-r.top)/r.height-.5)*-14;
    const ry=((e.clientX-r.left)/r.width-.5)*16;
    isoIn.style.transform=`rotateX(${rx}deg) rotateY(${ry}deg)`;
  });
  iso.addEventListener('pointerleave',()=>{isoIn.style.transform=''});
}

/* 4. HERO UPTIME TICKER */
const updateWebStatus = async () => {
  try {
    const response = await fetch('/healthz', { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error('Health check gagal');
    const { uptimeSeconds } = await response.json();
    const hours = Math.floor(uptimeSeconds / 3600);
    const minutes = Math.floor(uptimeSeconds / 60) % 60;
    const seconds = uptimeSeconds % 60;
    $('#up').textContent = `${hours}j ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}d`;
    $('#webStatus').textContent = 'Aktif';
  } catch {
    $('#up').textContent = '—';
    $('#webStatus').textContent = 'Tidak tersedia';
  }
};
updateWebStatus();
setInterval(updateWebStatus, 5000);

/* 5. SCROLL REVEALS */
$$('.rv').forEach(e=>watch(e,(v,t)=>v&&t.classList.add('in'),.14));

/* 6. NUMBERS ARC + COUNT UP */
const nums=$$('.num'),arcDot=$('#arcDot');
const dotCoords=[[140,36],[260,24],[380,36]];
let ni=0,numTimer=0;
const countUp=b=>{
  const to=+b.dataset.to,suf=b.dataset.suf||'',t0=performance.now();
  const f=now=>{
    const k=calm?1:Math.max(0,Math.min(1,(now-t0)/950));
    b.textContent=Math.round(to*(1-(1-k)**3))+suf;
    if(k<1)requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
};
const showNum=i=>{
  ni=i;
  nums.forEach((n,j)=>{n.classList.toggle('on',j===i);n.classList.toggle('past',j<i)});
  [...$('#dots').children].forEach((d,j)=>d.setAttribute('aria-current',String(j===i)));
  arcDot.setAttribute('cx',dotCoords[i][0]);arcDot.setAttribute('cy',dotCoords[i][1]);
  countUp(nums[i].firstElementChild);
};
nums.forEach((_,i)=>{
  const b=document.createElement('button');b.type='button';b.ariaLabel='Angka '+(i+1);
  b.onclick=()=>{clearInterval(numTimer);showNum(i)};
  $('#dots').append(b);
});
$('#dots').firstChild.setAttribute('aria-current','true');
watch($('#angka'),v=>{clearInterval(numTimer);if(v){showNum(0);if(!calm)numTimer=setInterval(()=>showNum((ni+1)%nums.length),2900)}},.45);

/* 7. BENTO INTERACTIVE STACK + SUBTLE LIVE METERS */
const plats=$$('.bento .plat');
let pi=0,platTimer=setInterval(()=>{pi=(pi+1)%plats.length;plats.forEach((e,i)=>e.classList.toggle('on',i===pi))},2400);
plats.forEach(btn=>{
  btn.onclick=()=>{
    clearInterval(platTimer);
    pi=+btn.dataset.plat;
    plats.forEach((e,i)=>e.classList.toggle('on',i===pi));
  };
});
if(!calm){
  setInterval(()=>{
    const r=38+Math.floor(Math.random()*9),c=24+Math.floor(Math.random()*11);
    $('#ramPct').textContent=r+'%';$('#ramBar').style.setProperty('--w',r+'%');
    $('#cpuPct').textContent=c+'%';$('#cpuBar').style.setProperty('--w',c+'%');
  },3400);
}

/* 8. INTERACTIVE BLUE DASHBOARD */
const days=['Sen','Sel','Rab','Kam','Jum','Sab'];
const sets=[
  {l:'Pesan hari ini',v:'1.284',a:.72,s:'Connected',tr:'+18.2%',unit:'pesan',raw:[420,760,580,960,840,1284],pct:[34,58,45,74,66,96]},
  {l:'Memori terpakai',v:'214 MB',a:.42,s:'512 MB cap',tr:'Stabil',unit:'MB',raw:[182,190,204,198,210,214],pct:[44,48,54,50,58,62]},
  {l:'Billing Midtrans',v:'Rp 4,6 jt',a:.84,s:'100% paid',tr:'+24.5%',unit:'rb',raw:[520,690,640,810,920,1040],pct:[48,62,56,74,84,95]}
];
let dk=0,selBar=5,dashOn=false;
const barsEl=$('#bars');
barsEl.innerHTML=days.map((d,i)=>`<button type="button" class="bar-col" data-bi="${i}"><span class="val"></span><span class="bx"><i></i></span><span>${d}</span></button>`).join('');

const renderDash=()=>{
  const ds=sets[dk];
  $('#dl').textContent=ds.l;$('#dv').textContent=ds.v;
  $('#dfLeft').innerHTML=`State: <b>${ds.s}</b>`;$('#dfRight').innerHTML=`<b>${ds.tr}</b>`;
  $('#arc').style.strokeDashoffset=264*(1-(dashOn?ds.a:0));
  $('#barBadge').textContent=`${days[selBar]} • ${ds.raw[selBar].toLocaleString('id-ID')} ${ds.unit}`;
  $$('.bar-col').forEach((col,i)=>{
    col.classList.toggle('active',i===selBar);
    col.querySelector('.val').textContent=ds.raw[i].toLocaleString('id-ID');
    const bar=col.querySelector('i');
    bar.style.transitionDelay=i*.055+'s';
    bar.style.transform=`scaleY(${dashOn?ds.pct[i]/100:0})`;
  });
};
$$('.tabs button').forEach(t=>t.onclick=()=>{dk=+t.dataset.k;$$('.tabs button').forEach(x=>x.setAttribute('aria-selected',String(x===t)));renderDash()});
$$('.bar-col').forEach(b=>b.onclick=()=>{selBar=+b.dataset.bi;renderDash()});
watch($('.panel'),v=>{if(v&&!dashOn){dashOn=true;renderDash()}},.3);

/* 9. INTERACTIVE CONSOLE + PAIRING CODE */
const baseLogs=[
  ['dim','$ zcloud provision --plan pro --webhook midtrans'],
  ['','→ Verifikasi signature & nominal invoice...'],
  ['ok','✓ Pembayaran valid (idempotent key tercatat)'],
  ['','→ Membuat volume session & container non-root...'],
  ['hi','→ Baileys engine siap • menunggu pairing WhatsApp'],
  ['ok','✓ WhatsApp terhubung • bot online (118 MB RAM)']
];
const term=$('#term');
let termTimers=[];
const playLogs=()=>{
  termTimers.forEach(clearTimeout);termTimers=[];
  term.innerHTML='';
  baseLogs.forEach(([cls,txt],i)=>{
    termTimers.push(setTimeout(()=>{
      const d=document.createElement('div');if(cls)d.className=cls;d.textContent=txt;
      term.append(d);term.scrollTop=term.scrollHeight;
    },calm?0:i*380));
  });
};
let termPlayed=false;
watch(term,v=>{if(v&&!termPlayed){termPlayed=true;playLogs()}},.35);
$('#btnReplayLog').onclick=playLogs;
$('#btnPairCode').onclick = () => {
  $('#pairDemo').textContent = 'Demo kode pairing. Masukkan nomor di panel, lalu masukkan kode sementara di menu Perangkat tertaut pada WhatsApp.';
};
$('#btnPairQr').onclick = () => {
  $('#pairDemo').textContent = 'Demo pindai QR. Buka Perangkat tertaut di WhatsApp lalu pindai QR yang tampil di panel.';
};

/* 10. CUSTOMER POWER CONTROL (START/STOP BOT INSTANCES) */
const bots=[
  {id:'bot-toko-01',mem:'118 MB',on:true},
  {id:'bot-cs-02',mem:'94 MB',on:true},
  {id:'bot-notif-03',mem:'0 MB',on:false}
];
const ctrlList=$('#ctrlList');
const renderBots=()=>{
  ctrlList.innerHTML=bots.map((b,i)=>`
    <div class="ctrl-row ${b.on?'':'off'}">
      <div class="st"><span class="dot"></span><div>${b.id}<small>${b.on?'Online • '+b.mem:'Stopped • 0 MB'}</small></div></div>
      <button type="button" class="mini-btn bot-toggle" data-bi="${i}">${b.on?'Stop':'Start'}</button>
    </div>
  `).join('');
  $$('.bot-toggle').forEach(btn=>btn.onclick=()=>{
    const b=bots[+btn.dataset.bi];
    b.on=!b.on;
    b.mem=b.on?(88+Math.floor(Math.random()*42))+' MB':'0 MB';
    renderBots();
  });
};
renderBots();

/* 11. VERTICAL-REEL MECHANICAL ODOMETER (scroll roll + subtle live tick) */
const dg=$('#digits');
let odoVal=+dg.dataset.v;
const setOdo=(val,stagger=false)=>{
  const s=String(val).padStart(7,'0');
  [...dg.children].forEach((d,i)=>{
    const spEl=d.firstChild;
    spEl.style.transitionDelay=stagger?(i*.08+'s'):'0s';
    spEl.style.transform=`translateY(${-46*+s[i]}px)`;
  });
};
dg.innerHTML=[...String(odoVal)].map(()=>`<div class="d"><span>${[...'0123456789'].map(n=>`<b>${n}</b>`).join('')}</span></div>`).join('');
let odoOn=false;
watch(dg,v=>{
  if(v&&!odoOn){
    odoOn=true;setOdo(odoVal,true);
    if(!calm)setInterval(()=>{odoVal+=1+Math.floor(Math.random()*3);setOdo(odoVal,false)},2400);
  }
},.5);



/* 12. CAROUSEL + PROGRESS BAR + DRAG */
const rail=$('#rail'),thumb=$('#railThumb');
const syncRail=()=>{
  const max=Math.max(1,rail.scrollWidth-rail.clientWidth);
  thumb.style.transform=`translateX(${(rail.scrollLeft/max)*185}%)`;
};
rail.addEventListener('scroll',syncRail,{passive:true});
const step=n=>rail.scrollBy({left:n*(rail.firstElementChild.offsetWidth+14),behavior:calm?'auto':'smooth'});
$('#prev').onclick=()=>step(-1);$('#next').onclick=()=>step(1);

/* 13. FAQ ACCORDION */
$$('.q-btn').forEach(b=>b.onclick=()=>{
  const item=b.parentElement,open=item.classList.toggle('open');
  b.setAttribute('aria-expanded',String(open));
});

/* 14. BACK TO TOP */
$('#toTop').onclick=()=>scrollTo({top:0,behavior:calm?'auto':'smooth'});
})();
