(() => {
  'use strict';

  const SELECTOR = '#theatre-opening';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const hex = value => {
    const clean = value.replace('#', '');
    return [0, 2, 4].map(offset => parseInt(clean.slice(offset, offset + 2), 16) / 255);
  };
  const seeded = seed => {
    let state = seed >>> 0;
    return () => ((state = Math.imul(1664525, state) + 1013904223 >>> 0) / 4294967296);
  };

  class ParticleInstallation {
    constructor(canvas, groups, initialGroup = 0, legacy = false) {
      this.canvas = canvas;
      this.groups = groups;
      this.legacy = legacy;
      this.count = legacy ? (innerWidth < 760 ? 6200 : 12000) : (innerWidth < 760 ? 3000 : 4800);
      this.gl = canvas.getContext('webgl', {alpha: true, antialias: false, premultipliedAlpha: false});
      this.raf = 0;
      this.group = initialGroup;
      this.mixStart = performance.now();
      if (this.gl) this.setup();
    }
    shader(type, source) {
      const gl = this.gl, shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error('Intro particle shader:', gl.getShaderInfoLog(shader));
      return shader;
    }
    setup() {
      const gl = this.gl;
      const vertex = this.shader(gl.VERTEX_SHADER, `
        precision mediump float;
        attribute vec3 aPositionA; attribute vec3 aPositionB; attribute vec3 aColorA; attribute vec3 aColorB;
        attribute vec2 aDust; uniform float uTime; uniform float uMix; uniform float uAspect; uniform float uLegacy;
        varying vec3 vColor; varying float vAlpha;
        void main(){
          vec3 p=mix(aPositionA,aPositionB,smoothstep(0.,1.,uMix)); float t=uTime*.00012;
          float bend=sin(p.y*1.65+t)*.24+sin(p.y*.53-t*.7)*.12;
          p.x+=bend*(.25+abs(p.z)); p.z+=cos(p.y*1.2-t)*.12;
          float sway=sin(t*.34)*.14,c=cos(sway),s=sin(sway); p.xz=mat2(c,-s,s,c)*p.xz;
          float depth=3.1-p.z; vec2 q=vec2(p.x/uAspect,p.y)/depth;
          gl_Position=vec4(q*1.55,clamp((p.z+1.2)/4.2,-1.,1.),1.);
          gl_PointSize=mix(clamp(aDust.x/depth,5.2,17.0),clamp(aDust.x/depth,1.45,5.0),uLegacy); vAlpha=aDust.y; vColor=mix(aColorA,aColorB,smoothstep(0.,1.,uMix));
        }`);
      const fragment = this.shader(gl.FRAGMENT_SHADER, `
        precision mediump float; varying vec3 vColor; varying float vAlpha; uniform float uLegacy;
        void main(){ vec2 p=abs(gl_PointCoord-.5); float d=p.x+p.y; float edge=mix(smoothstep(.62,.07,d),smoothstep(.52,.04,d),uLegacy); gl_FragColor=vec4(vColor,edge*vAlpha); }
      `);
      const program = gl.createProgram();
      gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program); gl.useProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) console.error('Intro particle program:', gl.getProgramInfoLog(program));
      this.program = program;
      const cloud = this.cloudFor(this.group, seeded(this.group + 10));
      this.positionAData = cloud.positions;
      this.positionBData = cloud.positions.slice();
      this.positionA = this.buffer('aPositionA', this.positionAData, 3, gl.DYNAMIC_DRAW);
      this.positionB = this.buffer('aPositionB', this.positionBData, 3, gl.DYNAMIC_DRAW);
      this.dust = this.buffer('aDust', cloud.dust, 2, gl.STATIC_DRAW);
      this.colorAData = cloud.colors;
      this.colorBData = cloud.colors.slice();
      this.colorA = this.buffer('aColorA', this.colorAData, 3, gl.DYNAMIC_DRAW);
      this.colorB = this.buffer('aColorB', this.colorBData, 3, gl.DYNAMIC_DRAW);
      this.uTime = gl.getUniformLocation(program, 'uTime'); this.uMix = gl.getUniformLocation(program, 'uMix'); this.uAspect = gl.getUniformLocation(program, 'uAspect'); this.uLegacy=gl.getUniformLocation(program,'uLegacy');
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, this.legacy?gl.ONE:gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
      this.resize(); addEventListener('resize', () => this.resize(), {passive:true}); this.render();
    }
    buffer(name, data, size, usage) {
      const gl = this.gl, buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      const location = gl.getAttribLocation(this.program, name); gl.enableVertexAttribArray(location); gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
      return {buffer, location, size};
    }
    bind(item) { const gl=this.gl; gl.bindBuffer(gl.ARRAY_BUFFER,item.buffer); gl.vertexAttribPointer(item.location,item.size,gl.FLOAT,false,0,0); }
    paletteColors(index, random = seeded(index + 51)) {
      const palette = this.groups[index]?.palette || [{hex:'#eeeeee',weight:1}], output = new Float32Array(this.count * 3);
      const total = palette.reduce((sum, item) => sum + item.weight, 0) || 1;
      const cumulative = []; let sum = 0;
      palette.forEach(item => { sum += item.weight / total; cumulative.push(sum); });
      for (let i=0;i<this.count;i++) {
        const pick=random(); let p=cumulative.findIndex(v=>pick<=v); if(p<0)p=palette.length-1;
        const rgb=hex(palette[p].hex);
        output.set(rgb.map(v=>clamp(Math.pow(v,.82),0,1)),i*3);
      }
      return output;
    }
    cloudFor(index, random = seeded(index + 51)) {
      const group=this.groups[index]||{}, map=group.particle_map;
      const positions=new Float32Array(this.count*3), dust=new Float32Array(this.count*2);
      let colors;
      if(this.legacy){
        const palette=group.palette||[{hex:'#eeeeee',weight:1}],total=palette.reduce((sum,item)=>sum+item.weight,0)||1,cumulative=[];let sum=0;
        palette.forEach(item=>{sum+=item.weight/total;cumulative.push(sum)});colors=new Float32Array(this.count*3);
        for(let i=0;i<this.count;i++){
          const y=(random()*2-1)*1.55,density=Math.pow(random(),2.7),radius=.025+density*(.34+.18*(1-Math.abs(y)/1.7)),angle=random()*Math.PI*2+y*2.25;
          positions.set([Math.cos(angle)*radius+Math.sin(y*1.65)*.25,y,Math.sin(angle)*radius+(random()-.5)*.42],i*3);
          const pick=random();let p=cumulative.findIndex(value=>pick<=value);if(p<0)p=palette.length-1;const rgb=hex(palette[p].hex),lift=1+random()*.42;
          colors.set(rgb.map(value=>clamp((.035+Math.pow(value,.56)*.965)*lift,0,1)),i*3);dust.set([3.2+random()*6.8,.5+random()*.5],i*2);
        }
        return {positions,colors,dust};
      }
      if(map?.rgb && map.width>1 && map.height>1) {
        const bytes=new Uint8Array(map.rgb.length/2);
        for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(map.rgb.slice(i*2,i*2+2),16);
        colors=new Float32Array(this.count*3);
        const pixels=map.width*map.height, offset=Math.floor(random()*pixels), widthScale=clamp(map.width/map.height,.62,1.25)*1.52;
        for(let i=0;i<this.count;i++){
          const pixel=(offset+Math.floor(random()*pixels))%pixels, x=pixel%map.width, y=Math.floor(pixel/map.width);
          const nx=((x+.5)/map.width-.5)*widthScale+(random()-.5)/map.width*.8;
          const ny=(.5-(y+.5)/map.height)*2.82+(random()-.5)/map.height*.8;
          const z=(random()-.5)*.24+Math.sin(nx*7+ny*2.2)*.035;
          positions.set([nx,ny,z],i*3);
          const source=pixel*3;
          colors.set([0,1,2].map(channel=>clamp(Math.pow(bytes[source+channel]/255,.82),0,1)),i*3);
          dust.set([13.5+random()*9.5,.88+random()*.12],i*2);
        }
      } else {
        colors=this.paletteColors(index,random);
        for(let i=0;i<this.count;i++){
          const y=(random()*2-1)*1.48, density=Math.pow(random(),2.7), radius=.025+density*(.34+.18*(1-Math.abs(y)/1.7));
          const angle=random()*Math.PI*2+y*2.25;
          positions.set([Math.cos(angle)*radius+Math.sin(y*1.65)*.25,y,Math.sin(angle)*radius+(random()-.5)*.42],i*3);
          dust.set([13.5+random()*9.5,.88+random()*.12],i*2);
        }
      }
      return {positions,colors,dust};
    }
    setGroup(index) {
      if (!this.gl || index === this.group) return;
      const cloud=this.cloudFor(index);
      this.group=index; this.positionAData=this.positionBData.slice(); this.positionBData=cloud.positions; this.colorAData=this.colorBData.slice(); this.colorBData=cloud.colors;
      const gl=this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER,this.positionA.buffer); gl.bufferSubData(gl.ARRAY_BUFFER,0,this.positionAData);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.positionB.buffer); gl.bufferSubData(gl.ARRAY_BUFFER,0,this.positionBData);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.colorA.buffer); gl.bufferSubData(gl.ARRAY_BUFFER,0,this.colorAData);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.colorB.buffer); gl.bufferSubData(gl.ARRAY_BUFFER,0,this.colorBData); this.mixStart=performance.now();
    }
    resize() { if(!this.gl)return; const d=Math.min(devicePixelRatio||1,1.5),w=Math.max(1,this.canvas.clientWidth*d|0),h=Math.max(1,this.canvas.clientHeight*d|0); if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;} this.gl.viewport(0,0,w,h); }
    render = time => {
      const gl=this.gl; if(!gl)return; this.resize(); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program); [this.positionA,this.positionB,this.dust,this.colorA,this.colorB].forEach(item=>this.bind(item));
      gl.uniform1f(this.uTime,time||0); gl.uniform1f(this.uMix,clamp(((time||0)-this.mixStart)/1400,0,1)); gl.uniform1f(this.uAspect,this.canvas.width/this.canvas.height); gl.uniform1f(this.uLegacy,this.legacy?1:0);
      gl.drawArrays(gl.POINTS,0,this.count); this.raf=requestAnimationFrame(this.render);
    };
    destroy() { cancelAnimationFrame(this.raf); }
  }

  class Intro {
    constructor(dialog) { this.dialog=dialog; this.abort=false; this.timers=[]; this.particles=null; this.manifest=null; this.galleryRaf=0; }
    async mount() {
      if (this.dialog.dataset.mounted) return;
      this.dialog.dataset.mounted='true';
      window.immersiveTheatreIntroActive=true;
      this.dialog.showModal?.();
      this.dialog.querySelector('[data-skip-intro]').onclick=()=>this.showEnter();
      this.dialog.querySelector('[data-enter-site]').onclick=()=>this.enter();
      this.dialog.addEventListener('cancel',event=>{event.preventDefault();this.showEnter();});
      try { this.manifest=await fetch('/app/static/intro/manifest.json?v=6',{cache:'force-cache'}).then(response=>{if(!response.ok)throw Error(response.status);return response.json();}); }
      catch(error) { this.showEnter(); return; }
      this.buildWall(); this.buildGallery();
      if(new URLSearchParams(location.search).get('gallery_preview')==='1'){
        this.dialog.dataset.scene='gallery';
        const view=new URLSearchParams(location.search).get('gallery_view');
        const frame=Number(new URLSearchParams(location.search).get('gallery_frame'));
        const verificationViews={
          opening:{x:0,z:-650,yaw:0},
          track:{x:-90,z:-1480,yaw:-6},
          oblique:{x:135,z:-2460,yaw:-14},
          final:{x:1650,z:-3300,yaw:-90}
        };
        if(view&&verificationViews[view]){this.setGalleryCamera(verificationViews[view]);return;}
        if(Number.isFinite(frame)){this.setGalleryCamera(this.galleryCameraAt(clamp(frame,0,1)));return;}
        await this.playGallery(); if(!this.abort)this.showEnter(); return;
      }
      const previewGroup=Number(new URLSearchParams(location.search).get('particle_group'));
      if(new URLSearchParams(location.search).get('particle_preview')==='1' && Number.isInteger(previewGroup) && previewGroup>=0 && previewGroup<this.manifest.semantic.length){
        this.dialog.dataset.scene='chromatic'; this.startChromatic(previewGroup,false,new URLSearchParams(location.search).get('particle_legacy')==='1'); return;
      }
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { this.showEnter(); return; }
      this.play();
    }
    buildWall() {
      const wall=this.dialog.querySelector('[data-archive-wall]'), random=seeded(7719);
      const groups={"Chinese Opera":[],"Theater":[]}; this.manifest.images.forEach(image=>groups[image.dataset].push(image));
      const normalize=(items,key)=>{const values=items.map(item=>item[key]),lo=Math.min(...values),hi=Math.max(...values);return value=>(value-lo)/Math.max(.0001,hi-lo);};
      const normalizers={}; Object.entries(groups).forEach(([name,items])=>normalizers[name]={x:normalize(items,'x'),y:normalize(items,'y')});
      this.manifest.images.forEach((image,index)=>{
        const node=document.createElement('img'), portrait=image.height>image.width;
        const col=index%30,row=Math.floor(index/30),jitterX=(random()-.5)*14,jitterY=(random()-.5)*14;
        const n=normalizers[image.dataset],side=image.dataset==='Chinese Opera'?0:1;
        node.src=image.src; node.alt=''; node.loading=index<70?'eager':'lazy'; node.decoding='async'; node.className='intro-archive-photo';
        node.style.cssText=`--wall-x:${col*112+jitterX}px;--wall-y:${row*92+jitterY}px;--wall-w:${portrait?62:92}px;--wall-h:${portrait?86:64}px;--depth:${(random()*26-13).toFixed(1)}px;--semantic-x:${(side*50+4+n.x(image.x)*42).toFixed(2)}vw;--semantic-y:${(8+n.y(image.y)*76).toFixed(2)}vh;--delay:${(random()*.55).toFixed(2)}s`;
        wall.appendChild(node);
      });
      const counts=this.manifest.counts; this.dialog.querySelector('[data-archive-count]').textContent=`${counts['Chinese Opera']} Chinese Opera · ${counts.Theater} Theater`;
    }
    buildGallery() {
      const world=this.dialog.querySelector('[data-gallery-world]');
      const images=this.manifest.semantic.flatMap(group=>group.images).slice(0,30);
      const faces=['front','back','left','right','top','bottom'];
      const solid=(parent,className,{x=0,y=0,z=0,width,height,depth,rotation=''})=>{
        const node=document.createElement('div');
        node.className=`intro-gallery-solid ${className}`;
        node.style.cssText=`--solid-w:${width}px;--solid-h:${height}px;--solid-d:${depth}px;--solid-hw:${width/2}px;--solid-hh:${height/2}px;--solid-hd:${depth/2}px;--solid-nhw:${-width/2}px;--solid-nhh:${-height/2}px;--solid-nhd:${-depth/2}px;transform:translate3d(${x}px,${y}px,${z}px) ${rotation}`;
        faces.forEach(face=>{const panel=document.createElement('span');panel.className=`intro-gallery-solid-face ${face}`;node.appendChild(panel);});
        parent.appendChild(node); return node;
      };
      const slab=(kind,x,z,width,depth)=>solid(world,`intro-gallery-${kind}-slab`,{
        x,y:kind==='ceiling'?-270:270,z,width,height:40,depth
      });
      // Two intersecting, genuinely thick slabs form the forward corridor and its right turn.
      slab('ceiling',0,-1800,940,3600); slab('floor',0,-1800,940,3600);
      slab('ceiling',1100,-3300,2200,940); slab('floor',1100,-3300,2200,940);
      const addWall=(x,z,rotation,imageIndex,end=false)=>{
        const wall=solid(world,`intro-gallery-wall${end?' intro-gallery-endwall':''}`,{
          x,y:0,z,width:720,height:500,depth:44,rotation:`rotateY(${rotation}deg)`
        });
        const wash=document.createElement('span'); wash.className='intro-gallery-wall-wash'; wall.appendChild(wash);
        const skirting=document.createElement('span'); skirting.className='intro-gallery-skirting'; wall.appendChild(skirting);
        const picture=document.createElement('figure'); picture.className='intro-gallery-picture';
        picture.innerHTML=`<img src="${images[imageIndex%images.length]}" alt=""><span class="intro-gallery-frame-edge" aria-hidden="true"></span>`; wall.appendChild(picture); world.appendChild(wall);
      };
      // Main corridor: 760 px clear width. The last bay is left open for the turn.
      for(let i=0;i<7;i++){
        const depth=-120-i*455,curve=Math.min(11,i*1.6);
        addWall(430,depth,-86+curve,i*2); addWall(-430,depth,86-curve,i*2+1);
      }
      // Connecting corridor after the right turn. Its centre line is z=-3300.
      for(let i=0;i<4;i++){
        const x=620+i*430;
        addWall(x,-3680,0,14+i*2); addWall(x,-2920,180,15+i*2);
      }
      // Outer corner blocks the straight-ahead route but leaves the right opening clear.
      addWall(-300,-3680,0,22); addWall(2200,-3300,-90,23,true);
      // Recessed shadow gaps keep the wall/floor junction legible without a bright strip.
      [-447,447].forEach(x=>solid(world,'intro-gallery-shadow-gap',{x,y:247,z:-1800,width:8,height:7,depth:3580}));
      [-3747,-2853].forEach(z=>solid(world,'intro-gallery-shadow-gap',{x:1100,y:247,z,width:2180,height:7,depth:8}));
      // Ceiling tracks are solid cuboids rather than luminous cards.
      solid(world,'intro-gallery-track',{x:0,y:-241,z:-1780,width:20,height:13,depth:3040});
      solid(world,'intro-gallery-track',{x:1100,y:-241,z:-3300,width:1820,height:13,depth:20});
      const fixture=(x,z,{yaw=0,tiltX=0,tiltZ=0}={})=>{
        const mount=document.createElement('div'); mount.className='intro-gallery-fixture';
        mount.style.transform=`translate3d(${x}px,-232px,${z}px) rotateY(${yaw}deg)`; world.appendChild(mount);
        solid(mount,'intro-gallery-fixture-adapter',{y:0,width:28,height:9,depth:24});
        solid(mount,'intro-gallery-fixture-stem',{y:11,width:6,height:17,depth:6});
        solid(mount,'intro-gallery-fixture-yoke-left',{x:-17,y:23,width:4,height:22,depth:5});
        solid(mount,'intro-gallery-fixture-yoke-right',{x:17,y:23,width:4,height:22,depth:5});
        solid(mount,'intro-gallery-fixture-yoke-bar',{y:31,width:38,height:4,depth:5});
        const lamp=document.createElement('span'); lamp.className='intro-gallery-fixture-lamp';
        lamp.style.transform=`translate3d(0,26px,0) rotateX(${tiltX}deg) rotateZ(${tiltZ}deg)`;
        for(let side=0;side<12;side++){
          const panel=document.createElement('i'); panel.className='intro-gallery-fixture-barrel';
          panel.style.transform=`rotateY(${side*30}deg) translateZ(14px)`; lamp.appendChild(panel);
        }
        const rear=document.createElement('i'); rear.className='intro-gallery-fixture-rear'; lamp.appendChild(rear);
        const lens=document.createElement('i'); lens.className='intro-gallery-fixture-lens'; lamp.appendChild(lens);
        mount.appendChild(lamp);
      };
      [-520,-1320,-2120,-2760].forEach((z,index)=>{
        const side=index%2?-1:1; fixture(side*235,z,{tiltZ:-side*20});
      });
      [520,1050,1580].forEach((x,index)=>fixture(x,-3300,{yaw:90,tiltZ:index%2?18:-18}));
      this.setGalleryCamera({x:0,z:-650,yaw:0});
    }
    setGalleryCamera(camera) {
      const world=this.dialog.querySelector('[data-gallery-world]');
      world.style.transform=`rotateY(${-camera.yaw}deg) translate3d(${-camera.x}px,0,${-camera.z}px)`;
    }
    galleryRoute() {
      return [
        {x:0,z:-650,yaw:0},
        {x:0,z:-2100,yaw:0},
        {x:0,z:-2750,yaw:0},
        {x:0,z:-2990,yaw:0},
        {x:24,z:-3109,yaw:-22.5},
        {x:91,z:-3209,yaw:-45},
        {x:191,z:-3276,yaw:-67.5},
        {x:310,z:-3300,yaw:-90},
        {x:1050,z:-3300,yaw:-90},
        {x:1650,z:-3300,yaw:-90}
      ];
    }
    galleryCameraAt(raw) {
      const waypoints=this.galleryRoute();
      const lengths=[0];
      for(let i=1;i<waypoints.length;i++) lengths.push(lengths[i-1]+Math.hypot(waypoints[i].x-waypoints[i-1].x,waypoints[i].z-waypoints[i-1].z));
      const total=lengths[lengths.length-1];
      const eased=raw<.5?4*raw*raw*raw:1-Math.pow(-2*raw+2,3)/2;
      const distance=eased*total;
      let segment=1; while(segment<lengths.length-1&&distance>lengths[segment])segment++;
      const a=waypoints[segment-1],b=waypoints[segment],span=Math.max(1,lengths[segment]-lengths[segment-1]);
      const t=clamp((distance-lengths[segment-1])/span,0,1);
      return {x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,yaw:a.yaw+(b.yaw-a.yaw)*t};
    }
    playGallery() {
      const duration=10800;
      return new Promise(resolve=>{
        const started=performance.now();
        const frame=now=>{
          if(this.abort){this.galleryRaf=0;resolve(false);return;}
          const raw=clamp((now-started)/duration,0,1);
          this.setGalleryCamera(this.galleryCameraAt(raw));
          if(raw<1)this.galleryRaf=requestAnimationFrame(frame);else{this.galleryRaf=0;resolve(true);}
        };
        this.galleryRaf=requestAnimationFrame(frame);
      });
    }
    async play() {
      const d=this.dialog;
      d.dataset.scene='archive'; await wait(120); d.classList.add('is-archive-wide');
      await wait(6500); if(this.abort)return; d.dataset.scene='semantic';
      await wait(5000); if(this.abort)return; d.dataset.scene='chromatic'; this.startChromatic();
      await wait(10000); if(this.abort)return; d.dataset.scene='gallery';
      const completed=await this.playGallery(); if(!completed||this.abort)return;
      d.dataset.scene='black'; await wait(700); if(this.abort)return; this.showEnter();
    }
    startChromatic(initialIndex=0,cycle=true,legacy=false) {
      const stage=this.dialog.querySelector('[data-chromatic-images]'),label=this.dialog.querySelector('[data-semantic-label]');
      const show=index=>{
        const group=this.manifest.semantic[index]; label.textContent=group.label; stage.replaceChildren();
        group.images.slice(0,6).forEach((src,i)=>{const img=document.createElement('img');img.src=src;img.alt='';img.style.setProperty('--i',i);stage.appendChild(img);});
        this.particles?.setGroup(index);
      };
      this.particles=new ParticleInstallation(this.dialog.querySelector('[data-particle-canvas]'),this.manifest.semantic,initialIndex,legacy); show(initialIndex);
      if(cycle){let index=initialIndex; const timer=setInterval(()=>{if(this.dialog.dataset.scene!=='chromatic'){clearInterval(timer);return;}show(index=(index+1)%this.manifest.semantic.length);},2200); this.timers.push(timer);}
    }
    showEnter() {
      this.abort=true; cancelAnimationFrame(this.galleryRaf); this.galleryRaf=0; this.timers.forEach(clearInterval); this.timers=[]; this.dialog.dataset.scene='enter';
      this.dialog.querySelector('[data-enter-site]')?.focus();
    }
    enter() {
      if(window.immersiveTheatreEntered)return; window.immersiveTheatreEntered=true; this.abort=true; this.particles?.destroy();
      window.immersiveTheatreIntroActive=false;
      this.dialog.classList.add('is-leaving'); window.dispatchEvent(new CustomEvent('immersive-theatre-enter'));
      setTimeout(()=>this.dialog.open&&this.dialog.close(),800);
    }
    dispose() {
      this.abort=true; cancelAnimationFrame(this.galleryRaf); this.galleryRaf=0;
      this.timers.forEach(clearInterval); this.timers=[]; this.particles?.destroy(); this.particles=null;
    }
  }

  let current=null;
  const resetDialog=dialog=>{
    current?.dispose();
    if(dialog.open)dialog.close();
    dialog.classList.remove('is-leaving','is-archive-wide');
    delete dialog.dataset.mounted; delete dialog.dataset.scene;
    dialog.querySelector('[data-archive-wall]')?.replaceChildren();
    dialog.querySelector('[data-gallery-world]')?.replaceChildren();
    dialog.querySelector('[data-chromatic-images]')?.replaceChildren();
  };
  const mount=(force=false)=>{
    const dialog=document.querySelector(SELECTOR); if(!dialog)return;
    if(force){window.immersiveTheatreEntered=false;window.immersiveTheatreIntroActive=false;resetDialog(dialog)}
    if(!force&&(window.immersiveTheatreEntered||window.immersiveTheatreIntroActive||dialog.dataset.mounted))return;
    current=new Intro(dialog); current.mount();
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>mount(false),{once:true});else mount(false);
  window.ImmersiveTheatreIntro={mount:()=>mount(false),replay:()=>mount(true)};
})();
