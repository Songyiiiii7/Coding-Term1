'use strict';

const stageDefaults={width:12,depth:10,curvature:.45,light:1,red:.66,exposure:1,
  lighting:'performance',panels:true};

function cubeBatchItem(view,cubes) {
  const values=new Float32Array(cubes.length*8);
  cubes.forEach(([x,y,z,edge,hex],i)=>values.set([x,y,z,edge,...hexRGB(hex),1],i*8));
  const gl=view.gl, buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
  return {batch:{buffer,values,count:cubes.length},mesh:view.box,mode:0};
}

function projectionGeometry(curvature) {
  const data=[], angle=curvature*1.05, segments=curvature?32:1;
  const point=(u,z)=>{
    const t=(u-.5)*2*angle;
    return angle?[Math.sin(t)/Math.sin(angle)/2,(Math.cos(t)-Math.cos(angle))/Math.sin(angle)/2,z]:[u-.5,0,z];
  };
  for(let i=0;i<segments;i++) {
    const a=i/segments,b=(i+1)/segments;
    quad(data,[point(a,.5),point(b,.5),point(b,-.5),point(a,-.5)],
      [0,-1,0],[[a,0],[b,0],[b,1],[a,1]]);
  }
  return data;
}

function projectionFit(width,height,curvature,aspect,fit) {
  const angle=curvature*1.05;
  const ratio=(width/height)*(angle?angle/Math.sin(angle):1)/aspect;
  return fit==='fill'?[Math.min(ratio,1),Math.min(1/ratio,1)]:
    [Math.max(1,ratio),Math.max(1,1/ratio)];
}

function stageArchitecture(view,settings) {
  const {width:w,depth:d,red}=settings, neutral=settings.lighting==='neutral';
  view.background=neutral?[.48,.48,.49]:[.030,.024,.029];
  view.exposure=settings.exposure;
  view.lightIntensity=settings.light;
  const box=(position,scale,color,mode=0,axes)=>({mesh:view.box,position,scale,color,mode,axes});
  const frame=neutral?[.25,.25,.26]:[.067,.055,.062];
  const accent=[.90,.105,.18].map(v=>v*red*(neutral?.28:1));
  const floor=neutral?[.53,.53,.54]:[.18+.13*red,.105,.126];
  const back=d*.40, h=5.9, edge=w*.46;
  const set=[
    box([0,0,-.13],[w,d,.26],floor,7),
    box([0,-d*.501,.017],[w,.045,.043],accent,3),
    box([0,back,h],[edge*2,.24,.23],frame),
    box([0,back-.13,h],[edge*2,.046,.038],accent,3),
    {mesh:backdropMesh(view,settings.curvature),position:[0,back+.4,h*.49],
      scale:[edge*2,edge*1.13,h*.99],color:neutral?[.31,.31,.32]:[.086,.067,.077],mode:0},
  ];
  for(const side of [-1,1]){
    set.push(box([side*edge,back,h*.5],[.24,.48,h],frame),
      box([side*edge,back-.25,h*.5],[.043,.025,h],accent,3),
      box([side*w*.42,.2,.008],[.027,d*.87,.014],accent,3));
    if(settings.panels) {
      const turn=axesFor([0,0,side*28]);
      set.push(box([side*w*.40,back-.86,2.36],[w*.09,.24,4.7],frame,0,turn),
        box([side*w*.40,back-1.015,2.36],[.025,.022,4.6],accent,3,turn));
    }
  }
  return set;
}

function backdropMesh(view,curvature) {
  if(view.backdrop?.curvature!==curvature) {
    if(view.backdrop) view.gl.deleteBuffer(view.backdrop.mesh.buffer);
    view.backdrop={curvature,mesh:view.mesh(projectionGeometry(curvature))};
  }
  return view.backdrop.mesh;
}

function cachedGeometry(data) {
  const {vertices,faces}=data, out=[];
  // Cached TripoSR geometry uses Y up. Convert to the stage's Z-up coordinates.
  const samples=vertices.map(([x,y,z])=>[x,-z,y]);
  const limits=[0,1,2].map(i=>samples.reduce(([lo,hi],v)=>[Math.min(lo,v[i]),Math.max(hi,v[i])],[Infinity,-Infinity]));
  const span=Math.max(...limits.map(([lo,hi])=>hi-lo),.001);
  const scaled=samples.map(v=>v.map((axis,i)=>(axis-(limits[i][0]+limits[i][1])*.5)*2/span));
  for(const face of faces) {
    if(face.length!==3 || face.some(i=>!scaled[i])) continue;
    const [a,b,c]=face.map(i=>scaled[i]);
    const normal=norm(cross(sub(b,a),sub(c,a)));
    for(const v of [a,b,c]) out.push(...v,...normal,v[0],v[2]);
  }
  return {data:out,vertices:scaled,width:(limits[0][1]-limits[0][0])*2/span,
    height:(limits[2][1]-limits[2][0])*2/span};
}

function instanceBatchItem(view, instances) {
  const values=new Float32Array(instances.length*8);
  instances.forEach((item,i)=>values.set([...item.position,item.edge,...item.color,1],i*8));
  const gl=view.gl,buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
  return {mesh:view.box,batch:{buffer,values,count:instances.length},mode:0,
    position:[0,0,0],scale:[1,1,1]};
}

function cylinderPoint(angle,vertical,radius,height,offset=0) {
  const r=radius-offset;
  return [Math.sin(angle)*r,Math.cos(angle)*r,(.5-vertical)*height];
}

function cylindricalSurfaceGeometry(radius,height,coverage,segments=96) {
  const data=[];
  for(let i=0;i<segments;i++) {
    const u1=i/segments,u2=(i+1)/segments;
    const a1=(u1-.5)*coverage,a2=(u2-.5)*coverage;
    const p1=cylinderPoint(a1,1,radius,height),p2=cylinderPoint(a2,1,radius,height);
    const p3=cylinderPoint(a2,0,radius,height),p4=cylinderPoint(a1,0,radius,height);
    const mid=(a1+a2)/2,normal=[-Math.sin(mid),-Math.cos(mid),0];
    quad(data,[p1,p2,p3,p4],normal,[[u1,1],[u2,1],[u2,0],[u1,0]]);
  }
  return data;
}

function curvedPatchGeometry(angle,vertical,angularWidth,aspect,radius,height,offset=.08,segments=28) {
  const data=[],safeAspect=Math.max(.16,aspect||1),patchHeight=radius*angularWidth/safeAspect;
  const z=(.5-vertical)*height,top=z+patchHeight/2,bottom=z-patchHeight/2;
  for(let i=0;i<segments;i++) {
    const u1=i/segments,u2=(i+1)/segments;
    const a1=angle+(u1-.5)*angularWidth,a2=angle+(u2-.5)*angularWidth,r=radius-offset;
    const p1=[Math.sin(a1)*r,Math.cos(a1)*r,bottom],p2=[Math.sin(a2)*r,Math.cos(a2)*r,bottom];
    const p3=[Math.sin(a2)*r,Math.cos(a2)*r,top],p4=[Math.sin(a1)*r,Math.cos(a1)*r,top];
    const mid=(a1+a2)/2,normal=[-Math.sin(mid),-Math.cos(mid),0];
    quad(data,[p1,p2,p3,p4],normal,[[u1,1],[u2,1],[u2,0],[u1,0]]);
  }
  return data;
}

function cylindricalPhotoArchitecture(view,image,canvasAspect,coverageDegrees=104) {
  view.background=[.008,.007,.006];view.exposure=1;view.lightIntensity=1;
  const radius=10,coverage=clamp(coverageDegrees,88,118)*Math.PI/180;
  const sourceAspect=image.width/image.height;
  // The cylinder height is derived from the photograph's aspect ratio so the
  // central view retains the source proportions rather than stretching the image.
  const height=2*radius*Math.tan(coverage/2)/sourceAspect;
  const texture=view.texture(image),mesh=view.mesh(cylindricalSurfaceGeometry(radius,height,coverage));
  const visibleCoverage=coverage*.92;
  const baseFocal=canvasAspect/(2*Math.tan(visibleCoverage/2));
  const pitchLimit=Math.min(.12,Math.atan(Math.max(0,height/2-.35)/radius)*.30);
  return {items:[{name:'partial cylindrical auditorium',mesh,position:[0,0,0],scale:[1,1,1],
      texture,mode:6,fitScale:[1,1],opacity:1}],texture,mesh,radius,height,coverage,baseFocal,
    yawLimit:coverage*.04,pitchLimit,sourceAspect,
    disclosure:'Partial cylindrical photographic wrap · bounded view, not volumetric reconstruction or 360°'};
}

// One authoritative layout for visible architecture, player collision and the
// interactive floor plan. Distances are theatre world units (metres).
const voxelTheatreLayout=Object.freeze({
  id:'grand-theatre',label:'Grand Theatre',kind:'grand',
  bounds:{x:[-13.25,13.25],y:[-17.5,11.2],z:[0,8.5]},
  stage:{x:[-8.2,8.2],y:[4.4,10.7],floor:1.5,curtainY:3.82},
  seating:{rowStart:-10.8,rowPitch:1.55,rowCount:9,rearFloor:1.34,rowRise:.12,
    columnsPerSide:5,seatStart:1.65,seatPitch:1.7,seatWidth:.84,seatDepth:.82,
    centreAisleHalf:.95,sideAisleInner:9.15},
  balconies:[{id:'balcony-1',label:'Balcony 1',floor:3.05},{id:'balcony-2',label:'Balcony 2',floor:5.85}],
  balcony:{xInner:7.35,xOuter:11.55,yMin:-9,yMax:3,boxCenters:[-6.6,-2.65,1.05],
    seatOffsets:[1.08,2.42],seatWidth:.78,seatDepth:.78,tableSize:.62},
  stairs:[
    {id:'left-ground-b1',side:-1,x:-11.92,width:1.28,y0:-13.35,y1:-8.65,z0:0,z1:3.05,steps:20},
    {id:'left-b1-b2',side:-1,x:-11.92,width:1.28,y0:-7.95,y1:-3.45,z0:3.05,z1:5.85,steps:18},
    {id:'right-ground-b1',side:1,x:11.92,width:1.28,y0:-13.35,y1:-8.65,z0:0,z1:3.05,steps:20},
    {id:'right-b1-b2',side:1,x:11.92,width:1.28,y0:-7.95,y1:-3.45,z0:3.05,z1:5.85,steps:18},
  ],
  collisionColumns:{x:10.65,ys:[-8,-5,-2,1],width:.52,height:5.85},
  hasCurtains:true,
  curtain:{track:6.8,outer:8.05,height:[1.55,7.2],columns:16,rows:12},
  spawn:[0,-15.2,1.72],chest:[6.7,-15.05,.92],wallY:10.35,
  plinths:[[-7,-15.2],[-3.5,-15.2],[3.5,-15.2],[7,-15.2]],stageSight:[0,6]
});

const chineseOperaHouseLayout=Object.freeze({
  id:'chinese-opera-house',label:'Chinese Opera House',kind:'opera',
  bounds:{x:[-10.2,10.2],y:[-14.6,9.6],z:[0,10.5]},
  stage:{x:[-6.8,6.8],y:[4.45,9.1],floor:1.2,curtainY:4.12},
  seating:{rowStart:-8.5,rowPitch:3.0,rowCount:4,rearFloor:0,rowRise:0,chairOffset:1.0,
    columnsPerSide:3,seatStart:2.0,seatPitch:2.55,seatWidth:.58,seatDepth:.58,
    centreAisleHalf:.78,sideAisleInner:8.45,arrangement:'tea-house'},
  balconies:[{id:'balcony-1',label:'Gallery 1',floor:3.25},{id:'balcony-2',label:'Gallery 2',floor:6.1}],
  balcony:{xInner:6.35,xOuter:9.72,yMin:-9.65,yMax:3.85,boxCenters:[-3.0,.2,3.2],
    seatOffsets:[.82],seatWidth:.64,seatDepth:.64,tableSize:.58,
    stairwellSplit:8.05,openings:{'balcony-1':[-9.65,-8.15],'balcony-2':[-8.22,-3.62]}},
  stairs:[
    {id:'left-ground-g1',side:-1,x:-8.82,width:1.18,y0:-12.55,y1:-8.55,z0:0,z1:3.25,steps:22},
    {id:'left-g1-g2',side:-1,x:-8.82,width:1.18,y0:-7.85,y1:-4.05,z0:3.25,z1:6.1,steps:20},
    {id:'right-ground-g1',side:1,x:8.82,width:1.18,y0:-12.55,y1:-8.55,z0:0,z1:3.25,steps:22},
    {id:'right-g1-g2',side:1,x:8.82,width:1.18,y0:-7.85,y1:-4.05,z0:3.25,z1:6.1,steps:20},
  ],
  collisionColumns:{x:9.35,ys:[-13.8,0,3.6],width:.68,height:8.9},
  hasCurtains:false,
  curtain:{track:5.35,outer:6.55,height:[1.24,6.65],columns:15,rows:12},
  spawn:[0,-12.8,1.72],chest:[7.7,-12.35,.92],wallY:8.72,
  // The tea hall has no foyer display plinths; keeping the legacy collision
  // pair here would invisibly block both stair approaches.
  plinths:[],stageSight:[0,6.6]
});

const theatreEnvironmentIds=Object.freeze(['grand-theatre','chinese-opera-house']);
function theatreLayout(environmentId='grand-theatre'){return environmentId==='chinese-opera-house'?chineseOperaHouseLayout:voxelTheatreLayout}

function voxelStairFloor(x,y,currentZ=1.7,layout=voxelTheatreLayout){
  for(const route of layout.stairs||[]){
    if(Math.abs(x-route.x)>route.width/2+.08)continue;
    const landing=.36;
    if(y<route.y0-landing||y>route.y1+landing)continue;
    if(y<=route.y0)return route.z0;
    if(y>=route.y1)return route.z1;
    const t=(y-route.y0)/(route.y1-route.y0);
    return route.z0+(route.z1-route.z0)*t;
  }
  return null;
}

function voxelBalconyOpening(x,y,level,layout=voxelTheatreLayout){
  const opening=layout.balcony.openings?.[level],split=layout.balcony.stairwellSplit;
  return Boolean(opening&&split!=null&&Math.abs(x)>=split&&Math.abs(x)<=layout.balcony.xOuter&&y>=opening[0]&&y<=opening[1]);
}

function voxelSeatFloor(row,layout=voxelTheatreLayout){return layout.seating.rearFloor-row*layout.seating.rowRise}
function voxelGroundTables(layout=voxelTheatreLayout){
  if(layout.kind!=='opera')return[];
  const out=[],s=layout.seating;
  for(let row=0;row<s.rowCount;row++)for(const side of [-1,1])for(let col=0;col<s.columnsPerSide;col++)out.push({
    id:`tea-${row}-${side<0?'left':'right'}-${col}`,row,side,col,
    x:side*(s.seatStart+col*s.seatPitch),y:s.rowStart+row*s.rowPitch,floor:0,size:1.02});
  return out;
}
function voxelSeatCenters(layout=voxelTheatreLayout){
  const s=layout.seating,out=[];
  if(layout.kind==='opera'){
    for(const table of voxelGroundTables(layout))for(const facing of [-1,1])out.push({
      row:table.row,side:table.side,col:table.col,facing,x:table.x,
      y:table.y+facing*s.chairOffset,floor:table.floor,label:`Tea table ${table.row*s.columnsPerSide+table.col+1}`});
    return out;
  }
  for(let row=0;row<s.rowCount;row++)for(const side of [-1,1])for(let col=0;col<s.columnsPerSide;col++)out.push({row,side,col,x:side*(s.seatStart+col*s.seatPitch),y:s.rowStart+row*s.rowPitch,floor:voxelSeatFloor(row,layout)});
  return out;
}

function voxelBalconySeatCenters(levelId=null,layout=voxelTheatreLayout){
  const b=layout.balcony,out=[];
  for(const level of layout.balconies){
    if(levelId&&level.id!==levelId)continue;
    for(const side of [-1,1])for(let box=0;box<b.boxCenters.length;box++)for(let seat=0;seat<b.seatOffsets.length;seat++){
      const x=side*(b.xInner+b.seatOffsets[seat]),y=b.boxCenters[box];
      out.push({id:`${level.id}-${side<0?'left':'right'}-${box+1}-${seat+1}`,level:level.id,
        label:level.label,side,box,seat,x,y,floor:level.floor});
    }
  }
  return out;
}
function voxelBalconyTables(levelId=null,layout=voxelTheatreLayout){
  const b=layout.balcony,out=[];
  for(const level of layout.balconies){
    if(levelId&&level.id!==levelId)continue;
    for(const side of [-1,1])for(let box=0;box<b.boxCenters.length;box++)out.push({
      id:`${level.id}-${side<0?'left':'right'}-table-${box+1}`,level:level.id,side,box,
      x:side*(b.xInner+(b.seatOffsets[0]+b.seatOffsets[1])/2),y:b.boxCenters[box]+.58,floor:level.floor});
  }
  return out;
}

function voxelCurtainCubes(side,opening=0,theatre=voxelTheatreLayout){
  const layout=theatre.curtain,amount=clamp(Number(opening)||0,0,1),direction=side==='left'?-1:1;
  const inner=direction*layout.track*amount,outer=direction*layout.outer,width=Math.max(.8,Math.abs(outer-inner)),cubes=[];
  for(let column=0;column<layout.columns;column++){
    const t=column/(layout.columns-1),gathered=amount?Math.pow(t,1+amount*2.8):t;
    const x=inner+(outer-inner)*gathered,fold=Math.sin(column*1.72)*.16*(1+.8*amount),edge=Math.max(.22,width/layout.columns*.94);
    for(let row=0;row<layout.rows;row++){
      const z=layout.height[0]+(layout.height[1]-layout.height[0])*row/(layout.rows-1);
      const shade=(column+row)%3===0?'#5a0714':(column%2?'#8f1023':'#71101d');
      cubes.push([x,theatre.stage.curtainY+fold,z,edge,shade]);
    }
    cubes.push([x,theatre.stage.curtainY+fold,layout.height[0]-.12,edge*.96,'#bd873e']);
  }
  return cubes;
}

function voxelTheatreArchitecture(view,options={}) {
  const openPresentation=options.openPresentation===true;
  view.background=openPresentation?null:[.018,.017,.019];view.exposure=1.04;view.lightIntensity=1.08;
  const groups=new Map();
  const add=(material,x,y,z,edge=.5)=>{
    if(!groups.has(material))groups.set(material,[]);
    groups.get(material).push({position:[x,y,z],edge,color:hexRGB(material)});
  };
  const fill=(material,cx,cy,cz,sx,sy,sz,edge=.5)=>{
    const nx=Math.max(1,Math.round(sx/edge)),ny=Math.max(1,Math.round(sy/edge)),nz=Math.max(1,Math.round(sz/edge));
    for(let ix=0;ix<nx;ix++)for(let iy=0;iy<ny;iy++)for(let iz=0;iz<nz;iz++)
      add(material,cx+(ix-(nx-1)/2)*edge,cy+(iy-(ny-1)/2)*edge,cz+(iz-(nz-1)/2)*edge,edge*.96);
  };
  const stone='#34302f',stone2='#4a4541',timber='#5b332b',red='#721f2a',red2='#9b3038',gold='#b58a4d',seat='#641b25',dark='#19191b',light='#ffd69a',glass='#648b91';
  const layout=voxelTheatreLayout,seating=layout.seating;
  // Foyer and gallery floor, auditorium rake, stage and perimeter shell.
  fill(stone,0,-15.5,-.25,26,5,.5,1);
  fill(stone2,0,-12.75,-.25,8,.5,.5,1);
  for(let row=0;row<seating.rowCount;row++){
    const y=seating.rowStart+row*seating.rowPitch,z=voxelSeatFloor(row);
    fill(row%2?stone:stone2,0,y,z-.36,22,seating.rowPitch-.08,.7,.5);
    // Central and side aisles are the same stepped floor as the seating rows.
    fill(timber,0,y,z+.02,seating.centreAisleHalf*2,seating.rowPitch-.12,.12,.5);
    fill(timber,-10.2,y,z+.02,1.45,seating.rowPitch-.12,.12,.5);fill(timber,10.2,y,z+.02,1.45,seating.rowPitch-.12,.12,.5);
  }
  fill(timber,0,7.5,.75,19,7,1.5,1);
  // Keep the proscenium opening clear. The interactive curtain panels are
  // dynamic items in editor.js; no static backing wall is generated here.
  fill(gold,0,3.62,7.35,20.5,.35,.45,.5);
  // The Object Creation presentation is an intentionally open architectural
  // model. The immersive first-person theatre keeps the complete enclosure.
  if(!openPresentation){
    fill(stone,-13.0,-3,4.1,.5,30,8.4,1);fill(stone,13.0,-3,4.1,.5,30,8.4,1);
    fill(stone,0,-18.15,4.1,26,.5,8.4,1);fill(stone,0,11.7,4.1,26,.5,8.4,1);
  }
  // Entrance arch and foyer displays.
  fill(timber,-4.2,-17.65,3.6,1.2,.7,5.8,.5);fill(timber,4.2,-17.65,3.6,1.2,.7,5.8,.5);fill(gold,0,-17.65,6.4,9,.7,.7,.5);
  if(!openPresentation)fill(dark,0,-17.72,2.8,6.8,.4,5.1,.5);
  for(const x of [-7,-3.5,3.5,7]){fill(stone2,x,-15.2,.45,1.5,1.5,.9,.5);fill(gold,x,-15.2,1.25,.7,.7,.7,.5)}
  // Proscenium towers, stage opening and organ/scenery.
  fill(red,-9.2,4.35,4.1,1.5,1.5,8.2,.5);fill(red,9.2,4.35,4.1,1.5,1.5,8.2,.5);
  fill(gold,-8.25,4.0,4.2,.45,1,8.4,.5);fill(gold,8.25,4.0,4.2,.45,1,8.4,.5);
  fill(red2,0,4.25,7.65,17.5,1.3,1.1,.5);
  if(!openPresentation)fill(dark,0,10.9,3.8,17,.5,5.4,.5);
  for(let i=-7;i<=7;i++){const h=2.3+(7-Math.abs(i))*.28;fill(i%2?gold:timber,i*.72,10.45,1.3+h/2,.4,.6,h,.4)}
  fill(red,0,10.15,1.15,16,.7,.45,.5);
  // Two furnished private-box balcony tiers. A low solid parapet keeps the
  // edge legible while the open rail above preserves seated and standing views.
  for(const side of [-1,1])for(const level of layout.balconies){
    const z=level.floor,x=side*(layout.balcony.xInner+layout.balcony.xOuter)/2,inner=side*(layout.balcony.xInner+.08);
    fill(timber,x,-3,z-.18,layout.balcony.xOuter-layout.balcony.xInner,12,.42,.5);
    fill(gold,inner,-3,z+.22,.28,12,.44,.25);
    fill(gold,inner,-3,z+.82,.16,12,.16,.16);
    for(let y=layout.balcony.yMin+.35;y<=layout.balcony.yMax-.2;y+=1.55)fill(gold,inner,y,z+.57,.14,.14,.66,.14);
    for(const y of [-8.55,-4.62,-.72,2.55])fill(timber,x,y,z+.38,layout.balcony.xOuter-layout.balcony.xInner,.18,.76,.18);
    // Supports stay inside the balcony footprint so the exterior stair track
    // remains clear for the full player collider width.
    for(let y=-8;y<=1;y+=3)fill(stone2,side*(layout.balcony.xOuter-.9),y,z/2,.52,.52,z,.5);
  }
  for(const seatInfo of voxelBalconySeatCenters()){
    const {x,y,floor}=seatInfo,b=layout.balcony;
    fill(seat,x,y,floor+.34,b.seatWidth,b.seatDepth,.38,.2);
    fill(red2,x,y-.3,floor+.82,b.seatWidth,.16,.78,.18);
    for(const side of [-1,1])fill(gold,x+side*b.seatWidth*.48,y+.02,floor+.42,.10,.58,.42,.10);
    for(const side of [-1,1])fill(dark,x+side*.25,y-.05,floor+.14,.10,.12,.28,.1);
  }
  for(const table of voxelBalconyTables()){
    const {x,y,floor}=table,size=layout.balcony.tableSize;
    fill(timber,x,y,floor+.55,size,size,.12,.12);fill(gold,x,y,floor+.28,.14,.14,.56,.12);
    fill(dark,x,y,floor+.04,.38,.38,.10,.1);
  }
  // Matching exterior-side stair routes connect the foyer to both balcony
  // levels. Solid risers align with the controller's continuous stair ramp;
  // landings and paired rails keep the route clear and legible.
  for(const route of layout.stairs){
    const run=(route.y1-route.y0)/route.steps;
    for(let step=0;step<route.steps;step++){
      const t=(step+1)/route.steps,y=route.y0+(step+.5)*run,top=route.z0+(route.z1-route.z0)*t,height=top-route.z0+.16;
      fill(timber,route.x,y,route.z0+height/2-.08,route.width,run+.035,height,.16);
      for(const railX of [route.x-route.width/2-.08,route.x+route.width/2+.08]){
        if(step%4===0)fill(gold,railX,y,top+.55,.12,.12,1.08,.12);
        fill(gold,railX,y,top+1.08,.12,run+.05,.12,.1);
      }
    }
    const landingY=route.y1+.18;
    fill(timber,route.x,landingY,route.z1-.10,route.width,.72,.20,.16);
    const outerRailX=route.x+route.side*(route.width/2+.08);
    fill(gold,outerRailX,landingY,route.z1+.55,.12,.72,1.08,.12);
    fill(gold,outerRailX,landingY,route.z1+1.08,.12,.72,.12,.1);
  }
  // Accessible raked seating. Physical gaps exceed the .56 m player diameter;
  // backs, side arm blocks and supports are all represented and collidable.
  for(const seatInfo of voxelSeatCenters()){
    const {x,y,floor}=seatInfo;
    fill(seat,x,y,floor+.38,seating.seatWidth,seating.seatDepth,.42,.25);
    fill(red2,x,y-.31,floor+.88,seating.seatWidth,.20,.82,.25);
    for(const side of [-1,1])fill(gold,x+side*.42,y+.02,floor+.48,.12,.62,.48,.12);
    for(const side of [-1,1])fill(dark,x+side*.29,y-.08,floor+.17,.12,.16,.34,.12);
  }
  // Coffered ceiling, practical voxel lights and side wall accents are hidden
  // only in the open Object Creation presentation. Shader illumination stays on.
  if(!openPresentation){
    for(let x=-10;x<=10;x+=2.5)fill(timber,x,-3,8.45,.25,29,.35,.5);
    for(let y=-15;y<=9;y+=3)fill(timber,0,y,8.45,22,.25,.35,.5);
    for(let y=-14;y<=8;y+=4)for(const x of [-8,-4,0,4,8])fill(light,x,y,8.12,.38,.38,.22,.25);
    for(const side of [-1,1])for(let y=-14;y<=8;y+=3.5){fill(gold,side*11.35,y,3.8,.25,.25,1.3,.25);fill(light,side*11.12,y,4.1,.25,.25,.25,.25)}
  }
  // Glass display bays connect foyer and auditorium.
  for(const side of [-1,1]){fill(glass,side*8.7,-12.8,2.5,4,.25,4,.5);fill(gold,side*8.7,-12.95,4.6,4.4,.45,.3,.5)}
  const items=[];
  for(const [material,instances] of groups){const item=instanceBatchItem(view,instances);item.color=hexRGB(material);item.material={roughness:material===glass?.22:material===gold?.38:.72,metal:material===gold?.42:0};items.push(item)}
  return {items,blockCount:[...groups.values()].reduce((sum,list)=>sum+list.length,0),bounds:layout.bounds,layout};
}

function chineseOperaHouseArchitecture(view,options={}){
  const openPresentation=options.openPresentation===true,layout=chineseOperaHouseLayout;
  view.background=openPresentation?null:[.012,.009,.007];view.exposure=1.08;view.lightIntensity=1.16;
  const groups=new Map();
  const add=(material,x,y,z,edge=.5)=>{if(!groups.has(material))groups.set(material,[]);groups.get(material).push({position:[x,y,z],edge,color:hexRGB(material)})};
  const fill=(material,cx,cy,cz,sx,sy,sz,edge=.5)=>{const nx=Math.max(1,Math.round(sx/edge)),ny=Math.max(1,Math.round(sy/edge)),nz=Math.max(1,Math.round(sz/edge));for(let ix=0;ix<nx;ix++)for(let iy=0;iy<ny;iy++)for(let iz=0;iz<nz;iz++)add(material,cx+(ix-(nx-1)/2)*edge,cy+(iy-(ny-1)/2)*edge,cz+(iz-(nz-1)/2)*edge,edge*.96)};
  const wood='#38231d',wood2='#513127',wood3='#6a3d2a',red='#7d1f25',red2='#a42b2e',gold='#c1954f',gold2='#e0b968',dark='#16100e',floor='#2b211d',light='#ffdca1',paper='#f5d8a0',green='#24352f';
  // Dark timber floor and the raised red-and-gold opera stage.
  fill(floor,0,-2.25,-.18,19.3,23.7,.36,.72);
  fill(wood,0,6.75,.54,14.2,5.0,1.08,.55);fill(red,0,6.55,1.13,13.2,4.35,.18,.38);
  for(let strip=0;strip<6;strip++){const t=strip/5,y=4.28-t*.88,width=13.0-t*4.1;fill(strip%2?wood3:wood2,0,y,.82,width,.18,.52,.22);fill(gold,0,y,1.14,width,.12,.15,.15)}
  // Ornamental proscenium with a deliberately abstract plaque: no fabricated lettering.
  for(const side of [-1,1]){fill(red2,side*6.25,5.8,4.0,.72,1.0,5.7,.35);fill(gold,side*5.78,5.55,4.0,.25,.82,5.9,.22);fill(wood2,side*6.75,5.95,4.0,.35,1.15,6.1,.28)}
  fill(wood2,0,5.9,7.12,14.2,1.18,.72,.38);fill(gold,0,5.48,6.78,12.0,.24,.25,.22);
  for(let i=-4;i<=4;i++)fill(i%2?gold2:gold,i*.42,5.18,7.32,.3,.28,.3,.15);
  fill(gold,0,5.15,7.72,3.8,.30,.56,.22);for(const x of [-1.3,-.65,0,.65,1.3])fill(gold2,x,4.96,7.72,.22,.12,.38,.14);
  // Layered red-timber brackets and lattice side screens make this a Chinese
  // opera stage structurally, rather than a recoloured western proscenium.
  fill(red,0,5.32,7.72,13.0,.45,.32,.22);fill(gold2,0,5.08,8.02,10.8,.22,.24,.18);
  for(const side of [-1,1]){
    for(let tier=0;tier<3;tier++){
      fill(red2,side*(5.35+tier*.28),5.12-tier*.10,6.55+tier*.40,1.55-tier*.18,.52,.24,.18);
      fill(gold,side*(5.05+tier*.24),4.84-tier*.08,6.43+tier*.40,.78,.24,.18,.14);
    }
    const screenX=side*5.2;
    fill(wood2,screenX,5.02,3.95,1.18,.34,4.45,.18);
    for(let z=2.15;z<=5.75;z+=.6)fill(gold,screenX,4.82,z,1.0,.18,.08,.08);
    for(const offset of [-.42,0,.42])fill(gold,screenX+side*offset,4.82,3.95,.08,.18,3.7,.08);
    // Short apron balustrades preserve the centre entrance and audience view.
    for(let y=4.05;y<=5.15;y+=.36)fill(red2,side*5.72,y,1.68,.14,.14,.92,.12);
    fill(gold,side*5.72,4.60,2.12,.16,1.35,.14,.12);
  }
  // Permanent decorative stage backdrop derived from the red/gold reference composition.
  fill(red2,0,8.68,3.95,10.9,.28,5.05,.42);fill(gold,-5.32,8.42,4.0,.25,.18,5.0,.2);fill(gold,5.32,8.42,4.0,.25,.18,5.0,.2);fill(gold,0,8.40,6.38,10.7,.16,.22,.16);
  for(const side of [-1,1])for(let i=0;i<12;i++){const angle=i/12*Math.PI*2,x=side*2.6+Math.cos(angle)*1.45,z=4.05+Math.sin(angle)*1.25;fill(i%2?gold:gold2,x,8.34,z,.26,.16,.26,.14)}
  for(const side of [-1,1]){fill(gold2,side*2.6,8.3,4.05,.44,.14,.44,.18);for(let step=0;step<5;step++)fill(gold,side*(1.25+step*.55),8.28,2.75+step*.3,.22,.12,.22,.12)}
  // Two side galleries with real stairwell openings. Inner deck strips remain
  // continuous; the outer strips are split around each flight so no slab or
  // beam crosses the player's head path.
  for(const side of [-1,1])for(let tier=0;tier<layout.balconies.length;tier++){
    const level=layout.balconies[tier],z=level.floor,inner=side*layout.balcony.xInner,split=layout.balcony.stairwellSplit;
    const innerWidth=split-layout.balcony.xInner,outerWidth=layout.balcony.xOuter-split;
    fill(wood,side*(layout.balcony.xInner+innerWidth/2),-2.9,z-.18,innerWidth,13.3,.38,.38);
    const opening=layout.balcony.openings[level.id];
    const segments=[[layout.balcony.yMin,opening[0]],[opening[1],layout.balcony.yMax]];
    for(const [from,to] of segments)if(to-from>.12)fill(wood,side*(split+outerWidth/2),(from+to)/2,z-.18,outerWidth,to-from,.38,.38);
    fill(wood2,inner,-2.9,z+.28,.34,13.3,.56,.22);fill(gold,inner,-2.9,z+.78,.18,13.3,.15,.15);
    for(let y=layout.balcony.yMin+.35;y<layout.balcony.yMax;y+=1.25){fill(wood3,inner,y,z+.53,.13,.13,.72,.13);fill(gold,inner,y,z+.91,.18,.18,.12,.12)}
    // Guard the inner edge of each stairwell without blocking either landing.
    const openingLength=opening[1]-opening[0],openingCenter=(opening[0]+opening[1])/2;
    fill(wood3,side*split,openingCenter,z+.52,.14,openingLength,.92,.13);
    fill(gold,side*split,openingCenter,z+.98,.16,openingLength,.14,.12);
  }
  // Tall supports deliberately avoid both stair flight envelopes.
  for(const side of [-1,1])for(const y of layout.collisionColumns.ys){fill(wood,side*layout.collisionColumns.x,y,4.45,.68,.68,8.9,.42);fill(gold,side*layout.collisionColumns.x,y,8.78,.84,.84,.22,.2)}
  // Gallery furniture keeps the inner circulation strip clear.
  for(const seat of voxelBalconySeatCenters(null,layout)){fill(red,seat.x,seat.y,seat.floor+.34,.56,.58,.32,.18);fill(wood2,seat.x,seat.y-.24,seat.floor+.72,.56,.14,.7,.16)}
  for(const table of voxelBalconyTables(null,layout)){fill(wood3,table.x,table.y,table.floor+.52,.62,.62,.12,.12);fill(wood,table.x,table.y,table.floor+.27,.14,.14,.52,.12)}
  // Ground-floor tea tables and paired chairs, spaced for the player collider.
  for(const table of voxelGroundTables(layout)){fill(wood3,table.x,table.y,.72,1.05,1.05,.14,.16);for(const x of [-.4,.4])for(const y of [-.4,.4])fill(wood,table.x+x,table.y+y,.35,.12,.12,.7,.12);fill(gold2,table.x,table.y,.82,.16,.16,.08,.1)}
  for(const seat of voxelSeatCenters(layout)){fill(wood2,seat.x,seat.y,.34,.58,.56,.16,.15);fill(red,seat.x,seat.y+seat.facing*.22,.72,.58,.14,.68,.15);for(const x of [-.2,.2])fill(wood,seat.x+x,seat.y,.14,.10,.10,.28,.1)}
  // Rear switchback routes connect ground, Gallery 1 and Gallery 2. The solid
  // risers match voxelStairFloor(), while paired rails protect open edges.
  for(const route of layout.stairs){
    const run=(route.y1-route.y0)/route.steps;
    for(let step=0;step<route.steps;step++){
      const t=(step+1)/route.steps,y=route.y0+(step+.5)*run,top=route.z0+(route.z1-route.z0)*t,height=top-route.z0+.14;
      fill(wood2,route.x,y,route.z0+height/2-.07,route.width,run+.03,height,.14);
      for(const railX of [route.x-route.width/2-.07,route.x+route.width/2+.07]){
        if(step%4===0)fill(red2,railX,y,top+.54,.11,.11,1.04,.10);
        fill(gold,railX,y,top+1.06,.11,run+.04,.11,.09);
      }
    }
    fill(wood3,route.x,route.y1+.18,route.z1-.09,route.width,.72,.18,.14);
    const outerRailX=route.x+route.side*(route.width/2+.07);
    fill(red2,outerRailX,route.y1+.18,route.z1+.52,.11,.72,1.04,.1);
    fill(gold,outerRailX,route.y1+.18,route.z1+1.04,.11,.72,.11,.09);
  }
  // Lattice windows and restrained decorative framed panels.
  for(const side of [-1,1])for(let bay=0;bay<5;bay++){const y=-7.8+bay*2.45;fill(green,side*9.72,y,8.2,.22,1.72,1.45,.22);for(const dy of [-.55,0,.55])fill(gold,side*9.54,y+dy,8.2,.08,.08,1.25,.08);for(const z of [7.75,8.2,8.65])fill(gold,side*9.52,y,z,.08,1.45,.08,.08)}
  for(let panel=-4;panel<=4;panel++){fill(wood2,panel*1.08,9.0,8.3,.92,.22,2.15,.24);fill(gold,panel*1.08,8.84,8.3,.62,.10,1.72,.14);fill(dark,panel*1.08,8.78,8.3,.34,.08,1.28,.12)}
  const lantern=(x,y,z,scale=1)=>{const w=.9*scale,h=1.35*scale,e=.14*scale;fill(paper,x,y,z,w*.78,w*.78,h*.72,.22*scale);for(const sx of [-1,1])for(const sy of [-1,1])fill(dark,x+sx*w*.45,y+sy*w*.45,z,e,e,h,.12*scale);fill(red,x,y,z+h*.5,w,w,e,.14*scale);fill(red,x,y,z-h*.5,w,w,e,.14*scale);fill(gold,x,y,z+h*.64,w*.72,w*.72,e,.12*scale);for(const tx of [-.28,0,.28])fill(red,x+tx*scale,y,z-h*.82,e*.45,e*.45,h*.45,.08*scale)};
  for(const [x,y,z,s] of [[-4.8,-4.8,7.25,.9],[4.8,-4.8,7.25,.9],[-4.8,.3,7.0,.88],[4.8,.3,7.0,.88],[0,-2.3,8.15,1.18]])if(!openPresentation||x!==0)lantern(x,y,z,s);
  for(const side of [-1,1])for(let y=-8.5;y<=3.2;y+=2.4)for(const z of [2.5,5.35]){fill(light,side*6.18,y,z,.24,.24,.32,.16);fill(red,side*6.18,y,z+.24,.34,.34,.12,.12)}
  if(!openPresentation){fill(dark,-10.05,-2.5,4.8,.36,24.2,9.6,.6);fill(dark,10.05,-2.5,4.8,.36,24.2,9.6,.6);fill(dark,0,-14.25,4.8,20.1,.36,9.6,.6);for(let x=-9;x<=9;x+=2.25)fill(wood,x,-2.4,10.05,.24,24,.32,.32);for(let y=-12.5;y<=8.5;y+=2.6)fill(wood,0,y,10.05,19.4,.24,.32,.32)}
  const items=[];for(const [material,instances] of groups){const item=instanceBatchItem(view,instances);item.color=hexRGB(material);item.material={roughness:material===paper||material===light?.24:material===gold||material===gold2?.4:.74,metal:material===gold||material===gold2?.28:0};items.push(item)}
  return{items,blockCount:[...groups.values()].reduce((sum,list)=>sum+list.length,0),bounds:layout.bounds,layout};
}

function theatreArchitecture(view,environmentId='grand-theatre',options={}){return environmentId==='chinese-opera-house'?chineseOperaHouseArchitecture(view,options):voxelTheatreArchitecture(view,options)}
