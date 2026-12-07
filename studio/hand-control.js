'use strict';

// MediaPipe Hand Landmarker controller for the theatre. Frames are processed
// locally in this iframe and are never uploaded or recorded.
class TheatreHandControl {
  static VERSION='0.10.22-rc.20250304';
  static CONNECTIONS=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  constructor(options={}){
    this.options=options;this.stream=null;this.landmarker=null;this.module=null;this.frame=0;
    this.enabled=false;this.inferenceBusy=false;this.session=0;this.lastRun=0;this.lastVideoTime=-1;
    this.lastTimestamp=0;this.lastSeen=0;this.lastPoint=null;this.sensitivity=1;this.delegate='';
    this.gesture='Open';this.pinchFrames=0;this.releaseFrames=0;this.pointFrames=0;this.pokeFrames=0;
    this.pinchActive=false;this.pointActive=false;this.lastTrigger=0;this.depthHistory=[];
    this.trackingLost=false;this.lastStatusKey='';this.lossSince=0;this.lossCause='';this.recoveryFrames=0;this.recoveryUntil=0;
    this.lastFrameAdvance=0;this.pokeLatched=false;this.releaseRearmRequired=false;
  }
  setSensitivity(value){this.sensitivity=Math.max(.5,Math.min(2,Number(value)||1))}
  setStatus(status,message=status){const key=`${status}|${message}`;if(key===this.lastStatusKey)return;this.lastStatusKey=key;this.options.onStatus?.(message,status)}
  async waitForVideo(video,session){
    if(video.readyState<1)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Camera opened, but video metadata did not arrive within 8 seconds.')),8000);video.addEventListener('loadedmetadata',()=>{clearTimeout(timer);resolve()},{once:true});video.addEventListener('error',()=>{clearTimeout(timer);reject(Error(video.error?.message||'The camera video element failed.'))},{once:true})});
    await video.play();
    const began=performance.now();while(session===this.session&&(video.videoWidth<2||video.videoHeight<2||video.readyState<2)){if(performance.now()-began>8000)throw Error(`Camera video has unusable dimensions (${video.videoWidth}×${video.videoHeight}).`);await new Promise(resolve=>setTimeout(resolve,60))}
    if(session!==this.session)throw Error('Camera request cancelled.');
  }
  async loadTracker(session){
    if(this.landmarker)return;
    const version=TheatreHandControl.VERSION;
    const module=await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/+esm`);
    if(session!==this.session)throw Error('Tracker loading cancelled.');
    this.module=module;
    const wasm=`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${version}/wasm`;
    const model='https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
    const files=await module.FilesetResolver.forVisionTasks(wasm);
    const common={runningMode:'VIDEO',numHands:1,minHandDetectionConfidence:.45,minHandPresenceConfidence:.45,minTrackingConfidence:.45};
    try{
      this.landmarker=await module.HandLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:model,delegate:'GPU'},...common});this.delegate='GPU';
    }catch(gpuError){
      this.options.onDiagnostic?.(`GPU initialization failed: ${gpuError.message}. Trying CPU.`);
      try{this.landmarker=await module.HandLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:model,delegate:'CPU'},...common});this.delegate='CPU'}catch(cpuError){throw Error(`MediaPipe failed on GPU (${gpuError.message}) and CPU (${cpuError.message}).`)}
    }
  }
  async enable(video,overlay){
    if(this.enabled)return;
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera access is not available in this browser or iframe.');
    const session=++this.session;this.setStatus('Camera Loading','Camera Loading · requesting permission…');
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:640,max:960},height:{ideal:480,max:720},frameRate:{ideal:20,max:24},facingMode:'user'}})}catch(error){throw Error(`Camera permission or hardware error: ${error.name}: ${error.message}`)}
    if(session!==this.session){stream.getTracks().forEach(track=>track.stop());throw Error('Camera request cancelled.')}
    this.stream=stream;video.srcObject=stream;video.muted=true;video.playsInline=true;
    await this.waitForVideo(video,session);
    this.setStatus('Model Loading',`Model Loading · camera ${video.videoWidth}×${video.videoHeight}`);
    await this.loadTracker(session);
    if(session!==this.session){stream.getTracks().forEach(track=>track.stop());throw Error('Tracker loading cancelled.')}
    overlay.width=video.videoWidth;overlay.height=video.videoHeight;this.enabled=true;this.lastSeen=performance.now();this.lastFrameAdvance=this.lastSeen;
    this.setStatus('No Hand Detected',`No Hand Detected · MediaPipe ${TheatreHandControl.VERSION} · ${this.delegate}`);
    this.schedule(video,overlay);
  }
  disable(video,overlay){
    ++this.session;this.enabled=false;cancelAnimationFrame(this.frame);this.frame=0;this.inferenceBusy=false;
    this.stream?.getTracks().forEach(track=>track.stop());this.stream=null;if(video){video.pause();video.srcObject=null}
    if(overlay){const ctx=overlay.getContext('2d');ctx.clearRect(0,0,overlay.width,overlay.height)}
    this.lastPoint=null;this.pinchActive=this.pointActive=false;this.depthHistory=[];this.trackingLost=false;this.lossSince=0;this.lossCause='';this.recoveryFrames=0;this.pokeLatched=false;this.releaseRearmRequired=false;this.lastStatusKey='';this.setStatus('Off','Hand control is off.');
  }
  distance(a,b){return Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)}
  average(points){return{x:points.reduce((n,p)=>n+p.x,0)/points.length,y:points.reduce((n,p)=>n+p.y,0)/points.length,z:points.reduce((n,p)=>n+p.z,0)/points.length}}
  extended(lm,tip,pip){return this.distance(lm[tip],lm[0])>this.distance(lm[pip],lm[0])*1.13}
  analyse(lm,world,time){
    // Palm size deliberately uses stable wrist/knuckle spans, never fingertip
    // distance or a whole-hand bounding box. Opening fingers therefore cannot
    // create a false depth jump.
    const palm=Math.max(.035,(this.distance(lm[0],lm[9])+this.distance(lm[5],lm[17]))*.5),tips=[4,8,12,16,20].map(i=>lm[i]),centroid=this.average(tips);
    const spread=Math.max(...tips.map(p=>this.distance(p,centroid)))/palm;
    const fingerExtended=[this.extended(lm,8,6),this.extended(lm,12,10),this.extended(lm,16,14),this.extended(lm,20,18)];
    const pinchDistance=this.distance(lm[4],lm[8])/palm;
    const grabThreshold=Math.max(.22,Math.min(.46,.31*this.sensitivity));
    const releaseThreshold=Math.max(grabThreshold+.1,Math.min(.72,.49*this.sensitivity));
    const pinchClosed=pinchDistance<=grabThreshold,pinchReleased=pinchDistance>=releaseThreshold;
    const indexOnly=fingerExtended[0]&&!fingerExtended[1]&&!fingerExtended[2]&&!fingerExtended[3];
    this.pinchFrames=pinchClosed?this.pinchFrames+1:0;this.releaseFrames=pinchReleased?this.releaseFrames+1:0;this.pointFrames=indexOnly?this.pointFrames+1:0;
    const raw={x:1-lm[8].x,y:lm[8].y,z:lm[8].z},alpha=Math.max(.16,Math.min(.48,.27*this.sensitivity));
    const point=this.lastPoint?{x:this.lastPoint.x+(raw.x-this.lastPoint.x)*alpha,y:this.lastPoint.y+(raw.y-this.lastPoint.y)*alpha,z:this.lastPoint.z+(raw.z-this.lastPoint.z)*alpha}:raw;this.lastPoint=point;
    this.depthHistory.push({time,size:palm,z:lm[8].z});while(this.depthHistory.length&&time-this.depthHistory[0].time>260)this.depthHistory.shift();
    const oldest=this.depthHistory[0]||{size:palm,z:lm[8].z},poke=indexOnly&&(palm>oldest.size*1.08||lm[8].z<oldest.z-.035);
    this.pokeFrames=poke?this.pokeFrames+1:0;
    const gesture=this.pinchActive?'Thumb / Index Pinch':indexOnly?'Index Point':pinchClosed?'Pinch Closing':'Hand Visible';
    const stable={pinchGrab:this.pinchFrames>=3,pinchRelease:this.releaseFrames>=3,indexPoint:this.pointFrames>=3,poke:this.pokeFrames>=2};
    return{landmarks:lm,worldLandmarks:world||[],point,palmSize:palm,pinchDistance,grabThreshold,releaseThreshold,spread,gesture,stable,time};
  }
  emitGesture(analysis){
    const now=analysis.time,cool=now-this.lastTrigger>300;
    if(this.pinchActive&&this.releaseRearmRequired){if(analysis.stable.pinchGrab)this.releaseRearmRequired=false;else{return}}
    if(!this.pinchActive&&analysis.stable.pinchGrab&&cool){this.pinchActive=true;this.pointActive=false;this.lastTrigger=now;this.options.onGesture?.('grab',analysis)}
    else if(this.pinchActive&&analysis.stable.pinchRelease&&now-this.lastTrigger>180&&now>=this.recoveryUntil){this.pinchActive=false;this.lastTrigger=now;this.options.onGesture?.('release',analysis)}
    else if(this.pinchActive)this.options.onGesture?.('move',analysis);
    if(!analysis.stable.poke)this.pokeLatched=false;
    if(!this.pinchActive&&analysis.stable.indexPoint){this.pointActive=true;this.options.onGesture?.('point',analysis);if(analysis.stable.poke&&cool&&!this.pokeLatched){this.pokeLatched=true;this.lastTrigger=now;this.options.onGesture?.('poke',analysis)}}else if(!analysis.stable.indexPoint){this.pointActive=false;this.pokeLatched=false}
  }
  draw(overlay,landmarks){
    const ctx=overlay.getContext('2d'),w=overlay.width,h=overlay.height;ctx.clearRect(0,0,w,h);if(!landmarks)return;
    ctx.lineWidth=Math.max(2,w/260);ctx.strokeStyle='#ffcc68';ctx.shadowColor='#000';ctx.shadowBlur=3;ctx.beginPath();for(const [a,b] of TheatreHandControl.CONNECTIONS){ctx.moveTo((1-landmarks[a].x)*w,landmarks[a].y*h);ctx.lineTo((1-landmarks[b].x)*w,landmarks[b].y*h)}ctx.stroke();ctx.shadowBlur=0;
    landmarks.forEach((p,index)=>{ctx.beginPath();ctx.fillStyle=[4,8,12,16,20].includes(index)?'#ff3b4f':'#fff2cf';ctx.arc((1-p.x)*w,p.y*h,index===8?7:4,0,Math.PI*2);ctx.fill()});
  }
  reportLoss(cause,time,message){
    if(!this.lossSince||this.lossCause!==cause){this.lossSince=time;this.lossCause=cause;this.recoveryFrames=0}
    const elapsed=time-this.lossSince;if(elapsed<480){this.setStatus('Briefly Occluded','Hand briefly occluded · holding position');return}
    const state=cause==='stale-frame'?'Stale Camera':cause==='inference-error'?'Error':'Tracking Lost';
    this.setStatus(state,message);if(!this.trackingLost){this.trackingLost=true;this.options.onLost?.({cause,elapsed,pinchActive:this.pinchActive})}
  }
  process(result,time,overlay){
    const lm=result.landmarks?.[0];if(!lm){this.draw(overlay,null);this.recoveryFrames=0;this.reportLoss('missing-hand',time,'Hand not visible · object frozen');return}
    this.lastSeen=time;const analysis=this.analyse(lm,result.worldLandmarks?.[0],time);this.draw(overlay,lm);
    if(this.lossSince||this.trackingLost){this.recoveryFrames++;if(this.recoveryFrames<2){this.setStatus('Briefly Occluded','Reacquiring hand · holding position');return}const hadLoss=true,wasPinching=this.pinchActive;this.lossSince=0;this.lossCause='';this.trackingLost=false;this.recoveryFrames=0;this.releaseFrames=0;this.pinchFrames=0;this.recoveryUntil=time+260;this.releaseRearmRequired=wasPinching;if(hadLoss)this.options.onRecovered?.(analysis,{pinchActive:wasPinching})}
    this.setStatus('Tracking',`Tracking · ${analysis.gesture}`);this.options.onFrame?.(analysis);this.options.onPointer?.(analysis.point,analysis);this.emitGesture(analysis);
  }
  schedule(video,overlay){
    const loop=time=>{if(!this.enabled)return;this.frame=requestAnimationFrame(loop);if(this.inferenceBusy||time-this.lastRun<55||video.readyState<2||!video.videoWidth)return;if(video.currentTime===this.lastVideoTime){if(time-this.lastFrameAdvance>650)this.reportLoss('stale-frame',time,'Camera frame paused · object frozen');return}this.lastFrameAdvance=time;this.inferenceBusy=true;this.lastRun=time;this.lastVideoTime=video.currentTime;const stamp=Math.max(performance.now(),this.lastTimestamp+.01);this.lastTimestamp=stamp;try{const result=this.landmarker.detectForVideo(video,stamp);this.process(result,stamp,overlay)}catch(error){this.reportLoss('inference-error',stamp,'Hand inference paused · object frozen');this.options.onError?.(error)}finally{this.inferenceBusy=false}};this.frame=requestAnimationFrame(loop);
  }
}

window.TheatreHandControl=TheatreHandControl;
