'use strict';

// Z-up camera and perspective conventions shared with the earlier Stage Atlas viewport.
const dot = (a,b) => a.reduce((sum,v,i) => sum + v*b[i],0);
const sub = (a,b) => a.map((v,i) => v-b[i]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = a => { const length=Math.hypot(...a)||1; return a.map(v=>v/length); };
const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));

function axesFor(rotation) {
  const [x,y,z] = rotation.map(v=>v*Math.PI/180);
  const [a,b,c] = [Math.cos(x),Math.cos(y),Math.cos(z)];
  const [d,e,f] = [Math.sin(x),Math.sin(y),Math.sin(z)];
  return [b*c,b*f,-e, d*e*c-a*f,d*e*f+a*c,d*b, a*e*c+d*f,a*e*f-d*c,a*b];
}
function applyAxes(m,[x,y,z]) {
  return [0,1,2].map(i=>m[i]*x+m[i+3]*y+m[i+6]*z);
}
const identity = axesFor([0,0,0]);

function quad(data, points, normal, uv) {
  for (const i of [0,1,2,0,2,3]) data.push(...points[i],...normal,...uv[i]);
}
const squareUV = [[0,0],[1,0],[1,1],[0,1]];
function cubeGeometry() {
  const v=[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]];
  const faces=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
  const normals=[[0,0,-1],[0,0,1],[0,-1,0],[1,0,0],[0,1,0],[-1,0,0]];
  const data=[];
  faces.forEach((face,i)=>quad(data,face.map(j=>v[j]),normals[i],squareUV));
  return data;
}
function groundGeometry() {
  const data=[];
  for(let i=-18;i<=18;i++) {
    data.push(-18,i,-.002,0,0,1,0,0, 18,i,-.002,0,0,1,0,0);
    data.push(i,-18,-.002,0,0,1,0,0, i,18,-.002,0,0,1,0,0);
  }
  return data;
}

function maskBounds(canvas) {
  if(!canvas) return null;
  const {width:w,height:h}=canvas, rgba=canvas.getContext('2d').getImageData(0,0,w,h).data;
  let left=w, top=h, right=-1, bottom=-1;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    if (rgba[(y*w+x)*4+3] < 8) continue;
    left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
  }
  return right<0 ? null : [left,top,right-left+1,bottom-top+1];
}

function cutoutGeometry(cutout, fullSide) {
  const factor=Math.min(1,92/Math.max(cutout.width,cutout.height));
  const w=Math.max(1,Math.round(cutout.width*factor)), h=Math.max(1,Math.round(cutout.height*factor));
  const sample=createCanvas(w,h), ctx=sample.getContext('2d');
  ctx.drawImage(cutout,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  const occupied = (x,y) => x>=0 && y>=0 && x<w && y<h && rgba[(y*w+x)*4+3]>=8;
  const width=3.4*cutout.width/fullSide, height=3.4*cutout.height/fullSide;
  const data=[];
  const point=(x,y,depth)=>[(x/w-.5)*width,depth,(.5-y/h)*height];
  const uv=(x,y)=>[x/w,y/h];
  const vertices=[];
  for(let y=0;y<h;y++) {
    for(let x=0;x<w;) {
      if(!occupied(x,y)) { x++; continue; }
      const left=x;
      while(occupied(x,y)) x++;
      const xy=[[left,y+1],[x,y+1],[x,y],[left,y]];
      for (const side of [-.5,.5]) quad(data,xy.map(p=>point(...p,side)),[0,side*2,0],xy.map(p=>uv(...p)));
    }
    for(let x=0;x<w;x++) {
      if(!occupied(x,y)) continue;
      const neighbors = [
        [x-1,y,[x,y],[x,y+1],[-1,0,0]], [x+1,y,[x+1,y],[x+1,y+1],[1,0,0]],
        [x,y-1,[x,y],[x+1,y],[0,0,1]], [x,y+1,[x,y+1],[x+1,y+1],[0,0,-1]],
      ];
      for (const [nx,ny,a,b,normal] of neighbors) if(!occupied(nx,ny)) {
        const points=[point(...a,-.5),point(...b,-.5),point(...b,.5),point(...a,.5)];
        const centerUV=p=>uv(p[0]*.96+(x+.5)*.04,p[1]*.96+(y+.5)*.04);
        quad(data,points,normal,[centerUV(a),centerUV(b),centerUV(b),centerUV(a)]);
        vertices.push(points[0],points[1]);
      }
    }
  }
  return {data, vertices, width, height};
}

class Viewport {
  constructor(canvas, hooks={}) {
    this.canvas=canvas;
    this.hooks=hooks;
    this.items=[];
    this.tiles=new Map();
    const gl=this.gl=canvas.getContext('webgl',{antialias:true,alpha:true});
    if(!gl) throw Error('The 3D viewport requires WebGL.');
    this.instancing=gl.getExtension('ANGLE_instanced_arrays');
    this.camera={yaw:.15,pitch:.12,distance:9,target:[0,0,0]};
    const shader=(type,source)=>{
      const result=gl.createShader(type);
      gl.shaderSource(result,source);
      gl.compileShader(result);
      if(!gl.getShaderParameter(result,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(result));
      return result;
    };
    const program=gl.createProgram();
    gl.attachShader(program,shader(gl.VERTEX_SHADER,`
      attribute vec3 vertex, normal;
      attribute vec2 uv;
      attribute vec4 instance, instanceColor;
      uniform mediump float batched;
      uniform vec3 eye, right, up, forward, position, scale;
      uniform mat3 rotation;
      uniform float aspect, focal;
      varying vec3 n, viewDirection, local;
      varying vec2 tex;
      varying vec3 instanceRGB;
      void main(){
        vec3 point=mix(vertex,vertex*instance.w+instance.xyz,batched);
        vec3 p=rotation*(point*scale)+position-eye;
        instanceRGB=instanceColor.rgb;
        float z=dot(p,forward);
        gl_Position=vec4(dot(p,right)*2.0*focal/aspect,dot(p,up)*2.0*focal,z*1.0002-.065,z);
        n=rotation*normal; viewDirection=-p; tex=uv; local=vertex*scale;
      }`));
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`
      precision mediump float;
      uniform vec3 color, pickColor;
      uniform sampler2D map;
      uniform float mode, roughness, metal, frequency, selected, opacity, batched, exposure, lightIntensity;
      uniform vec2 fitScale;
      varying vec3 n, viewDirection, local;
      varying vec2 tex;
      varying vec3 instanceRGB;
      void main(){
        vec4 original=vec4(1.);
        if(mode==1. || mode==5.){
          original=texture2D(map,tex);
          if(original.a<.06) discard;
        }
        if(mode==4. || mode==5.) { gl_FragColor=vec4(pickColor,1.); return; }
        if(mode==3.) { gl_FragColor=vec4(color,1.); return; }
        if(mode==6. || mode==11.) {
          vec2 mapped=(tex-.5)*fitScale+.5;
          if(any(lessThan(mapped,vec2(0.))) || any(greaterThan(mapped,vec2(1.)))) {
            if(mode==11.) gl_FragColor=vec4(pickColor,1.);
            else gl_FragColor=vec4(.018,.014,.018,1.);
            return;
          }
          vec4 slide=texture2D(map,mapped);
          if(slide.a<.03) discard;
          gl_FragColor=mode==11.?vec4(pickColor,1.):vec4(slide.rgb*exposure,slide.a);
          return;
        }
        if(mode==7.) {
          float center=exp(-.36*abs(local.x)-.14*abs(local.y-1.));
          float strips=exp(-1.5*abs(abs(tex.x-.5)-.34)*14.);
          if(n.z<.9) center*=.35;
          gl_FragColor=vec4(color*(.18+.67*center+.16*strips)*exposure,1.);
          return;
        }
        if(mode==8.) {
          float shade=max(0.,1.-length((tex-.5)*2.));
          gl_FragColor=vec4(0.,0.,0.,shade*opacity);
          return;
        }
        vec3 normal=normalize(n);
        vec3 view=normalize(viewDirection);
        vec3 key=normalize(vec3(-.48,-.67,.65));
        vec3 fill=normalize(vec3(.58,.32,.61));
        float light=.66+.29*max(0.,dot(normal,key))+.18*max(0.,dot(normal,fill));
        vec3 rgb=mix(color,instanceRGB,batched);
        if(mode==1.) {
          rgb=original.rgb*(.80+.20*max(0.,dot(normal,view)));
        } else if(mode==2.) {
          vec2 surface=vec2(local.x+.68*local.y,-local.z+.31*local.y);
          float grain=texture2D(map,fract(surface*frequency)).r;
          float shine=pow(max(0.,dot(normal,normalize(key+view))),mix(95.,5.,roughness));
          float rim=pow(1.-abs(dot(normal,view)),3.);
          rgb=color*grain*light*(1.-metal*.22);
          rgb+=(shine*(1.-roughness*.68)+.13*rim)*mix(vec3(.42),color,.65*metal);
        } else {
          rgb*=light;
        }
        rgb=mix(rgb,vec3(.43,.47,.52),selected*.09);
        gl_FragColor=vec4(rgb*exposure*(.55+.45*lightIntensity),opacity*original.a);
      }`));
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.attributes=['vertex','normal','uv'].map(name=>gl.getAttribLocation(program,name));
    this.instanceAttributes=['instance','instanceColor'].map(name=>gl.getAttribLocation(program,name));
    this.u={};
    for(const name of 'eye right up forward position scale rotation aspect focal color pickColor map mode roughness metal frequency selected opacity batched exposure lightIntensity fitScale'.split(' ')) {
      this.u[name]=gl.getUniformLocation(program,name);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    for(const index of this.attributes) gl.enableVertexAttribArray(index);
    this.box=this.mesh(cubeGeometry());
    this.grid=this.mesh(groundGeometry());
    this.white=this.texture(createCanvas(1,1));
    this.exposure=1; this.lightIntensity=1; this.focal=1;
    this.bindNavigation();
    new ResizeObserver(()=>this.redraw()).observe(canvas);
  }

  mesh(data) {
    const gl=this.gl, buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
    return {buffer,count:data.length/8};
  }

  texture(image) {
    const gl=this.gl, texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    return texture;
  }

  release(asset) {
    for(const mesh of [asset.mesh,asset.plane]) if(mesh && mesh!==this.box) this.gl.deleteBuffer(mesh.buffer);
    if(asset.batch) this.gl.deleteBuffer(asset.batch.buffer);
    if(asset.original) this.gl.deleteTexture(asset.original);
  }

  tile(preset) {
    if(!this.tiles.has(preset.name)) this.tiles.set(preset.name,this.texture(colorTile(preset,false)));
    return this.tiles.get(preset.name);
  }

  cameraAxes() {
    const {yaw,pitch,distance,target}=this.camera;
    const eye=[Math.sin(yaw)*Math.cos(pitch),-Math.cos(yaw)*Math.cos(pitch),Math.sin(pitch)]
      .map((v,i)=>v*distance+target[i]);
    const forward=norm(sub(target,eye)), right=norm(cross(forward,[0,0,1]));
    return {eye,forward,right,up:cross(right,forward)};
  }

  project(point) {
    const c=this.cameraAxes(), delta=sub(point,c.eye), z=dot(delta,c.forward);
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    const focal=this.focal||1;
    return [w/2+dot(delta,c.right)*h*focal/z,h/2-dot(delta,c.up)*h*focal/z,z];
  }

  reset(span=4, material=false) {
    const aspect=this.canvas.clientWidth ? this.canvas.clientWidth/this.canvas.clientHeight : 1.3;
    this.camera={yaw:material?.43:.15,pitch:material?.24:.11,distance:span*1.43*Math.max(1,.78/aspect),
      target:material?[0,0,Math.min(6,span*.24)]:[0,0,0]};
    this.redraw();
  }

  redraw() {
    if(this.pending) return;
    this.pending=requestAnimationFrame(()=>{
      this.pending=0;
      this.draw();
    });
  }

  draw(picking=false) {
    const {gl,canvas,u}=this;
    if(!canvas.clientWidth) return;
    const ratio=Math.min(1.5,window.devicePixelRatio||1);
    const width=Math.round(canvas.clientWidth*ratio), height=Math.round(canvas.clientHeight*ratio);
    if(canvas.width!==width || canvas.height!==height) {
      canvas.width=width; canvas.height=height;
    }
    gl.viewport(0,0,width,height);
    const background=picking?[0,0,0]:this.background||[.925,.92,.915];
    const backgroundAlpha=picking?1:(this.backgroundAlpha??1);
    gl.clearColor(...(backgroundAlpha===0?[0,0,0]:background),backgroundAlpha);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const c=this.cameraAxes();
    for(const name of ['eye','right','up','forward']) gl.uniform3fv(u[name],c[name]);
    gl.uniform1f(u.aspect,width/height);
    gl.uniform1f(u.focal,this.focal||1);
    gl.uniform1f(u.exposure,this.exposure);
    gl.uniform1f(u.lightIntensity,this.lightIntensity);
    if(this.hooks.select && !this.stageSet && !picking) {
      this.paint({mesh:this.grid,mode:3,color:[.78,.775,.77],scale:[1,1,1],position:[0,0,0]},false,0,gl.LINES);
    }
    if(!picking) for(const item of this.stageSet || []) this.paint(item,false,0,gl.TRIANGLES);
    const translucent=[];
    this.items.forEach((item,i)=>{
      if(picking && !item.id) return;
      if(!picking && item.opacity<1) translucent.push(item);
      else this.paint(item,picking,i+1,gl.TRIANGLES);
    });
    if(translucent.length) {
      translucent.sort((a,b)=>dot(sub(b.position,a.position),c.forward));
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      for(const item of translucent) this.paint(item,false,0,gl.TRIANGLES);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if(!picking) this.hooks.overlay?.();
  }

  paint(item,picking,index,primitive) {
    const {gl,u}=this;
    const material=item.material;
    gl.bindBuffer(gl.ARRAY_BUFFER,item.mesh.buffer);
    gl.vertexAttribPointer(this.attributes[0],3,gl.FLOAT,false,32,0);
    gl.vertexAttribPointer(this.attributes[1],3,gl.FLOAT,false,32,12);
    gl.vertexAttribPointer(this.attributes[2],2,gl.FLOAT,false,32,24);
    gl.uniform3fv(u.position,item.position);
    gl.uniform3fv(u.scale,item.scale);
    gl.uniformMatrix3fv(u.rotation,false,item.axes||identity);
    gl.uniform3fv(u.color,item.color||[1,1,1]);
    gl.uniform3f(u.pickColor,index/255,0,0);
    gl.uniform1f(u.mode,picking?(item.mode===6?11:item.mode===1?5:4):item.mode);
    gl.uniform2fv(u.fitScale,item.fitScale||[1,1]);
    gl.uniform1f(u.selected,item.selected?1:0);
    gl.uniform1f(u.opacity,item.opacity??1);
    gl.uniform1f(u.roughness,material?.roughness??.6);
    gl.uniform1f(u.metal,material?.metal??0);
    gl.uniform1f(u.frequency,material?.frequency??1);
    gl.bindTexture(gl.TEXTURE_2D,item.texture||this.white);
    const batch=item.batch;
    gl.uniform1f(u.batched,batch?1:0);
    if(!batch) {
      gl.drawArrays(primitive,0,item.mesh.count);
      return;
    }
    if(this.instancing) {
      gl.bindBuffer(gl.ARRAY_BUFFER,batch.buffer);
      this.instanceAttributes.forEach((location,index)=>{
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location,4,gl.FLOAT,false,32,index*16);
        this.instancing.vertexAttribDivisorANGLE(location,1);
      });
      this.instancing.drawArraysInstancedANGLE(primitive,0,item.mesh.count,batch.count);
      this.instanceAttributes.forEach(location=>{
        this.instancing.vertexAttribDivisorANGLE(location,0);
        gl.disableVertexAttribArray(location);
      });
    } else {
      for(let index=0;index<batch.values.length;index+=8) {
        gl.vertexAttrib4fv(this.instanceAttributes[0],batch.values.subarray(index,index+4));
        gl.vertexAttrib4fv(this.instanceAttributes[1],batch.values.subarray(index+4,index+8));
        gl.drawArrays(primitive,0,item.mesh.count);
      }
    }
  }

  pick(x,y) {
    const {canvas,gl}=this, r=canvas.getBoundingClientRect();
    this.draw(true);
    const pixel=new Uint8Array(4);
    gl.readPixels(Math.floor((x-r.left)*canvas.width/r.width),
      canvas.height-1-Math.floor((y-r.top)*canvas.height/r.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    // Restore the visible scene synchronously. Leaving the pick-color buffer on
    // screen until the next animation frame caused full-viewport flashes while
    // mouse or hand targeting performed frequent hit tests.
    this.draw(false);
    return this.items[pixel[0]-1]?.id;
  }

  bindNavigation() {
    const canvas=this.canvas;
    let drag, wheelTimer;
    canvas.oncontextmenu=event=>event.preventDefault();
    canvas.onpointerdown=event=>{
      this.hooks.interrupt?.();
      canvas.setPointerCapture(event.pointerId);
      const pan=event.button===2 || event.shiftKey;
      drag={x:event.clientX,y:event.clientY,old:structuredClone(this.camera),pan,
        handle:pan?null:this.hooks.grab?.(event),moved:false};
    };
    canvas.onpointermove=event=>{
      if(!drag) { this.hooks.hover?.(event); return; }
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(Math.hypot(dx,dy)>3) drag.moved=true;
      if(!drag.moved) return;
      if(this.walk && !drag.pan) {
        const initial=this.camera;
        this.camera=drag.old;
        const {eye}=this.cameraAxes();
        this.camera={...initial,yaw:drag.old.yaw-dx*.006,pitch:clamp(drag.old.pitch+dy*.005,-1.35,1.35)};
        const {forward}=this.cameraAxes();
        this.camera.target=eye.map((value,index)=>value+forward[index]*this.camera.distance);
      } else if(drag.handle) {
        this.hooks.move(drag.handle,dx,dy);
      } else if(this.hooks.canNavigate?.()===false) {
        return;
      } else if(drag.pan) {
        const {right,up}=this.cameraAxes(), s=drag.old.distance/canvas.clientHeight;
        this.camera.target=drag.old.target.map((v,i)=>v+(-dx*right[i]+dy*up[i])*s);
      } else {
        this.camera.yaw=drag.old.yaw-dx*.008;
        this.camera.pitch=clamp(drag.old.pitch+dy*.008,-1.48,1.48);
      }
      this.redraw();
    };
    const finish=(event,cancelled=false)=>{
      if(!drag) return;
      if(drag.moved || drag.handle) this.hooks.commit?.(cancelled);
      else if(!cancelled && !drag.pan && !drag.handle && this.hooks.select) {
        const id=this.pick(event.clientX,event.clientY);
        if(id && this.hooks.canSelect?.()!==false) this.hooks.select(id);
        else if(!id) this.hooks.deselect?.();
      }
      drag=null;
    };
    canvas.onpointerup=finish;
    canvas.onpointercancel=event=>finish(event,true);
    canvas.addEventListener('wheel',event=>{
      event.preventDefault();
      this.hooks.interrupt?.();
      if(this.hooks.wheel?.(event)===true) return;
      this.camera.distance=clamp(this.camera.distance*Math.exp(event.deltaY*.001),.48,160);
      this.redraw();
      clearTimeout(wheelTimer);
      wheelTimer=setTimeout(()=>this.hooks.commit?.(),150);
    },{passive:false});
  }
}
