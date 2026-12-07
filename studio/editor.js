'use strict';

// Streamlit mounts this component in a same-origin iframe. Declare the features
// needed by the theatre explicitly so permission failures are diagnosable.
try{
  const frame=window.frameElement;
  if(frame){frame.setAttribute('allow','camera; fullscreen');const sandbox=frame.getAttribute('sandbox')||'';if(sandbox&&!sandbox.includes('allow-pointer-lock'))frame.setAttribute('sandbox',`${sandbox} allow-pointer-lock`)}
}catch(error){console.warn('The component iframe policy could not be updated.',error)}
const $ = id => document.getElementById(id);
const post = (type,payload={}) => parent.postMessage({isStreamlitMessage:true,type,...payload},'*');
const byName = new Map(presets.map(preset=>[preset.name,preset]));
const maxObjects=24;
let kind, epoch, sourceId, sequence=0, colorView, materialView, worldView, state, worldState, lastSuggestion=0;
const componentInstanceId=globalThis.crypto?.randomUUID?.()||`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
function eventMeta(){const seq=++sequence;return{epoch,seq,event_id:`${componentInstanceId}:${seq}`}}
let lastScene, sourceImage, mask, draft, brush='brush', stroke, showingDraft=true;
let images={}, meshData={}, sourceToken=0, stageMode='edit', editStageCamera=null;
const transfers=new Set();
const history=new Map(), imagePromises=new Map(), assets=new Map();
let currentColorScene,colorUndo=[],colorRedo=[];
const status=(id,message)=>{const node=$(id);if(node&&node.textContent!==message)node.textContent=message;};

function commit(suggestId,extra={}) {
  if(!epoch) return;
  const event=eventMeta();
  if(kind==='color') {
    if(suggestId==='sculpture'||suggestId==='poster') event.save=suggestId;
    if(extra.scene) event.scene=extra.scene;
    if(extra.poster) event.poster=extra.poster;
    event.camera=colorView?.camera??null;
    Object.assign(event,extra);
  }
  else if(kind==='object') {
    if(materialView && stageMode==='edit') state.camera=materialView.camera;
    event.state=state;
    event.seenTransfers=[...transfers];
    if(suggestId) event.suggest=suggestId;
    Object.assign(event,extra);
  }
  post('streamlit:setComponentValue',{dataType:'json',value:event});
}

function loadImage(url) {
  if(!imagePromises.has(url)) imagePromises.set(url,new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(Error('An image or saved mask could not be opened.'));
    image.src=url;
  }));
  return imagePromises.get(url);
}

let gallerySelected=new Set(),galleryActive=null,galleryTimer,galleryPaused=true,galleryDrag;
let galleryPendingSelection=null;
function galleryCommit(payload={}) {
  const selected=[...gallerySelected];
  galleryPendingSelection=JSON.stringify(selected);
  try {
    const params=new URLSearchParams(parent.location.search);
    params.set('gallery_selected',selected.join(','));
    if(galleryActive)params.set('gallery_active',galleryActive);
    parent.history.replaceState({},'',parent.location.pathname+'?'+params.toString());
  } catch {}
  post('streamlit:setComponentValue',{dataType:'json',value:{...eventMeta(),
    selected,image:galleryActive,...payload}});
}
function galleryNavigate(label){
  if(!gallerySelected.size){
    status('gallery-active','Select at least one image.');
    return;
  }
  if(!galleryActive||!gallerySelected.has(galleryActive))galleryActive=[...gallerySelected][0];
  refreshGallerySelection();
  // Publish the component event for the live session, then use the same exact
  // payload as a URL transaction.  A Streamlit fragment can be replaced before
  // its final component value is consumed; the query transaction makes the
  // selection + destination atomic even on that first click.
  galleryCommit({goto:label});
  try{
    const params=new URLSearchParams(parent.location.search);
    params.set('gallery_selected',[...gallerySelected].join(','));
    params.set('gallery_active',galleryActive);
    params.set('goto',label);
    params.set('entered','1');
    // `assign` is denied by the component iframe sandbox in current
    // Streamlit builds. Replacing the same-origin parent URL first and then
    // reloading it is permitted and preserves the atomic transaction.
    parent.history.replaceState({},'',parent.location.pathname+'?'+params.toString());
    parent.location.reload();
  }catch{}
}
function workspaceNavigate(label){
  try{
    const tabs=parent.document.querySelectorAll('.st-key-theatre-workspace [role="tab"]');
    const tab=[...tabs].find(item=>item.textContent.trim()===label);
    if(tab){tab.click();parent.document.querySelector('[data-testid="stMain"]')?.scrollTo(0,0);return}
  }catch{}
  try{const params=new URLSearchParams(parent.location.search);params.set('goto',label);params.set('entered','1');parent.location.assign(parent.location.pathname+'?'+params.toString())}catch{}
}
for(const button of document.querySelectorAll('[data-workspace-nav]'))button.onclick=()=>workspaceNavigate(button.dataset.workspaceNav);

function renderCreationChest(prefix,items=[]){
  status(prefix+'-asset-count',`${items.length} saved asset${items.length===1?'':'s'}`);
  $(prefix+'-assets-mini').replaceChildren(...items.map(asset=>{
    const card=document.createElement('article');card.className='mini-asset';
    if(asset.image){const image=new Image();image.src=asset.image;image.alt='';card.append(image)}
    const name=document.createElement('strong');name.textContent=asset.name||'Saved asset';
    const type=document.createElement('small');type.textContent=(asset.type||'asset').replaceAll('_',' ');
    const use=document.createElement('button');use.textContent='Place in Theatre';use.onclick=()=>workspaceNavigate('Voxel Theatre');
    card.append(name,type,use);return card;
  }));
}
function refreshGallerySelection() {
  for(const card of document.querySelectorAll('.art-card')) {
    card.classList.toggle('selected',gallerySelected.has(card.dataset.id));
    card.classList.toggle('active',galleryActive===card.dataset.id);
    const button=card.querySelector('.art-select');
    button.textContent=gallerySelected.has(card.dataset.id)?'Selected':'Select';
  }
  const card=document.querySelector(`.art-card[data-id="${CSS.escape(galleryActive||'')}"]`);
  status('gallery-active',gallerySelected.size?(card?.dataset.title||`${gallerySelected.size} selected`):'Select at least one image.');
  $('gallery-color').disabled=$('gallery-object').disabled=!gallerySelected.size;
  $('gallery-process').disabled=!gallerySelected.size;
  status('gallery-process',gallerySelected.size?`Process Selected Images (${gallerySelected.size})`:'Process Selected Images');
}
function setGalleryMotion(paused) {
  // The archive wall never moves by itself. This control only stops a pending
  // smooth scroll started by an explicit navigation action.
  galleryPaused=true;
  $('gallery-motion').textContent='Stop';
  $('gallery-motion').setAttribute('aria-pressed','true');
  clearInterval(galleryTimer);
  galleryTimer=null;
}
function bindGallery() {
  const rail=$('gallery-rail');
  rail.dataset.bound='true';
  $('gallery-prev').onclick=()=>rail.scrollBy({left:-rail.clientWidth*.75,behavior:'smooth'});
  $('gallery-next').onclick=()=>rail.scrollBy({left:rail.clientWidth*.75,behavior:'smooth'});
  $('gallery-motion').onclick=()=>{rail.scrollTo({left:rail.scrollLeft,behavior:'auto'});setGalleryMotion(true)};
  $('gallery-color').onclick=()=>galleryNavigate('Color Composition');
  $('gallery-object').onclick=()=>galleryNavigate('Object Creation');
  $('gallery-process').onclick=()=>galleryCommit({process_selected:true});
  rail.addEventListener('wheel',event=>{if(Math.abs(event.deltaY)>Math.abs(event.deltaX)){event.preventDefault();rail.scrollLeft+=event.deltaY;}},{passive:false});
  rail.onpointerdown=event=>{galleryDrag={pointerId:event.pointerId,x:event.clientX,left:rail.scrollLeft,moved:false,card:event.target.closest('.art-card')?.dataset.id};rail.classList.add('dragging');try{rail.setPointerCapture(event.pointerId)}catch{}setGalleryMotion(true)};
  rail.onpointermove=event=>{if(!galleryDrag)return;const dx=event.clientX-galleryDrag.x;if(Math.abs(dx)>5)galleryDrag.moved=true;rail.scrollLeft=galleryDrag.left-dx};
  const finish=event=>{if(galleryDrag&&event?.pointerId!=null&&galleryDrag.pointerId!==event.pointerId)return;try{if(galleryDrag&&rail.hasPointerCapture(galleryDrag.pointerId))rail.releasePointerCapture(galleryDrag.pointerId)}catch{}rail.classList.remove('dragging');rail.scrollTo({left:rail.scrollLeft,behavior:'auto'});setTimeout(()=>galleryDrag=null,0)};
  rail.onpointerup=finish;rail.onpointercancel=finish;rail.onpointerleave=event=>{if(!galleryDrag||event.buttons===0)finish(event)};
  window.addEventListener('blur',()=>finish());document.addEventListener('visibilitychange',()=>{if(document.hidden)finish()});
  rail.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'){event.preventDefault();rail.scrollBy({left:-300,behavior:'smooth'})}if(event.key==='ArrowRight'){event.preventDefault();rail.scrollBy({left:300,behavior:'smooth'})}});
  rail.addEventListener('click',event=>{
    const card=event.target.closest('.art-card')||(galleryDrag?.card?rail.querySelector(`[data-id="${CSS.escape(galleryDrag.card)}"]`):null);if(!card||galleryDrag?.moved)return;
    galleryActive=card.dataset.id;
    if(event.target.closest('.art-select'))gallerySelected.has(galleryActive)?gallerySelected.delete(galleryActive):gallerySelected.add(galleryActive);
    refreshGallerySelection();galleryCommit();
  });
}
function showGallery(args,first) {
  if(!$('gallery-rail').dataset.bound)bindGallery();
  const incomingSelected=[...new Set(args.selected||[])];
  const incomingSignature=JSON.stringify(incomingSelected);
  // A delayed render containing the previous server value must not erase a
  // newer local click while its component commit is in flight.
  if(first||!galleryPendingSelection||incomingSignature===galleryPendingSelection){
    gallerySelected=new Set(incomingSelected);
    if(incomingSignature===galleryPendingSelection)galleryPendingSelection=null;
  }
  galleryActive=args.active||galleryActive;
  const signature=JSON.stringify((args.items||[]).map(item=>item.id));
  if($('gallery-rail').dataset.signature!==signature) {
    $('gallery-rail').dataset.signature=signature;
    $('gallery-rail').replaceChildren(...(args.items||[]).map(item=>{
      const card=document.createElement('article');card.className='art-card';card.dataset.id=item.id;card.dataset.title=item.title;
      const frame=document.createElement('div');frame.className='art-frame';
      const image=new Image();image.src=item.image;image.alt=item.title;frame.append(image);
      const label=document.createElement('div');label.className='art-label';
      const title=document.createElement('strong');title.textContent=item.title;const source=document.createElement('span');source.textContent=item.source;
      const select=document.createElement('button');select.className='art-select';select.type='button';
      // Selection is a button action, not a horizontal-wall drag. Keeping its
      // pointer sequence out of the rail prevents small auto-scroll movements
      // from cancelling a legitimate click.
      select.onpointerdown=event=>event.stopPropagation();
      select.onclick=event=>{
        event.stopPropagation();
        galleryActive=item.id;
        gallerySelected.has(item.id)?gallerySelected.delete(item.id):gallerySelected.add(item.id);
        refreshGallerySelection();
        galleryCommit();
      };
      label.append(title,source,select);card.append(frame,label);
      return card;
    }));
  }
  status('gallery-count',`${(args.items||[]).length} works on view`);refreshGallerySelection();setGalleryMotion(true);
}

function cubeIcon(hex) {
  const canvas=createCanvas(24,23), ctx=canvas.getContext('2d');
  canvas.className='cube-icon';
  const rgb=hexRGB(hex);
  const face=(points,shade)=>{
    ctx.fillStyle='rgb('+rgb.map(v=>Math.round(v*255*shade)).join(',')+')';
    ctx.beginPath();
    points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle='#0003'; ctx.stroke();
  };
  face([[2,6],[12,1],[22,6],[12,11]],1);
  face([[2,6],[12,11],[12,22],[2,16]],.8);
  face([[12,11],[22,6],[22,16],[12,22]],.62);
  return canvas;
}

function renderColorCubes() {
  const cubes=currentColorScene?.cubes||[];
  if(colorView.items[0]?.batch) colorView.gl.deleteBuffer(colorView.items[0].batch.buffer);
  colorView.items=cubes.length?[{...cubeBatchItem(colorView,cubes),position:[0,0,0],scale:[1,1,1]}]:[];
  colorView.redraw();
  $('cube-undo').disabled=!colorUndo.length;$('cube-redo').disabled=!colorRedo.length;
}
function setColorScene(scene,record=false) {
  if(record&&currentColorScene){colorUndo.push(structuredClone(currentColorScene));if(colorUndo.length>30)colorUndo.shift();colorRedo=[];}
  currentColorScene=structuredClone(scene);renderColorCubes();
}
function bindColorEditor() {
  $('cube-apply').onclick=()=>{
    if(!currentColorScene)return;
    const group=$('cube-group').value,values=['cube-x','cube-y','cube-z'].map(id=>Number($(id).value)||0),scale=clamp(Number($('cube-scale').value)||1,.25,4);
    const next=structuredClone(currentColorScene);let changed=false;
    next.cubes=next.cubes.map(cube=>{if(group!=='all'&&cube[4]!==group)return cube;changed=true;return [cube[0]+values[0],cube[1]+values[1],cube[2]+values[2],cube[3]*scale,cube[4]]});
    if(changed){setColorScene(next,true);for(const id of ['cube-x','cube-y','cube-z'])$(id).value=0;$('cube-scale').value=1;commit(null,{scene:currentColorScene})}
  };
  $('cube-undo').onclick=()=>{if(!colorUndo.length)return;colorRedo.push(structuredClone(currentColorScene));currentColorScene=colorUndo.pop();renderColorCubes();commit(null,{scene:currentColorScene})};
  $('cube-redo').onclick=()=>{if(!colorRedo.length)return;colorUndo.push(structuredClone(currentColorScene));currentColorScene=colorRedo.pop();renderColorCubes();commit(null,{scene:currentColorScene})};
  $('save-sculpture').onclick=()=>commit('sculpture',{scene:currentColorScene});
  $('save-poster').onclick=()=>{colorView.draw();commit('poster',{scene:currentColorScene,poster:colorView.canvas.toDataURL('image/png')})};
}

function renderColorSourceStrip(args){
  const strip=$('color-source-strip'),activeId=args.active_source||args.source_id;
  const items=args.selected_images||[];
  strip.replaceChildren(...items.map(item=>{
    const button=document.createElement('button');
    button.type='button';button.className='color-source-thumb';
    button.dataset.id=item.id;button.setAttribute('aria-pressed',item.id===activeId?'true':'false');
    button.title=item.name||item.id;
    const image=new Image();image.src=item.image;image.alt='';
    const label=document.createElement('span');label.textContent=item.name||item.id;
    button.append(image,label);
    button.onclick=()=>{if(item.id===activeId)return;for(const node of strip.children)node.setAttribute('aria-pressed',node===button?'true':'false');status('color-source-status',`Loading ${item.name||'selected image'}…`);commit(null,{select_source:item.id})};
    return button;
  }));
  status('color-source-status',items.length?`${items.length} selected image${items.length===1?'':'s'} · choose the active source.`:'Select at least one image in Search Gallery.');
}

function showColor(args, first) {
  renderCreationChest('color',args.assets||[]);
  if(first){colorView=new Viewport($('color-view'),{commit:()=>commit()});bindColorEditor();}
  renderColorSourceStrip(args);
  const image=$('color-source');
  image.hidden=!args.image;
  if(args.image && image.getAttribute('src')!==args.image) image.src=args.image;
  const signature=JSON.stringify(args.scene);
  if(lastScene!==signature) {
    lastScene=signature;
    const {palette,cubes}=args.scene;
    $('palette').replaceChildren(...palette.map(color=>{
      const row=document.createElement('tr');
      const swatch=document.createElement('span');
      swatch.className='swatch';
      swatch.style.background=color.hex;
      row.insertCell().append(swatch);
      row.insertCell().textContent=[color.id,color.hex,color.rgb.join(', ')].join(' / ');
      row.insertCell().textContent=(100*color.fraction).toFixed(2)+'%';
      row.insertCell().append(cubeIcon(color.hex),color.size.toFixed(3)+' m');
      row.insertCell().textContent=color.count;
      return row;
    }));
    const edges=palette.map(color=>color.size);
    status('color-summary',cubes.length ? `${cubes.length} cubes · ${Math.min(...edges).toFixed(3)}–${Math.max(...edges).toFixed(3)} m edges · ${(Math.max(...edges)/Math.min(...edges)).toFixed(1)}× actual contrast` : 'The source has no visible pixels.');
    setColorScene(args.scene);
    $('cube-group').replaceChildren(new Option('All colors','all'),...palette.map(color=>new Option(`${color.id} · ${color.hex}`,color.hex)));
    $('save-sculpture').disabled=$('save-poster').disabled=!cubes.length;
    $('reset-color').onclick=()=>{colorView.reset(Math.max(...args.scene.span));commit();};
  }
  if(first || sourceId!==args.source_id) {
    if(args.camera) colorView.camera=args.camera;
    else colorView.reset(Math.max(...args.scene.span));
  }
  colorView.redraw();
}

function active() {
  return state.objects.find(object=>object.id===state.active);
}
function paintHistory() {
  if(!history.has(sourceId)) history.set(sourceId,{undo:[],redo:[]});
  return history.get(sourceId);
}
function makeCutout(photo, maskImage, reusable) {
  const w=photo.naturalWidth,h=photo.naturalHeight;
  const canvas=reusable||createCanvas(w,h);
  const ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,w,h);
  ctx.drawImage(photo,0,0);
  ctx.globalCompositeOperation='destination-in';
  ctx.drawImage(maskImage,0,0,w,h);
  ctx.globalCompositeOperation='source-over';
  return canvas;
}
function cropCutout(canvas,bounds) {
  const [x,y,w,h]=bounds, cropped=createCanvas(w,h);
  cropped.getContext('2d').drawImage(canvas,x,y,w,h,0,0,w,h);
  return cropped;
}
function showCutout(cutout,bounds) {
  const canvas=$('extracted');
  $('cutout-empty').hidden=Boolean(bounds);
  canvas.width=bounds?bounds[2]:1;
  canvas.height=bounds?bounds[3]:1;
  if(bounds) canvas.getContext('2d').drawImage(cutout,...bounds,0,0,canvas.width,canvas.height);
}
function updatePaint() {
  if(!mask) return;
  const overlay=$('paint-surface').getContext('2d');
  overlay.clearRect(0,0,mask.width,mask.height);
  overlay.globalAlpha=.55;
  overlay.drawImage(mask,0,0);
  overlay.globalAlpha=1;
  makeCutout(sourceImage,mask,draft);
  const bounds=maskBounds(draft);
  showCutout(draft,bounds);
  $('add').disabled=!bounds||state.objects.length>=maxObjects;
  $('update-mask').disabled=!bounds || !painted(active()) || active()?.source!==sourceId;
  $('undo').disabled=!paintHistory().undo.length;
  $('redo').disabled=!paintHistory().redo.length;
  $('clear').disabled=!bounds;
}
function persistMask() {
  if(maskBounds(mask)) state.masks[sourceId]=mask.toDataURL();
  else delete state.masks[sourceId];
  commit();
}
async function changeSource() {
  const token=++sourceToken, url=images[sourceId];
  sourceImage=mask=draft=null;
  stroke=null;
  for(const id of ['paint-image','paint-surface']) {
    $(id).width=$(id).height=1;
  }
  showCutout(null,null);
  $('paint-controls').querySelectorAll('button,input').forEach(input=>{input.disabled=!url;});
  $('add').disabled=$('update-mask').disabled=true;
  if(!url) return;
  const photo=await loadImage(url);
  if(token!==sourceToken) return;
  const saved=state.masks[sourceId] ? await loadImage(state.masks[sourceId]) : null;
  if(token!==sourceToken) return;
  sourceImage=photo;
  showingDraft=true;
  const w=photo.naturalWidth,h=photo.naturalHeight;
  mask=createCanvas(w,h);
  draft=createCanvas(w,h);
  mask.getContext('2d',{willReadFrequently:true});
  draft.getContext('2d',{willReadFrequently:true});
  if(saved) mask.getContext('2d').drawImage(saved,0,0,w,h);
  for(const id of ['paint-image','paint-surface']) {
    $(id).width=w;
    $(id).height=h;
  }
  $('paint-image').getContext('2d').drawImage(photo,0,0);
  updatePaint();
}
function paintPoint(event) {
  const rect=$('paint-surface').getBoundingClientRect();
  const scale=Math.min(rect.width/mask.width,rect.height/mask.height);
  return [(event.clientX-rect.left-(rect.width-mask.width*scale)/2)/scale,
    (event.clientY-rect.top-(rect.height-mask.height*scale)/2)/scale];
}
function paintSegment(old,next) {
  const ctx=mask.getContext('2d');
  ctx.globalCompositeOperation=brush==='erase'?'destination-out':'source-over';
  ctx.strokeStyle=ctx.fillStyle='#d73d56';
  ctx.lineCap='round';
  ctx.lineWidth=Number($('brush-size').value);
  ctx.beginPath();
  if(old) {
    ctx.moveTo(...old);
    ctx.lineTo(...next);
    ctx.stroke();
  } else {
    ctx.arc(...next,ctx.lineWidth/2,0,2*Math.PI);
    ctx.fill();
  }
  ctx.globalCompositeOperation='source-over';
}
function bindPaint() {
  const surface=$('paint-surface');
  for(const mode of ['brush','erase']) $(mode).onclick=()=>{
    brush=mode;
    $('brush').setAttribute('aria-pressed',brush==='brush');
    $('erase').setAttribute('aria-pressed',brush==='erase');
  };
  $('brush-size').oninput=event=>status('brush-value',event.target.value+' px');
  surface.onpointerdown=event=>{
    if(!mask || event.button!==0) return;
    const point=paintPoint(event);
    if(point[0]<0 || point[1]<0 || point[0]>=mask.width || point[1]>=mask.height) return;
    surface.setPointerCapture(event.pointerId);
    recordUndo();
    showingDraft=true;
    stroke=point;
    paintSegment(null,point);
    updatePaint();
  };
  let pending=0;
  surface.onpointermove=event=>{
    if(!stroke || !mask) return;
    const next=paintPoint(event);
    paintSegment(stroke,next);
    stroke=next;
    if(!pending) pending=requestAnimationFrame(()=>{
      pending=0;
      if(showingDraft) updatePaint();
    });
  };
  surface.onpointerup=surface.onpointercancel=()=>{
    if(!stroke || !mask) return;
    stroke=null;
    updatePaint();
    persistMask();
  };
  $('clear').onclick=()=>{
    recordUndo();
    mask.getContext('2d').clearRect(0,0,mask.width,mask.height);
    showingDraft=true;
    updatePaint();
    persistMask();
  };
  for(const direction of ['undo','redo']) $(direction).onclick=async()=>{
    if(!mask) return;
    const target=mask, lists=paintHistory(), undo=direction==='undo', from=lists[direction];
    if(!from.length) return;
    const saved=await loadImage(from.pop());
    if(target!==mask) return;
    lists[undo?'redo':'undo'].push(mask.toDataURL());
    target.getContext('2d').clearRect(0,0,target.width,target.height);
    target.getContext('2d').drawImage(saved,0,0);
    showingDraft=true;
    updatePaint();
    persistMask();
  };
}
function recordUndo() {
  const lists=paintHistory();
  lists.undo.push(mask.toDataURL());
  if(lists.undo.length>18) lists.undo.shift();
  lists.redo.length=0;
  // Keep undo for the most recently painted images without retaining every canvas.
  if(history.size>8) history.delete(history.keys().next().value);
}

const elementKind=obj=>obj?.kind||'relief';
const painted=obj=>['relief','cutout'].includes(elementKind(obj)) && Boolean(obj?.mask);
const isProjection=obj=>elementKind(obj)==='projection';
function assetKey(obj) {
  switch(elementKind(obj)) {
    case 'cubes': return 'cubes:'+obj.id;
    case 'cached': return 'cached:'+obj.mesh_ref;
    case 'projection': return 'screen:'+obj.source+':'+projectionCurve(obj);
    default: return obj.source+'|'+obj.mask;
  }
}
function projectionCurve(obj) {
  return obj.backdrop?state.stage.curvature:(obj.curvature||0);
}

async function loadAsset(obj) {
  const key=assetKey(obj), url=images[obj.source];
  if(!assets.has(key)) assets.set(key, buildAsset(obj,url).catch(error=>{
    assets.delete(key);
    reportError(error);
    return null;
  }));
  return assets.get(key);
}

async function buildAsset(obj,url) {
  switch(elementKind(obj)) {
    case 'cubes': return cubeBatchItem(materialView,obj.cubes);
    case 'cached': {
      if(!meshData[obj.mesh_ref]) return null;
      const asset=cachedGeometry(meshData[obj.mesh_ref]);
      return {...asset,mesh:materialView.mesh(asset.data)};
    }
    case 'projection': {
      if(!url) return null;
      const photo=await loadImage(url);
      return {mesh:materialView.mesh(projectionGeometry(projectionCurve(obj))),
        original:materialView.texture(photo),aspect:photo.naturalWidth/photo.naturalHeight};
    }
    default: {
      if(!url || !obj.mask) return null;
      const [photo,saved]=await Promise.all([loadImage(url),loadImage(obj.mask)]);
      const cutout=makeCutout(photo,saved), bounds=maskBounds(cutout);
      if(!bounds) return null;
      const cropped=cropCutout(cutout,bounds);
      const {data,vertices,width,height}=cutoutGeometry(cropped,Math.max(photo.naturalWidth,photo.naturalHeight));
      const plane=[];
      quad(plane,[[-width/2,0,height/2],[width/2,0,height/2],[width/2,0,-height/2],[-width/2,0,-height/2]],
        [0,-1,0],[[0,0],[1,0],[1,1],[0,1]]);
      return {mesh:materialView.mesh(data),plane:materialView.mesh(plane),
        original:materialView.texture(cropped),cropped,vertices,width,height};
    }
  }
}

function stageItem(obj,asset) {
  const type=elementKind(obj), common={id:obj.id,mesh:asset.mesh,position:obj.position,
    axes:axesFor(obj.rotation),scale:[obj.scale,obj.scale,obj.scale],
    selected:stageMode==='edit'&&obj.id===state.active};
  if(type==='cubes') return {...common,batch:asset.batch,mode:0};
  if(type==='projection') return {...common,mode:6,texture:asset.original,
    fitScale:projectionFit(obj.width,obj.height,projectionCurve(obj),asset.aspect,obj.fit),
    scale:[obj.width*obj.scale,obj.width*obj.scale,obj.height*obj.scale]};
  const original=obj.appearance==='original' && type!=='cached';
  const preset=byName.get(obj.material.name)||presets[0];
  return {...common,mesh:type==='cutout'?asset.plane:asset.mesh,
    scale:type==='relief'?[obj.scale,obj.scale*obj.thickness,obj.scale]:common.scale,
    mode:original?1:2,texture:original?asset.original:materialView.tile(preset),
    color:hexRGB(obj.material.color),opacity:original&&type==='cutout'?.999:
      !original && preset.pattern==='glass' ? (preset.name==='Glass'?.39:.67) : 1,
    material:{...obj.material,frequency:obj.material.textureScale*2.5}};
}
let refreshToken=0;
async function refreshScene() {
  if(!materialView) return;
  const token=++refreshToken;
  const keys=new Set(state.objects.map(assetKey));
  for(const [key,promise] of assets) if(!keys.has(key)) {
    assets.delete(key);
    promise.then(asset=>{if(asset) materialView.release(asset);}).catch(reportError);
  }
  const objects=state.objects.slice(), loaded=await Promise.all(objects.map(loadAsset));
  if(token!==refreshToken) return;
  materialView.stageSet=stageArchitecture(materialView,state.stage);
  materialView.items=objects.flatMap((obj,i)=>!obj.hidden && loaded[i]?[stageItem(obj,loaded[i])]:[]);
  for(const obj of objects) {
    if(obj.hidden || isProjection(obj) || Math.abs(obj.position[0])>state.stage.width/2 ||
        Math.abs(obj.position[1])>state.stage.depth/2) continue;
    materialView.items.push({mesh:materialView.shadow,position:[obj.position[0],obj.position[1],.006],
      scale:[1.55*obj.scale,1.32*obj.scale,1],mode:8,opacity:.26/(1+obj.position[2]**2*.12)});
  }
  materialView.redraw();
  status('scene-status',`${state.objects.length} of ${maxObjects} objects`);
  if(imagePromises.size>90) {
    const keys=new Set([...Object.values(images),...Object.values(state.masks),...state.objects.map(o=>o.mask)]);
    for(const url of imagePromises.keys()) if(!keys.has(url)) imagePromises.delete(url);
  }
}

async function selectObject(id, commitSelection=true) {
  state.active=id;
  const obj=active();
  showingDraft=false;
  refreshControls();
  if(obj) {
    const asset=await loadAsset(obj);
    if(active()===obj && !showingDraft && asset?.cropped) {
      showCutout(asset.cropped,[0,0,asset.cropped.width,asset.cropped.height]);
    }
  } else if(mask) {
    showingDraft=true;
    updatePaint();
  }
  if(mask) $('update-mask').disabled=!maskBounds(draft)||!painted(obj)||obj?.source!==sourceId;
  refreshScene().catch(reportError);
  if(commitSelection) commit();
}

function materialFrom(preset) {
  return {name:preset.name,color:preset.color,roughness:preset.roughness,metal:preset.metal,textureScale:1};
}
function applyPreset(name) {
  const obj=active(), preset=byName.get(name);
  if(!obj?.material || !preset) return;
  obj.material=materialFrom(preset);
  obj.appearance='preview';
  refreshControls();
  refreshScene().catch(reportError);
  commit();
}

const previews=new Map();
let materialCards=[];
function renderLibrary() {
  const query=$('material-search').value.trim().toLowerCase(), groups=new Map();
  materialCards=[];
  for(const preset of presets) {
    if(![preset.name,preset.category].some(text=>text.toLowerCase().includes(query))) continue;
    if(!groups.has(preset.category)) {
      const block=document.createElement('section'), title=document.createElement('h3'), cards=document.createElement('div');
      block.className='material-group'; cards.className='presets'; title.textContent=preset.category;
      block.append(title,cards);
      groups.set(preset.category,{block,cards});
    }
    if(!previews.has(preset.name)) previews.set(preset.name,colorTile(preset,true).toDataURL());
    const button=document.createElement('button'), preview=new Image();
    button.className='preset';
    button.setAttribute('aria-label','Apply '+preset.name);
    preview.src=previews.get(preset.name); preview.alt='';
    button.append(preview,preset.name);
    button.onclick=()=>applyPreset(preset.name);
    groups.get(preset.category).cards.append(button);
    materialCards.push([button,preset.name]);
  }
  $('library').replaceChildren(...[...groups.values()].map(group=>group.block));
  if(!groups.size) status('library','No materials match this search.');
  highlightMaterials();
}
function highlightMaterials() {
  const obj=active();
  for(const [button,name] of materialCards) {
    button.disabled=!obj?.material;
    button.setAttribute('aria-pressed',Boolean(obj && obj.material?.name===name && obj.appearance==='preview'));
  }
}

const materialFields={'material-color':'color',roughness:'roughness',metallic:'metal','texture-scale':'textureScale'};
function refreshSuggestions() {
  const obj=active(), estimate=obj?.suggestion;
  status('estimate',estimate ? 'Possible object type · '+estimate.object_type : (obj?.suggestError||''));
  $('suggested').replaceChildren(...(estimate?.materials||[]).map(name=>{
    const button=document.createElement('button');
    button.textContent=name;
    button.onclick=()=>applyPreset(name);
    return button;
  }));
}
function refreshControls() {
  const obj=active();
  $('objects').replaceChildren(new Option(state.objects.length?'Select an object':'No objects yet',''),
    ...state.objects.map(item=>new Option(item.name+(item.hidden?' (Hidden)':''),item.id)));
  $('objects').value=obj?.id??'';
  $('object-name').value=obj?.name??'';
  status('object-id',obj ? 'ID · '+obj.id.slice(0,7) : '');
  $('object-id').title=obj?.id??'';
  $('appearance').value=obj?.appearance??'original';
  $('snap').checked=state.snap;
  $('thickness').value=obj?.thickness??.12;
  for(const [id,key] of Object.entries(materialFields)) {
    $(id).value=obj?.material?.[key]??materialFrom(presets[0])[key];
  }
  $('metal-option').hidden=!(obj && byName.get(obj.material?.name)?.metal);
  for(const id of ['object-name','appearance','thickness','remove','duplicate','suggest',...Object.keys(materialFields)]) {
    $(id).disabled=!obj || (id==='duplicate'&&state.objects.length>=maxObjects);
  }
  $('add').disabled=!draft||!maskBounds(draft)||state.objects.length>=maxObjects;
  $('update-mask').disabled=!draft||!maskBounds(draft)||!painted(obj)||obj?.source!==sourceId;
  refreshStageControls(obj);
  refreshTransforms();
  highlightMaterials();
  refreshSuggestions();
}

const transformFields=[];
function buildTransforms() {
  const definitions=[
    ['Move (m)','position',['X','Y','Z'],-25,25,.05],
    ['Rotate (°)','rotation',['X','Y','Z'],-360,360,1],
    ['Scale','scale',['Uniform'],.08,8,.05],
  ];
  for(const [title,field,labels,min,max,step] of definitions) {
    const group=document.createElement('fieldset'), legend=document.createElement('legend');
    legend.textContent=title; group.append(legend);
    labels.forEach((axis,index)=>{
      const label=document.createElement('label'), input=document.createElement('input');
      input.type='number'; input.step=step; input.min=min; input.max=max;
      input.setAttribute('aria-label',title+' '+axis);
      label.append(axis,input); group.append(label);
      transformFields.push({input,field,index});
      input.onchange=async()=>{
        const obj=active();
        if(!obj || !Number.isFinite(input.valueAsNumber)) return refreshTransforms();
        const value=clamp(input.valueAsNumber,min,max);
        if(field==='scale') obj.scale=value;
        else obj[field][index]=value;
        if(state.snap && painted(obj) && (field!=='position'||index===2)) await snapToGround(obj);
        refreshTransforms();
        refreshScene().catch(reportError);
        commit();
      };
    });
    $('transforms').append(group);
  }
}
function refreshTransforms() {
  const obj=active();
  for(const {input,field,index} of transformFields) {
    input.disabled=!obj;
    const value=field==='scale'?obj?.scale:obj?.[field][index];
    input.value=value==null?'':Number(value.toFixed(3));
  }
}
function lowestPoint(obj,asset) {
  if(!asset?.vertices?.length) return 0;
  const rot=axesFor(obj.rotation);
  let lowest=Infinity;
  for(const [x,,z] of asset.vertices) {
    const yz=Math.abs(rot[5]*(obj.thickness||0)*.5);
    lowest=Math.min(lowest,rot[2]*x+rot[8]*z-yz);
  }
  return lowest*obj.scale;
}
async function snapToGround(obj,exact=false) {
  const asset=await loadAsset(obj), ground=-lowestPoint(obj,asset);
  obj.position[2]=exact?ground:Math.max(ground,obj.position[2]);
}

const axisColors=['#9d2e38','#2b7251','#315d91'];
let handleLines=[];
function drawHandles() {
  const canvas=$('handles'), ctx=canvas.getContext('2d'), view=materialView.canvas;
  if(canvas.width!==view.width || canvas.height!==view.height) {
    canvas.width=view.width; canvas.height=view.height;
  }
  ctx.setTransform(canvas.width/(view.clientWidth||1),0,0,canvas.height/(view.clientHeight||1),0,0);
  ctx.clearRect(0,0,view.clientWidth,view.clientHeight);
  const obj=active();
  handleLines=[];
  if(!obj || obj.hidden || stageMode!=='edit') return;
  const pivot=materialView.project(obj.position);
  if(pivot[2]<.04) return;
  for(let axis=0;axis<3;axis++) {
    const start=structuredClone(obj.position);
    const length=Math.max(.38,pivot[2]*.13);
    start[axis]+=length;
    const end=materialView.project(start);
    if(end[2]<.04 || Math.hypot(end[0]-pivot[0],end[1]-pivot[1])<10) continue;
    ctx.beginPath(); ctx.moveTo(pivot[0],pivot[1]); ctx.lineTo(end[0],end[1]);
    ctx.strokeStyle=axisColors[axis]; ctx.lineWidth=2.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(end[0],end[1],5,0,Math.PI*2);
    ctx.fillStyle=axisColors[axis]; ctx.fill();
    ctx.font='bold 13px system-ui'; ctx.fillText('XYZ'[axis],end[0]+7,end[1]+4);
    handleLines.push({axis,pivot,end,length});
  }
}
function grabHandle(event) {
  const rect=materialView.canvas.getBoundingClientRect();
  const x=event.clientX-rect.left,y=event.clientY-rect.top;
  const match=handleLines.find(line=>Math.hypot(x-line.end[0],y-line.end[1])<=11);
  const obj=active();
  return match && obj ? {...match,old:obj.position.slice(),obj} : null;
}
function moveHandle(handle,dx,dy) {
  const {axis,old,obj,pivot,end,length}=handle, x=end[0]-pivot[0],y=end[1]-pivot[1];
  obj.position[axis]=clamp(old[axis]+length*(dx*x+dy*y)/(x*x+y*y),-25,25);
  if(state.snap && painted(obj) && axis===2) obj.position[2]=Math.max(handle.ground??0,obj.position[2]);
  refreshTransforms();
  refreshScene().catch(reportError);
}

function bindMaterial() {
  $('material-search').oninput=renderLibrary;
  $('objects').onchange=event=>selectObject(event.target.value||null).catch(reportError);
  $('object-name').onchange=event=>{
    const obj=active();
    const name=event.target.value.trim();
    if(!obj || !name) return refreshControls();
    obj.name=name;
    refreshControls();
    commit();
  };
  $('appearance').onchange=event=>{
    const obj=active();
    obj.appearance=event.target.value;
    highlightMaterials();
    refreshScene().catch(reportError);
    commit();
  };
  for(const [id,key] of Object.entries(materialFields)) {
    $(id).oninput=event=>{
      const obj=active();
      const value=event.target.value;
      obj.material[key]=key==='color'?value:Number(value);
      obj.appearance='preview';
      $('appearance').value='preview';
      highlightMaterials();
      refreshScene().catch(reportError);
    };
    $(id).onchange=()=>commit();
  }
  $('thickness').onchange=async event=>{
    const obj=active(), value=event.target.valueAsNumber;
    if(!Number.isFinite(value)) return refreshControls();
    obj.thickness=clamp(value,.02,1);
    if(state.snap) await snapToGround(obj);
    refreshControls();
    refreshScene().catch(reportError);
    commit();
  };
  $('snap').onchange=async event=>{
    state.snap=event.target.checked;
    if(painted(active()) && state.snap) await snapToGround(active(),true);
    refreshTransforms();
    refreshScene().catch(reportError);
    commit();
  };
  $('reset-material').onclick=()=>setStageView(stageMode,true);
  $('add').onclick=async()=>{
    if(!draft || !maskBounds(draft) || state.objects.length>=maxObjects) return;
    const id=crypto.randomUUID(), number=state.objects.length+1;
    const obj={id,source:sourceId,name:'Cutout '+id.slice(0,5),mask:mask.toDataURL(),
      position:[(number-1)*.20,(number-1)*.20,0],rotation:[0,0,0],scale:1,thickness:.12,
      appearance:'original',material:materialFrom(presets[0])};
    state.objects.push(obj);
    await snapToGround(obj,true);
    await selectObject(obj.id);
    status('extract-status','Object added to the composition.');
  };
  $('update-mask').onclick=async()=>{
    const obj=active();
    if(!painted(obj) || obj.source!==sourceId || !maskBounds(draft)) return;
    obj.mask=mask.toDataURL();
    delete obj.suggestion;
    delete obj.suggestError;
    if(state.snap) await snapToGround(obj);
    await selectObject(obj.id);
    status('extract-status','Object mask updated.');
  };
  $('duplicate').onclick=async()=>{
    if(!active() || state.objects.length>=maxObjects) return;
    const obj=structuredClone(active());
    obj.id=crypto.randomUUID();
    obj.name=(obj.name.slice(0,53)+' copy');
    if(obj.backdrop) {
      obj.curvature=state.stage.curvature;
      obj.backdrop=false;
    }
    obj.position[0]=clamp(obj.position[0]+.32,-25,25);
    obj.position[1]=clamp(obj.position[1]+.2,-25,25);
    state.objects.push(obj);
    await selectObject(obj.id);
  };
  $('remove').onclick=()=>{
    state.objects=state.objects.filter(obj=>obj.id!==state.active);
    selectObject(state.objects.at(-1)?.id??null).catch(reportError);
  };
  $('suggest').onclick=()=>{
    const obj=active();
    if(!painted(obj)) return;
    status('estimate','Estimating from the visible cutout…');
    commit(obj.id);
  };
}

const stageFields={'stage-width':'width','stage-depth':'depth','backdrop-curvature':'curvature',
  'light-intensity':'light','red-intensity':'red',exposure:'exposure',lighting:'lighting','scenic-panels':'panels'};
const projectionFields={'projection-width':'width','projection-height':'height',
  'projection-fit':'fit','projection-curve':'curvature'};
const labels={projection:'Projection Surface',relief:'Extruded Relief',cutout:'Transparent Image Cutout',
  cached:'Cached 3D Reconstruction',cubes:'Color Cube Composition'};

function refreshStageControls(obj) {
  const type=elementKind(obj);
  status('geometry-label',obj?labels[type]:'');
  $('geometry-type').hidden=!painted(obj);
  $('cutout-type').value=type==='cutout'?'cutout':'relief';
  $('thickness-label').hidden=type!=='relief'||!painted(obj);
  $('projection-settings').hidden=!isProjection(obj);
  for(const [id,key] of Object.entries(projectionFields)) {
    $(id).value=key==='curvature'&&obj?.backdrop?state.stage.curvature:obj?.[key]??'';
  }
  $('suggest').disabled=!painted(obj);
  for(const id of ['appearance',...Object.keys(materialFields)]) $(id).disabled=!obj?.material;
  for(const id of ['add-flat','add-curved']) $(id).disabled=!images[sourceId]||state.objects.length>=maxObjects;
  $('add-mesh').disabled=state.objects.length>=maxObjects;
  $('hide-object').disabled=!obj;
  status('hide-object',obj?.hidden?'Show':'Hide');
  for(const [id,key] of Object.entries(stageFields)) {
    const input=$(id);
    if(input.type==='checkbox') input.checked=state.stage[key];
    else input.value=state.stage[key];
  }
}

function stageCamera(mode) {
  const {width:w,depth:d}=state.stage, c=materialView?.canvas;
  const aspect=c?.clientWidth/(c?.clientHeight||1)||1.5;
  const fit=Math.max(1,1.30/aspect);
  if(mode==='walk') return {yaw:0,pitch:0,distance:1,target:[0,-d*.38+1,1.68]};
  return {yaw:mode==='edit'?.34:0,pitch:mode==='edit'?.37:.14,
    distance:Math.max(w*1.06,d*1.35)*fit,target:[0,.4,2.55]};
}

function setStageView(mode,reset=false) {
  if(!materialView) return;
  if(stageMode==='edit' && mode!=='edit') editStageCamera=structuredClone(materialView.camera);
  const restore=mode==='edit'&&stageMode!=='edit'&&!reset&&editStageCamera;
  stageMode=mode;
  materialView.walk=mode==='walk';
  materialView.camera=restore||stageCamera(mode);
  $('material').classList.toggle('audience-mode',mode!=='edit');
  $('walk-controls').hidden=mode!=='walk';
  $('edit-view').setAttribute('aria-pressed',mode==='edit');
  $('audience-view').setAttribute('aria-pressed',mode==='audience');
  $('enter-stage').setAttribute('aria-pressed',mode==='walk');
  status('stage-help',mode==='walk'?'Use W, A, S, D or the on-screen buttons to walk. Drag to look. Press Escape or Exit Stage to return.':
    mode==='audience'?'Drag, pan, or zoom to inspect the performance view. Choose Edit View to change elements.':
    'Drag to orbit, right-drag to pan, and scroll to zoom. Drag an axis handle to move the selected element.');
  if(mode==='walk') $('material-view').focus({preventScroll:true});
  refreshScene().catch(reportError);
  if(stageMode==='edit') commit();
}

function walk(forward,side) {
  if(stageMode!=='walk') return;
  const camera=materialView.camera, {width,depth}=state.stage, {eye}=materialView.cameraAxes();
  const angle=camera.yaw, step=.34;
  const x=clamp(eye[0]+step*(-Math.sin(angle)*forward+Math.cos(angle)*side),-width*.54,width*.54);
  const y=clamp(eye[1]+step*(Math.cos(angle)*forward+Math.sin(angle)*side),-depth*.64,depth*.44);
  camera.target[0]+=x-eye[0];
  camera.target[1]+=y-eye[1];
  materialView.redraw();
}

async function addStageAsset(type,backdrop=false) {
  if(state.objects.length>=maxObjects || !images[sourceId]) return;
  const obj={id:crypto.randomUUID(),kind:type,source:sourceId,rotation:[0,0,0],scale:1};
  if(type==='projection') {
    if(backdrop) {
      const previous=state.objects.find(item=>item.backdrop);
      if(previous) {
        previous.source=sourceId;
        await selectObject(previous.id);
        return;
      }
    }
    Object.assign(obj,{name:backdrop?'Curved Backdrop':'Image Panel',backdrop,fit:'fit',
      width:backdrop?state.stage.width*.79:3.8,height:backdrop?5:2.6,curvature:0,
      position:backdrop?[0,state.stage.depth*.38,2.75]:[0,.5,1.65]});
  } else {
    const ref=$('cached-meshes').value;
    if(!meshData[ref]) return;
    Object.assign(obj,{name:'Cached Reconstruction',mesh_ref:ref,position:[0,-.5,1],
      appearance:'preview',material:materialFrom(byName.get('Plaster')||presets[0])});
  }
  state.objects.push(obj);
  await selectObject(obj.id);
}

function settingValue(input) {
  if(input.type==='checkbox') return input.checked;
  if(input.tagName==='SELECT') return input.value;
  if(!Number.isFinite(input.valueAsNumber)) return undefined;
  return clamp(input.valueAsNumber,Number(input.min),Number(input.max));
}

function bindStageWorkspace() {
  $('edit-view').onclick=()=>{if(stageMode!=='edit') setStageView('edit');};
  $('audience-view').onclick=()=>setStageView('audience');
  $('enter-stage').onclick=()=>setStageView('walk');
  $('exit-stage').onclick=()=>setStageView('edit');
  $('add-flat').onclick=()=>addStageAsset('projection').catch(reportError);
  $('add-curved').onclick=()=>addStageAsset('projection',true).catch(reportError);
  $('add-mesh').onclick=()=>addStageAsset('cached').catch(reportError);
  $('hide-object').onclick=()=>{
    const obj=active();
    if(!obj) return;
    obj.hidden=!obj.hidden;
    refreshControls();
    refreshScene().catch(reportError);
    commit();
  };
  $('cutout-type').onchange=event=>{
    if(!painted(active())) return;
    active().kind=event.target.value;
    refreshControls();
    refreshScene().catch(reportError);
    commit();
  };
  for(const [id,key] of Object.entries(stageFields)) {
    $(id).onchange=event=>{
      const value=settingValue(event.target);
      if(value!==undefined) state.stage[key]=value;
      refreshControls();
      refreshScene().catch(reportError);
      commit();
    };
  }
  for(const [id,key] of Object.entries(projectionFields)) {
    $(id).onchange=event=>{
      const obj=active(), value=settingValue(event.target);
      if(!isProjection(obj)||value===undefined) return;
      if(obj.backdrop&&key==='curvature') state.stage.curvature=value;
      else obj[key]=value;
      refreshControls();
      refreshScene().catch(reportError);
      commit();
    };
  }
  for(const button of document.querySelectorAll('[data-walk]')) {
    button.onclick=()=>walk(...button.dataset.walk.split(',').map(Number));
  }
  document.addEventListener('keydown',event=>{
    if(stageMode==='edit') return;
    if(event.key==='Escape') {
      event.preventDefault();
      setStageView('edit');
      return;
    }
    const moves={w:[1,0],s:[-1,0],a:[0,-1],d:[0,1],
      ArrowUp:[1,0],ArrowDown:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]};
    const move=moves[event.key]||moves[event.key.toLowerCase()];
    if(stageMode==='walk'&&move) {event.preventDefault();walk(...move);}
  });
  $('fullscreen-stage').onclick=async()=>{
    try {
      if(document.fullscreenElement) await document.exitFullscreen();
      else await $('stage-workspace').requestFullscreen();
    } catch {
      setStageView(stageMode==='walk'?'walk':'audience');
      status('stage-help','Preview expanded in the page. Use Exit Stage or Edit View to return.');
    }
  };
  document.addEventListener('fullscreenchange',()=>{
    status('fullscreen-stage',document.fullscreenElement?'Exit Full Screen':'Full Screen');
    if(!document.fullscreenElement && stageMode==='walk') setStageView('edit');
  });
}

async function showMaterial(args, first) {
  renderCreationChest('object',args.assets||[]);
  images=args.images;
  meshData=args.meshes||{};
  if(first) {
    state=args.state;
    state.stage={...stageDefaults,...state.stage};
    state.objects.forEach(obj=>transfers.add(obj.id));
    buildTransforms();
    bindPaint();
    bindMaterial();
    bindStageWorkspace();
    renderLibrary();
    try {
      materialView=new Viewport($('material-view'),{
        overlay:drawHandles,
        canSelect:()=>stageMode==='edit',
        select:id=>selectObject(id).catch(reportError),
        grab: event=>{
          if(stageMode!=='edit') return null;
          const handle=grabHandle(event);
          if(handle) loadAsset(handle.obj).then(asset=>{handle.ground=-lowestPoint(handle.obj,asset);});
          return handle;
        },
        move:moveHandle,
        commit:()=>commit(),
      });
      const shadow=[];
      quad(shadow,[[-.5,-.5,0],[.5,-.5,0],[.5,.5,0],[-.5,.5,0]],[0,0,1],[[0,0],[1,0],[1,1],[0,1]]);
      materialView.shadow=materialView.mesh(shadow);
      materialView.camera=state.camera||stageCamera('edit');
    } catch(error) {reportError(error);}
    refreshControls();
  }
  const compatible=(args.compatible||[]);
  $('cached-meshes').replaceChildren(...compatible.map((ref,i)=>new Option('Cached reconstruction '+(i+1),ref)));
  $('mesh-options').hidden=$('add-mesh').hidden=!compatible.length;
  const pending=(args.transfers||[]).filter(obj=>!transfers.has(obj.id));
  if(pending.length) {
    for(const obj of pending) {
      transfers.add(obj.id);
      state.objects.push(obj);
    }
    await selectObject(pending.at(-1).id,false);
  }
  if(first || sourceId!==args.source_id) {
    sourceId=args.source_id;
    refreshStageControls(active());
    await changeSource();
    if(first && active()) await selectObject(state.active,false);
    else await refreshScene();
  }
  const suggestion=args.suggestion;
  if(suggestion && suggestion.seq>lastSuggestion) {
    lastSuggestion=suggestion.seq;
    const obj=state.objects.find(item=>item.id===suggestion.id);
    if(obj && suggestion.mask===obj.mask) {
      obj.suggestion=suggestion.result;
      obj.suggestError=suggestion.error;
      refreshSuggestions();
      commit();
    }
  }
}

// V4 object creation: Extract -> Blockify -> Assemble. The previous material
// stage remains loadable for legacy projects but is no longer presented.
let blockView,assemblyView,currentBlock=null,creatorUndo=[],creatorRedo=[];
const creatorResources=new WeakMap();
let creatorFrontHits=[];
let objectTheatreView,objectTheatreArchitecture,objectWorldRoot,objectWorldState,objectGhost=null,objectPlacement=null,objectShowcaseDrag=null;
let objectAssets=new Map(),objectSelectedAsset=null,objectSelectedInstance=null,objectTheatreAssetSignature='';
let objectCurtainStageItems=[],objectCurtainStageSignature='';
let objectTheatreMove=null,objectPlacementUndo=[],objectPlacementRedo=[],objectWorldPendingSignature=null;
const objectTheatreCache=new Map(),multiSourceSessions=new Map(),boardCutoutCache=new Map();
let boardUndo=[],boardRedo=[],boardRenderToken=0,boardPanDrag=null;
const clone=value=>structuredClone(value);
const environmentIds=['grand-theatre','chinese-opera-house'];
const environmentName=id=>id==='chinese-opera-house'?'Chinese Opera House':'Grand Theatre';
function browserEnvironmentState(id='grand-theatre'){return{instances:[],active:null,camera:null,editor_camera:null,revision:0,mode:'explore',voxel_version:5,snap:true,curtains:{left:0,right:0},last_floor:'stalls'}}
function normalizeEnvironmentRoot(value){const root=value&&typeof value==='object'?value:{};if(!root.environments||typeof root.environments!=='object'){const legacy=browserEnvironmentState('grand-theatre');for(const key of ['instances','active','camera','editor_camera','mode','voxel_version','snap','curtains','last_floor','revision'])if(key in root)legacy[key]=root[key];root.environments={'grand-theatre':legacy,'chinese-opera-house':browserEnvironmentState('chinese-opera-house')}}for(const id of environmentIds){const target=root.environments[id]??=browserEnvironmentState(id),defaults=browserEnvironmentState(id);for(const [key,value] of Object.entries(defaults))if(target[key]==null)target[key]=clone(value);target.instances??=[];target.curtains??=clone(defaults.curtains);target.revision=Math.max(0,Number(target.revision)||0)}if(!environmentIds.includes(root.active_environment))root.active_environment='grand-theatre';root.revision=Math.max(0,Number(root.revision)||0);root.hand??={sensitivity:1,depth_sensitivity:1,invert_depth:false,preview:false};root.album??=[];root.recordings??=[];root.tray_open??=true;return root}
function mergeEnvironmentRoots(current,incoming){const base=normalizeEnvironmentRoot(clone(current||{})),candidate=normalizeEnvironmentRoot(clone(incoming||{})),merged=clone(base);for(const id of environmentIds){const old=base.environments[id],next=candidate.environments[id];if((Number(next.revision)||0)>(Number(old.revision)||0))merged.environments[id]=clone(next)}if((Number(candidate.revision)||0)>(Number(base.revision)||0)){merged.active_environment=candidate.active_environment;merged.hand=clone(candidate.hand);merged.tray_open=candidate.tray_open}merged.revision=Math.max(Number(base.revision)||0,Number(candidate.revision)||0);return normalizeEnvironmentRoot(merged)}
function touchEnvironment(root,environmentId){const environment=root.environments[environmentId];environment.revision=(Number(environment.revision)||0)+1;root.revision=(Number(root.revision)||0)+1;return{environment_id:environmentId,revision:environment.revision,root_revision:root.revision}}
const environmentCacheKey=()=>epoch?`stage-atlas-environments-${epoch}`:null;
function cacheEnvironmentRoot(root){const key=environmentCacheKey();if(!key)return;try{localStorage.setItem(key,JSON.stringify({saved:Date.now(),root}))}catch(_error){}}
function cachedEnvironmentRoot(fallback){const key=environmentCacheKey();if(!key)return normalizeEnvironmentRoot(fallback);try{const saved=JSON.parse(localStorage.getItem(key)||'null');return saved?.root?mergeEnvironmentRoots(fallback,saved.root):normalizeEnvironmentRoot(fallback)}catch(_error){return normalizeEnvironmentRoot(fallback)}}
const objectEnvironmentId=()=>objectWorldRoot?.active_environment||'grand-theatre';
const objectTheatreResetCamera=()=>objectEnvironmentId()==='chinese-opera-house'?({yaw:.64,pitch:.35,distance:26,target:[0,-1.2,3.4]}):({yaw:.62,pitch:.38,distance:28,target:[0,-2.1,3.0]});
function creatorDefaults(){return {resolution:28,physicalScale:1,thickness:.22,spacing:.04,density:1,limit:1600,form:'flat',palette:8,colorMode:'sampled',color:'#a63b35',material:'Glazed Ceramic',roughness:.62,metallic:0,opacity:1}}
function creatorSettings(){
  return {resolution:Number($('voxel-resolution').value),physicalScale:Number($('voxel-physical-scale').value),thickness:Number($('voxel-thickness').value),spacing:Number($('voxel-spacing').value),density:Number($('voxel-density').value),limit:Number($('voxel-limit').value),form:$('voxel-form').value,palette:Number($('voxel-palette').value),colorMode:$('voxel-color-mode').value,color:$('voxel-color').value,material:$('voxel-material').value,roughness:Number($('voxel-roughness').value),metallic:Number($('voxel-metallic').value),opacity:Number($('voxel-opacity').value)};
}
function loadCreatorSettings(settings){const s={...creatorDefaults(),...(settings||{})};for(const [id,key] of [['voxel-resolution','resolution'],['voxel-physical-scale','physicalScale'],['voxel-thickness','thickness'],['voxel-spacing','spacing'],['voxel-density','density'],['voxel-limit','limit'],['voxel-form','form'],['voxel-palette','palette'],['voxel-color-mode','colorMode'],['voxel-color','color'],['voxel-material','material'],['voxel-roughness','roughness'],['voxel-metallic','metallic'],['voxel-opacity','opacity']])$(id).value=s[key];refreshCreatorLabels()}
function refreshCreatorLabels(){status('voxel-resolution-value',`${$('voxel-resolution').value} cells`);status('voxel-physical-scale-value',`${Number($('voxel-physical-scale').value).toFixed(2)}×`);status('voxel-thickness-value',`${Number($('voxel-thickness').value).toFixed(2)} m`);status('voxel-spacing-value',`${Math.round(Number($('voxel-spacing').value)*100)}%`);status('voxel-density-value',`${Math.round(Number($('voxel-density').value)*100)}%`);status('voxel-palette-value',`${$('voxel-palette').value} colors`)}
function rememberCreator(){creatorUndo.push({block:clone(currentBlock),panels:clone(state.panels||[]),active:state.active_panel});if(creatorUndo.length>24)creatorUndo.shift();creatorRedo.length=0;refreshCreatorUndo()}
function restoreCreator(snapshot){currentBlock=snapshot.block;state.panels=snapshot.panels;state.active_panel=snapshot.active;renderBlockViews();renderAssembly();commit()}
function refreshCreatorUndo(){$('voxel-undo').disabled=!creatorUndo.length;$('voxel-redo').disabled=!creatorRedo.length}
function deterministicCell(x,y){let n=(x*73856093)^(y*19349663);n=(n^(n>>>13))*1274126177;return ((n^(n>>>16))>>>0)/4294967295}
function quantizeColors(samples,count){
  if(!samples.length)return [];
  const ordered=[...samples].sort((a,b)=>(a[0]+a[1]*3+a[2]*7)-(b[0]+b[1]*3+b[2]*7));
  let centers=Array.from({length:Math.min(count,ordered.length)},(_,i)=>ordered[Math.floor(i*(ordered.length-1)/Math.max(1,count-1))].slice());
  for(let pass=0;pass<5;pass++){const sums=centers.map(()=>[0,0,0,0]);for(const rgb of samples){let best=0,score=Infinity;centers.forEach((c,i)=>{const d=(rgb[0]-c[0])**2+(rgb[1]-c[1])**2*1.2+(rgb[2]-c[2])**2*.8;if(d<score){score=d;best=i}});for(let k=0;k<3;k++)sums[best][k]+=rgb[k];sums[best][3]++}centers=centers.map((c,i)=>sums[i][3]?sums[i].slice(0,3).map(v=>Math.round(v/sums[i][3])):c)}
  return centers;
}
const rgbHex=rgb=>'#'+rgb.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
function nearestColor(rgb,palette){let best=palette[0]||rgb,score=Infinity;for(const c of palette){const d=(rgb[0]-c[0])**2+(rgb[1]-c[1])**2*1.2+(rgb[2]-c[2])**2*.8;if(d<score){score=d;best=c}}return best}
function buildBlockPanel(){
  if(!sourceImage||!mask)return status('block-status','Paint or select an extraction first.');
  makeCutout(sourceImage,mask,draft);const bounds=maskBounds(draft);if(!bounds)return status('block-status','The current mask is empty.');
  rememberCreator();const s=creatorSettings(),[left,top,width,height]=bounds,gw=s.resolution,gh=Math.max(1,Math.round(gw*height/width));
  const photo=createCanvas(gw,gh),maskSample=createCanvas(gw,gh);photo.getContext('2d').drawImage(sourceImage,left,top,width,height,0,0,gw,gh);maskSample.getContext('2d').drawImage(mask,left,top,width,height,0,0,gw,gh);
  const rgba=photo.getContext('2d').getImageData(0,0,gw,gh).data,alpha=maskSample.getContext('2d').getImageData(0,0,gw,gh).data,candidates=[];
  for(let y=0;y<gh;y++)for(let x=0;x<gw;x++){const i=(y*gw+x)*4,a=alpha[i+3]/255;if(a<.08||deterministicCell(x,y)>s.density)continue;candidates.push({x,y,rgb:[rgba[i],rgba[i+1],rgba[i+2]],a,rank:deterministicCell(x+113,y+71)})}
  if(candidates.length>s.limit)candidates.sort((a,b)=>a.rank-b.rank).splice(s.limit);
  const palette=quantizeColors(candidates.map(c=>c.rgb),s.palette),step=4*s.physicalScale/Math.max(gw,gh),edge=step*(1-s.spacing),custom=s.color;
  const blocks=candidates.map(cell=>{const color=s.colorMode==='custom'?custom:rgbHex(nearestColor(cell.rgb,palette));const depth=s.form==='relief'?Math.round(((cell.rgb[0]+cell.rgb[1]+cell.rgb[2])/765)*3)*s.thickness*.42:0;return [(cell.x-(gw-1)/2)*step,depth,(gh-1)/2*step-cell.y*step,edge,color]});
  currentBlock={id:crypto.randomUUID(),name:(active()?.name||'Block Panel'),source_object:active()?.id||null,source:sourceId,grid:[gw,gh],blocks,blockSize:step,thickness:s.thickness,spacing:s.spacing,material:s.material,roughness:s.roughness,metallic:s.metallic,opacity:s.opacity,form:s.form,dimensions:[gw*step,s.thickness+(s.form==='relief'?s.thickness*1.3:0),gh*step]};state.selected_blocks=[];
  state.blockify={...s,block:clone(currentBlock)};renderBlockViews();status('block-status',`${blocks.length} occupied cells converted to shallow cubes.`);commit();
}
function releaseCreatorResources(view){const resources=creatorResources.get(view)||[];for(const resource of resources){try{if(resource?.buffer)view.gl.deleteBuffer(resource.buffer)}catch{}}creatorResources.set(view,[])}
function shallowBatch(view,panel){const item=cubeBatchItem(view,panel.blocks||[]),ratio=Math.max(.04,panel.thickness/Math.max(panel.blockSize||.1,.001)),data=cubeGeometry();for(let i=0;i<data.length;i+=8)data[i+1]*=ratio;item.mesh=view.mesh(data);const resources=creatorResources.get(view)||[];resources.push(item.batch.buffer,item.mesh.buffer);creatorResources.set(view,resources);return item}
function selectionPanel(){return activePanel()||currentBlock}
function drawBlockFront(){const canvas=$('block-front'),rect=canvas.getBoundingClientRect(),ratio=Math.min(2,devicePixelRatio||1),w=Math.max(320,Math.round(rect.width*ratio)),h=Math.max(260,Math.round(rect.height*ratio));canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');ctx.clearRect(0,0,w,h);const panel=selectionPanel();creatorFrontHits=[];if(!panel?.blocks?.length)return;const span=Math.max(panel.dimensions[0],panel.dimensions[2]),scale=Math.min(w,h)*.82/span,selected=new Set(state.selected_blocks||[]);panel.blocks.forEach(([x,,z,edge,color],index)=>{const bx=w/2+(x-edge/2)*scale,by=h/2-(z+edge/2)*scale,bw=Math.max(1,edge*scale),bh=Math.max(1,edge*scale);ctx.fillStyle=color;ctx.fillRect(bx,by,bw,bh);if(selected.has(index)){ctx.strokeStyle='#fff4cc';ctx.lineWidth=Math.max(2,ratio);ctx.strokeRect(bx,by,bw,bh)}creatorFrontHits.push({index,x:bx,y:by,w:bw,h:bh})});status('voxel-selection-status',selected.size?`${selected.size} block${selected.size===1?'':'s'} selected. Shift-click to extend the selection.`:'No blocks selected. Click cubes in the front view; Shift-click selects more.')}
function panelItem(view,panel,selected=false){const item=shallowBatch(view,panel);return {...item,id:panel.id,position:panel.transform?.position||[0,0,0],scale:Array(3).fill(panel.transform?.scale||1),axes:axesFor(panel.transform?.rotation||[0,0,0]),selected,opacity:panel.opacity??1,material:{roughness:panel.roughness??.62,metal:panel.metallic??0}}}
function renderBlockViews(){if(!blockView)return;releaseCreatorResources(blockView);drawBlockFront();blockView.items=currentBlock?[panelItem(blockView,{...currentBlock,transform:{position:[0,0,0],rotation:[0,0,0],scale:1}})]:[];if(currentBlock)blockView.reset(Math.max(...currentBlock.dimensions),true);blockView.redraw();refreshCreatorMetrics()}
function activePanel(){return (state.panels||[]).find(p=>p.id===state.active_panel)}
function assemblyGrab(event){const panel=activePanel();return event.altKey&&panel?{id:panel.id,position:[...panel.transform.position]}:null}
function moveAssemblyPanel(handle,dx,dy){const panel=(state.panels||[]).find(item=>item.id===handle.id);if(!panel)return;const snap=$('assembly-snap').checked,unit=snap?.25:.02;panel.transform.position[0]=handle.position[0]+Math.round(dx/8)*unit;panel.transform.position[2]=handle.position[2]-Math.round(dy/8)*unit;renderAssembly()}
function renderAssembly(){if(!assemblyView)return;releaseCreatorResources(assemblyView);assemblyView.items=(state.panels||[]).map(panel=>panelItem(assemblyView,panel,panel.id===state.active_panel));const select=$('panel-select'),signature=(state.panels||[]).map(p=>p.id+p.name).join('|');if(select.dataset.signature!==signature){select.dataset.signature=signature;select.replaceChildren(new Option('No panel',''),...(state.panels||[]).map(p=>new Option(p.name,p.id)))}select.value=state.active_panel||'';refreshPanelTransform();assemblyView.redraw();refreshCreatorMetrics()}
function refreshCreatorMetrics(){const panels=(state.panels||[]).length?state.panels:(currentBlock?[currentBlock]:[]),count=panels.reduce((n,p)=>n+(p.blocks?.length||0),0);let dims=[0,0,0];for(const p of panels){const d=p.dimensions||[0,0,0],pos=p.transform?.position||[0,0,0],scale=p.transform?.scale||1;dims=dims.map((v,i)=>Math.max(v,Math.abs(pos[i])*2+d[i]*scale))}status('voxel-count',`${count} blocks`);status('voxel-dimensions',dims.map(v=>v.toFixed(2)).join(' × ')+' m')}
function buildPanelTransforms(){const root=$('assembly-transform');root.replaceChildren();for(const [label,key,min,max,step] of [['X','x',-12,12,.1],['Y','y',-12,12,.1],['Z','z',-2,12,.1],['Rotate X','rx',-180,180,1],['Rotate Y','ry',-180,180,1],['Rotate Z','rz',-180,180,1],['Scale','scale',.1,6,.05]]){const field=document.createElement('label');field.textContent=label;const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.step=step;input.dataset.key=key;input.onchange=()=>{const panel=activePanel();if(!panel)return;rememberCreator();const value=Number(input.value),snap=$('assembly-snap').checked;if(key==='scale')panel.transform.scale=clamp(value,.1,6);else{const target=key[0]==='r'?panel.transform.rotation:panel.transform.position,index=key.endsWith('x')||key==='x'?0:key.endsWith('y')||key==='y'?1:2;target[index]=snap&&key.length===1?Math.round(value*4)/4:value}renderAssembly();commit()};field.append(input);root.append(field)}}
function refreshPanelTransform(){const p=activePanel();for(const input of document.querySelectorAll('#assembly-transform input')){input.disabled=!p;if(!p){input.value='';continue}const key=input.dataset.key;input.value=key==='scale'?p.transform.scale:key==='x'?p.transform.position[0]:key==='y'?p.transform.position[1]:key==='z'?p.transform.position[2]:p.transform.rotation[{rx:0,ry:1,rz:2}[key]]}}
function addCurrentPanel(){if(!currentBlock)return status('assembly-status','Build a panel first.');rememberCreator();const panel=clone(currentBlock);panel.id=crypto.randomUUID();panel.name=`Panel ${(state.panels||[]).length+1}`;panel.transform={position:[(state.panels||[]).length*.35,0,0],rotation:[0,0,0],scale:1};state.panels.push(panel);state.active_panel=panel.id;renderAssembly();status('assembly-status',`${panel.name} added. Rotate panels to form corners or stack them vertically.`);commit()}
function creatorAssetPayload(){const panels=(state.panels||[]).length?clone(state.panels):currentBlock?[{...clone(currentBlock),transform:{position:[0,0,0],rotation:[0,0,0],scale:1}}]:[];if(!panels.length)return null;const type=currentBlock?.reconstructed&&panels.length===1?'reconstructed_voxel_object':panels.length>1?'panel_assembly':'block_panel';return {id:state.saved_asset||null,type,name:type==='reconstructed_voxel_object'?'Reconstructed Voxel Object':type==='panel_assembly'?'Panel Assembly':currentBlock?.name||'Block Panel',source:active()?.source||sourceId,source_object:active()?.id||currentBlock?.source_object,mesh_ref:currentBlock?.mesh_ref,panels,cubes:type==='reconstructed_voxel_object'?panels[0].blocks:undefined,block_count:panels.reduce((n,p)=>n+p.blocks.length,0),dimensions:$('voxel-dimensions').textContent,preview:assemblyView.canvas.toDataURL('image/png'),generation_status:'ready'}}
function voxelizeReconstruction(){const ref=$('reconstruction-select').value,data=meshData[ref];if(!data?.vertices?.length)return status('assembly-status','Choose a compatible cached reconstruction first.');rememberCreator();const converted=data.vertices.map(([x,y,z])=>[x,-z,y]),limits=[0,1,2].map(axis=>converted.reduce(([lo,hi],p)=>[Math.min(lo,p[axis]),Math.max(hi,p[axis])],[Infinity,-Infinity])),span=Math.max(...limits.map(([lo,hi])=>hi-lo),.001),resolution=clamp(Number($('voxel-resolution').value),8,48),physicalScale=Number($('voxel-physical-scale').value),step=4*physicalScale/resolution,occupied=new Map(),limit=clamp(Number($('voxel-limit').value),64,2500);const pointToCell=point=>point.map((value,axis)=>Math.round(((value-(limits[axis][0]+limits[axis][1])/2)*4*physicalScale/span)/step));const add=point=>{const c=pointToCell(point),key=c.join(',');if(!occupied.has(key)&&occupied.size<limit)occupied.set(key,c)};const faces=data.faces||[],stride=Math.max(1,Math.ceil(faces.length/12000));for(let fi=0;fi<faces.length&&occupied.size<limit;fi+=stride){const face=faces[fi],a=converted[face[0]],b=converted[face[1]],c=converted[face[2]];if(!a||!b||!c)continue;const samples=4;for(let i=0;i<=samples;i++)for(let j=0;j<=samples-i;j++){const u=i/samples,v=j/samples,w=1-u-v;add([a[0]*w+b[0]*u+c[0]*v,a[1]*w+b[1]*u+c[1]*v,a[2]*w+b[2]*u+c[2]*v])}}const color=$('voxel-color').value,blocks=[...occupied.values()].map(([x,y,z])=>[x*step,y*step,z*step,step*(1-Number($('voxel-spacing').value)),color]);currentBlock={id:crypto.randomUUID(),name:'Reconstructed Voxel Object',reconstructed:true,mesh_ref:ref,source:sourceId,blocks,blockSize:step,thickness:step,spacing:Number($('voxel-spacing').value),material:$('voxel-material').value,roughness:Number($('voxel-roughness').value),metallic:Number($('voxel-metallic').value),opacity:Number($('voxel-opacity').value),dimensions:[4*physicalScale,4*physicalScale,4*physicalScale]};state.panels=[];state.active_panel=null;state.selected_blocks=[];renderBlockViews();renderAssembly();status('assembly-status',`${blocks.length} surface voxels sampled from the cached reconstructed mesh.`);commit()}
function bindVoxelCreator(){
  bindPaint();buildPanelTransforms();
  $('add').onclick=()=>{if(!maskBounds(draft))return;const obj={id:crypto.randomUUID(),source:sourceId,name:`Extraction ${state.objects.length+1}`,mask:mask.toDataURL(),kind:'cutout',material:'Original Image',position:[0,0,0],rotation:[0,0,0],scale:1};state.objects.push(obj);state.active=obj.id;showingDraft=false;refreshExtractionControls();commit()};
  $('update-mask').onclick=()=>{const obj=active();if(!obj||obj.source!==sourceId)return;obj.mask=mask.toDataURL();showingDraft=false;refreshExtractionControls();commit()};
  $('objects').onchange=async event=>{state.active=event.target.value||null;const obj=active();if(obj&&obj.source!==sourceId){sourceId=obj.source;await changeSource()}refreshExtractionControls();commit()};
  $('object-name').onchange=()=>{const obj=active();if(obj){obj.name=$('object-name').value.trim().slice(0,64)||obj.name;refreshExtractionControls();commit()}};
  for(const id of ['voxel-resolution','voxel-physical-scale','voxel-thickness','voxel-spacing','voxel-density','voxel-palette'])$(id).oninput=refreshCreatorLabels;
  $('block-front').onclick=event=>{const rect=event.currentTarget.getBoundingClientRect(),x=(event.clientX-rect.left)*event.currentTarget.width/rect.width,y=(event.clientY-rect.top)*event.currentTarget.height/rect.height,hit=creatorFrontHits.find(item=>x>=item.x&&x<=item.x+item.w&&y>=item.y&&y<=item.y+item.h);if(!hit)return;const selected=new Set(event.shiftKey?(state.selected_blocks||[]):[]);selected.has(hit.index)?selected.delete(hit.index):selected.add(hit.index);state.selected_blocks=[...selected];drawBlockFront();commit()};
  $('apply-blockify').onclick=buildBlockPanel;$('panel-add').onclick=addCurrentPanel;$('panel-select').onchange=event=>{state.active_panel=event.target.value||null;state.selected_blocks=[];renderAssembly();drawBlockFront();commit()};
  $('panel-duplicate').onclick=()=>{const p=activePanel();if(!p)return;rememberCreator();const copy=clone(p);copy.id=crypto.randomUUID();copy.name=p.name+' Copy';copy.transform.position[0]+=.5;state.panels.push(copy);state.active_panel=copy.id;renderAssembly();commit()};
  $('panel-delete').onclick=()=>{if(!activePanel())return;rememberCreator();state.panels=state.panels.filter(p=>p.id!==state.active_panel);state.active_panel=state.panels.at(-1)?.id||null;renderAssembly();commit()};
  for(const button of document.querySelectorAll('[data-assembly-view]'))button.onclick=()=>{const mode=button.dataset.assemblyView,span=6;assemblyView.camera=mode==='front'?{yaw:0,pitch:0,distance:span,target:[0,0,0]}:mode==='side'?{yaw:-Math.PI/2,pitch:0,distance:span,target:[0,0,0]}:mode==='top'?{yaw:0,pitch:1.45,distance:span,target:[0,0,0]}:{yaw:.65,pitch:.35,distance:span,target:[0,0,0]};assemblyView.redraw()};
  $('assembly-reset').onclick=()=>assemblyView.reset(5,true);
  for(const id of ['voxel-material','voxel-roughness','voxel-metallic','voxel-opacity'])$(id).oninput=()=>{const target=activePanel()||currentBlock;if(!target)return;target.material=$('voxel-material').value;target.roughness=Number($('voxel-roughness').value);target.metallic=Number($('voxel-metallic').value);target.opacity=Number($('voxel-opacity').value);renderBlockViews();renderAssembly();commit()};
  $('voxel-recolor').onclick=()=>{const scope=$('voxel-scope').value,targets=scope==='panel'&&activePanel()?[activePanel()]:scope==='blocks'?[selectionPanel()].filter(Boolean):state.panels.length?state.panels:currentBlock?[currentBlock]:[];if(!targets.length)return;rememberCreator();const selected=new Set(state.selected_blocks||[]);for(const p of targets)p.blocks=p.blocks.map((b,index)=>scope!=='blocks'||selected.has(index)?[...b.slice(0,4),$('voxel-color').value]:b);renderBlockViews();renderAssembly();commit()};
  $('voxel-add-block').onclick=()=>{const p=selectionPanel();if(!p)return;rememberCreator();const edge=p.blockSize*(1-(p.spacing||0));p.blocks.push([0,0,0,edge,$('voxel-color').value]);state.selected_blocks=[p.blocks.length-1];renderBlockViews();renderAssembly();commit()};$('voxel-remove-block').onclick=()=>{const p=selectionPanel();if(!p?.blocks.length)return;rememberCreator();const selected=new Set(state.selected_blocks||[]);p.blocks=selected.size?p.blocks.filter((_,index)=>!selected.has(index)):p.blocks.slice(0,-1);state.selected_blocks=[];renderBlockViews();renderAssembly();commit()};
  $('voxel-undo').onclick=()=>{if(!creatorUndo.length)return;creatorRedo.push({block:clone(currentBlock),panels:clone(state.panels),active:state.active_panel});restoreCreator(creatorUndo.pop());refreshCreatorUndo()};$('voxel-redo').onclick=()=>{if(!creatorRedo.length)return;creatorUndo.push({block:clone(currentBlock),panels:clone(state.panels),active:state.active_panel});restoreCreator(creatorRedo.pop());refreshCreatorUndo()};$('voxel-reset').onclick=()=>{loadCreatorSettings(creatorDefaults());status('block-status','Controls reset. Choose Apply Geometry to rebuild.')};
  $('voxelize-reconstruction').onclick=voxelizeReconstruction;
  $('save-block-asset').onclick=()=>{const payload=creatorAssetPayload();if(!payload)return status('assembly-status','Create a block panel before saving.');commit(null,{save_asset:payload});status('assembly-status','Asset sent to the persistent Chest.')};$('update-block-asset').onclick=()=>{const payload=creatorAssetPayload();if(!payload||!state.saved_asset)return status('assembly-status','Save an asset before updating it.');commit(null,{save_asset:payload,update_asset:state.saved_asset});status('assembly-status','Saved asset update requested.')};$('send-block-blender').onclick=()=>{const payload=creatorAssetPayload();if(!payload)return status('assembly-status','Create an asset first.');commit(null,{save_asset:payload,update_asset:state.saved_asset||null,send_after_save:true});status('assembly-status','Blender transfer requested with the actual block geometry.')};$('next-voxel-theatre').onclick=()=>workspaceNavigate('Voxel Theatre');
}
function refreshExtractionControls(){const select=$('objects'),signature=state.objects.map(o=>o.id+o.name).join('|');if(select.dataset.signature!==signature){select.dataset.signature=signature;select.replaceChildren(new Option('Choose extraction',''),...state.objects.map(o=>new Option(o.name,o.id)))}select.value=state.active||'';const obj=active();$('object-name').value=obj?.name||'';$('object-name').disabled=!obj;status('object-id',obj?`Stable ID · ${obj.id.slice(0,8)}`:'');$('update-mask').disabled=!obj||obj.source!==sourceId||!draft||!maskBounds(draft)}

function sourceMaskStatus(session){const count=state.objects.filter(obj=>obj.source===session.id).length;session.status.textContent=`${maskBounds(session.mask)?'Painted mask saved':'No painted mask'} · ${count} extracted output${count===1?'':'s'}`}
function drawSourceSession(session){
  const ctx=session.overlay.getContext('2d');ctx.clearRect(0,0,session.overlay.width,session.overlay.height);ctx.globalAlpha=.55;ctx.drawImage(session.mask,0,0);ctx.globalAlpha=1;sourceMaskStatus(session)
}
function sourceCanvasPoint(session,event){const rect=session.overlay.getBoundingClientRect(),x=clamp((event.clientX-rect.left)/Math.max(rect.width,1),0,1),y=clamp((event.clientY-rect.top)/Math.max(rect.height,1),0,1);return[x*session.mask.width,y*session.mask.height]}
function paintSourceSegment(session,a,b){const ctx=session.mask.getContext('2d');ctx.globalCompositeOperation=session.mode==='erase'?'destination-out':'source-over';ctx.strokeStyle=ctx.fillStyle='#d73d56';ctx.lineCap='round';ctx.lineWidth=session.size;ctx.beginPath();if(a){ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke()}else{ctx.arc(...b,ctx.lineWidth/2,0,Math.PI*2);ctx.fill()}ctx.globalCompositeOperation='source-over'}
function saveSourceMask(session){if(maskBounds(session.mask))state.masks[session.id]=session.mask.toDataURL();else delete state.masks[session.id];boardCutoutCache.clear();sourceMaskStatus(session);commit()}
async function selectBoardObject(obj,save=true){
  if(!obj)return;state.active=obj.id;sourceId=obj.source;await changeSource();refreshExtractionControls();await renderCompositionBoard();if(save)commit()
}
async function extractSourceSession(session){
  if(!maskBounds(session.mask))return status('board-status','Paint a visible region before extracting it.');
  const id=crypto.randomUUID(),index=state.objects.length;rememberBoard();state.masks[session.id]=session.mask.toDataURL();
  const obj={id,source:session.id,name:`Cutout ${index+1}`,mask:session.mask.toDataURL(),kind:'cutout',material:'Original Image',position:[0,0,0],rotation:[0,0,0],scale:1,
    board:{x:(index%4)*36-54,y:Math.floor(index/4)*28-28,scale:1,rotation:0,layer:index},generation_status:'not generated'};
  state.objects.push(obj);await selectBoardObject(obj,false);sourceMaskStatus(session);status('board-status',`${obj.name} added as an independent 2D item.`);commit()
}
async function createSourceCard(id,url,name){
  const photo=await loadImage(url),card=document.createElement('article');card.className='source-card';card.dataset.source=id;
  const header=document.createElement('header'),title=document.createElement('strong'),meta=document.createElement('small');title.textContent=name||id;meta.textContent=id.slice(0,12);header.append(title,meta);
  const stage=document.createElement('div');stage.className='source-paint-stage';stage.style.aspectRatio=`${photo.naturalWidth}/${photo.naturalHeight}`;stage.style.minHeight='0';
  const image=createCanvas(photo.naturalWidth,photo.naturalHeight),overlay=createCanvas(photo.naturalWidth,photo.naturalHeight),maskCanvas=createCanvas(photo.naturalWidth,photo.naturalHeight);image.getContext('2d').drawImage(photo,0,0);stage.append(image,overlay);
  if(state.masks[id]){try{const saved=await loadImage(state.masks[id]);maskCanvas.getContext('2d').drawImage(saved,0,0,maskCanvas.width,maskCanvas.height)}catch{}}
  const controls=document.createElement('div');controls.className='toolbar';const button=label=>{const node=document.createElement('button');node.textContent=label;controls.append(node);return node};
  const paint=button('Paint'),erase=button('Erase'),undo=button('Undo'),redo=button('Redo'),clear=button('Clear'),extract=button('Extract to Board'),removePhoto=button('Remove Photo');extract.className='primary';removePhoto.className='remove-photo';
  const sizeLabel=document.createElement('label'),size=document.createElement('input');size.type='range';size.min=4;size.max=112;size.value=36;sizeLabel.append('Brush Size',size);controls.append(sizeLabel);
  const maskStatus=document.createElement('span');maskStatus.className='mask-status';card.append(header,stage,controls,maskStatus);
  const session={id,photo,card,stage,image,overlay,mask:maskCanvas,status:maskStatus,mode:'paint',size:36,undo:[],redo:[],stroke:null};multiSourceSessions.set(id,session);
  paint.setAttribute('aria-pressed','true');paint.onclick=()=>{session.mode='paint';paint.setAttribute('aria-pressed','true');erase.setAttribute('aria-pressed','false')};erase.onclick=()=>{session.mode='erase';paint.setAttribute('aria-pressed','false');erase.setAttribute('aria-pressed','true')};size.oninput=()=>session.size=Number(size.value);
  overlay.onpointerdown=event=>{if(event.button!==0)return;card.classList.add('is-active');for(const other of document.querySelectorAll('.source-card'))if(other!==card)other.classList.remove('is-active');session.undo.push(session.mask.toDataURL());if(session.undo.length>18)session.undo.shift();session.redo=[];session.stroke=sourceCanvasPoint(session,event);overlay.setPointerCapture(event.pointerId);paintSourceSegment(session,null,session.stroke);drawSourceSession(session)};
  overlay.onpointermove=event=>{if(!session.stroke)return;const next=sourceCanvasPoint(session,event);paintSourceSegment(session,session.stroke,next);session.stroke=next;drawSourceSession(session)};
  overlay.onpointerup=overlay.onpointercancel=()=>{if(!session.stroke)return;session.stroke=null;drawSourceSession(session);saveSourceMask(session)};
  const restore=async(direction)=>{const from=direction==='undo'?session.undo:session.redo,to=direction==='undo'?session.redo:session.undo;if(!from.length)return;to.push(session.mask.toDataURL());const saved=await loadImage(from.pop());session.mask.getContext('2d').clearRect(0,0,session.mask.width,session.mask.height);session.mask.getContext('2d').drawImage(saved,0,0);drawSourceSession(session);saveSourceMask(session)};undo.onclick=()=>restore('undo');redo.onclick=()=>restore('redo');clear.onclick=()=>{session.undo.push(session.mask.toDataURL());session.mask.getContext('2d').clearRect(0,0,session.mask.width,session.mask.height);drawSourceSession(session);saveSourceMask(session)};extract.onclick=()=>extractSourceSession(session).catch(reportError);
  removePhoto.onpointerdown=event=>event.stopPropagation();
  removePhoto.onclick=event=>{event.preventDefault();event.stopPropagation();const painted=Boolean(maskBounds(session.mask));const currentMask=painted?session.mask.toDataURL():null;const extracted=painted&&state.objects.some(obj=>obj.source===session.id&&obj.mask===currentMask);if(painted&&!extracted&&removePhoto.dataset.confirm!=='true'){removePhoto.dataset.confirm='true';removePhoto.textContent='Confirm Remove';status('board-status','This photo has an unextracted painted selection. Removing it will discard that selection; click Confirm Remove to continue.');session.removeTimer=setTimeout(()=>{removePhoto.dataset.confirm='false';removePhoto.textContent='Remove Photo'},8000);return}clearTimeout(session.removeTimer);delete state.masks[session.id];multiSourceSessions.delete(session.id);card.remove();if(!document.querySelector('.source-card')){const empty=document.createElement('p');empty.textContent='Select photographs in Search Gallery to begin.';$('source-cards').append(empty)}status('board-status',`${name||id} removed from selected photographs. Extracted objects and generated assets were preserved.`);commit(null,{remove_source:session.id})};
  drawSourceSession(session);return card
}
async function renderSourceCards(args){
  const ids=(args.selected_ids||Object.keys(args.images||{})).filter(id=>args.images?.[id]),signature=ids.join('|');if($('source-cards').dataset.signature===signature)return;$('source-cards').dataset.signature=signature;multiSourceSessions.clear();
  const cards=[];for(const id of ids){try{cards.push(await createSourceCard(id,args.images[id],args.source_names?.[id]||id))}catch(error){reportError(error)}}$('source-cards').replaceChildren(...cards);if(!cards.length){const empty=document.createElement('p');empty.textContent='Select photographs in Search Gallery to begin.';$('source-cards').append(empty)}
}

function ensureBoardState(){state.board??={pan:[0,0],zoom:1};state.board.pan??=[0,0];state.board.zoom=clamp(Number(state.board.zoom)||1,.35,3);state.objects.forEach((obj,index)=>obj.board??={x:(index%4)*36-54,y:Math.floor(index/4)*28-28,scale:1,rotation:0,layer:index})}
function rememberBoard(){ensureBoardState();boardUndo.push({objects:state.objects.map(obj=>({...obj,board:{...obj.board}})),active:state.active,board:{pan:[...state.board.pan],zoom:state.board.zoom}});if(boardUndo.length>24)boardUndo.shift();boardRedo=[];refreshBoardControls()}
function restoreBoard(snapshot){state.objects=snapshot.objects.map(obj=>({...obj,board:{...obj.board}}));state.active=snapshot.active;state.board={pan:[...snapshot.board.pan],zoom:snapshot.board.zoom};boardCutoutCache.clear();renderCompositionBoard();refreshExtractionControls();commit()}
async function boardCutoutUrl(obj){const key=`${obj.id}|${obj.mask}`;if(boardCutoutCache.has(key))return boardCutoutCache.get(key);const [photo,saved]=await Promise.all([loadImage(images[obj.source]),loadImage(obj.mask)]),cut=makeCutout(photo,saved),bounds=maskBounds(cut);if(!bounds)return null;const url=cropCutout(cut,bounds).toDataURL();boardCutoutCache.set(key,url);return url}
function refreshBoardControls(){const obj=active();$('board-undo').disabled=!boardUndo.length;$('board-redo').disabled=!boardRedo.length;for(const id of ['board-duplicate','board-delete','board-back','board-front','board-scale','board-rotation','board-create-part'])$(id).disabled=!obj;if(obj){$('board-scale').value=obj.board?.scale||1;$('board-rotation').value=obj.board?.rotation||0}}
async function renderCompositionBoard(){
  if(!state)return;ensureBoardState();const token=++boardRenderToken,layer=$('composition-board-layer');layer.style.transform=`translate(${state.board.pan[0]}px,${state.board.pan[1]}px) scale(${state.board.zoom})`;const nodes=[];
  for(const obj of [...state.objects].sort((a,b)=>(a.board?.layer||0)-(b.board?.layer||0))){const url=await boardCutoutUrl(obj);if(token!==boardRenderToken)return;if(!url)continue;const item=document.createElement('div');item.className='board-item'+(obj.id===state.active?' is-selected':'');item.dataset.id=obj.id;item.style.zIndex=obj.board.layer;item.style.transform=`translate(calc(-50% + ${obj.board.x}px),calc(-50% + ${obj.board.y}px)) rotate(${obj.board.rotation}deg) scale(${obj.board.scale})`;const image=new Image();image.src=url;image.alt=obj.name;const label=document.createElement('span');label.className='board-label';label.textContent=`${obj.name} · ${obj.id.slice(0,6)}`;item.append(image,label);
    item.onpointerdown=event=>{if(event.button!==0)return;event.stopPropagation();rememberBoard();state.active=obj.id;const start=[event.clientX,event.clientY],origin=[obj.board.x,obj.board.y];item.setPointerCapture(event.pointerId);item.onpointermove=move=>{if(!item.hasPointerCapture(move.pointerId))return;obj.board.x=origin[0]+(move.clientX-start[0])/state.board.zoom;obj.board.y=origin[1]+(move.clientY-start[1])/state.board.zoom;item.style.transform=`translate(calc(-50% + ${obj.board.x}px),calc(-50% + ${obj.board.y}px)) rotate(${obj.board.rotation}deg) scale(${obj.board.scale})`};item.onpointerup=item.onpointercancel=()=>{item.onpointermove=null;selectBoardObject(obj,false);renderCompositionBoard();commit()}};nodes.push(item)
  }
  layer.replaceChildren(...nodes);refreshBoardControls();status('board-status',state.objects.length?`${state.objects.length} independent cutout${state.objects.length===1?'':'s'} · selected item actions affect only its own alpha mask.`:'Extract a painted selection to begin.')
}
function bindCompositionBoard(){
  const board=$('composition-board');board.onpointerdown=event=>{if(event.target!==board&&event.target!==$('composition-board-layer')||!event.shiftKey)return;event.preventDefault();rememberBoard();boardPanDrag={id:event.pointerId,start:[event.clientX,event.clientY],pan:[...state.board.pan]};board.setPointerCapture(event.pointerId);board.classList.add('is-panning')};board.onpointermove=event=>{if(!boardPanDrag||event.pointerId!==boardPanDrag.id)return;state.board.pan=[boardPanDrag.pan[0]+event.clientX-boardPanDrag.start[0],boardPanDrag.pan[1]+event.clientY-boardPanDrag.start[1]];$('composition-board-layer').style.transform=`translate(${state.board.pan[0]}px,${state.board.pan[1]}px) scale(${state.board.zoom})`};board.onpointerup=board.onpointercancel=()=>{if(!boardPanDrag)return;boardPanDrag=null;board.classList.remove('is-panning');commit()};
  $('board-undo').onclick=()=>{if(!boardUndo.length)return;boardRedo.push({objects:state.objects.map(obj=>({...obj,board:{...obj.board}})),active:state.active,board:clone(state.board)});restoreBoard(boardUndo.pop())};$('board-redo').onclick=()=>{if(!boardRedo.length)return;boardUndo.push({objects:state.objects.map(obj=>({...obj,board:{...obj.board}})),active:state.active,board:clone(state.board)});restoreBoard(boardRedo.pop())};
  const zoom=delta=>{rememberBoard();state.board.zoom=clamp(state.board.zoom+delta,.35,3);renderCompositionBoard();commit()};$('board-zoom-in').onclick=()=>zoom(.15);$('board-zoom-out').onclick=()=>zoom(-.15);$('board-reset').onclick=()=>{rememberBoard();state.board={pan:[0,0],zoom:1};renderCompositionBoard();commit()};
  $('board-scale').oninput=event=>{const obj=active();if(obj){obj.board.scale=Number(event.target.value);renderCompositionBoard()}};$('board-scale').onchange=()=>commit();$('board-rotation').oninput=event=>{const obj=active();if(obj){obj.board.rotation=clamp(Number(event.target.value)||0,-180,180);renderCompositionBoard()}};$('board-rotation').onchange=()=>commit();
  $('board-duplicate').onclick=()=>{const obj=active();if(!obj)return;rememberBoard();const copy=clone(obj);copy.id=crypto.randomUUID();copy.name=obj.name+' Copy';copy.board={...obj.board,x:obj.board.x+28,y:obj.board.y+28,layer:Math.max(...state.objects.map(o=>o.board?.layer||0),0)+1};delete copy.generated_asset;copy.generation_status='not generated';state.objects.push(copy);state.active=copy.id;renderCompositionBoard();commit()};$('board-delete').onclick=()=>{if(!active())return;rememberBoard();state.objects=state.objects.filter(obj=>obj.id!==state.active);state.active=state.objects.at(-1)?.id||null;renderCompositionBoard();commit()};
  const layerBy=delta=>{const obj=active();if(!obj)return;rememberBoard();obj.board.layer=clamp((obj.board.layer||0)+delta,0,100);renderCompositionBoard();commit()};$('board-front').onclick=()=>layerBy(1);$('board-back').onclick=()=>layerBy(-1);
  $('board-create-part').onclick=async()=>{const obj=active();if(!obj)return status('board-status','Select one cutout first.');obj.generation_status='generating';status('board-status',`Generating only ${obj.name}…`);await selectBoardObject(obj,false);await new Promise(requestAnimationFrame);try{
    // A board item is one isolated cutout. Never let an older project's panel
    // assembly leak into this single-part generation path.
    state.panels=[];state.active_panel=null;state.selected_blocks=[];currentBlock=null;
    buildBlockPanel();if(!currentBlock?.blocks?.length)throw Error('No occupied blocks were generated.');obj.generation_status='ready';const payload=creatorAssetPayload();const label=payload.type==='block_panel'?'Block Panel':payload.type==='panel_assembly'?'Panel Assembly':'Reconstructed Voxel Object';const extra={save_asset:payload};if(obj.generated_asset)extra.update_asset=obj.generated_asset;commit(null,extra);status('board-status',`${obj.name} generated as ${label} and is being saved to the shared Chest.`)}catch(error){obj.generation_status='failed';obj.generation_error=error.message;commit();status('board-status',`${obj.name} failed: ${error.message}`)}};
}

function objectPlacementSnapshot(){return{instances:clone(objectWorldState?.instances||[]),active:objectSelectedInstance}}
function objectWorldSignature(value){try{return JSON.stringify(value||{})}catch(_error){return''}}
function commitObjectWorld(extra={}){if(!objectWorldRoot||!objectWorldState)return;const environmentId=objectEnvironmentId();objectWorldState.active=objectSelectedInstance;objectWorldRoot.environments[environmentId]=objectWorldState;const worldUpdate=touchEnvironment(objectWorldRoot,environmentId);cacheEnvironmentRoot(objectWorldRoot);objectWorldPendingSignature=objectWorldSignature(objectWorldRoot);commit(null,{world_state:objectWorldRoot,world_update:worldUpdate,...extra})}
function pushObjectPlacementUndo(snapshot=objectPlacementSnapshot()){objectPlacementUndo.push(snapshot);if(objectPlacementUndo.length>30)objectPlacementUndo.shift();objectPlacementRedo=[];refreshObjectPlacementHistory()}
function restoreObjectPlacement(snapshot){objectWorldState.instances=clone(snapshot.instances||[]);objectSelectedInstance=snapshot.active&&objectWorldState.instances.some(item=>item.id===snapshot.active)?snapshot.active:null;objectWorldState.active=objectSelectedInstance;objectTheatreMove=null;refreshObjectTheatre();commitObjectWorld()}
function refreshObjectPlacementHistory(){$('object-theatre-undo').disabled=!objectPlacementUndo.length;$('object-theatre-redo').disabled=!objectPlacementRedo.length}
function undoObjectPlacement(){if(!objectPlacementUndo.length)return;objectPlacementRedo.push(objectPlacementSnapshot());restoreObjectPlacement(objectPlacementUndo.pop());refreshObjectPlacementHistory()}
function redoObjectPlacement(){if(!objectPlacementRedo.length)return;objectPlacementUndo.push(objectPlacementSnapshot());restoreObjectPlacement(objectPlacementRedo.pop());refreshObjectPlacementHistory()}
function objectTheatreLoaded(asset){if(!asset)return null;if(objectTheatreCache.has(asset.id))return objectTheatreCache.get(asset.id);const cubes=assetCubes(asset);if(!cubes.length)return null;const item=cubeBatchItem(objectTheatreView,cubes),minZ=Math.min(...cubes.map(c=>c[2]-c[3]/2)),span=Math.max(1,...cubes.flatMap(c=>[Math.abs(c[0])+c[3],Math.abs(c[1])+c[3],Math.abs(c[2])+c[3]]));const loaded={...item,minZ,span};objectTheatreCache.set(asset.id,loaded);return loaded}
function objectTheatreItem(instance,ghost=false){const loaded=objectTheatreLoaded(objectAssets.get(instance.asset));if(!loaded)return null;return{...loaded,id:ghost?null:instance.id,position:instance.position||[0,0,0],scale:Array(3).fill(instance.scale||1),axes:axesFor(instance.rotation||[0,0,0]),selected:!ghost&&instance.id===objectSelectedInstance,opacity:ghost?(instance.valid?.55:.22):1}}
function refreshObjectStageSet(){
  if(!objectTheatreView||!objectTheatreArchitecture)return;
  const layout=theatreLayout(objectEnvironmentId()),curtains=objectWorldState?.curtains||{};
  const signature=layout.hasCurtains?`${objectEnvironmentId()}|`+['left','right'].map(side=>clamp(Number(curtains[side])||0,0,1).toFixed(3)).join('|'):`${objectEnvironmentId()}|no-curtains`;
  if(signature!==objectCurtainStageSignature){
    for(const item of objectCurtainStageItems)objectTheatreView.release(item);
    objectCurtainStageItems=layout.hasCurtains?['left','right'].map(side=>{const item=cubeBatchItem(objectTheatreView,voxelCurtainCubes(side,curtains[side],layout));return{...item,position:[0,0,0],scale:[1,1,1],axes:axesFor([0,0,0]),material:{roughness:.86,metal:.02}}}):[];
    objectCurtainStageSignature=signature;
  }
  objectTheatreView.stageSet=[...objectTheatreArchitecture.items,...objectCurtainStageItems]
}
function rebuildObjectArchitecture(){if(!objectTheatreView)return;for(const item of objectTheatreArchitecture?.items||[])objectTheatreView.release(item);for(const item of objectCurtainStageItems)objectTheatreView.release(item);objectCurtainStageItems=[];objectCurtainStageSignature='';objectTheatreArchitecture=theatreArchitecture(objectTheatreView,objectEnvironmentId(),{openPresentation:true});objectTheatreView.background=null;objectTheatreView.backgroundAlpha=0;objectTheatreView.camera=clone(objectWorldState.editor_camera||objectTheatreResetCamera());refreshObjectStageSet();refreshObjectTheatre()}
function refreshObjectTheatre(){if(!objectTheatreView||!objectWorldState)return;refreshObjectStageSet();const items=(objectWorldState.instances||[]).map(i=>objectTheatreItem(i)).filter(Boolean);if(objectGhost){const ghost=objectTheatreItem(objectGhost,true);if(ghost)items.push(ghost)}objectTheatreView.items=items;objectTheatreView.redraw();refreshObjectPlacementControls();refreshObjectPlacementHistory()}
function objectHandleGeometry(){const instance=(objectWorldState?.instances||[]).find(item=>item.id===objectSelectedInstance);if(!instance||!objectTheatreView)return null;const origin=objectTheatreView.project(instance.position),axes=[[1,0,0],[0,1,0],[0,0,1]],colors=['#ff5364','#62d783','#66a7ff'];return{instance,origin,handles:axes.map((axis,index)=>{const end=objectTheatreView.project(instance.position.map((v,i)=>v+axis[i]*1.35));return{axis,index,end,color:colors[index]}})}}
function drawObjectTheatreHandles(){const canvas=$('object-theatre-handles'),view=$('object-theatre-view'),rect=view.getBoundingClientRect(),ratio=Math.min(1.5,devicePixelRatio||1);if(canvas.width!==Math.round(rect.width*ratio)||canvas.height!==Math.round(rect.height*ratio)){canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio)}const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,rect.width,rect.height);const geometry=objectHandleGeometry();if(!geometry)return;const origin=geometry.origin;ctx.strokeStyle='#f4ddb0';ctx.lineWidth=1.5;ctx.setLineDash([5,4]);ctx.beginPath();ctx.arc(origin[0],origin[1],26,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);for(const handle of geometry.handles){ctx.strokeStyle=handle.color;ctx.fillStyle=handle.color;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(origin[0],origin[1]);ctx.lineTo(handle.end[0],handle.end[1]);ctx.stroke();ctx.fillRect(handle.end[0]-5,handle.end[1]-5,10,10)}ctx.fillStyle='#f4ddb0';ctx.beginPath();ctx.arc(origin[0],origin[1],5,0,Math.PI*2);ctx.fill()}
function objectHandleAt(clientX,clientY){const rect=objectTheatreView.canvas.getBoundingClientRect(),geometry=objectHandleGeometry();if(!geometry)return null;let best=null;for(const handle of geometry.handles){const distance=Math.hypot(clientX-rect.left-handle.end[0],clientY-rect.top-handle.end[1]);if(distance<14&&(!best||distance<best.distance))best={...handle,distance}}return best}
function beginObjectTheatreMove(event){if(objectPlacement)return null;const direct=objectHandleAt(event.clientX,event.clientY),picked=direct?objectSelectedInstance:objectTheatreView.pick(event.clientX,event.clientY),instance=(objectWorldState.instances||[]).find(item=>item.id===picked);if(!instance)return null;objectSelectedInstance=instance.id;objectWorldState.active=instance.id;const mode=direct?`axis-${direct.index}`:'surface',ray=objectRay(event.clientX,event.clientY),plane=rayPlane(ray,2,instance.position[2]);objectTheatreMove={instance,mode,axis:direct?.axis||null,start:[event.clientX,event.clientY],origin:[...instance.position],planeOffset:plane?instance.position.map((v,i)=>v-plane[i]):[0,0,0],before:objectPlacementSnapshot(),changed:false};status('object-theatre-status',direct?`Dragging ${['X','Y','Z'][direct.index]} translation handle · Escape cancels.`:'Surface drag active · Escape cancels.');refreshObjectTheatre();return objectTheatreMove}
function moveObjectTheatre(handle,dx,dy){if(handle!==objectTheatreMove)return;let position=[...handle.origin];if(handle.mode==='surface'){const hit=rayPlane(objectRay(handle.start[0]+dx,handle.start[1]+dy),2,handle.origin[2]);if(hit)position=hit.map((v,i)=>v+handle.planeOffset[i])}else{const index=Number(handle.mode.slice(5)),originScreen=objectTheatreView.project(handle.origin),endScreen=objectTheatreView.project(handle.origin.map((v,i)=>v+(i===index?1:0))),sx=endScreen[0]-originScreen[0],sy=endScreen[1]-originScreen[1],denominator=sx*sx+sy*sy||1,amount=(dx*sx+dy*sy)/denominator;position[index]=handle.origin[index]+amount}if($('object-theatre-snap').checked)position=position.map((value,index)=>Math.round(value*(index===2?4:2))/(index===2?4:2));handle.instance.position=[clamp(position[0],-11,11),clamp(position[1],-17,11),clamp(position[2],0,10)];handle.changed=true;refreshObjectTheatre()}
function finishObjectTheatreMove(){const move=objectTheatreMove;objectTheatreMove=null;if(!move?.changed){if(objectWorldState&&objectTheatreView){objectWorldState.editor_camera=clone(objectTheatreView.camera);commitObjectWorld()}return}if(JSON.stringify(move.before.instances)!==JSON.stringify(objectWorldState.instances)){pushObjectPlacementUndo(move.before);objectWorldState.active=objectSelectedInstance;status('object-theatre-status','Placed instance moved. The source asset and other copies were not changed.');commitObjectWorld()}refreshObjectTheatre()}
function cancelObjectTheatreMove(){if(!objectTheatreMove)return;const before=objectTheatreMove.before;objectTheatreMove=null;objectWorldState.instances=clone(before.instances);objectSelectedInstance=before.active;objectWorldState.active=before.active;status('object-theatre-status','Move cancelled; the previous transform was restored.');refreshObjectTheatre()}
function objectRay(clientX,clientY){const rect=objectTheatreView.canvas.getBoundingClientRect(),axes=objectTheatreView.cameraAxes(),x=(clientX-rect.left-rect.width/2)/(rect.height*(objectTheatreView.focal||1)),y=-(clientY-rect.top-rect.height/2)/(rect.height*(objectTheatreView.focal||1));return{origin:axes.eye,direction:norm(axes.forward.map((v,i)=>v+axes.right[i]*x+axes.up[i]*y))}}
function objectPlacementAt(clientX,clientY){const layout=theatreLayout(objectEnvironmentId()),asset=objectAssets.get(objectPlacement),loaded=objectTheatreLoaded(asset),ray=objectRay(clientX,clientY);let point=rayPlane(ray,2,layout.stage.floor),valid=Boolean(point&&point[1]>=layout.stage.y[0]&&point[1]<=layout.stage.y[1]&&point[0]>=layout.stage.x[0]&&point[0]<=layout.stage.x[1]);if(!valid){point=rayPlane(ray,2,.15);valid=Boolean(point&&point[1]>layout.bounds.y[0]+.5&&point[1]<layout.stage.y[0]-.5&&point[0]>layout.bounds.x[0]+.5&&point[0]<layout.bounds.x[1]-.5)}if(!point)return null;const scale=Math.min(1.4,3/Math.max(loaded?.span||3,1)),floor=valid&&point[1]>=layout.stage.y[0]?layout.stage.floor:voxelFloorHeight(point[0],point[1],1.7,layout),snap=$('object-theatre-snap').checked,x=snap?Math.round(point[0]*2)/2:point[0],y=snap?Math.round(point[1]*2)/2:point[1];return{id:'object-ghost',asset:asset.id,position:[x,y,floor-(loaded?.minZ||0)*scale],rotation:[0,0,0],scale,valid}}
function updateObjectPlacement(event){if(!objectPlacement)return;const next=objectPlacementAt(event.clientX,event.clientY);if(next)objectGhost=next;status('object-theatre-status',objectGhost?.valid?'Valid theatre placement · release or click to place one instance.':'Move over the stage or a clear auditorium floor.');refreshObjectTheatre()}
function placeObjectGhost(){if(!objectGhost?.valid)return;pushObjectPlacementUndo();const instance={...clone(objectGhost),id:crypto.randomUUID()};delete instance.valid;objectWorldState.instances??=[];objectWorldState.instances.push(instance);objectWorldState.active=instance.id;objectSelectedInstance=instance.id;objectGhost=objectPlacement=null;status('object-theatre-status','Placed once in the shared final theatre. Select it again to move it.');refreshObjectTheatre();commitObjectWorld()}
function cancelObjectPlacement(){objectGhost=objectPlacement=null;objectShowcaseDrag=null;status('object-theatre-status','Placement cancelled; no instance was created.');refreshObjectTheatre()}
function captureObjectTheatre(){if(!objectTheatreView)return;objectTheatreView.draw();const camera=clone(objectTheatreView.camera);commitObjectWorld({photo:{image:$('object-theatre-view').toDataURL('image/png'),zoom:1,camera:{...camera,environment_id:objectEnvironmentId(),view:'open-presentation'}}});status('object-theatre-status',`${environmentName(objectEnvironmentId())} open view saved to the Project Album.`)}
function beginObjectPlacement(assetId){if(!objectTheatreLoaded(objectAssets.get(assetId)))return status('object-theatre-status','This asset has no web voxel geometry.');const layout=theatreLayout(objectEnvironmentId());objectPlacement=assetId;objectGhost={id:'object-ghost',asset:assetId,position:[0,(layout.stage.y[0]+layout.stage.y[1])/2,layout.stage.floor],rotation:[0,0,0],scale:1,valid:true};status('object-theatre-status','Carrying preview · move over the theatre and click, or press Escape to cancel.');refreshObjectTheatre()}
function switchObjectEnvironment(environmentId){if(!environmentIds.includes(environmentId)||environmentId===objectEnvironmentId())return;if(objectTheatreMove)cancelObjectTheatreMove();if(objectPlacement)cancelObjectPlacement();if(objectWorldState&&objectTheatreView)objectWorldState.editor_camera=clone(objectTheatreView.camera);objectWorldRoot.environments[objectEnvironmentId()]=objectWorldState;objectWorldRoot.active_environment=environmentId;objectWorldState=objectWorldRoot.environments[environmentId];objectSelectedInstance=objectWorldState.active&&objectWorldState.instances.some(item=>item.id===objectWorldState.active)?objectWorldState.active:null;objectPlacementUndo=[];objectPlacementRedo=[];$('object-environment').value=environmentId;rebuildObjectArchitecture();status('object-theatre-status',`${environmentName(environmentId)} loaded. Its placements and camera are independent.`);commitObjectWorld()}
function refreshObjectPlacementControls(){const instances=objectWorldState?.instances||[],select=$('object-theatre-instances'),signature=instances.map(i=>i.id+i.asset).join('|');if(select.dataset.signature!==signature){select.dataset.signature=signature;select.replaceChildren(new Option('No placed instance',''),...instances.map(i=>new Option(objectAssets.get(i.asset)?.name||'Placed asset',i.id)))}select.value=objectSelectedInstance||'';objectWorldState.active=objectSelectedInstance;const item=instances.find(i=>i.id===objectSelectedInstance);for(const [id,key,index] of [['object-place-x','position',0],['object-place-y','position',1],['object-place-z','position',2],['object-place-rz','rotation',2],['object-place-scale','scale',0]]){const input=$(id);input.disabled=!item;input.value=!item?'':key==='scale'?item.scale:item[key][index]}$('object-place-delete').disabled=!item}
function bindObjectTheatre(){
  $('object-environment').onchange=event=>switchObjectEnvironment(event.target.value);$('object-theatre-reset').onclick=()=>{objectTheatreView.camera=objectTheatreResetCamera();objectWorldState.editor_camera=clone(objectTheatreView.camera);objectTheatreView.redraw();commitObjectWorld()};$('object-theatre-capture').onclick=captureObjectTheatre;$('object-theatre-instances').onchange=event=>{objectSelectedInstance=event.target.value||null;refreshObjectTheatre()};$('object-theatre-undo').onclick=undoObjectPlacement;$('object-theatre-redo').onclick=redoObjectPlacement;$('object-theatre-snap').onchange=event=>{state.object_theatre_snap=event.target.checked;commit()};
  for(const [id,key,index] of [['object-place-x','position',0],['object-place-y','position',1],['object-place-z','position',2],['object-place-rz','rotation',2],['object-place-scale','scale',0]])$(id).onchange=event=>{const item=(objectWorldState.instances||[]).find(i=>i.id===objectSelectedInstance);if(!item)return;pushObjectPlacementUndo();const value=Number(event.target.value);if(key==='scale')item.scale=clamp(value,.15,6);else item[key][index]=value;refreshObjectTheatre();commitObjectWorld()};
  $('object-place-delete').onclick=()=>{if(!objectSelectedInstance)return;pushObjectPlacementUndo();objectWorldState.instances=objectWorldState.instances.filter(i=>i.id!==objectSelectedInstance);objectSelectedInstance=null;refreshObjectTheatre();commitObjectWorld()};
  const canvas=$('object-theatre-view');canvas.addEventListener('pointermove',event=>{if(objectPlacement)updateObjectPlacement(event)});canvas.addEventListener('click',event=>{if(objectPlacement){event.preventDefault();updateObjectPlacement(event);placeObjectGhost()}});document.addEventListener('keydown',event=>{if(kind!=='object'||event.key!=='Escape')return;if(objectTheatreMove){event.preventDefault();cancelObjectTheatreMove()}else if(objectPlacement){event.preventDefault();cancelObjectPlacement()}});
  document.addEventListener('pointermove',event=>{if(!objectShowcaseDrag||event.pointerId!==objectShowcaseDrag.id)return;if(!objectShowcaseDrag.carrying&&Math.hypot(event.clientX-objectShowcaseDrag.x,event.clientY-objectShowcaseDrag.y)>7){objectShowcaseDrag.carrying=true;beginObjectPlacement(objectShowcaseDrag.asset)}if(objectShowcaseDrag.carrying)updateObjectPlacement(event)},true);
  document.addEventListener('pointerup',event=>{if(!objectShowcaseDrag||event.pointerId!==objectShowcaseDrag.id)return;const drag=objectShowcaseDrag;objectShowcaseDrag=null;if(!drag.carrying)return;const rect=canvas.getBoundingClientRect(),inside=event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom;if(inside){updateObjectPlacement(event);placeObjectGhost()}else status('object-theatre-status','Release over the theatre viewport, or continue with click-to-place.');},true)
}
function renderPartsShowcase(){
  state.hidden_showcase_assets??=[];const hidden=new Set(state.hidden_showcase_assets),parts=[...objectAssets.values()].filter(asset=>['block_panel','panel_assembly','reconstructed_voxel_object'].includes(asset.type)&&!hidden.has(asset.id));status('object-asset-count',`${parts.length} visible generated part${parts.length===1?'':'s'} · ${objectAssets.size} Chest asset${objectAssets.size===1?'':'s'}`);$('parts-showcase-list').replaceChildren(...parts.map(asset=>{const card=document.createElement('article');card.className='showcase-card'+(asset.id===objectSelectedAsset?' is-selected':'');card.dataset.id=asset.id;const preview=createAssetPreview(asset),name=document.createElement('strong'),type=document.createElement('small'),actions=document.createElement('div');name.textContent=asset.name;type.textContent=(asset.type==='block_panel'?'Block Panel / Relief':asset.type==='reconstructed_voxel_object'?'Reconstructed Voxel Object':'Panel Assembly');actions.className='toolbar';const action=(label,run)=>{const button=document.createElement('button');button.textContent=label;button.onpointerdown=event=>event.stopPropagation();button.onclick=event=>{event.preventDefault();event.stopPropagation();run()};actions.append(button)};action('Select',()=>{objectSelectedAsset=asset.id;renderPartsShowcase()});action('Preview',()=>card.classList.toggle('preview-open'));action('Place',()=>beginObjectPlacement(asset.id));action('Blender',()=>commit(null,{send_blender:asset.id}));action('Remove',()=>{state.hidden_showcase_assets=[...new Set([...state.hidden_showcase_assets,asset.id])];if(objectSelectedAsset===asset.id)objectSelectedAsset=null;renderPartsShowcase();status('object-theatre-status',`${asset.name||'Part'} removed from this showcase. Chest assets, cutouts, placed copies, and source photographs were preserved.`);commit()});card.append(preview,name,type,actions);card.onpointerdown=event=>{if(event.button!==0||event.target.closest('button'))return;objectSelectedAsset=asset.id;objectShowcaseDrag={id:event.pointerId,asset:asset.id,x:event.clientX,y:event.clientY,carrying:false};renderPartsShowcase()};return card}));if(!parts.length){const empty=document.createElement('p');empty.textContent='Create a 3D Part from one selected cutout. Removed showcase items remain safely available in the Chest and placed scenes.';$('parts-showcase-list').append(empty)}
}
async function showVoxelCreator(args,first){
  renderCreationChest('object',args.assets||[]);images=args.images||{};meshData=args.meshes||{};worldMeshData=meshData;objectAssets=new Map((args.assets||[]).map(asset=>[asset.id,asset]));
  const assetSignature=(args.assets||[]).map(asset=>`${asset.id}:${asset.updated||asset.block_count||''}`).join('|');if(assetSignature!==objectTheatreAssetSignature){objectTheatreAssetSignature=assetSignature;objectTheatreCache.clear()}
  if(first){
    state=args.state;state.objects??=[];state.masks??={};state.panels??=[];state.active_panel??=null;state.selected_blocks??=[];state.blockify??={...creatorDefaults(),block:null};state.hidden_showcase_assets??=[];state.object_theatre_snap=state.object_theatre_snap===true;ensureBoardState();
    objectWorldRoot=cachedEnvironmentRoot(normalizeEnvironmentRoot(args.world));objectWorldState=objectWorldRoot.environments[objectWorldRoot.active_environment];objectWorldState.instances??=[];objectSelectedInstance=objectWorldState.active||null;objectWorldPendingSignature=null;$('object-environment').value=objectWorldRoot.active_environment;
    loadCreatorSettings(state.blockify);currentBlock=state.blockify.block?clone(state.blockify.block):null;
    blockView=new Viewport($('block-view'));assemblyView=new Viewport($('assembly-view'),{select:id=>{state.active_panel=id;state.selected_blocks=[];renderAssembly();drawBlockFront();commit()},grab:assemblyGrab,move:moveAssemblyPanel,commit:()=>commit()});blockView.background=assemblyView.background=[.035,.033,.031];blockView.reset(4,true);assemblyView.reset(6,true);
    objectTheatreView=new Viewport($('object-theatre-view'),{select:id=>{objectSelectedInstance=id;objectWorldState.active=id;refreshObjectTheatre()},deselect:()=>{if(objectPlacement)return;objectSelectedInstance=null;objectWorldState.active=null;status('object-theatre-status','Selection cleared. Orbit, pan, or select another placed object.');refreshObjectTheatre()},overlay:drawObjectTheatreHandles,grab:beginObjectTheatreMove,move:moveObjectTheatre,commit:finishObjectTheatreMove,canNavigate:()=>!objectPlacement&&!objectTheatreMove});objectTheatreArchitecture=theatreArchitecture(objectTheatreView,objectEnvironmentId(),{openPresentation:true});objectTheatreView.background=null;objectTheatreView.backgroundAlpha=0;objectTheatreView.camera=clone(objectWorldState.editor_camera||objectTheatreResetCamera());$('object-theatre-snap').checked=state.object_theatre_snap;refreshObjectStageSet();
    bindVoxelCreator();bindCompositionBoard();bindObjectTheatre();refreshCreatorUndo();
  }else{
    state.saved_asset=args.state.saved_asset||state.saved_asset;state.hidden_showcase_assets=args.state.hidden_showcase_assets||state.hidden_showcase_assets||[];for(const incoming of args.state.objects||[]){const local=state.objects.find(obj=>obj.id===incoming.id);if(local&&incoming.generated_asset)local.generated_asset=incoming.generated_asset}
    if(args.world){const incoming=normalizeEnvironmentRoot(args.world),previous=objectEnvironmentId(),merged=mergeEnvironmentRoots(objectWorldRoot,incoming),mergedSignature=objectWorldSignature(merged);objectWorldRoot=merged;if(mergedSignature===objectWorldPendingSignature)objectWorldPendingSignature=null;objectWorldState=objectWorldRoot.environments[objectWorldRoot.active_environment];$('object-environment').value=objectWorldRoot.active_environment;if(previous!==objectEnvironmentId())rebuildObjectArchitecture()}
    objectWorldState.instances??=[];if(!objectWorldState.instances.some(i=>i.id===objectSelectedInstance))objectSelectedInstance=objectWorldState.active||null;
  }
  const compatible=args.compatible||[];$('reconstruction-select').replaceChildren(new Option(compatible.length?'Choose cached mesh':'No compatible cached mesh',''),...compatible.map((ref,i)=>new Option(`Cached reconstruction ${i+1}`,ref)));$('voxelize-reconstruction').disabled=!compatible.length;
  if(sourceId!==args.source_id||first){sourceId=args.source_id||args.selected_ids?.[0]||Object.keys(images)[0];await changeSource()}
  await renderSourceCards(args);refreshExtractionControls();renderBlockViews();renderAssembly();await renderCompositionBoard();renderPartsShowcase();refreshObjectTheatre()
}

let worldAssets=new Map(),worldMeshData={},worldArchitectureData,worldMode='look',worldPreview=null,worldDragAsset=null;
let worldSceneImage,worldPhotoAspect=2.4,worldFilter='all',worldResizeObserver,worldTransformCommit;
const worldGaze={yaw:0,pitch:0,targetYaw:0,targetPitch:0,frame:0};
const worldAssetCache=new Map(),worldPatchCache=new Map();
function worldCommit(extra={}) {
  if(!worldState)return;
  worldState.mode=worldMode;worldState.zoom=worldState.zoom||1;
  post('streamlit:setComponentValue',{dataType:'json',value:{...eventMeta(),state:worldState,...extra}});
}
function photoCamera(yaw=0,pitch=0){
  const direction=[-Math.sin(yaw)*Math.cos(pitch),Math.cos(yaw)*Math.cos(pitch),-Math.sin(pitch)];
  return cameraFromEyeLook([0,0,0],direction);
}
function setPhotoCamera(yaw,pitch){worldGaze.yaw=yaw;worldGaze.pitch=pitch;worldView.camera=photoCamera(yaw,pitch);worldView.canvas.dataset.yaw=yaw.toFixed(4);worldView.canvas.dataset.pitch=pitch.toFixed(4);worldView.redraw()}
function animateWorldGaze(){
  worldGaze.frame=0;if(!worldView||worldMode!=='look')return;
  const yaw=worldGaze.yaw+(worldGaze.targetYaw-worldGaze.yaw)*.105;
  const pitch=worldGaze.pitch+(worldGaze.targetPitch-worldGaze.pitch)*.105;
  setPhotoCamera(yaw,pitch);
  if(Math.abs(worldGaze.targetYaw-yaw)>.00015||Math.abs(worldGaze.targetPitch-pitch)>.00015)worldGaze.frame=requestAnimationFrame(animateWorldGaze);
}
function targetWorldGaze(event){
  if(worldMode!=='look'||worldDragAsset)return;
  const rect=worldView.canvas.getBoundingClientRect(),x=clamp((event.clientX-rect.left)/rect.width*2-1,-1,1),y=clamp((event.clientY-rect.top)/rect.height*2-1,-1,1);
  worldGaze.targetYaw=x*(worldArchitectureData?.yawLimit||.07);worldGaze.targetPitch=y*(worldArchitectureData?.pitchLimit||.055);
  if(!worldGaze.frame)worldGaze.frame=requestAnimationFrame(animateWorldGaze);
}
function resetWorldGaze(){worldGaze.targetYaw=worldGaze.targetPitch=0;if(!worldGaze.frame)worldGaze.frame=requestAnimationFrame(animateWorldGaze)}
async function loadWorldAsset(asset) {
  if(!asset)return null;
  if(worldAssetCache.has(asset.id))return worldAssetCache.get(asset.id);
  const promise=(async()=>{
    if(asset.type==='color_sculpture'){
      const item=cubeBatchItem(worldView,asset.cubes||[]);
      const bottom=Math.min(...(asset.cubes||[[0,0,0,1]]).map(c=>c[2]-c[3]/2));
      return {...item,bottom,preview:'Cubes'};
    }
    if(asset.type==='color_poster'&&asset.image){
      const image=await loadImage(asset.image);
      return {mode:6,texture:worldView.texture(image),fitScale:[1,1],aspect:image.width/image.height,kind:'curved-poster',preview:image};
    }
    if(asset.type==='cutout'&&asset.image){
      const image=await loadImage(asset.image);
      return {mode:1,texture:worldView.texture(image),aspect:image.width/image.height,kind:'curved-cutout',preview:image};
    }
    if(asset.type==='reconstruction')return {web:false,preview:'Blender only'};
    return null;
  })();worldAssetCache.set(asset.id,promise);return promise;
}
async function worldItem(instance,preview=false) {
  const asset=worldAssets.get(instance.asset),loaded=await loadWorldAsset(asset);
  if(!loaded||loaded.web===false)return null;
  const architecture=worldArchitectureData;if(!architecture)return null;
  const angle=instance.angle||0,vertical=instance.vertical??.62,width=(instance.angularWidth||.18)*(instance.scale||1);
  if(asset.type==='color_sculpture'){
    const span=Math.max(...(asset.span||[4,4]),.5),factor=architecture.radius*width*.72/span;
    const position=cylinderPoint(angle,vertical,architecture.radius,architecture.height,1.05+(instance.surfaceOffset||.08));
    return {...loaded,id:preview?null:instance.id,position,scale:[factor,factor,factor],
      axes:axesFor([...(instance.rotation||[0,0,0]).slice(0,2),(instance.rotation?.[2]||0)-angle*180/Math.PI]),
      selected:!preview&&worldState.active===instance.id,opacity:preview?.48:1,assetType:asset.type};
  }
  const signature=[angle.toFixed(5),vertical.toFixed(5),width.toFixed(5),(instance.surfaceOffset||.08).toFixed(4),
    loaded.aspect.toFixed(4),architecture.radius.toFixed(3),architecture.height.toFixed(3)].join(':');
  const key=preview?'preview':instance.id;let cached=worldPatchCache.get(key);
  if(!cached||cached.signature!==signature){if(cached)worldView.gl.deleteBuffer(cached.mesh.buffer);
    cached={signature,mesh:worldView.mesh(curvedPatchGeometry(angle,vertical,width,loaded.aspect,architecture.radius,
      architecture.height,instance.surfaceOffset||.08))};worldPatchCache.set(key,cached)}
  return {...loaded,mesh:cached.mesh,id:preview?null:instance.id,position:[0,0,(instance.layer||0)*.002],scale:[1,1,1],
    axes:identity,selected:!preview&&worldState.active===instance.id,opacity:preview?.48:1,assetType:asset.type};
}
function releaseWorldArchitecture(){
  if(!worldArchitectureData)return;
  for(const item of worldArchitectureData.items||[])if(item.mesh)worldView.gl.deleteBuffer(item.mesh.buffer);
  if(worldArchitectureData.texture)worldView.gl.deleteTexture(worldArchitectureData.texture);
}
function refreshWorldArchitecture(force=false){
  if(!worldView||!worldSceneImage||!worldView.canvas.clientHeight)return;
  const aspect=worldView.canvas.clientWidth/worldView.canvas.clientHeight;
  const coverage=worldState.viewer?.coverage||104;
  if(!force&&worldArchitectureData&&Math.abs(worldPhotoAspect-aspect)<.025&&worldArchitectureData.coverageDegrees===coverage)return;
  releaseWorldArchitecture();worldPhotoAspect=aspect;worldArchitectureData=cylindricalPhotoArchitecture(worldView,worldSceneImage,aspect,coverage);
  worldArchitectureData.coverageDegrees=coverage;
  status('world-location',worldArchitectureData.disclosure);worldView.stageSet=worldArchitectureData.items;
  worldView.focal=worldArchitectureData.baseFocal*(worldState.zoom||1);
  for(const cached of worldPatchCache.values())worldView.gl.deleteBuffer(cached.mesh.buffer);worldPatchCache.clear();
}
async function refreshWorld() {
  if(!worldView)return;
  refreshWorldArchitecture();
  const token=++refreshToken,items=[];
  for(const instance of worldState.instances){const item=await worldItem(instance);if(item)items.push(item)}
  if(worldPreview){const preview=await worldItem(worldPreview,true);if(preview)items.push(preview)}
  if(token!==refreshToken)return;
  worldView.items=items;worldView.stageSet=worldArchitectureData?.items||[];worldView.focal=(worldArchitectureData?.baseFocal||1)*(worldState.zoom||1);worldView.redraw();
  refreshWorldControls();
}
function activeWorldInstance(){return worldState.instances.find(item=>item.id===worldState.active)}
function cameraFromEyeLook(eye,look){const delta=sub(look,eye),distance=Math.hypot(...delta)||1,direction=delta.map(v=>v/distance);return {yaw:Math.atan2(-direction[0],direction[1]),pitch:Math.asin(-direction[2]),distance,target:look}}
function setWorldMode(mode,save=true){
  worldMode=mode==='arrange'?'arrange':'look';worldState.mode=worldMode;worldView.walk=false;
  for(const value of ['look','arrange'])$(`mode-${value}`).setAttribute('aria-pressed',value===worldMode);
  status('world-mode-label',worldMode==='look'?'Look Around':'Arrange');
  status('world-hint',worldMode==='arrange'?'Drag a placed asset across the cylindrical surface or use exact controls.':'Move the pointer to turn your gaze · wheel for limited zoom');
  worldView.canvas.style.cursor=worldMode==='arrange'?'default':'crosshair';
  if(worldMode==='arrange')resetWorldGaze();
  $('arrange-panel').open=mode==='arrange';refreshWorld().catch(reportError);if(save)worldCommit();
}
function buildWorldTransforms(){
  const root=$('world-transforms');root.replaceChildren();
  const add=(label,key,input)=>{const field=document.createElement('label');field.textContent=label;input.dataset.key=key;input.oninput=()=>{const instance=activeWorldInstance();if(!instance)return;const value=Number(input.value);if(key==='angle')instance.angle=clamp(value,-50,50)*Math.PI/180;if(key==='vertical')instance.vertical=clamp(value,.04,.96);if(key==='angularWidth')instance.angularWidth=clamp(value,3,42)*Math.PI/180;if(key==='surfaceOffset')instance.surfaceOffset=clamp(value,.02,.8);if(key==='layer')instance.layer=clamp(Math.round(value),0,20);if(key==='rotation')instance.rotation[2]=clamp(value,-180,180);if(key==='scale')instance.scale=clamp(value,.25,2.5);refreshWorld().catch(reportError);clearTimeout(worldTransformCommit);worldTransformCommit=setTimeout(()=>worldCommit(),180)};input.onchange=()=>{clearTimeout(worldTransformCommit);worldCommit()};field.append(input);root.append(field)};
  const range=(min,max,step)=>{const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.step=step;return input};
  add('Angle (°)','angle',range(-50,50,.5));add('Vertical','vertical',range(.04,.96,.01));
  add('Angular Width (°)','angularWidth',range(3,42,.5));add('Surface Offset','surfaceOffset',range(.02,.8,.01));
  add('Layer Order','layer',range(0,20,1));add('Rotation','rotation',range(-180,180,1));add('Display Scale','scale',range(.25,2.5,.05));
}
function refreshWorldControls(){
  const select=$('world-objects'),signature=worldState.instances.map(item=>item.id+item.asset).join('|');
  if(select.dataset.signature!==signature){select.dataset.signature=signature;select.replaceChildren(new Option('No instance',''),...worldState.instances.map(item=>new Option(worldAssets.get(item.asset)?.name||'Placed asset',item.id)))}
  select.value=worldState.active||'';const instance=activeWorldInstance(),asset=worldAssets.get(instance?.asset);status('world-object-type',asset?asset.type.replaceAll('_',' '):'');
  for(const input of document.querySelectorAll('#world-transforms input')){const key=input.dataset.key;input.disabled=!instance;if(!instance){input.value='';continue}input.value=key==='angle'?(instance.angle||0)*180/Math.PI:key==='vertical'?instance.vertical:key==='angularWidth'?(instance.angularWidth||.18)*180/Math.PI:key==='surfaceOffset'?instance.surfaceOffset||.08:key==='layer'?instance.layer||0:key==='rotation'?instance.rotation[2]:instance.scale}
  $('world-duplicate').disabled=$('world-remove').disabled=!instance;
}
function raycastCylinder(event){
  const a=worldArchitectureData;if(!a)return null;const rect=worldView.canvas.getBoundingClientRect();
  const nx=((event.clientX-rect.left)/rect.width*2-1),ny=((event.clientY-rect.top)/rect.height*2-1),axes=worldView.cameraAxes();
  const ratio=rect.width/rect.height,side=nx*ratio/(2*worldView.focal),lift=-ny/(2*worldView.focal);
  const direction=norm(axes.forward.map((v,i)=>v+axes.right[i]*side+axes.up[i]*lift));
  const planar=Math.hypot(direction[0],direction[1]);if(planar<.001)return null;
  const t=a.radius/planar,point=direction.map(v=>v*t),angle=Math.atan2(point[0],point[1]),vertical=.5-point[2]/a.height;
  return {angle,vertical,valid:Math.abs(angle)<=a.coverage*.485&&vertical>=.02&&vertical<=.98};
}
function placementFor(asset,event){
  const defaults={angle:0,vertical:asset.type==='color_poster'?.43:asset.type==='cutout'?.61:.68,valid:asset.type!=='reconstruction'};
  if(!event)return defaults;const hit=raycastCylinder(event);return hit?{...hit,valid:hit.valid&&asset.type!=='reconstruction'}:{...defaults,valid:false};
}
async function placeWorldAsset(assetId,event){
  const asset=worldAssets.get(assetId),placement=placementFor(asset,event);if(!placement.valid){status('placement-status','Invalid surface for this asset type.');worldPreview=null;await refreshWorld();return}
  const instance={id:crypto.randomUUID(),asset:assetId,angle:placement.angle,vertical:placement.vertical,angularWidth:asset.type==='color_poster'?.24:.18,surfaceOffset:.08,layer:0,rotation:[0,0,0],scale:1};worldState.instances.push(instance);worldState.active=instance.id;worldPreview=null;setWorldMode('arrange');status('placement-status','Asset placed on the curved theatre surface.');await refreshWorld();worldCommit();
}
function drawCubeThumbnail(canvas,cubes){const ctx=canvas.getContext('2d'),w=canvas.width=180,h=canvas.height=180;ctx.fillStyle='#111';ctx.fillRect(0,0,w,h);const list=(cubes||[]).slice(0,700),extent=Math.max(1,...list.flatMap(c=>[Math.abs(c[0])+c[3],Math.abs(c[2])+c[3]])),s=58/extent;for(const c of [...list].sort((a,b)=>(a[1]+a[2])-(b[1]+b[2]))){const x=w/2+(c[0]-c[1])*.7*s,y=h*.68-(c[2]+(c[0]+c[1])*.22)*s,e=Math.max(1.2,c[3]*s);ctx.fillStyle=c[4]||'#999';ctx.fillRect(x-e/2,y-e/2,e,e)}ctx.strokeStyle='#b68b51';ctx.strokeRect(.5,.5,w-1,h-1)}
function drawMeshThumbnail(canvas,data){const ctx=canvas.getContext('2d'),w=canvas.width=180,h=canvas.height=180;ctx.fillStyle='#111';ctx.fillRect(0,0,w,h);const vertices=data?.vertices||[],faces=data?.faces||[];if(!vertices.length)return;const projected=vertices.map(v=>[v[0]-.35*v[1],v[2]+.18*v[1]]),xs=projected.map(v=>v[0]),ys=projected.map(v=>v[1]),span=Math.max(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys),.001),s=145/span,cx=(Math.max(...xs)+Math.min(...xs))/2,cy=(Math.max(...ys)+Math.min(...ys))/2;ctx.strokeStyle='#d7c29a';ctx.globalAlpha=.48;ctx.lineWidth=.55;for(const face of faces.slice(0,5000)){ctx.beginPath();face.forEach((i,n)=>{const p=projected[i];if(!p)return;const x=w/2+(p[0]-cx)*s,y=h/2-(p[1]-cy)*s;n?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();ctx.stroke()}ctx.globalAlpha=1}
function createAssetPreview(asset){const preview=document.createElement('div');preview.className='asset-preview';const cubes=assetCubes(asset);if(cubes.length){const canvas=document.createElement('canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`Complete voxel preview of ${asset.name}`);preview.append(canvas);drawCubeThumbnail(canvas,cubes)}else if((asset.type==='reconstruction'||asset.type==='reconstructed_mesh')&&worldMeshData[asset.mesh_ref]){const canvas=document.createElement('canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',`Mesh preview of ${asset.name}`);preview.append(canvas);drawMeshThumbnail(canvas,worldMeshData[asset.mesh_ref])}else if(asset.image||asset.fallback_image){const image=new Image();image.src=asset.image||asset.fallback_image;image.alt=`Complete preview of ${asset.name}`;if(asset.type==='cutout')preview.classList.add('checker');preview.append(image);if(!asset.image){const badge=document.createElement('span');badge.textContent='Source preview';preview.append(badge)}}else{preview.textContent='Preview unavailable'}return preview}
function renderAssetTray(){
  $('asset-tray').replaceChildren(...[...worldAssets.values()].map(asset=>{
    const card=document.createElement('article');card.className='asset-card';card.draggable=asset.type!=='reconstruction';card.dataset.id=asset.id;card.dataset.type=asset.type;card.hidden=worldFilter!=='all'&&worldFilter!==asset.type;
    const preview=createAssetPreview(asset),body=document.createElement('div');body.className='asset-card-body';
    const name=document.createElement('strong');name.textContent=asset.name;const type=document.createElement('small');type.textContent=asset.type.replaceAll('_',' ');const source=document.createElement('small');source.textContent=asset.source_name||'Saved project asset';const state=document.createElement('small');state.className='asset-status';state.textContent=asset.type==='reconstruction'?'Full mesh · Blender ready':asset.generation_status||'Web ready';
    const controls=document.createElement('div');controls.className='toolbar';const place=document.createElement('button');place.textContent='Place';place.disabled=asset.type==='reconstruction';place.onclick=()=>placeWorldAsset(asset.id).catch(reportError);const inspect=document.createElement('button');inspect.textContent='Preview';inspect.onclick=()=>card.classList.toggle('preview-open');const send=document.createElement('button');send.textContent='Send';send.title='Send to Blender';send.onclick=()=>worldCommit({send_blender:asset.id});const rename=document.createElement('button');rename.textContent='Rename';rename.onclick=()=>{const next=prompt('Asset name',asset.name);if(next?.trim()){asset.name=next.trim().slice(0,80);name.textContent=asset.name;worldCommit({asset_update:{id:asset.id,name:asset.name}})}};const remove=document.createElement('button');remove.textContent='Delete';remove.onclick=()=>{if(!confirm('Remove this asset and its theatre placements from this project? Original source files are kept.'))return;worldAssets.delete(asset.id);worldState.instances=worldState.instances.filter(item=>item.asset!==asset.id);if(!worldState.instances.some(item=>item.id===worldState.active))worldState.active=null;renderAssetTray();refreshWorld().catch(reportError);worldCommit({delete_asset:asset.id})};controls.append(place,inspect,send,rename,remove);body.append(name,type,source,state,controls);card.append(preview,body);
    card.ondragstart=event=>{worldDragAsset=asset.id;event.dataTransfer.setData('text/plain',asset.id);event.dataTransfer.effectAllowed='copy'};card.ondragend=()=>{worldDragAsset=null;worldPreview=null;refreshWorld().catch(reportError)};return card;
  }));
}
function renderAlbum(album){
  $('album').replaceChildren(...(album||[]).map(photo=>{const card=document.createElement('article');card.className='album-card';card.dataset.photoId=photo.id;const image=new Image();image.src=photo.image||'';image.alt=`Photograph ${photo.timestamp}`;const meta=document.createElement('small');meta.textContent=`${photo.timestamp} · ${(photo.zoom||1).toFixed(2)}× view`;const controls=document.createElement('div');controls.className='toolbar';const open=document.createElement('a');open.href=photo.image;open.download=`immersive-theatre-${photo.id}.png`;open.textContent='Download';const remove=document.createElement('button');remove.textContent='Delete';remove.onclick=()=>{if(!confirm('Delete this photograph from the project album? This removes only the managed album image.'))return;remove.disabled=true;remove.textContent='Deleting…';status('placement-status','Deleting photograph…');if(kind==='world'&&voxelState)voxelWorldCommit({delete_photo:photo.id});else worldCommit({delete_photo:photo.id})};controls.append(open,remove);card.append(image,meta,controls);return card}));
}
function captureWorld(){worldView.draw();const photo={image:worldView.canvas.toDataURL('image/png'),zoom:worldView.focal,camera:structuredClone(worldView.camera)};status('placement-status','Composed scene saved to the project album.');worldCommit({photo})}
async function recordWorldDemo(){
  const button=$('world-record'),canvas=worldView.canvas;
  if(!canvas.captureStream||typeof MediaRecorder==='undefined'){status('placement-status','This browser cannot record the WebGL view.');return}
  button.disabled=true;const previous=worldMode;setWorldMode('look',false);status('placement-status','Recording a short bounded camera turn…');
  const stream=canvas.captureStream(20),mime=MediaRecorder.isTypeSupported('video/webm;codecs=vp8')?'video/webm;codecs=vp8':'video/webm';
  const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:900000}),chunks=[];
  recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
  const finished=new Promise(resolve=>recorder.onstop=resolve);recorder.start(200);
  const duration=3600,start=performance.now(),limit=(worldArchitectureData?.yawLimit||.07)*.88;
  await new Promise(resolve=>{const tick=now=>{const t=Math.min(1,(now-start)/duration),phase=t*Math.PI*2;setPhotoCamera(Math.sin(phase)*limit,Math.sin(phase*2)*.018);worldView.draw();if(t<1)requestAnimationFrame(tick);else resolve()};requestAnimationFrame(tick)});
  recorder.stop();await finished;stream.getTracks().forEach(track=>track.stop());setPhotoCamera(0,0);
  const blob=new Blob(chunks,{type:mime}),download=$('world-record-download'),video=$('world-record-preview');
  if(download.href?.startsWith('blob:'))URL.revokeObjectURL(download.href);
  download.href=URL.createObjectURL(blob);download.download=`immersive-theatre-camera-demo-${new Date().toISOString().replaceAll(':','-')}.webm`;download.hidden=false;video.src=download.href;video.hidden=false;
  const reader=new FileReader();
  reader.onload=()=>{worldCommit({recording:{data:reader.result,mime:'video/webm'}});status('placement-status','Camera demonstration ready. Use Download latest recording to keep a local copy.');button.disabled=false;if(previous==='arrange')setWorldMode('arrange',false)};
  reader.onerror=()=>{status('placement-status','The camera demonstration could not be saved.');button.disabled=false};reader.readAsDataURL(blob);
}
function worldGrab(event){
  if(worldMode!=='arrange')return null;const id=worldView.pick(event.clientX,event.clientY);
  if(!id){worldState.active=null;refreshWorld().catch(reportError);return {empty:true}}
  worldState.active=id;const instance=activeWorldInstance();refreshWorld().catch(reportError);return {instance,start:[instance.angle,instance.vertical]};
}
function moveWorldAsset(handle,dx,dy){if(handle.empty||!handle.instance)return;const rect=worldView.canvas.getBoundingClientRect(),limit=(worldArchitectureData?.coverage||1.7)*.47;handle.instance.angle=clamp(handle.start[0]+dx/rect.width*(worldArchitectureData?.coverage||1.7),-limit,limit);handle.instance.vertical=clamp(handle.start[1]+dy/rect.height,.04,.96);refreshWorld().catch(reportError)}
function drawWorldHandles(){
  const canvas=$('world-handles'),rect=worldView.canvas.getBoundingClientRect(),ratio=Math.min(1.5,devicePixelRatio||1);if(canvas.width!==Math.round(rect.width*ratio)||canvas.height!==Math.round(rect.height*ratio)){canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio)}const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,rect.width,rect.height);if(worldMode!=='arrange')return;const instance=activeWorldInstance();if(!instance||!worldArchitectureData)return;const p=cylinderPoint(instance.angle,instance.vertical,worldArchitectureData.radius,worldArchitectureData.height,instance.surfaceOffset||.08),screen=worldView.project(p);ctx.strokeStyle='#f0d39d';ctx.lineWidth=1.5;ctx.setLineDash([5,4]);ctx.strokeRect(screen[0]-26,screen[1]-26,52,52);ctx.setLineDash([]);ctx.fillStyle='#f0d39d';ctx.beginPath();ctx.arc(screen[0],screen[1],4,0,Math.PI*2);ctx.fill();
}
function bindWorld(){
  for(const mode of ['look','arrange'])$(`mode-${mode}`).onclick=()=>setWorldMode(mode);
  $('world-reset').onclick=()=>{worldState.zoom=1;worldView.focal=(worldArchitectureData?.baseFocal||1);$('lens').value=1;status('lens-value','1.00×');setPhotoCamera(0,0);worldGaze.targetYaw=worldGaze.targetPitch=0;worldCommit()};
  $('world-fullscreen').onclick=async()=>{if(document.fullscreenElement)await document.exitFullscreen();else await $('world-shell').requestFullscreen()};
  $('world-objects').onchange=event=>{worldState.active=event.target.value||null;refreshWorld().catch(reportError);worldCommit()};
  $('world-duplicate').onclick=()=>{const source=activeWorldInstance();if(!source)return;const copy=structuredClone(source);copy.id=crypto.randomUUID();copy.angle=clamp(copy.angle+.045,-.8,.8);copy.layer=(copy.layer||0)+1;worldState.instances.push(copy);worldState.active=copy.id;refreshWorld().catch(reportError);worldCommit()};
  $('world-remove').onclick=()=>{worldState.instances=worldState.instances.filter(item=>item.id!==worldState.active);worldState.active=worldState.instances.at(-1)?.id||null;refreshWorld().catch(reportError);worldCommit()};
  $('camera-button').onclick=captureWorld;
  $('world-record').onclick=()=>recordWorldDemo().catch(reportError);
  $('lens').oninput=event=>{worldState.zoom=Number(event.target.value);status('lens-value',worldState.zoom.toFixed(2)+'×');worldView.focal=(worldArchitectureData?.baseFocal||1)*worldState.zoom;worldView.redraw()};$('lens').onchange=()=>worldCommit();
  $('cylinder-coverage').oninput=event=>{worldState.viewer.coverage=Number(event.target.value);status('coverage-value',`${event.target.value}°`);refreshWorldArchitecture(true);refreshWorld().catch(reportError)};$('cylinder-coverage').onchange=()=>worldCommit();
  for(const button of document.querySelectorAll('#asset-filters button'))button.onclick=()=>{worldFilter=button.dataset.filter;for(const item of document.querySelectorAll('#asset-filters button'))item.setAttribute('aria-pressed',item===button);renderAssetTray()};
  const canvas=$('world-view');canvas.ondragover=async event=>{event.preventDefault();const asset=worldAssets.get(worldDragAsset);if(!asset)return;const placement=placementFor(asset,event);worldPreview={id:'preview',asset:asset.id,angle:placement.angle,vertical:placement.vertical,angularWidth:asset.type==='color_poster'?.24:.18,surfaceOffset:.08,layer:0,rotation:[0,0,0],scale:1};status('placement-status',placement.valid?'Valid cylindrical surface placement':'This point or asset is unavailable for web placement');$('placement-status').className=placement.valid?'placement-preview':'placement-invalid';await refreshWorld()};canvas.ondrop=event=>{event.preventDefault();const id=event.dataTransfer.getData('text/plain')||worldDragAsset;worldDragAsset=null;placeWorldAsset(id,event).catch(reportError)};canvas.ondragleave=()=>{worldPreview=null;refreshWorld().catch(reportError)};
  canvas.addEventListener('pointerleave',resetWorldGaze);document.addEventListener('keydown',event=>{if(kind!=='world'||event.key!=='Escape')return;worldPreview=null;worldDragAsset=null;worldState.active=null;status('placement-status','');refreshWorld().catch(reportError)});window.addEventListener('blur',()=>{worldDragAsset=null;resetWorldGaze()});
}
async function showWorld(args,first){
  worldMeshData=args.meshes||{};worldAssets=new Map((args.assets||[]).map(asset=>[asset.id,asset]));
  if(first){
    worldState=args.state;worldState.instances??=[];worldState.album??=[];worldState.zoom=clamp(worldState.zoom||1,1,1.12);worldState.mode=worldState.mode==='arrange'?'arrange':'look';worldState.viewer??={coverage:104};worldState.viewer.coverage=clamp(worldState.viewer.coverage||104,88,118);worldState.photo_version=2;
    for(const instance of worldState.instances){if(instance.angle==null){instance.angle=((instance.anchor?.[0]??.5)-.5)*1.4;instance.vertical=instance.anchor?.[1]??.68}instance.angularWidth??=.18;instance.surfaceOffset??=.08;instance.layer??=0;instance.rotation??=[0,0,0];instance.scale??=1}
    worldView=new Viewport($('world-view'),{overlay:drawWorldHandles,grab:worldGrab,move:moveWorldAsset,commit:()=>worldCommit(),hover:targetWorldGaze,canNavigate:()=>false,wheel:event=>{worldState.zoom=clamp((worldState.zoom||1)+(event.deltaY<0?.015:-.015),1,1.12);worldView.focal=(worldArchitectureData?.baseFocal||1)*worldState.zoom;$('lens').value=worldState.zoom;status('lens-value',worldState.zoom.toFixed(2)+'×');worldView.redraw();worldCommit();return true}});
    setPhotoCamera(0,0);worldView.focal=worldState.zoom;worldSceneImage=args.scene_image?await loadImage(args.scene_image):null;if(!worldSceneImage)throw Error('The auditorium reference photograph is unavailable.');refreshWorldArchitecture(true);buildWorldTransforms();bindWorld();worldResizeObserver=new ResizeObserver(()=>{refreshWorldArchitecture();refreshWorld().catch(reportError)});worldResizeObserver.observe(worldView.canvas);
  }
  worldMode=worldState.mode==='arrange'?'arrange':'look';worldView.walk=false;worldView.focal=(worldArchitectureData?.baseFocal||1)*(worldState.zoom||1);$('lens').value=worldState.zoom;status('lens-value',worldState.zoom.toFixed(2)+'×');$('cylinder-coverage').value=worldState.viewer.coverage;status('coverage-value',`${worldState.viewer.coverage}°`);
  renderAssetTray();renderAlbum(args.album);await refreshWorld();setWorldMode(worldMode,false);
}

// V4 genuine voxel theatre. The cylinder viewer above remains only as a
// migration reader for saved coordinates; it is never shown by the dispatcher.
let voxelView,voxelArchitecture,voxelRootState,voxelState,voxelMode='explore',voxelGhost=null,voxelFilter='all';
let voxelEye=[0,-15.2,1.72],voxelYaw=0,voxelPitch=0,voxelFrame=0,voxelLast=0;
const voxelKeys=new Set(),voxelAssetCache=new Map();
let voxelPhysicalChest=null,voxelChestHovered=false,voxelChestOpen=0,voxelChestFrame=0,voxelHoverTime=0;
let voxelHand=null,voxelHandPoint=null,voxelHandExisting=null,voxelHandLastValid=null,voxelHandDepth=null,voxelHandRecovering=false;
let voxelTargetMode='object',voxelHandTarget=null,voxelBlockTarget=null,voxelBlockSelected=null,voxelHeldBlock=null,voxelInventoryTarget=null,voxelGrabOffset=null;
let voxelWalkArmed=false,voxelKeyboardFallback=false,voxelCollision='clear';
let voxelControllerState='click-to-walk',voxelReceivedCodes=[],voxelSelectedAsset=null;
let voxelCarrySource=null,voxelAssetDrag=null,voxelSuppressCardClickUntil=0;
let voxelCurtainTarget=null,voxelCurtainHeld=null,voxelCurtainItems=new Map(),voxelSeated=null,voxelMapLast=0;
let voxelObjectDrag=null,voxelTrashHover=false,voxelTrashUndo=null,voxelTrashUndoTimer=0;
const voxelEditCache=new Map();
let voxelBlockHighlightCache=null;
const voxelEnvironmentId=()=>voxelRootState?.active_environment||'grand-theatre';
const currentVoxelLayout=()=>theatreLayout(voxelEnvironmentId());
const physicalChestPosition=()=>currentVoxelLayout().chest;
function voxelWorldCommit(extra={}){if(!voxelRootState||!voxelState)return;const environmentId=voxelEnvironmentId();voxelState.camera={eye:voxelEye,yaw:voxelYaw,pitch:voxelPitch};voxelState.mode=voxelMode;voxelRootState.environments[environmentId]=voxelState;const worldUpdate=touchEnvironment(voxelRootState,environmentId);cacheEnvironmentRoot(voxelRootState);post('streamlit:setComponentValue',{dataType:'json',value:{...eventMeta(),state:voxelRootState,world_update:worldUpdate,...extra}})}
function assetCubes(asset){
  if(asset.type==='color_sculpture'||asset.type==='reconstructed_voxel_object')return asset.cubes||[];
  if(!['block_panel','panel_assembly'].includes(asset.type))return [];
  const cubes=[];for(const panel of asset.panels||[]){const transform=panel.transform||{position:[0,0,0],rotation:[0,0,0],scale:1},axes=axesFor(transform.rotation||[0,0,0]),scale=transform.scale||1;for(const cube of panel.blocks||[]){const point=applyAxes(axes,cube.slice(0,3).map(v=>v*scale)).map((v,i)=>v+(transform.position?.[i]||0));cubes.push([...point,cube[3]*scale,cube[4]])}}return cubes;
}
function loadVoxelAsset(asset){if(voxelAssetCache.has(asset.id))return voxelAssetCache.get(asset.id);const cubes=assetCubes(asset);if(!cubes.length){voxelAssetCache.set(asset.id,null);return null}const item=cubeBatchItem(voxelView,cubes),minZ=Math.min(...cubes.map(c=>c[2]-c[3]/2)),span=Math.max(...cubes.flatMap(c=>[Math.abs(c[0])+c[3],Math.abs(c[1])+c[3],Math.abs(c[2])+c[3]]),1);const loaded={...item,minZ,span,cubes};voxelAssetCache.set(asset.id,loaded);return loaded}
function voxelFloorHeight(x,y,currentZ=1.7,layout=currentVoxelLayout()){
  const s=layout.seating,b=layout.balcony;
  const stair=voxelStairFloor(x,y,currentZ,layout);if(stair!=null)return stair;
  if(y>layout.stage.y[0])return layout.stage.floor;
  if(y<s.rowStart-s.rowPitch*.72)return 0;
  if(Math.abs(x)>=b.xInner&&Math.abs(x)<=b.xOuter&&y>b.yMin&&y<b.yMax&&currentZ>4.5)return layout.balconies[1].floor;
  if(Math.abs(x)>=b.xInner&&Math.abs(x)<=b.xOuter&&y>b.yMin&&y<b.yMax&&currentZ>2.3)return layout.balconies[0].floor;
  const row=clamp(Math.round((y-s.rowStart)/s.rowPitch),0,s.rowCount-1);
  return voxelSeatFloor(row,layout);
}
function setVoxelCamera(){const cp=Math.cos(voxelPitch),forward=[Math.sin(voxelYaw)*cp,Math.cos(voxelYaw)*cp,Math.sin(voxelPitch)],target=voxelEye.map((v,i)=>v+forward[i]);voxelView.camera={yaw:-voxelYaw,pitch:-voxelPitch,distance:1,target};voxelView.redraw();drawVoxelFloorPlan()}
function clearVoxelKeys(){voxelKeys.clear();updateVoxelDiagnostics()}
function voxelTyping(){const target=document.activeElement;return Boolean(target?.matches?.('input,textarea,select,[contenteditable="true"]'))}
function voxelBlocked(x,y,z=voxelEye[2]){
  const r=.28,layout=currentVoxelLayout(),s=layout.seating,bounds=layout.bounds;if(x<bounds.x[0]+.35+r||x>bounds.x[1]-.35-r||y<bounds.y[0]+.35+r||y>bounds.y[1]-.35-r)return true;
  // Foyer plinths and the physical Chest are solid.
  for(const [px,py] of layout.plinths||[])if(Math.abs(x-px)<1.05+r&&Math.abs(y-py)<1.05+r)return true;
  const chest=physicalChestPosition();if(Math.abs(x-chest[0])<1+r&&Math.abs(y-chest[1])<.75+r)return true;
  const columns=layout.collisionColumns;if(columns&&z<columns.height+1.7)for(const side of [-1,1])for(const columnY of columns.ys)if(Math.abs(x-side*columns.x)<columns.width/2+r&&Math.abs(y-columnY)<columns.width/2+r)return true;
  // Each visible chair is a real obstacle; the wider row gaps, seat gaps and
  // centre/side aisles remain traversable with the .56 m player collider.
  for(const seat of voxelSeatCenters(layout))if(z<seat.floor+1.62&&Math.abs(x-seat.x)<s.seatWidth/2+r&&Math.abs(y-seat.y)<s.seatDepth/2+r)return true;
  for(const table of voxelGroundTables(layout))if(z<table.floor+1.45&&Math.abs(x-table.x)<table.size/2+r&&Math.abs(y-table.y)<table.size/2+r)return true;
  const b=layout.balcony;
  for(const seat of voxelBalconySeatCenters(null,layout))if(Math.abs(z-(seat.floor+1.7))<1.35&&Math.abs(x-seat.x)<b.seatWidth/2+r&&Math.abs(y-seat.y)<b.seatDepth/2+r)return true;
  for(const table of voxelBalconyTables(null,layout))if(Math.abs(z-(table.floor+1.7))<1.35&&Math.abs(x-table.x)<b.tableSize/2+r&&Math.abs(y-table.y)<b.tableSize/2+r)return true;
  // Stair rails are physical at the same edges as the visible block rails.
  for(const route of layout.stairs||[]){
    if(y<route.y0-.1||y>route.y1+.38||z<route.z0+1.0||z>route.z1+2.0)continue;
    if(y>route.y1-.05){const outerX=route.x+route.side*(route.width/2+.07);if(Math.abs(x-outerX)<r+.08)return true}
    else{const edgeDistance=Math.abs(Math.abs(x-route.x)-route.width/2);if(edgeDistance<r+.08)return true}
  }
  // Gallery parapets are visible geometry and must also be physical. Keep an
  // elevated player on the side deck instead of allowing an abrupt fall into
  // the stalls; the rear stair zone remains the intended level transition.
  if(z>2.3&&y>b.yMin&&y<b.yMax&&Math.abs(x)<b.xInner+r+.04)return true;
  // Curtains remain solid at their current gathered widths.
  if(layout.hasCurtains&&y>layout.stage.curtainY-.35&&y<layout.stage.curtainY+.35&&z<layout.curtain.height[1]){
    const left=curtainInnerX('left'),right=curtainInnerX('right');
    if(x>=-layout.curtain.outer-r&&x<=left+r)return true;
    if(x<=layout.curtain.outer+r&&x>=right-r)return true;
  }
  // Proscenium towers and side balcony structure.
  if(y>3.55&&y<5.15&&Math.abs(x)>7.45)return true;
  // Side stair flights and balcony decks are intentionally traversable. The
  // perimeter bound above supplies the outer wall collision.
  return false;
}
function validVoxelMove(next){
  const bounds=currentVoxelLayout().bounds,desired=[clamp(next[0],bounds.x[0]+.5,bounds.x[1]-.5),clamp(next[1],bounds.y[0]+.5,bounds.y[1]-.5),next[2]],current=[...voxelEye];
  voxelCollision='clear';
  if(voxelBlocked(desired[0],desired[1],current[2])){
    voxelCollision='blocked by theatre geometry · axis slide attempted';
    const xOnly=!voxelBlocked(desired[0],current[1],current[2]),yOnly=!voxelBlocked(current[0],desired[1],current[2]);
    desired[0]=xOnly?desired[0]:current[0];desired[1]=yOnly?desired[1]:current[1];
    if(!xOnly&&!yOnly)voxelCollision='movement rejected · both horizontal axes blocked';
  }
  const floor=voxelFloorHeight(desired[0],desired[1],current[2]);desired[2]=floor+1.7;return desired;
}
function resolveVoxelSpawn(position){
  const layout=currentVoxelLayout(),bounds=layout.bounds,spawn=layout.spawn,start=[clamp(Number(position?.[0])||spawn[0],bounds.x[0]+.7,bounds.x[1]-.7),clamp(Number(position?.[1])||spawn[1],bounds.y[0]+.7,bounds.y[1]-.7),Number(position?.[2])||spawn[2]];
  if(!voxelBlocked(start[0],start[1],start[2])){start[2]=voxelFloorHeight(start[0],start[1],start[2])+1.7;return start}
  for(let radius=.5;radius<=6;radius+=.5)for(let step=0;step<16;step++){const angle=step*Math.PI/8,x=clamp(start[0]+Math.cos(angle)*radius,bounds.x[0]+.7,bounds.x[1]-.7),y=clamp(start[1]+Math.sin(angle)*radius,bounds.y[0]+.7,bounds.y[1]-.7);if(!voxelBlocked(x,y,start[2])){voxelCollision='saved spawn was inside geometry · moved to nearest clear floor';return[x,y,voxelFloorHeight(x,y,start[2])+1.7]}}
  voxelCollision='saved spawn invalid · reset to entrance';return[spawn[0],spawn[1],voxelFloorHeight(spawn[0],spawn[1],spawn[2])+1.7]
}
function voxelControllerMode(){
  if(voxelCurtainHeld)return'curtain-paused';
  if(voxelGhost||voxelHeldBlock)return'placement-paused';
  if(voxelSeated)return'seated-view';
  if(!$('voxel-chest').classList.contains('is-closed'))return'chest-paused';
  if(voxelMode!=='explore')return'arrange';
  if(!voxelWalkArmed)return'click-to-walk';
  if(document.pointerLockElement===voxelView?.canvas)return'pointer-lock';
  if(voxelKeyboardFallback&&document.activeElement===voxelView?.canvas)return'keyboard-fallback';
  return'paused-focus';
}
function voxelInputActive(){const mode=voxelControllerMode();return mode==='pointer-lock'||mode==='keyboard-fallback'}
function recordVoxelCode(code){voxelReceivedCodes.push(code);voxelReceivedCodes=voxelReceivedCodes.slice(-8)}
function updateVoxelDiagnostics(){if(!$('world-debug'))return;voxelControllerState=voxelControllerMode();status('debug-focus',`Keyboard focus: ${document.activeElement===voxelView?.canvas?'theatre canvas':document.hasFocus()?'component control':'lost'}`);status('debug-lock',`Pointer lock: ${document.pointerLockElement===voxelView?.canvas?'locked':voxelKeyboardFallback?'fallback':'released'}`);status('debug-controller',`Controller: ${voxelControllerState}`);status('debug-received',`Received codes: ${voxelReceivedCodes.join(', ')||'none'}`);status('debug-keys',`Held keys: ${[...voxelKeys].join(', ')||'none'}`);status('debug-position',`Player: ${voxelEye.map(v=>v.toFixed(2)).join(', ')}`);status('debug-collision',`Collision: ${voxelCollision}`)}
function voxelWalk(now){const elapsed=Math.min(1,(now-(voxelLast||now))/1000);voxelLast=now;if(voxelInputActive()&&!voxelSeated){
  const forward=[Math.sin(voxelYaw),Math.cos(voxelYaw),0],right=[Math.cos(voxelYaw),-Math.sin(voxelYaw),0],speed=(voxelKeys.has('ShiftLeft')||voxelKeys.has('ShiftRight'))?4.2:2.5;let dx=0,dy=0;if(voxelKeys.has('KeyW'))dy+=1;if(voxelKeys.has('KeyS'))dy-=1;if(voxelKeys.has('KeyD'))dx+=1;if(voxelKeys.has('KeyA'))dx-=1;if(dx||dy){const length=Math.hypot(dx,dy);let remaining=elapsed;while(remaining>0){const step=Math.min(.04,remaining),next=voxelEye.map((v,i)=>v+(forward[i]*dy+right[i]*dx)/length*speed*step);voxelEye=validVoxelMove(next);remaining-=step}setVoxelCamera()}}
  updatePhysicalChestPrompt();updateVoxelDiagnostics();
  voxelFrame=requestAnimationFrame(voxelWalk)}
function updateWalkControl(){const button=$('enter-theatre');if(!button)return;const active=document.pointerLockElement===voxelView?.canvas||voxelKeyboardFallback&&voxelWalkArmed;button.textContent=active?'Walking':'Resume Walking';button.classList.toggle('is-active',active);button.setAttribute('aria-label',active?'Walking active; click to restore pointer lock':'Resume first-person walking')}
function pauseVoxelInput(message='Walking paused. Choose Resume Walking to continue.'){voxelWalkArmed=false;voxelKeyboardFallback=false;clearVoxelKeys();if(document.pointerLockElement)document.exitPointerLock();status('world-hint',message);$('world-view').closest('.voxel-world-view')?.classList.remove('pointer-locked');updateWalkControl();updateVoxelDiagnostics()}
function setVoxelMode(mode,save=true){voxelMode=mode==='arrange'?'arrange':'explore';if(voxelState)voxelState.mode=voxelMode;if(voxelMode==='arrange')pauseVoxelInput('Arrange mode · camera orbit is separate from object editing.');for(const name of ['look','arrange'])$(`mode-${name}`).setAttribute('aria-pressed',(name==='arrange')===(voxelMode==='arrange'));status('world-mode-label',voxelMode==='arrange'?'Arrange':'Explore');if(voxelMode==='explore'&&document.pointerLockElement!==voxelView.canvas)status('world-hint','Choose Resume Walking, then use WASD and the mouse.');$('arrange-panel').open=voxelMode==='arrange';voxelView.walk=false;updateWalkControl();refreshVoxelWorld();if(save)voxelWorldCommit()}
function instanceCubes(instance){const asset=worldAssets.get(instance.asset),base=assetCubes(asset||{});if(!instance.block_edits)return base;return base.map((cube,index)=>{const edit=instance.block_edits[index];return edit?.position?[...edit.position,cube[3],cube[4]]:cube})}
function voxelInstanceItem(instance,ghost=false){const asset=worldAssets.get(instance.asset),loaded=asset&&loadVoxelAsset(asset);if(!loaded)return null;let geometry=loaded;if(instance.block_edits&&Object.keys(instance.block_edits).length){const signature=JSON.stringify(instance.block_edits),cached=voxelEditCache.get(instance.id);if(cached?.signature===signature)geometry=cached.item;else{geometry={...cubeBatchItem(voxelView,instanceCubes(instance)),cubes:instanceCubes(instance),minZ:loaded.minZ,span:loaded.span};voxelEditCache.set(instance.id,{signature,item:geometry})}}return {...geometry,id:ghost?null:instance.id,position:instance.position||[0,0,0],scale:Array(3).fill(instance.scale||1),axes:axesFor(instance.rotation||[0,0,0]),selected:!ghost&&(instance.id===voxelState.active||instance.id===voxelHandTarget),opacity:ghost?(instance.valid===false ? .22 : .48):1,material:{roughness:asset.roughness??.62,metal:asset.metallic??0}}}
function buildPhysicalChest(){
  const position=physicalChestPosition();
  const base=[],lid=[],edge=.28;
  for(let x=-3;x<=3;x++)for(let y=-2;y<=2;y++)for(let z=-1;z<=1;z++)if(Math.abs(x)===3||Math.abs(y)===2||z===-1)base.push([x*edge,y*edge,z*edge,edge*.96,(x+y+z)%3?'#7a4728':'#98603a']);
  for(let x=-3;x<=3;x++)for(let y=-2;y<=2;y++)for(let z=0;z<=1;z++)if(Math.abs(x)===3||Math.abs(y)===2||z===1)lid.push([x*edge,y*edge,.48+z*edge,edge*.96,(x+y)%3?'#8c542e':'#ad7344']);
  for(let x=-1;x<=1;x++)lid.push([x*edge,-.58,.62,edge*.9,'#c89b4d']);
  const baseItem=cubeBatchItem(voxelView,base),lidItem=cubeBatchItem(voxelView,lid);
  voxelPhysicalChest={base:{...baseItem,id:'physical-chest',position,scale:[1,1,1],material:{roughness:.68,metal:0}},lid:{...lidItem,id:'physical-chest-lid',position,scale:[1,1,1],material:{roughness:.62,metal:.08}}};
}
function physicalChestItems(){if(!voxelPhysicalChest)return[];const selected=voxelChestHovered||voxelChestOpen>.05;voxelPhysicalChest.base.selected=selected;voxelPhysicalChest.lid.selected=selected;voxelPhysicalChest.lid.axes=axesFor([-58*voxelChestOpen,0,0]);return[voxelPhysicalChest.base,voxelPhysicalChest.lid]}
function curtainAmount(side){return clamp(Number(voxelState?.curtains?.[side])||0,0,1)}
function curtainInnerX(side){const direction=side==='left'?-1:1;return direction*currentVoxelLayout().curtain.track*curtainAmount(side)}
function curtainCubes(side){
  return voxelCurtainCubes(side,curtainAmount(side),currentVoxelLayout());
}
function curtainItem(side){
  const amount=curtainAmount(side),signature=amount.toFixed(4),cubes=curtainCubes(side),id=`curtain-${side}`,selected=voxelCurtainTarget===side||voxelCurtainHeld?.side===side;
  let item=voxelCurtainItems.get(side);
  if(!item){item={...cubeBatchItem(voxelView,cubes),id,position:[0,0,0],scale:[1,1,1],axes:axesFor([0,0,0]),signature};voxelCurtainItems.set(side,item)}
  else if(item.signature!==signature){const values=new Float32Array(cubes.length*8);cubes.forEach(([x,y,z,edge,hex],i)=>values.set([x,y,z,edge,...hexRGB(hex),1],i*8));voxelView.gl.bindBuffer(voxelView.gl.ARRAY_BUFFER,item.batch.buffer);voxelView.gl.bufferData(voxelView.gl.ARRAY_BUFFER,values,voxelView.gl.DYNAMIC_DRAW);item.batch.values=values;item.batch.count=cubes.length;item.signature=signature}
  item.selected=selected;item.material={roughness:.86,metal:.02};return item;
}
function beginCurtainDrag(side,source='mouse',point=null){
  if(!currentVoxelLayout().hasCurtains||!['left','right'].includes(side)||voxelGhost||voxelHeldBlock)return null;
  const planePoint=point&&rayPlane(voxelScreenRay(point.x,point.y),1,currentVoxelLayout().stage.curtainY);
  voxelCurtainHeld={side,source,start:curtainAmount(side),offset:planePoint?curtainInnerX(side)-planePoint[0]:0};
  pauseVoxelInput(`${side==='left'?'Left':'Right'} curtain grabbed · mouse-look and placement are paused.`);refreshVoxelWorld();return voxelCurtainHeld;
}
function moveCurtainDrag(dx,point=null){
  if(!voxelCurtainHeld)return;
  const layout=currentVoxelLayout(),side=voxelCurtainHeld.side,direction=side==='left'?-1:1,track=layout.curtain.track;
  let amount;
  if(point){const hit=rayPlane(voxelScreenRay(point.x,point.y),1,layout.stage.curtainY);if(!hit)return;amount=direction*(hit[0]+voxelCurtainHeld.offset)/track}
  else amount=voxelCurtainHeld.start+direction*dx/Math.max(260,voxelView.canvas.clientWidth*.42);
  voxelState.curtains[side]=clamp(amount,0,1);refreshVoxelWorld(true);status('placement-status',`${side==='left'?'Left':'Right'} curtain · ${Math.round(voxelState.curtains[side]*100)}% open`);
}
function finishCurtainDrag(cancel=false){if(!voxelCurtainHeld)return;if(cancel)voxelState.curtains[voxelCurtainHeld.side]=voxelCurtainHeld.start;const side=voxelCurtainHeld.side;voxelCurtainHeld=null;refreshVoxelWorld();status('placement-status',cancel?'Curtain movement cancelled.':`${side==='left'?'Left':'Right'} curtain released.`);if(!cancel)voxelWorldCommit()}
function mouseCurtainGrab(event){const id=voxelView.pick(event.clientX,event.clientY);if(!id?.startsWith('curtain-'))return null;return beginCurtainDrag(id.slice(8),'mouse',{x:event.clientX,y:event.clientY})}
function mouseCurtainMove(handle,dx){if(handle===voxelCurtainHeld)moveCurtainDrag(dx)}
function mapWorldToCanvas(x,y,canvas){const b=currentVoxelLayout().bounds;return[(x-b.x[0])/(b.x[1]-b.x[0])*canvas.width,canvas.height-(y-b.y[0])/(b.y[1]-b.y[0])*canvas.height]}
function mapCanvasToWorld(clientX,clientY){const canvas=$('floor-plan-canvas'),rect=canvas.getBoundingClientRect(),b=currentVoxelLayout().bounds;return[b.x[0]+clamp((clientX-rect.left)/rect.width,0,1)*(b.x[1]-b.x[0]),b.y[1]-clamp((clientY-rect.top)/rect.height,0,1)*(b.y[1]-b.y[0])]}
function drawVoxelFloorPlan(force=false){
  const canvas=$('floor-plan-canvas');if(!canvas||!voxelState)return;const now=performance.now();if(!force&&now-voxelMapLast<24)return;voxelMapLast=now;
  const ctx=canvas.getContext('2d'),layout=currentVoxelLayout(),level=$('floor-plan-level')?.value||'stalls',to=(x,y)=>mapWorldToCanvas(x,y,canvas),rect=(x0,y0,x1,y1,color)=>{const a=to(x0,y0),b=to(x1,y1);ctx.fillStyle=color;ctx.fillRect(Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]))};
  ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#15110e';ctx.fillRect(0,0,canvas.width,canvas.height);
  rect(layout.bounds.x[0]+.4,layout.bounds.y[0]+.4,layout.bounds.x[1]-.4,layout.bounds.y[1]-.4,'#2c251f');
  if(level==='stalls'){
    rect(-layout.seating.centreAisleHalf,layout.seating.rowStart-1.5,layout.seating.centreAisleHalf,layout.stage.y[0]-.6,'#69563e');rect(layout.bounds.x[0]+.5,layout.seating.rowStart-1.5,-layout.seating.sideAisleInner,layout.stage.y[0]-.6,'#544633');rect(layout.seating.sideAisleInner,layout.seating.rowStart-1.5,layout.bounds.x[1]-.5,layout.stage.y[0]-.6,'#544633');
    rect(layout.stage.x[0],layout.stage.y[0],layout.stage.x[1],layout.stage.y[1],'#785238');
    for(const table of voxelGroundTables(layout)){const p=to(table.x,table.y);ctx.fillStyle='#d5ae68';ctx.fillRect(p[0]-4,p[1]-4,8,8)}
    for(const seat of voxelSeatCenters(layout)){const p=to(seat.x,seat.y);ctx.fillStyle='#a67a4b';ctx.fillRect(p[0]-3,p[1]-3,6,6);if(layout.kind==='opera'){const back=to(seat.x,seat.y+seat.facing*.24);ctx.strokeStyle='#351a12';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(back[0]-3,back[1]);ctx.lineTo(back[0]+3,back[1]);ctx.stroke()}}
    if(layout.hasCurtains){const cy=layout.stage.curtainY,left=to(curtainInnerX('left'),cy),right=to(curtainInnerX('right'),cy),lo=to(-layout.curtain.outer,cy),ro=to(layout.curtain.outer,cy);ctx.strokeStyle='#df263d';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(lo[0],lo[1]);ctx.lineTo(left[0],left[1]);ctx.moveTo(right[0],right[1]);ctx.lineTo(ro[0],ro[1]);ctx.stroke()}
  }else{
    const b=layout.balcony;rect(-b.xOuter,b.yMin,-b.xInner,b.yMax,'#665641');rect(b.xInner,b.yMin,b.xOuter,b.yMax,'#665641');
    const opening=b.openings?.[level];if(opening){rect(-b.xOuter,opening[0],-b.stairwellSplit,opening[1],'#15110e');rect(b.stairwellSplit,opening[0],b.xOuter,opening[1],'#15110e')}
    rect(-b.xOuter,b.yMin,-b.xOuter+.7,b.yMax,'#8b7658');rect(b.xOuter-.7,b.yMin,b.xOuter,b.yMax,'#8b7658');
    for(const seat of voxelBalconySeatCenters(level,layout)){const p=to(seat.x,seat.y);ctx.fillStyle='#a67a4b';ctx.fillRect(p[0]-4,p[1]-3,8,6)}
    for(const table of voxelBalconyTables(level,layout)){const p=to(table.x,table.y);ctx.fillStyle='#d5ae68';ctx.beginPath();ctx.arc(p[0],p[1],3,0,Math.PI*2);ctx.fill()}
    ctx.fillStyle='#c89a56';ctx.font='11px system-ui';ctx.fillText((layout.balconies.find(item=>item.id===level)?.label||level).toUpperCase(),8,16)
  }
  // Stair routes are derived from the same layout used by visible geometry and
  // collision, so the minimap remains aligned after architectural changes.
  ctx.lineCap='round';for(const route of layout.stairs||[]){const a=to(route.x,route.y0),b=to(route.x,route.y1),active=level==='stalls'?route.z0===0:level==='balcony-1'?route.z0===0||route.z0===layout.balconies[0].floor:route.z1===layout.balconies[1].floor;if(!active)continue;ctx.strokeStyle='#d6a55b';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();ctx.fillStyle='#f0d7a0';ctx.beginPath();ctx.arc(b[0],b[1],3,0,Math.PI*2);ctx.fill()}
  const player=to(voxelEye[0],voxelEye[1]);ctx.fillStyle='#fff3c4';ctx.beginPath();ctx.arc(player[0],player[1],4,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#ff334b';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(player[0],player[1]);ctx.lineTo(player[0]+Math.sin(voxelYaw)*13,player[1]-Math.cos(voxelYaw)*13);ctx.stroke();
}
function rejectMap(message){status('floor-plan-status',message);const map=$('floor-plan');map.classList.remove('is-rejected');void map.offsetWidth;map.classList.add('is-rejected')}
function teleportFromFloorPlan(event){
  event.preventDefault();event.stopPropagation();if(voxelCurtainHeld||voxelGhost||voxelHeldBlock)return rejectMap('Release or cancel the held item before moving.');
  const [x,y]=mapCanvasToWorld(event.clientX,event.clientY),level=$('floor-plan-level').value,layout=currentVoxelLayout();
  if(level==='stalls'){
    const seat=voxelSeatCenters(layout).find(item=>Math.abs(x-item.x)<layout.seating.seatWidth*.7&&Math.abs(y-item.y)<layout.seating.seatDepth*.8);
    if(seat){const target=layout.kind==='opera'?[seat.x,seat.y-seat.facing*layout.seating.chairOffset]:layout.stageSight,dx=target[0]-seat.x,dy=target[1]-seat.y,standX=Math.abs(seat.x)<2?0:seat.side*(layout.seating.sideAisleInner-.45);voxelEye=[seat.x,seat.y-.08,seat.floor+1.14];voxelYaw=Math.atan2(dx,dy);voxelPitch=-.04;voxelSeated={seat,stand:[standX,seat.y,voxelFloorHeight(standX,seat.y)+1.7]};$('floor-plan-stand').hidden=false;status('floor-plan-status',layout.kind==='opera'?`${seat.label} seated view, facing its tea table.`:`Row ${seat.row+1} seated view, facing the stage.`);pauseVoxelInput('Seated view · look around with the mouse or choose Stand Up.');setVoxelMode('explore',false);voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});setVoxelCamera();voxelWorldCommit();return}
    const probeZ=voxelFloorHeight(x,y)+1.7;if(voxelBlocked(x,y,probeZ))return rejectMap('That location is occupied or inaccessible.');voxelEye=[x,y,probeZ];
  }else{
    const balcony=layout.balconies.find(item=>item.id===level),b=layout.balcony;if(!balcony||Math.abs(x)<b.xInner||Math.abs(x)>b.xOuter||y<b.yMin||y>b.yMax||voxelBalconyOpening(x,y,level,layout))return rejectMap('Choose a highlighted balcony deck, not a stairwell opening.');
    const seat=voxelBalconySeatCenters(level,layout).find(item=>Math.abs(x-item.x)<b.seatWidth*.72&&Math.abs(y-item.y)<b.seatDepth*.85);
    if(seat){const stage=layout.stageSight,dx=stage[0]-seat.x,dy=stage[1]-seat.y;voxelEye=[seat.x,seat.y-.04,seat.floor+1.36];voxelYaw=Math.atan2(dx,dy);voxelPitch=-.02;voxelSeated={seat,stand:[seat.side*(b.xOuter-.38),seat.y,seat.floor+1.7]};$('floor-plan-stand').hidden=false;status('floor-plan-status',`Seated in ${seat.label} section ${seat.box+1}, facing the stage.`);pauseVoxelInput('Seated balcony view · look around with the mouse or choose Stand Up.');setVoxelMode('explore',false);voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});setVoxelCamera();voxelWorldCommit();return}
    const probeZ=balcony.floor+1.7;if(voxelBlocked(x,y,probeZ))return rejectMap('That balcony location is occupied. Choose an aisle or seat.');voxelEye=[x,y,probeZ];voxelYaw=Math.atan2(-x,6-y);
  }
  voxelSeated=null;$('floor-plan-stand').hidden=true;voxelYaw=0;voxelPitch=0;status('floor-plan-status','Moved to a walkable floor. WASD is ready.');setVoxelMode('explore',false);voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});setVoxelCamera();voxelWorldCommit();
}
function standFromSeat(){if(!voxelSeated)return;const destination=voxelSeated.stand,stage=currentVoxelLayout().stageSight;voxelSeated=null;$('floor-plan-stand').hidden=true;voxelEye=resolveVoxelSpawn(destination);voxelYaw=Math.atan2(stage[0]-voxelEye[0],stage[1]-voxelEye[1]);voxelPitch=0;setVoxelMode('explore',false);voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});status('floor-plan-status','Standing in a clear aisle, facing the stage. WASD is ready.');setVoxelCamera();voxelWorldCommit()}
function bindVoxelFloorPlan(){const map=$('floor-plan'),canvas=$('floor-plan-canvas');for(const type of ['pointerdown','pointermove','pointerup','wheel','dblclick'])map.addEventListener(type,event=>event.stopPropagation());canvas.addEventListener('click',teleportFromFloorPlan);$('floor-plan-level').onchange=()=>{voxelState.last_floor=$('floor-plan-level').value;status('floor-plan-status','Click a highlighted walkable area.');drawVoxelFloorPlan(true);voxelWorldCommit()};$('floor-plan-stand').onclick=standFromSeat;drawVoxelFloorPlan(true)}
function animatePhysicalChest(open){cancelAnimationFrame(voxelChestFrame);const start=voxelChestOpen,target=open?1:0,began=performance.now();const tick=now=>{const t=Math.min(1,(now-began)/360),ease=1-(1-t)**3;voxelChestOpen=start+(target-start)*ease;refreshVoxelWorld();if(t<1)voxelChestFrame=requestAnimationFrame(tick)};voxelChestFrame=requestAnimationFrame(tick)}
function updatePhysicalChestPrompt(){
  if(!voxelView)return;const chest=physicalChestPosition(),dx=chest[0]-voxelEye[0],dy=chest[1]-voxelEye[1],distance=Math.hypot(dx,dy),forward=[Math.sin(voxelYaw),Math.cos(voxelYaw)],facing=(dx*forward[0]+dy*forward[1])/Math.max(distance,.001),near=distance<3.4&&facing>.35;
  const prompt=$('chest-prompt'),open=!$('voxel-chest').classList.contains('is-closed');prompt.classList.toggle('is-visible',near);prompt.textContent=near?`E · ${open?'Close':'Open'} Chest`:'';
  if(document.pointerLockElement===voxelView.canvas&&near!==voxelChestHovered){voxelChestHovered=near;refreshVoxelWorld()}
}
function physicalChestNear(){const chest=physicalChestPosition(),dx=chest[0]-voxelEye[0],dy=chest[1]-voxelEye[1],distance=Math.hypot(dx,dy),forward=[Math.sin(voxelYaw),Math.cos(voxelYaw)];return distance<3.4&&(dx*forward[0]+dy*forward[1])/Math.max(distance,.001)>.35}
function openVoxelChest(source='shortcut'){
  if(!$('voxel-chest').classList.contains('is-closed'))return;
  pauseVoxelInput('Chest open · walking and mouse-look are paused.');$('voxel-chest').classList.remove('is-closed');$('voxel-chest').classList.add('is-open-from-world');animatePhysicalChest(true);status('placement-status',source==='physical'?'Physical Chest opened. Select an asset to carry.':'Asset Chest opened. Select an asset to carry.');updateVoxelDiagnostics();
}
function closeVoxelChest(){const placing=Boolean(voxelGhost||voxelHeldBlock);pauseVoxelInput(placing?'Placement remains active · walking stays paused.':'Chest closed · choose Resume Walking to return to first-person control.');$('voxel-chest').classList.add('is-closed');$('voxel-chest').classList.remove('is-open-from-world');animatePhysicalChest(false);if(!placing){setVoxelMode('explore',false);status('placement-status','Chest closed. Resume Walking is ready.');voxelView.canvas.focus({preventScroll:true})}updateVoxelDiagnostics()}
function toggleVoxelChest(source='physical'){if($('voxel-chest').classList.contains('is-closed'))openVoxelChest(source);else closeVoxelChest()}
function hoverVoxelWorld(event){
  if(document.pointerLockElement||voxelCurtainHeld||performance.now()-voxelHoverTime<70)return;voxelHoverTime=performance.now();const id=voxelView.pick(event.clientX,event.clientY),hovered=id==='physical-chest'||id==='physical-chest-lid',curtain=id?.startsWith('curtain-')?id.slice(8):null,changed=hovered!==voxelChestHovered||curtain!==voxelCurtainTarget;voxelChestHovered=hovered;voxelCurtainTarget=curtain;event.currentTarget.closest('.voxel-world-view')?.classList.toggle('cursor-interactive',hovered||Boolean(curtain));if(changed)refreshVoxelWorld()
}
function selectVoxelItem(id){if(id==='physical-chest'||id==='physical-chest-lid'){toggleVoxelChest('physical');return}if(voxelMode==='arrange'&&id){voxelState.active=id;refreshVoxelWorld();voxelWorldCommit()}}
function deselectVoxelItem(){if(voxelMode!=='arrange'||voxelObjectDrag||voxelGhost)return;voxelState.active=null;voxelHandTarget=null;voxelBlockSelected=null;refreshVoxelWorld();voxelWorldCommit()}
function worldBlockPosition(instance,index){const cube=instanceCubes(instance)[index];if(!cube)return null;const scaled=cube.slice(0,3).map(v=>v*(instance.scale||1)),rotated=applyAxes(axesFor(instance.rotation||[0,0,0]),scaled);return rotated.map((v,i)=>v+(instance.position?.[i]||0))}
function localFromWorld(instance,world){const v=world.map((n,i)=>n-(instance.position?.[i]||0)),m=axesFor(instance.rotation||[0,0,0]),scale=instance.scale||1;return[(m[0]*v[0]+m[1]*v[1]+m[2]*v[2])/scale,(m[3]*v[0]+m[4]*v[1]+m[5]*v[2])/scale,(m[6]*v[0]+m[7]*v[1]+m[8]*v[2])/scale]}
function projectVoxelPoint(world){const rect=voxelView.canvas.getBoundingClientRect(),camera=voxelView.cameraAxes(),v=sub(world,camera.eye),depth=dot(v,camera.forward);if(depth<=.05)return null;const factor=rect.height*(voxelView.focal||1)/depth;return{x:rect.left+rect.width/2+dot(v,camera.right)*factor,y:rect.top+rect.height/2-dot(v,camera.up)*factor,depth}}
function targetBlockAt(clientX,clientY){const id=voxelView.pick(clientX,clientY),instance=(voxelState.instances||[]).find(item=>item.id===id);if(!instance)return null;const cubes=instanceCubes(instance);let best=null;for(let index=0;index<cubes.length;index++){const world=worldBlockPosition(instance,index),screen=world&&projectVoxelPoint(world);if(!screen)continue;const distance=Math.hypot(screen.x-clientX,screen.y-clientY);if(distance<24&&(!best||distance<best.distance))best={instanceId:id,index,world,distance}}return best}
function blockHighlightItem(){if(voxelHeldBlock){const instance=(voxelState.instances||[]).find(item=>item.id===voxelHeldBlock.instanceId),cube=instance&&instanceCubes(instance)[voxelHeldBlock.index];if(!cube)return null;const signature=`held:${instance.id}:${voxelHeldBlock.index}`,item=voxelBlockHighlightCache?.signature===signature?voxelBlockHighlightCache.item:cubeBatchItem(voxelView,[[0,0,0,cube[3]*(instance.scale||1),cube[4]]]);voxelBlockHighlightCache={signature,item};return{...item,id:null,position:voxelHeldBlock.previewWorld,scale:[1,1,1],axes:axesFor([0,0,0]),selected:true,opacity:voxelHeldBlock.valid ? .92 : .3,material:{roughness:.24,metal:.12}}}const selected=voxelBlockSelected||voxelBlockTarget;if(!selected)return null;const instance=(voxelState.instances||[]).find(item=>item.id===selected.instanceId),cube=instance&&instanceCubes(instance)[selected.index];if(!cube)return null;const signature=`${instance.id}:${selected.index}:${JSON.stringify(instance.block_edits?.[selected.index]||{})}`,item=voxelBlockHighlightCache?.signature===signature?voxelBlockHighlightCache.item:cubeBatchItem(voxelView,[cube]);voxelBlockHighlightCache={signature,item};return{...item,id:null,position:instance.position,scale:Array(3).fill(instance.scale||1.02),axes:axesFor(instance.rotation||[0,0,0]),selected:true,opacity:.88,material:{roughness:.28,metal:.1}}}
function refreshVoxelWorld(transient=false){if(!voxelView)return;const items=[];for(const instance of voxelState.instances||[]){const item=voxelInstanceItem(instance);if(item)items.push(item)}if(voxelGhost){const item=voxelInstanceItem(voxelGhost,true);if(item){item.selected=voxelGhost.valid===false;items.push(item)}}const block=blockHighlightItem();if(block)items.push(block);items.push(...physicalChestItems());if(currentVoxelLayout().hasCurtains)items.push(curtainItem('left'),curtainItem('right'));else{voxelCurtainTarget=null;voxelCurtainHeld=null}voxelView.items=items;voxelView.stageSet=voxelArchitecture.items;voxelView.redraw();if(transient)return;drawVoxelFloorPlan(true);refreshVoxelControls();refreshCarryIndicator();const chosen=voxelBlockSelected||voxelBlockTarget;status('assembly-block-status',chosen?`Block ${chosen.index+1} · ${chosen===voxelBlockSelected?'selected':'targeted'} · edits affect this scene instance only.`:'No component block selected.')}
function activeVoxelInstance(){return (voxelState.instances||[]).find(item=>item.id===voxelState.active)}
function buildVoxelTransforms(){const layout=currentVoxelLayout(),root=$('world-transforms');root.replaceChildren();for(const [label,key,min,max,step] of [['X','x',layout.bounds.x[0],layout.bounds.x[1],.1],['Y','y',layout.bounds.y[0],layout.bounds.y[1],.1],['Z','z',0,layout.bounds.z[1],.1],['Rotate X','rx',-180,180,1],['Rotate Y','ry',-180,180,1],['Rotate Z','rz',-180,180,1],['Scale','scale',.15,6,.05]]){const field=document.createElement('label');field.textContent=label;const input=document.createElement('input');input.type='number';input.min=min;input.max=max;input.step=step;input.dataset.key=key;input.onchange=()=>{const instance=activeVoxelInstance();if(!instance)return;const value=Number(input.value),snap=$('world-snap').checked;if(key==='scale')instance.scale=clamp(value,.15,6);else{const target=key[0]==='r'?instance.rotation:instance.position,index=key.endsWith('x')||key==='x'?0:key.endsWith('y')||key==='y'?1:2;target[index]=snap&&key.length===1?Math.round(value*2)/2:value}refreshVoxelWorld();voxelWorldCommit()};field.append(input);root.append(field)}}
function refreshVoxelControls(){const select=$('world-objects'),signature=(voxelState.instances||[]).map(i=>i.id+i.asset).join('|');if(select.dataset.signature!==signature){select.dataset.signature=signature;select.replaceChildren(new Option('No instance',''),...(voxelState.instances||[]).map(i=>new Option(worldAssets.get(i.asset)?.name||'Placed asset',i.id)))}select.value=voxelState.active||'';const instance=activeVoxelInstance(),asset=worldAssets.get(instance?.asset);status('world-object-type',asset?(asset.type||'asset').replaceAll('_',' '):'');for(const input of document.querySelectorAll('#world-transforms input')){input.disabled=!instance;if(!instance){input.value='';continue}const key=input.dataset.key;input.value=key==='scale'?instance.scale:key==='x'?instance.position[0]:key==='y'?instance.position[1]:key==='z'?instance.position[2]:instance.rotation[{rx:0,ry:1,rz:2}[key]]}$('world-duplicate').disabled=$('world-remove').disabled=!instance;updateVoxelTrashTarget()}
function updateVoxelTrashTarget(){const target=$('trash-target');if(!target)return;const selected=activeVoxelInstance(),show=Boolean(selected)&&voxelMode==='arrange';target.hidden=!show;$('world-view').closest('.voxel-world-view')?.classList.toggle('trash-visible',show);if(!show)setVoxelTrashHover(null)}
function setVoxelTrashHover(client){const target=$('trash-target'),dragging=Boolean(voxelObjectDrag||(voxelGhost&&voxelHandExisting));let inside=false;if(client&&dragging&&!target.hidden){const rect=target.getBoundingClientRect();inside=client.x>=rect.left&&client.x<=rect.right&&client.y>=rect.top&&client.y<=rect.bottom}voxelTrashHover=inside;target.classList.toggle('is-hot',inside);status('trash-target-title',inside?'Release to Remove':'Remove Object');status('trash-target-help',inside?'Release now to remove this instance':'Drag the selected object here');return inside}
function clearVoxelInstanceReferences(id){if(voxelState.active===id)voxelState.active=null;if(voxelHandTarget===id)voxelHandTarget=null;if(voxelBlockTarget?.instanceId===id)voxelBlockTarget=null;if(voxelBlockSelected?.instanceId===id)voxelBlockSelected=null;if(voxelHeldBlock?.instanceId===id)voxelHeldBlock=null;if(voxelHandExisting===id){voxelHandExisting=null;voxelGhost=null;voxelHandDepth=null;voxelCarrySource=null}$('placement-confirm').disabled=$('placement-cancel').disabled=true;$('hand-finish').disabled=true}
function showVoxelTrashUndo(){const bar=$('trash-undo');bar.hidden=false;clearTimeout(voxelTrashUndoTimer);voxelTrashUndoTimer=setTimeout(()=>{bar.hidden=true;voxelTrashUndo=null},7000)}
function removeVoxelInstance(id,source='drag'){const index=(voxelState.instances||[]).findIndex(item=>item.id===id);if(index<0)return false;const removed=clone(voxelState.instances[index]);voxelTrashUndo={environmentId:voxelEnvironmentId(),instance:removed,index};voxelState.instances.splice(index,1);clearVoxelInstanceReferences(id);voxelObjectDrag=null;setVoxelTrashHover(null);status('placement-status',source==='hand'?'Placed instance removed by hand release. Chest asset is unchanged.':'Placed instance removed. Chest asset is unchanged.');refreshVoxelWorld();showVoxelTrashUndo();voxelWorldCommit();return true}
function undoVoxelInstanceRemoval(){const undo=voxelTrashUndo;if(!undo)return;const environment=voxelRootState.environments?.[undo.environmentId];if(!environment||environment.instances?.some(item=>item.id===undo.instance.id))return;environment.instances??=[];environment.instances.splice(Math.min(undo.index,environment.instances.length),0,clone(undo.instance));environment.active=undo.instance.id;if(undo.environmentId===voxelEnvironmentId()){voxelState=environment;voxelState.active=undo.instance.id}voxelTrashUndo=null;clearTimeout(voxelTrashUndoTimer);$('trash-undo').hidden=true;status('placement-status','Removal undone. The instance and its transform were restored.');refreshVoxelWorld();voxelWorldCommit()}
function beginMouseVoxelDrag(event){const curtain=mouseCurtainGrab(event);if(curtain)return curtain;if(voxelMode!=='arrange'||event.button!==0)return null;const id=voxelView.pick(event.clientX,event.clientY),instance=(voxelState.instances||[]).find(item=>item.id===id);if(!instance)return null;const point=rayPlane(voxelScreenRay(event.clientX,event.clientY),2,instance.position[2]);voxelState.active=id;voxelObjectDrag={type:'instance',id,start:clone(instance),x:event.clientX,y:event.clientY,offset:point?instance.position.map((value,index)=>value-point[index]):[0,0,0]};pauseVoxelInput('Object held · drag to reposition it or release over Remove Object.');refreshVoxelWorld();return voxelObjectDrag}
function moveMouseVoxelDrag(handle,dx,dy){if(handle===voxelCurtainHeld)return mouseCurtainMove(handle,dx);if(handle!==voxelObjectDrag)return;const client={x:handle.x+dx,y:handle.y+dy};if(setVoxelTrashHover(client)){status('placement-status','Release to Remove');return}const instance=(voxelState.instances||[]).find(item=>item.id===handle.id),point=rayPlane(voxelScreenRay(client.x,client.y),2,handle.start.position[2]);if(instance&&point){instance.position=point.map((value,index)=>value+(handle.offset[index]||0));status('placement-status','Object repositioning · release outside Remove Object to keep it.');refreshVoxelWorld(true)}}
function finishMouseVoxelDrag(cancelled=false){if(voxelCurtainHeld)return finishCurtainDrag(cancelled);const drag=voxelObjectDrag;if(!drag)return voxelWorldCommit();const instance=(voxelState.instances||[]).find(item=>item.id===drag.id);if(cancelled){if(instance)Object.assign(instance,clone(drag.start));voxelObjectDrag=null;setVoxelTrashHover(null);status('placement-status','Object drag cancelled. Original transform restored.');refreshVoxelWorld();return}if(voxelTrashHover)return removeVoxelInstance(drag.id,'mouse');voxelObjectDrag=null;setVoxelTrashHover(null);status('placement-status','Object transform saved.');refreshVoxelWorld();voxelWorldCommit()}
function voxelScreenRay(clientX,clientY){const rect=voxelView.canvas.getBoundingClientRect(),axes=voxelView.cameraAxes(),x=(clientX-rect.left-rect.width/2)/(rect.height*(voxelView.focal||1)),y=-(clientY-rect.top-rect.height/2)/(rect.height*(voxelView.focal||1)),direction=norm(axes.forward.map((v,i)=>v+axes.right[i]*x+axes.up[i]*y));return{origin:axes.eye,direction}}
function rayPlane(ray,axis,value){const d=ray.direction[axis];if(Math.abs(d)<.0001)return null;const t=(value-ray.origin[axis])/d;if(t<.15||t>40)return null;return ray.origin.map((v,i)=>v+ray.direction[i]*t)}
function placementFromScreen(clientX,clientY,surface,asset,prior){
  const layout=currentVoxelLayout(),ray=voxelScreenRay(clientX,clientY),loaded=loadVoxelAsset(asset),scale=prior?.scale||Math.min(1.6,3/Math.max(loaded?.span||3,1)),rotation=prior?.rotation||[0,0,0];let point,valid=false;
  if(surface==='wall'){
    point=rayPlane(ray,1,layout.wallY+.2);valid=Boolean(point&&point[0]>layout.stage.x[0]&&point[0]<layout.stage.x[1]&&point[2]>.7&&point[2]<layout.bounds.z[1]-.8);if(point)point=[point[0],layout.wallY,clamp(point[2],.8,layout.bounds.z[1]-.9)];
  }else if(surface==='plinth'){
    point=rayPlane(ray,2,1.35);if(point){const targets=layout.plinths||[],target=targets.reduce((best,v)=>!best||Math.hypot(v[0]-point[0],v[1]-point[1])<Math.hypot(best[0]-point[0],best[1]-point[1])?v:best,null);valid=Boolean(target&&Math.hypot(point[0]-target[0],point[1]-target[1])<2.2);if(target)point=[target[0],target[1],1.72-(loaded?.minZ||0)*scale]}
  }else{
    const plane=surface==='stage'?layout.stage.floor:.15;point=rayPlane(ray,2,plane);if(!point&&Math.abs(ray.direction[2])<.12)point=ray.origin.map((v,i)=>v+ray.direction[i]*7);
    if(point){const floor=surface==='stage'?layout.stage.floor:voxelFloorHeight(point[0],point[1],voxelEye[2]);point[2]=floor-(loaded?.minZ||0)*scale;valid=surface==='stage'?point[1]>layout.stage.y[0]&&point[1]<layout.stage.y[1]&&point[0]>layout.stage.x[0]&&point[0]<layout.stage.x[1]:point[1]<layout.stage.y[0]-.5&&point[1]>layout.bounds.y[0]+.5&&point[0]>layout.bounds.x[0]+.5&&point[0]<layout.bounds.x[1]-.5&&!voxelBlocked(point[0],point[1],point[2]+1.7)}
  }
  if(!point)point=prior?.position||[0,-3,1.5-(loaded?.minZ||0)*scale];
  if($('world-snap').checked)point=point.map((v,i)=>i===2?Math.round(v*4)/4:Math.round(v*2)/2);
  return{id:'ghost',asset:asset.id,position:point,rotation:[...rotation],scale,surface,valid};
}
function updateVoxelPlacement(clientX,clientY){if(!voxelGhost)return;const asset=worldAssets.get(voxelGhost.asset);if(!asset)return;const next=placementFromScreen(clientX,clientY,$('placement-surface').value,asset,voxelGhost);voxelGhost={...voxelGhost,...next};if(next.valid)voxelHandLastValid=clone(voxelGhost);status('placement-status',next.valid?'Valid placement surface':'Invalid placement · move to a floor, stage, plinth, or wall');$('placement-status').className=next.valid?'placement-preview':'placement-invalid';refreshVoxelWorld()}
function placementPreset(asset,surface){const layout=currentVoxelLayout(),loaded=loadVoxelAsset(asset),scale=Math.min(1.6,3/Math.max(loaded?.span||3,1)),rotation=[0,0,0];let position=[0,(layout.seating.rowStart+layout.stage.y[0])/2,.15-(loaded?.minZ||0)*scale];if(surface==='stage')position=[0,(layout.stage.y[0]+layout.stage.y[1])/2,layout.stage.floor-(loaded?.minZ||0)*scale];if(surface==='plinth'){const target=layout.plinths?.at(-1)||[0,layout.spawn[1]];position=[target[0],target[1],1.75-(loaded?.minZ||0)*scale]}if(surface==='wall')position=[0,layout.wallY,Math.min(4.2,layout.bounds.z[1]-.9)];return {id:'ghost',asset:asset.id,position,rotation,scale,surface}}
function refreshCarryIndicator(){const indicator=$('carry-indicator'),asset=voxelGhost&&worldAssets.get(voxelGhost.asset);indicator.classList.toggle('is-visible',Boolean(asset));$('world-view').closest('.voxel-world-view')?.classList.toggle('cursor-carry',Boolean(asset));if(asset)status('carry-name',asset.name||'Voxel asset')}
function beginVoxelPlacement(assetId,source='mouse'){
  const asset=worldAssets.get(assetId);if(!asset||!loadVoxelAsset(asset))return status('placement-status','This legacy asset has no web voxel geometry. It remains available for Blender.');
  selectChestAsset(assetId,source==='hand'?'hand':'mouse');pauseVoxelInput('Placement mode · move the ghost, then place or cancel.');voxelCarrySource=source;voxelGhost={...placementPreset(asset,$('placement-surface').value),valid:true};voxelHandLastValid=clone(voxelGhost);status('placement-asset',`${asset.name} · carrying on ${voxelGhost.surface}`);$('placement-confirm').disabled=$('placement-cancel').disabled=false;$('hand-finish').disabled=false;$('voxel-chest').classList.add('is-placing');closeVoxelChest();refreshVoxelWorld();
  status('placement-status',source==='hand'?'Thumb/index pinch held · move your hand, then separate thumb and index over a valid target.':source==='drag'?'Dragging preview · release over a valid theatre surface to place.':'Carrying preview · move it, then click a valid theatre surface to place. Escape cancels.');
}
function confirmVoxelPlacement(source='mouse'){
  if(!voxelGhost||voxelGhost.valid===false)return status('placement-status','Choose a valid placement surface before placing.');
  if(voxelHandExisting){const instance=(voxelState.instances||[]).find(item=>item.id===voxelHandExisting);if(instance){instance.position=[...voxelGhost.position];instance.rotation=[...voxelGhost.rotation];instance.scale=voxelGhost.scale;voxelState.active=instance.id}}
  else{const placed={...clone(voxelGhost),id:crypto.randomUUID()};delete placed.surface;delete placed.valid;delete placed.repositionId;voxelState.instances.push(placed);voxelState.active=placed.id}
  voxelGhost=null;voxelHandExisting=null;voxelHandLastValid=null;voxelHandDepth=null;voxelCarrySource=null;$('voxel-chest').classList.remove('is-placing');$('placement-confirm').disabled=$('placement-cancel').disabled=true;$('hand-finish').disabled=true;status('placement-asset','Choose another asset to preview.');status('placement-status',source==='hand'?'Placed once when thumb and index separated.':source==='drag'?'Placed once from drag release.':'Placement confirmed once.');setVoxelMode('arrange',false);refreshVoxelWorld();voxelWorldCommit();
}
function cancelVoxelPlacement(){voxelGhost=null;voxelHandExisting=null;voxelHandLastValid=null;voxelHandDepth=null;voxelCarrySource=null;voxelGrabOffset=null;$('voxel-chest').classList.remove('is-placing');$('placement-confirm').disabled=$('placement-cancel').disabled=true;$('hand-finish').disabled=true;status('placement-asset',voxelSelectedAsset&&worldAssets.get(voxelSelectedAsset)?`${worldAssets.get(voxelSelectedAsset).name} selected · choose Place when ready.`:'Placement cancelled.');status('placement-status','Placement cancelled · no instance was created.');refreshVoxelWorld()}
function selectChestAsset(assetId,source='mouse'){
  const asset=worldAssets.get(assetId);if(!asset)return;voxelSelectedAsset=assetId;
  for(const card of document.querySelectorAll('#asset-tray .asset-card'))card.classList.toggle('is-selected',card.dataset.assetId===assetId);
  status('placement-asset',`${asset.name||'Saved asset'} selected · choose Place when ready.`);
  status('placement-status',source==='hand'?`${asset.name||'Asset'} selected with hand pointer.`:`${asset.name||'Asset'} selected.`);
}
function canvasContainsPoint(clientX,clientY){const rect=voxelView.canvas.getBoundingClientRect();return clientX>=rect.left&&clientX<=rect.right&&clientY>=rect.top&&clientY<=rect.bottom}
function startChestAssetDrag(event,asset){
  if(event.button!==0||event.target.closest('button,input,select,option')||!assetCubes(asset).length)return;
  selectChestAsset(asset.id,'mouse');voxelAssetDrag={assetId:asset.id,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,carrying:false};
  try{$('world-shell').setPointerCapture(event.pointerId)}catch(_error){}
}
function moveChestAssetDrag(event){
  const drag=voxelAssetDrag;if(!drag||event.pointerId!==drag.pointerId)return;
  if(!drag.carrying&&Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)>=8){drag.carrying=true;beginVoxelPlacement(drag.assetId,'drag')}
  if(drag.carrying&&voxelGhost){event.preventDefault();updateVoxelPlacement(event.clientX,event.clientY)}
}
function finishChestAssetDrag(event){
  const drag=voxelAssetDrag;if(!drag||event.pointerId!==drag.pointerId)return;voxelAssetDrag=null;
  try{if($('world-shell').hasPointerCapture(event.pointerId))$('world-shell').releasePointerCapture(event.pointerId)}catch(_error){}
  if(!drag.carrying)return;
  voxelSuppressCardClickUntil=performance.now()+400;if(voxelGhost)updateVoxelPlacement(event.clientX,event.clientY);
  if(voxelGhost?.valid&&canvasContainsPoint(event.clientX,event.clientY))confirmVoxelPlacement('drag');else status('placement-status','Release over a valid floor, stage, plinth, or wall. The preview remains in carry mode; Escape cancels.');
}
function renderVoxelChest(){
  const cards=[...worldAssets.values()].map(asset=>{
    const card=document.createElement('article');card.className='asset-card';card.dataset.assetId=asset.id;card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label',`Select ${asset.name||'saved asset'}`);card.hidden=voxelFilter!=='all'&&voxelFilter!==asset.type;card.classList.toggle('is-selected',voxelSelectedAsset===asset.id);
    const preview=createAssetPreview(asset),body=document.createElement('div');body.className='asset-card-body';const name=document.createElement('strong');name.textContent=asset.name||'Saved asset';const type=document.createElement('small');type.textContent=(asset.type||'asset').replaceAll('_',' ');const stateText=document.createElement('small');stateText.className='asset-status';const cubes=assetCubes(asset),placeable=Boolean(cubes.length);stateText.textContent=placeable?`${asset.block_count||cubes.length} blocks · theatre ready`:'Archive preview · Blender only';
    const controls=document.createElement('div');controls.className='asset-actions';const action=(label,run)=>{const button=document.createElement('button');button.textContent=label;button.onclick=event=>{event.stopPropagation();run(button)};controls.append(button);return button};
    action('Select',()=>selectChestAsset(asset.id));const place=action('Place',()=>{selectChestAsset(asset.id);beginVoxelPlacement(asset.id,'mouse')});place.disabled=!placeable;action('Preview',()=>card.classList.toggle('preview-open'));action('Send to Blender',()=>voxelWorldCommit({send_blender:asset.id}));action('Rename',()=>{const next=prompt('Asset name',asset.name||'Saved asset');if(next?.trim()){asset.name=next.trim().slice(0,80);name.textContent=asset.name;voxelWorldCommit({asset_update:{id:asset.id,name:asset.name}})}});action('Delete',()=>{if(!confirm('Remove this asset and its theatre placements from this project? Original source files are kept.'))return;worldAssets.delete(asset.id);voxelState.instances=voxelState.instances.filter(item=>item.asset!==asset.id);if(voxelState.active&&!voxelState.instances.some(item=>item.id===voxelState.active))voxelState.active=null;if(voxelSelectedAsset===asset.id)voxelSelectedAsset=null;renderVoxelChest();refreshVoxelWorld();voxelWorldCommit({delete_asset:asset.id})});
    body.append(name,type,stateText,controls);card.append(preview,body);card.onpointerdown=event=>startChestAssetDrag(event,asset);card.onclick=()=>{if(performance.now()>=voxelSuppressCardClickUntil)selectChestAsset(asset.id)};card.onkeydown=event=>{if(event.code==='Enter'||event.code==='Space'){event.preventDefault();selectChestAsset(asset.id)}};return card
  });
  $('asset-tray').replaceChildren(...cards);
}
function handClientPoint(point){const rect=voxelView.canvas.getBoundingClientRect();return{x:rect.left+point.x*rect.width,y:rect.top+point.y*rect.height}}
function setHandStatus(message,state='Off'){status('hand-status',message);status('hand-camera-state',state);$('hand-retry').hidden=state!=='Error';$('hand-camera').dataset.state=state;status('hand-diagnostic',`${message}\nVideo: ${$('hand-preview').videoWidth||0}×${$('hand-preview').videoHeight||0} · Secure context: ${window.isSecureContext?'yes':'no'} · iframe camera policy: ${document.featurePolicy?.allowsFeature?.('camera')===false?'blocked':'available/unknown'}`)}
function drawSceneHand(analysis){
  const canvas=$('hand-scene'),rect=voxelView.canvas.getBoundingClientRect(),ratio=Math.min(1.5,devicePixelRatio||1);if(canvas.width!==Math.round(rect.width*ratio)||canvas.height!==Math.round(rect.height*ratio)){canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio)}const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);if(!analysis?.landmarks)return;
  const raw=analysis.landmarks.map(p=>({x:(1-p.x)*canvas.width,y:p.y*canvas.height})),anchor=raw[9],visualScale=1/3,points=raw.map(p=>({x:anchor.x+(p.x-anchor.x)*visualScale,y:anchor.y+(p.y-anchor.y)*visualScale})),color=voxelHeldBlock||voxelGhost?'#ffb347':'#f0d3a0',edge='#3b2416';
  const blockSegment=(a,b,width)=>{const p=points[a],q=points[b],dx=q.x-p.x,dy=q.y-p.y,length=Math.max(width,Math.hypot(dx,dy));ctx.save();ctx.translate((p.x+q.x)/2,(p.y+q.y)/2);ctx.rotate(Math.atan2(dy,dx));ctx.fillStyle=color;ctx.strokeStyle=edge;ctx.lineWidth=Math.max(1,ratio);ctx.fillRect(-length/2,-width/2,length,width);ctx.strokeRect(-length/2,-width/2,length,width);ctx.restore()};
  const palm=[points[0],points[5],points[9],points[13],points[17]],cx=palm.reduce((s,p)=>s+p.x,0)/palm.length,cy=palm.reduce((s,p)=>s+p.y,0)/palm.length,palmW=Math.max(16*ratio,Math.hypot(points[5].x-points[17].x)*1.08),palmH=Math.max(18*ratio,Math.hypot(points[0].x-points[9].x)*1.18);ctx.fillStyle=color;ctx.strokeStyle=edge;ctx.lineWidth=Math.max(1,ratio);ctx.fillRect(cx-palmW/2,cy-palmH/2,palmW,palmH);ctx.strokeRect(cx-palmW/2,cy-palmH/2,palmW,palmH);
  for(const chain of [[0,1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20]])for(let i=0;i<chain.length-1;i++)blockSegment(chain[i],chain[i+1],Math.max(4*ratio,palmW*.16));ctx.fillStyle='#ff334b';ctx.fillRect(points[8].x-3*ratio,points[8].y-3*ratio,6*ratio,6*ratio)
}
function clearHandTargets(){voxelHandTarget=null;voxelBlockTarget=null;voxelInventoryTarget=null;if(!voxelCurtainHeld)voxelCurtainTarget=null;for(const node of document.querySelectorAll('.hand-hover,.hand-selected'))node.classList.remove('hand-hover','hand-selected');$('viewport-chest').classList.remove('hand-hover')}
function updateHandPointer(point,analysis){
  voxelHandPoint=point;drawSceneHand(analysis);status('hand-gesture',`Gesture: ${analysis?.gesture||'—'}`);const client=handClientPoint(point),pointer=$('hand-pointer');pointer.style.left=`${client.x}px`;pointer.style.top=`${client.y}px`;pointer.classList.add('is-visible');pointer.classList.toggle('is-grabbed',Boolean(voxelGhost||voxelHeldBlock||voxelCurtainHeld));
  if(voxelGhost&&voxelHandExisting&&setVoxelTrashHover(client)){status('placement-status','Release to Remove');return}
  if(voxelGhost&&voxelHandExisting)setVoxelTrashHover(null);
  const element=document.elementFromPoint(client.x,client.y),card=element?.closest?.('.asset-card'),chest=element?.closest?.('#viewport-chest');for(const node of document.querySelectorAll('.asset-card'))node.classList.toggle('hand-hover',node===card);$('viewport-chest').classList.toggle('hand-hover',Boolean(chest));voxelInventoryTarget=card?.dataset.assetId||null;
  const rect=voxelView.canvas.getBoundingClientRect(),overCanvas=client.x>=rect.left&&client.x<=rect.right&&client.y>=rect.top&&client.y<=rect.bottom&&!element?.closest?.('.hand-camera,.voxel-chest,.target-mode,.floor-plan');if(!overCanvas||performance.now()-voxelHoverTime<65)return;voxelHoverTime=performance.now();
  if(voxelCurtainHeld)return moveCurtainDrag(0,client);const picked=voxelView.pick(client.x,client.y);if(picked?.startsWith('curtain-')){voxelCurtainTarget=picked.slice(8);voxelHandTarget=null;voxelBlockTarget=null}else if(voxelTargetMode==='block'&&!voxelHeldBlock){voxelCurtainTarget=null;voxelBlockTarget=targetBlockAt(client.x,client.y);voxelHandTarget=voxelBlockTarget?.instanceId||null}else if(voxelTargetMode==='object'&&!voxelGhost){voxelCurtainTarget=null;voxelHandTarget=(voxelState.instances||[]).some(item=>item.id===picked)?picked:null;voxelBlockTarget=null}refreshVoxelWorld();
}
function blockPlacementPoint(clientX,clientY){const layout=currentVoxelLayout(),ray=voxelScreenRay(clientX,clientY),surface=$('placement-surface').value;let point=null,valid=false;if(surface==='wall'){point=rayPlane(ray,1,layout.wallY);valid=Boolean(point&&point[0]>layout.stage.x[0]&&point[0]<layout.stage.x[1]&&point[2]>.5&&point[2]<layout.bounds.z[1]-.5)}else{const height=surface==='stage'?layout.stage.floor:surface==='plinth'?1.72:(voxelHeldBlock?.originalWorld?.[2]||.5);point=rayPlane(ray,2,height);if(point){valid=surface==='stage'?point[1]>layout.stage.y[0]&&point[1]<layout.stage.y[1]&&point[0]>layout.stage.x[0]&&point[0]<layout.stage.x[1]:surface==='plinth'?(layout.plinths||[]).some(([x,y])=>Math.hypot(point[0]-x,point[1]-y)<2.6):point[1]<layout.stage.y[0]-.4&&point[1]>layout.bounds.y[0]+.5&&point[0]>layout.bounds.x[0]+.5&&point[0]<layout.bounds.x[1]-.5}}return{point,valid}}
function beginHeldBlock(){const selected=voxelBlockSelected;if(!selected)return status('placement-status','Point at a block and confirm it before pinching thumb and index.');const instance=(voxelState.instances||[]).find(item=>item.id===selected.instanceId),world=instance&&worldBlockPosition(instance,selected.index);if(!instance||!world)return;const client=handClientPoint(voxelHandPoint),target=blockPlacementPoint(client.x,client.y);voxelHeldBlock={...selected,originalWorld:world,previewWorld:[...world],valid:true,offset:target.point?world.map((v,i)=>v-target.point[i]):[0,0,0]};pauseVoxelInput('Block placement active · separate thumb and index to place this component.');$('hand-finish').disabled=false;refreshVoxelWorld()}
function moveHeldBlock(point){if(!voxelHeldBlock)return;const client=handClientPoint(point),target=blockPlacementPoint(client.x,client.y);if(target.point){voxelHeldBlock.previewWorld=target.point.map((v,i)=>v+(voxelHeldBlock.offset?.[i]||0));voxelHeldBlock.valid=target.valid;status('placement-status',target.valid?'Block preview · separate thumb and index to place':'Invalid block placement surface')}refreshVoxelWorld(true)}
function placeHeldBlock(){if(!voxelHeldBlock)return;if(!voxelHeldBlock.valid)return status('placement-status','Block placement is invalid. Move to a valid surface or cancel.');const instance=(voxelState.instances||[]).find(item=>item.id===voxelHeldBlock.instanceId);if(instance){instance.block_edits??={};instance.block_edits[voxelHeldBlock.index]={position:localFromWorld(instance,voxelHeldBlock.previewWorld)};voxelEditCache.delete(instance.id);voxelState.active=instance.id}status('placement-status','Component block placed. Only this scene instance was changed.');voxelHeldBlock=null;$('hand-finish').disabled=true;refreshVoxelWorld();voxelWorldCommit()}
function confirmHandTarget(){if(voxelCurtainTarget){status('placement-status',`${voxelCurtainTarget==='left'?'Left':'Right'} curtain targeted · pinch thumb and index to grab.`);return}if(voxelInventoryTarget){selectChestAsset(voxelInventoryTarget,'hand');return}if($('viewport-chest').classList.contains('hand-hover'))return toggleVoxelChest('hand');if(voxelTargetMode==='block'&&voxelBlockTarget){voxelBlockSelected={...voxelBlockTarget};voxelState.active=voxelBlockTarget.instanceId;status('placement-status',`Block ${voxelBlockTarget.index+1} selected · pinch thumb and index to grab it.`);refreshVoxelWorld();return}if(voxelHandTarget){voxelState.active=voxelHandTarget;status('placement-status','Object selected · pinch thumb and index to grab it.');refreshVoxelWorld()}}
function beginVoxelHandDepth(analysis){if(!voxelGhost||!analysis?.point)return;const camera=voxelView.cameraAxes(),horizontal=norm([camera.forward[0],camera.forward[1],0]),right=norm([camera.right[0],camera.right[1],0]);voxelHandDepth={baseline:Math.max(.02,analysis.palmSize||.08),filtered:Math.max(.02,analysis.palmSize||.08),point:{...analysis.point},position:[...voxelGhost.position],forward:horizontal,right,depth:dot(sub(voxelGhost.position,camera.eye),horizontal)};voxelGrabOffset=null}
function validateHandGhost(ghost){const layout=currentVoxelLayout(),surface=ghost.surface||$('placement-surface').value,p=ghost.position;if(surface==='stage')return p[1]>layout.stage.y[0]&&p[1]<layout.stage.y[1]&&p[0]>layout.stage.x[0]&&p[0]<layout.stage.x[1];if(surface==='wall')return p[0]>layout.stage.x[0]&&p[0]<layout.stage.x[1]&&p[2]>.7&&p[2]<layout.bounds.z[1]-.7;if(surface==='plinth')return(layout.plinths||[]).some(([x,y])=>Math.hypot(p[0]-x,p[1]-y)<2.8);return p[1]<layout.stage.y[0]-.5&&p[1]>layout.bounds.y[0]+.5&&p[0]>layout.bounds.x[0]+.5&&p[0]<layout.bounds.x[1]-.5&&!voxelBlocked(p[0],p[1],p[2]+1.2)}
function moveVoxelHandDepth(analysis){if(!voxelGhost||!voxelHandDepth||!analysis?.point)return;const client=handClientPoint(analysis.point);if(voxelHandExisting&&setVoxelTrashHover(client)){status('placement-status','Release to Remove');return}if(voxelHandExisting)setVoxelTrashHover(null);const layout=currentVoxelLayout(),hand=voxelHandDepth,settings=voxelRootState.hand||{},sensitivity=clamp(Number(settings.depth_sensitivity)||1,.35,2.5);hand.filtered+=(Math.max(.02,analysis.palmSize||hand.filtered)-hand.filtered)*.22;const ratio=hand.filtered/hand.baseline-1,dead=.035,relative=Math.abs(ratio)<=dead?0:Math.sign(ratio)*(Math.abs(ratio)-dead),depthDelta=clamp(relative*sensitivity*12,-5.5,7)*(settings.invert_depth?-1:1),dx=(analysis.point.x-hand.point.x)*14,dy=(analysis.point.y-hand.point.y)*7,surface=voxelGhost.surface||$('placement-surface').value,vertical=surface==='wall'?-dy:0;voxelGhost.position=hand.position.map((value,index)=>value+hand.right[index]*dx+hand.forward[index]*depthDelta+(index===2?vertical:0));voxelGhost.position=[clamp(voxelGhost.position[0],layout.bounds.x[0]+.4,layout.bounds.x[1]-.4),clamp(voxelGhost.position[1],layout.bounds.y[0]+.4,layout.bounds.y[1]-.4),clamp(voxelGhost.position[2],0,layout.bounds.z[1])];voxelGhost.valid=validateHandGhost(voxelGhost);if(voxelGhost.valid)voxelHandLastValid=clone(voxelGhost);status('placement-status',`${voxelGhost.valid?'Hand carry':'Invalid destination'} · relative depth ${depthDelta>=0?'+':''}${depthDelta.toFixed(2)} m${settings.invert_depth?' · inverted':''}`);refreshVoxelWorld(true)}
function finishVoxelHandDepth(){if(!voxelGhost)return false;const layout=currentVoxelLayout(),asset=worldAssets.get(voxelGhost.asset),loaded=asset&&loadVoxelAsset(asset),surface=voxelGhost.surface||$('placement-surface').value;if(['floor','stage','plinth'].includes(surface)){const support=surface==='stage'?layout.stage.floor:surface==='plinth'?1.72:voxelFloorHeight(voxelGhost.position[0],voxelGhost.position[1],voxelGhost.position[2]+1.7);voxelGhost.position[2]=support-(loaded?.minZ||0)*(voxelGhost.scale||1)}if(surface==='wall')voxelGhost.position[1]=layout.wallY;if($('world-snap').checked)voxelGhost.position=voxelGhost.position.map((value,index)=>Math.round(value*(index===2?4:2))/(index===2?4:2));voxelGhost.valid=validateHandGhost(voxelGhost);if(!voxelGhost.valid){status('placement-status','Release destination is invalid. The preview remains frozen for mouse correction or cancellation.');voxelHandDepth=null;refreshVoxelWorld();return false}voxelHandDepth=null;return true}
function recoverHandGrab(analysis){
  voxelHandRecovering=false;
  if(voxelGhost&&voxelCarrySource==='hand')beginVoxelHandDepth(analysis);
  if(voxelHeldBlock&&analysis?.point){const client=handClientPoint(analysis.point),target=blockPlacementPoint(client.x,client.y);if(target.point)voxelHeldBlock.offset=voxelHeldBlock.previewWorld.map((value,index)=>value-target.point[index])}
  if(voxelCurtainHeld?.source==='hand'&&analysis?.point){const client=handClientPoint(analysis.point),hit=rayPlane(voxelScreenRay(client.x,client.y),1,currentVoxelLayout().stage.curtainY);if(hit)voxelCurtainHeld.offset=curtainInnerX(voxelCurtainHeld.side)-hit[0]}
  setHandStatus('Tracking restored · grab rebased','Tracking');status('placement-status',voxelGhost||voxelHeldBlock||voxelCurtainHeld?'Tracking restored · continue the held action, then release deliberately.':'Tracking restored.');
}
function cancelHandAction(){if(voxelCurtainHeld)finishCurtainDrag(true);voxelHeldBlock=null;voxelBlockSelected=null;voxelGrabOffset=null;voxelHandDepth=null;setVoxelTrashHover(null);cancelVoxelPlacement();refreshVoxelWorld()}
function switchHandToMouse(){if(voxelGhost){voxelCarrySource='mouse';voxelHandDepth=null;status('placement-status','Mouse placement active · move over the theatre and click a valid surface.')}disableHandControl();voxelView?.canvas.focus({preventScroll:true})}
function handleHandGesture(type,analysis){
  if(type==='point'){return}
  if(type==='poke'){confirmHandTarget();return}
  if(type==='grab'){
    if(voxelCurtainTarget){const client=handClientPoint(analysis.point);beginCurtainDrag(voxelCurtainTarget,'hand',client);return}
    pauseVoxelInput('Hand placement active · mouse-look is paused.');
    if(voxelGhost){beginVoxelHandDepth(analysis);return}
    if(voxelInventoryTarget){const asset=worldAssets.get(voxelInventoryTarget);if(asset&&assetCubes(asset).length){selectChestAsset(asset.id,'hand');beginVoxelPlacement(asset.id,'hand');beginVoxelHandDepth(analysis)}return}
    if(voxelTargetMode==='block'){beginHeldBlock();return}
    const instance=(voxelState.instances||[]).find(item=>item.id===(voxelHandTarget||voxelState.active));if(!instance)return status('placement-status','No complete object is targeted. Point at one first.');voxelHandExisting=instance.id;voxelState.active=instance.id;voxelGhost={...clone(instance),id:'ghost',surface:$('placement-surface').value,valid:true,repositionId:instance.id};voxelHandLastValid=clone(voxelGhost);beginVoxelHandDepth(analysis);$('placement-confirm').disabled=$('placement-cancel').disabled=false;$('hand-finish').disabled=false;setVoxelMode('arrange',false);refreshVoxelWorld();return
  }
  if(type==='move'){if(voxelCurtainHeld){moveCurtainDrag(0,handClientPoint(analysis.point));return}if(voxelHeldBlock)return moveHeldBlock(analysis.point);if(voxelGhost)moveVoxelHandDepth(analysis);return}
  if(type==='release'){if(voxelCurtainHeld)return finishCurtainDrag();if(voxelHeldBlock)return placeHeldBlock();if(voxelGhost&&voxelHandExisting&&voxelTrashHover)return removeVoxelInstance(voxelHandExisting,'hand');if(voxelGhost&&finishVoxelHandDepth())confirmVoxelPlacement('hand');voxelGrabOffset=null}
}
function setupHandControl(){
  const video=$('hand-preview'),overlay=$('hand-landmarks'),hand=voxelRootState.hand??={};hand.sensitivity??=1;hand.depth_sensitivity??=1;hand.invert_depth??=false;$('hand-sensitivity').value=hand.sensitivity;$('hand-depth-sensitivity').value=hand.depth_sensitivity;$('hand-invert-depth').checked=hand.invert_depth;status('hand-sensitivity-value',`${Number($('hand-sensitivity').value).toFixed(2)}×`);status('hand-depth-sensitivity-value',`${Number($('hand-depth-sensitivity').value).toFixed(2)}×`);voxelHand=new TheatreHandControl({onStatus:setHandStatus,onPointer:updateHandPointer,onFrame:()=>status('hand-mode-label',`Target: ${voxelTargetMode==='block'?'Block':'Object'}`),onGesture:handleHandGesture,onDiagnostic:message=>status('hand-diagnostic',message),onError:error=>status('hand-diagnostic',`Inference error: ${error.message}`),onLost:info=>{voxelHandRecovering=true;setVoxelTrashHover(null);drawSceneHand(null);$('hand-pointer').classList.remove('is-visible');console.warn('Hand tracking paused',info)},onRecovered:recoverHandGrab});voxelHand.setSensitivity($('hand-sensitivity').value);
  const enable=async()=>{$('hand-enable').disabled=true;$('hand-disable').disabled=false;$('hand-retry').hidden=true;try{await voxelHand.enable(video,overlay);status('world-hint','Hand tracking is active. Click to Walk or Resume Walking for first-person control.')}catch(error){voxelHand.disable(video,overlay);$('hand-enable').disabled=false;$('hand-disable').disabled=true;setHandStatus(`Error · ${error.message}`,'Error')}};
  $('hand-enable').onclick=enable;$('hand-retry').onclick=enable;$('hand-disable').onclick=disableHandControl;$('hand-switch-mouse').onclick=switchHandToMouse;$('hand-action-cancel').onclick=cancelHandAction;$('hand-sensitivity').oninput=event=>{voxelHand.setSensitivity(event.target.value);status('hand-sensitivity-value',`${Number(event.target.value).toFixed(2)}×`)};$('hand-sensitivity').onchange=event=>{voxelRootState.hand.sensitivity=Number(event.target.value);voxelWorldCommit()};$('hand-depth-sensitivity').oninput=event=>status('hand-depth-sensitivity-value',`${Number(event.target.value).toFixed(2)}×`);$('hand-depth-sensitivity').onchange=event=>{voxelRootState.hand.depth_sensitivity=Number(event.target.value);voxelWorldCommit()};$('hand-invert-depth').onchange=event=>{voxelRootState.hand.invert_depth=event.target.checked;voxelWorldCommit()};$('hand-finish').onclick=()=>voxelCurtainHeld?finishCurtainDrag():voxelHeldBlock?placeHeldBlock():voxelGhost?(finishVoxelHandDepth()?confirmVoxelPlacement('hand'):null):null;$('hand-cancel').onclick=cancelHandAction;$('hand-confirm-selection').onclick=confirmHandTarget;
  for(const button of document.querySelectorAll('[data-target-mode]'))button.onclick=()=>{voxelTargetMode=button.dataset.targetMode;voxelBlockTarget=null;voxelBlockSelected=null;voxelHandTarget=null;for(const item of document.querySelectorAll('[data-target-mode]'))item.setAttribute('aria-pressed',item===button);status('hand-mode-label',`Target: ${voxelTargetMode==='block'?'Block':'Object'}`);refreshVoxelWorld()};
}
function disableHandControl(){if(!voxelHand)return;if(voxelGhost&&voxelCarrySource==='hand')voxelCarrySource='mouse';voxelHand.disable($('hand-preview'),$('hand-landmarks'));drawSceneHand(null);$('hand-pointer').classList.remove('is-visible','is-grabbed');clearHandTargets();voxelBlockSelected=null;voxelHeldBlock=null;voxelHandDepth=null;voxelGrabOffset=null;voxelHandRecovering=false;$('hand-enable').disabled=false;$('hand-disable').disabled=true;$('hand-finish').disabled=true;clearVoxelKeys();if(voxelView)refreshVoxelWorld()}
function captureVoxelWorld(){voxelView.draw();status('placement-status','Voxel theatre view saved to the Project Album.');voxelWorldCommit({photo:{image:voxelView.canvas.toDataURL('image/png'),zoom:1,camera:{eye:voxelEye,yaw:voxelYaw,pitch:voxelPitch}}})}
async function recordVoxelWalkthrough(){const button=$('world-record'),canvas=voxelView.canvas;if(!canvas.captureStream||typeof MediaRecorder==='undefined')return status('placement-status','This browser cannot record the WebGL view.');button.disabled=true;const stream=canvas.captureStream(20),mime=MediaRecorder.isTypeSupported('video/webm;codecs=vp8')?'video/webm;codecs=vp8':'video/webm',recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:900000}),chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};const done=new Promise(resolve=>recorder.onstop=resolve);recorder.start(200);const oldYaw=voxelYaw,start=performance.now();await new Promise(resolve=>{const tick=now=>{const t=Math.min(1,(now-start)/3200);voxelYaw=oldYaw+Math.sin(t*Math.PI*2)*.34;setVoxelCamera();voxelView.draw();t<1?requestAnimationFrame(tick):resolve()};requestAnimationFrame(tick)});recorder.stop();await done;stream.getTracks().forEach(t=>t.stop());voxelYaw=oldYaw;setVoxelCamera();const blob=new Blob(chunks,{type:mime}),link=$('world-record-download'),video=$('world-record-preview');if(link.href?.startsWith('blob:'))URL.revokeObjectURL(link.href);link.href=URL.createObjectURL(blob);link.download=`voxel-theatre-walkthrough-${new Date().toISOString().replaceAll(':','-')}.webm`;link.hidden=false;video.src=link.href;video.hidden=false;const reader=new FileReader();reader.onload=()=>{voxelWorldCommit({recording:{data:reader.result,mime:'video/webm'}});button.disabled=false;status('placement-status','Walkthrough ready to download.')};reader.onerror=()=>{button.disabled=false;status('placement-status','Walkthrough recording could not be saved.')};reader.readAsDataURL(blob)}
async function requestVoxelPointerLock(){
  if(voxelCurtainHeld||voxelGhost||voxelHeldBlock)return status('world-hint','Release or cancel the held item before resuming walking.');
  if(!$('voxel-chest').classList.contains('is-closed'))return status('world-hint','Close the Chest before resuming walking.');
  if($('hand-control-panel').open)return status('world-hint','Close Hand Control Settings before resuming walking.');
  setVoxelMode('explore',false);clearVoxelKeys();voxelWalkArmed=true;voxelKeyboardFallback=false;voxelView.canvas.focus({preventScroll:true});
  try{if(!voxelView.canvas.requestPointerLock)throw Error('Pointer Lock API is unavailable.');await Promise.resolve(voxelView.canvas.requestPointerLock());status('world-hint','WASD moves · mouse looks · Shift moves faster · Escape releases the pointer.')}catch(error){voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});status('world-hint',`Pointer lock unavailable (${error.message}). WASD fallback is active while the canvas is focused; drag to look.`)}
  voxelMode='explore';voxelState.mode='explore';for(const name of ['look','arrange'])$(`mode-${name}`).setAttribute('aria-pressed',name==='look');status('world-mode-label','Explore');$('arrange-panel').open=false;updateWalkControl();voxelWorldCommit();requestAnimationFrame(()=>{voxelView.canvas.focus({preventScroll:true});updateVoxelDiagnostics()});updateVoxelDiagnostics();
}
function releaseVoxelEnvironmentGeometry(){for(const item of voxelArchitecture?.items||[])voxelView.release(item);for(const item of voxelCurtainItems.values())voxelView.release(item);voxelCurtainItems.clear();if(voxelPhysicalChest){voxelView.release(voxelPhysicalChest.base);voxelView.release(voxelPhysicalChest.lid);voxelPhysicalChest=null}}
function rebuildVoxelEnvironment(){releaseVoxelEnvironmentGeometry();voxelArchitecture=theatreArchitecture(voxelView,voxelEnvironmentId());voxelView.stageSet=voxelArchitecture.items;buildPhysicalChest();buildVoxelTransforms();const layout=currentVoxelLayout(),floor=$('floor-plan-level');floor.options[1].textContent=layout.balconies[0].label;floor.options[2].textContent=layout.balconies[1].label;floor.value=voxelState.last_floor&&[...floor.options].some(option=>option.value===voxelState.last_floor)?voxelState.last_floor:'stalls';$('world-environment').value=voxelEnvironmentId();status('world-location',layout.kind==='opera'?'Tea Hall · Timber Galleries · Opera Stage':'Foyer · Galleries · Auditorium · Stage')}
function cancelVoxelEnvironmentActions(){if(voxelCurtainHeld){voxelState.curtains[voxelCurtainHeld.side]=voxelCurtainHeld.start;voxelCurtainHeld=null}if(voxelObjectDrag){const instance=(voxelState.instances||[]).find(item=>item.id===voxelObjectDrag.id);if(instance)Object.assign(instance,clone(voxelObjectDrag.start))}voxelObjectDrag=null;setVoxelTrashHover(null);voxelGhost=null;voxelHeldBlock=null;voxelBlockSelected=null;voxelBlockTarget=null;voxelHandTarget=null;voxelCurtainTarget=null;voxelInventoryTarget=null;voxelGrabOffset=null;voxelHandDepth=null;voxelSeated=null;$('hand-finish').disabled=true;$('placement-confirm').disabled=$('placement-cancel').disabled=true;$('floor-plan-stand').hidden=true;clearVoxelKeys()}
function switchVoxelEnvironment(environmentId){if(!environmentIds.includes(environmentId)||environmentId===voxelEnvironmentId())return;pauseVoxelInput('Switching environment…');cancelVoxelEnvironmentActions();voxelState.camera={eye:[...voxelEye],yaw:voxelYaw,pitch:voxelPitch};voxelRootState.environments[voxelEnvironmentId()]=voxelState;voxelRootState.active_environment=environmentId;voxelState=voxelRootState.environments[environmentId];voxelState.instances??=[];voxelState.curtains??=browserEnvironmentState(environmentId).curtains;voxelState.active=null;rebuildVoxelEnvironment();const camera=voxelState.camera,spawn=currentVoxelLayout().spawn;if(camera?.eye){voxelEye=resolveVoxelSpawn(camera.eye);voxelYaw=camera.yaw||0;voxelPitch=camera.pitch||0}else{voxelEye=resolveVoxelSpawn(spawn);voxelYaw=0;voxelPitch=0}voxelMode=voxelState.mode==='arrange'?'arrange':'explore';setVoxelCamera();setVoxelMode(voxelMode,false);refreshVoxelWorld();voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});status('placement-status',`${environmentName(environmentId)} loaded. Placements, camera, and map state are independent.`);status('world-hint','Environment ready · WASD is available while the theatre canvas is focused.');voxelWorldCommit()}
function bindVoxelWorld(){
  $('world-environment').onchange=event=>switchVoxelEnvironment(event.target.value);
  for(const mode of ['look','arrange'])$(`mode-${mode}`).onclick=()=>setVoxelMode(mode);
  $('enter-theatre').onclick=requestVoxelPointerLock;
  document.addEventListener('pointerlockchange',()=>{if(kind!=='world')return;clearVoxelKeys();const locked=document.pointerLockElement===voxelView.canvas;$('world-view').closest('.voxel-world-view')?.classList.toggle('pointer-locked',locked);if(locked){voxelWalkArmed=true;voxelKeyboardFallback=false;voxelView.canvas.focus({preventScroll:true});status('world-hint','WASD moves on your horizontal heading · mouse looks around · Shift moves faster · E toggles the Chest · Escape releases the pointer.')}else if(!voxelKeyboardFallback){voxelWalkArmed=false;status('world-hint','Walking paused. Choose Resume Walking to continue.')}updateWalkControl();updateVoxelDiagnostics()});
  document.addEventListener('pointerlockerror',()=>{voxelKeyboardFallback=true;voxelWalkArmed=true;voxelView.canvas.focus({preventScroll:true});status('world-hint','Pointer lock was blocked by the browser. WASD fallback is active while the canvas is focused; drag to look.');updateWalkControl();updateVoxelDiagnostics()});
  document.addEventListener('mousemove',event=>{if(kind!=='world'||voxelMode!=='explore'||voxelCurtainHeld||voxelGhost||voxelHeldBlock)return;const locked=document.pointerLockElement===voxelView.canvas,fallback=voxelKeyboardFallback&&event.buttons===1;if(!locked&&!fallback)return;voxelYaw-=event.movementX*.0022;voxelPitch=clamp(voxelPitch-event.movementY*.0018,-.82,.82);setVoxelCamera()});
  const movementCodes=['KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight'];
  const keydown=event=>{if(kind!=='world')return;recordVoxelCode(event.code);if(event.repeat||voxelTyping()){updateVoxelDiagnostics();return}if(event.code==='Escape'){event.preventDefault();if(voxelCurtainHeld){finishCurtainDrag(true);pauseVoxelInput('Curtain movement cancelled. Choose Resume Walking to continue.')}else if(voxelGhost){cancelVoxelPlacement();pauseVoxelInput('Placement cancelled. Choose Resume Walking to continue.')}else if(voxelHeldBlock){voxelHeldBlock=null;$('hand-finish').disabled=true;refreshVoxelWorld();pauseVoxelInput('Block carry cancelled. Choose Resume Walking to continue.')}else pauseVoxelInput();return}if(event.code==='KeyE'&&physicalChestNear()){event.preventDefault();toggleVoxelChest('physical');return}if(!movementCodes.includes(event.code)){updateVoxelDiagnostics();return}event.preventDefault();if(voxelSeated){voxelCollision='seated · choose Stand Up before walking';status('floor-plan-status','Choose Stand Up before walking.');updateVoxelDiagnostics();return}if(!voxelInputActive()){voxelCollision=`input ${event.code} received · controller is ${voxelControllerMode()}`;updateVoxelDiagnostics();return}voxelKeys.add(event.code);voxelCollision='clear';updateVoxelDiagnostics()};
  const keyup=event=>{if(kind!=='world')return;voxelKeys.delete(event.code);updateVoxelDiagnostics()};document.addEventListener('keydown',keydown,true);document.addEventListener('keyup',keyup,true);window.addEventListener('blur',()=>{voxelWalkArmed=false;voxelKeyboardFallback=false;clearVoxelKeys()});document.addEventListener('visibilitychange',()=>{if(document.hidden){voxelWalkArmed=false;voxelKeyboardFallback=false;clearVoxelKeys()}});
  document.addEventListener('fullscreenchange',()=>{if(kind!=='world')return;clearVoxelKeys();if(!document.fullscreenElement)pauseVoxelInput('Full screen closed. Choose Walk to continue.');else{voxelView.canvas.focus({preventScroll:true});status('world-hint','Full screen active · choose Walk to begin.')}updateWalkControl();updateVoxelDiagnostics()});
  $('world-reset').onclick=()=>{pauseVoxelInput('Position reset. Choose Resume Walking to continue.');voxelEye=resolveVoxelSpawn(currentVoxelLayout().spawn);voxelYaw=0;voxelPitch=0;setVoxelCamera();voxelWorldCommit()};$('world-fullscreen').onclick=async()=>{clearVoxelKeys();if(document.fullscreenElement){await document.exitFullscreen();return}try{await $('world-shell').requestFullscreen()}catch(error){status('world-hint',`Full screen is unavailable in this browser (${error.message}). First-person controls remain available.`)}await requestVoxelPointerLock()};
  for(const button of document.querySelectorAll('[data-location]'))button.onclick=()=>{pauseVoxelInput('Location changed. Choose Resume Walking to continue.');const layout=currentVoxelLayout(),opera=layout.kind==='opera',locations=opera?{foyer:layout.spawn,gallery:[-6.75,-8.85,7.8],auditorium:[0,-9.8,1.72],stage:[0,6.3,2.9],balcony:[6.75,-8.85,7.8]}:{foyer:layout.spawn,gallery:[-7,-13,1.72],auditorium:[0,-7,2.65],stage:[0,7,3.2],balcony:[9.2,-4,4.75]},location=button.dataset.location;voxelEye=resolveVoxelSpawn(locations[location]);if(location==='stage')voxelYaw=Math.PI;else if(location==='gallery'||location==='balcony')voxelYaw=Math.atan2(layout.stageSight[0]-voxelEye[0],layout.stageSight[1]-voxelEye[1]);else voxelYaw=0;voxelPitch=opera&&(location==='gallery'||location==='balcony')?-.12:0;setVoxelCamera();voxelWorldCommit()};
  $('arrange-panel').ontoggle=()=>{if($('arrange-panel').open)pauseVoxelInput('Arrange panel open · walking and mouse-look are paused.')};$('hand-control-panel').ontoggle=()=>{if($('hand-control-panel').open)pauseVoxelInput('Hand Control panel open · walking and mouse-look are paused.')};
  $('world-objects').onchange=e=>{voxelState.active=e.target.value||null;refreshVoxelWorld();voxelWorldCommit()};$('world-duplicate').onclick=()=>{const source=activeVoxelInstance();if(!source)return;const copy=clone(source);copy.id=crypto.randomUUID();copy.position[0]+=.5;voxelState.instances.push(copy);voxelState.active=copy.id;refreshVoxelWorld();voxelWorldCommit()};$('world-remove').onclick=()=>{if(voxelState.active)removeVoxelInstance(voxelState.active,'button')};$('trash-undo-button').onclick=undoVoxelInstanceRemoval;
  $('placement-surface').onchange=()=>{if(!voxelGhost)return;const previous=clone(voxelGhost),next=placementPreset(worldAssets.get(voxelGhost.asset),$('placement-surface').value);voxelGhost={...next,rotation:previous.rotation||next.rotation,scale:previous.scale||next.scale,valid:true};voxelHandLastValid=clone(voxelGhost);status('placement-asset',`${worldAssets.get(voxelGhost.asset).name} · previewing on ${voxelGhost.surface}`);refreshVoxelWorld()};$('placement-confirm').onclick=()=>confirmVoxelPlacement('mouse');$('placement-cancel').onclick=cancelVoxelPlacement;
  $('close-chest').onclick=closeVoxelChest;$('open-chest').onclick=()=>toggleVoxelChest('shortcut');$('viewport-chest').onclick=()=>toggleVoxelChest('viewport');for(const button of document.querySelectorAll('#asset-filters button'))button.onclick=()=>{voxelFilter=button.dataset.filter;for(const item of document.querySelectorAll('#asset-filters button'))item.setAttribute('aria-pressed',item===button);renderVoxelChest()};
  document.addEventListener('pointermove',moveChestAssetDrag,true);document.addEventListener('pointerup',finishChestAssetDrag,true);document.addEventListener('pointercancel',finishChestAssetDrag,true);
  voxelView.canvas.addEventListener('pointerdown',event=>{voxelView.canvas.focus({preventScroll:true});if(event.button===0&&voxelGhost&&voxelCarrySource!=='hand'&&!voxelAssetDrag?.carrying){event.preventDefault();updateVoxelPlacement(event.clientX,event.clientY);if(voxelGhost.valid)confirmVoxelPlacement('mouse')}});voxelView.canvas.addEventListener('pointermove',event=>{if(voxelGhost&&voxelCarrySource!=='hand'&&!voxelAssetDrag?.carrying)updateVoxelPlacement(event.clientX,event.clientY)});
  $('camera-button').onclick=captureVoxelWorld;$('world-record').onclick=()=>recordVoxelWalkthrough().catch(reportError);$('send-theatre-blender').onclick=()=>voxelWorldCommit({send_blender_scene:true});
}
async function showVoxelWorld(args,first){worldMeshData=args.meshes||{};worldAssets=new Map((args.assets||[]).map(asset=>[asset.id,asset]));if(first){voxelRootState=cachedEnvironmentRoot(normalizeEnvironmentRoot(args.state));voxelState=voxelRootState.environments[voxelRootState.active_environment];voxelState.instances??=[];voxelState.active??=null;voxelState.curtains={left:clamp(Number(voxelState.curtains?.left)||0,0,1),right:clamp(Number(voxelState.curtains?.right)||0,0,1)};voxelState.voxel_version=5;voxelState.snap=voxelState.snap!==false;for(const instance of voxelState.instances){if(!instance.position){instance.position=[(instance.angle||0)*8,-3,2.2];instance.rotation=instance.rotation||[0,0,0];instance.scale=instance.scale||1}instance.block_edits??={}}voxelView=new Viewport($('world-view'),{select:selectVoxelItem,deselect:deselectVoxelItem,hover:hoverVoxelWorld,grab:beginMouseVoxelDrag,move:moveMouseVoxelDrag,commit:finishMouseVoxelDrag,canNavigate:()=>voxelMode==='arrange'&&!voxelCurtainHeld&&!voxelObjectDrag&&!voxelGhost&&!voxelHeldBlock,wheel:()=>voxelMode==='explore'||Boolean(voxelCurtainHeld||voxelObjectDrag||voxelGhost||voxelHeldBlock)});rebuildVoxelEnvironment();bindVoxelWorld();bindVoxelFloorPlan();setupHandControl();const camera=voxelState.camera,spawn=currentVoxelLayout().spawn;if(camera?.eye){voxelEye=resolveVoxelSpawn(camera.eye);voxelYaw=camera.yaw||0;voxelPitch=camera.pitch||0}else{voxelEye=resolveVoxelSpawn(spawn);voxelYaw=0;voxelPitch=0}setVoxelCamera();voxelFrame=requestAnimationFrame(voxelWalk)}else{const previous=voxelEnvironmentId(),incoming=normalizeEnvironmentRoot(args.state);voxelRootState=mergeEnvironmentRoots(voxelRootState,incoming);voxelState=voxelRootState.environments[voxelRootState.active_environment];voxelState.curtains??=browserEnvironmentState(voxelEnvironmentId()).curtains;if(previous!==voxelEnvironmentId())rebuildVoxelEnvironment()}$('world-environment').value=voxelEnvironmentId();$('world-snap').checked=voxelState.snap!==false;$('world-snap').onchange=()=>{voxelState.snap=$('world-snap').checked;voxelWorldCommit()};if(voxelSelectedAsset&&!worldAssets.has(voxelSelectedAsset))voxelSelectedAsset=null;renderVoxelChest();renderAlbum(args.album);setVoxelMode(voxelState.mode==='arrange'?'arrange':'explore',false);refreshVoxelWorld();updateVoxelDiagnostics()}

function synchronizeEnvironmentRoot(raw){let incoming;try{incoming=normalizeEnvironmentRoot(JSON.parse(raw)?.root)}catch(_error){return}if(kind==='object'&&objectTheatreView){const previous=objectEnvironmentId(),merged=mergeEnvironmentRoots(objectWorldRoot,incoming);if(objectWorldSignature(merged)===objectWorldSignature(objectWorldRoot))return;objectWorldRoot=merged;objectWorldPendingSignature=objectWorldSignature(merged);objectWorldState=objectWorldRoot.environments[objectWorldRoot.active_environment];objectSelectedInstance=objectWorldState.active||null;$('object-environment').value=objectEnvironmentId();if(previous!==objectEnvironmentId())rebuildObjectArchitecture();else refreshObjectTheatre()}else if(kind==='world'&&voxelView){const previous=voxelEnvironmentId(),merged=mergeEnvironmentRoots(voxelRootState,incoming);if(objectWorldSignature(merged)===objectWorldSignature(voxelRootState))return;cancelVoxelEnvironmentActions();voxelRootState=merged;voxelState=voxelRootState.environments[voxelRootState.active_environment];if(previous!==voxelEnvironmentId())rebuildVoxelEnvironment();const camera=voxelState.camera,spawn=currentVoxelLayout().spawn;if(camera?.eye){voxelEye=resolveVoxelSpawn(camera.eye);voxelYaw=camera.yaw||0;voxelPitch=camera.pitch||0}else{voxelEye=resolveVoxelSpawn(spawn);voxelYaw=0;voxelPitch=0}setVoxelCamera();refreshVoxelWorld()}}
window.addEventListener('storage',event=>{if(event.key===environmentCacheKey()&&event.newValue)synchronizeEnvironmentRoot(event.newValue)});

function reportError(error) {
  console.error(error);
  status('error',error.message||'An editor operation could not be completed.');
}
window.addEventListener('message',event=>{
  if(event.source!==parent || event.data?.type!=='streamlit:render') return;
  const args=event.data.args, first=epoch!==args.epoch;
  if(kind==='world'&&args.kind!=='world'){disableHandControl();clearVoxelKeys();if(document.pointerLockElement)document.exitPointerLock()}
  kind=args.kind;
  epoch=args.epoch;
  document.body.dataset.kind=kind;
  document.documentElement.dataset.kind=kind;
  try{const frame=window.frameElement,host=frame?.closest('[data-testid="stCustomComponentV1"]');frame?.classList.toggle('object-creation-component-frame',kind==='object');host?.classList.toggle('object-creation-component-host',kind==='object');if(frame){frame.style.background=kind==='object'?'transparent':'';frame.style.border=kind==='object'?'0':'';frame.style.boxShadow=kind==='object'?'none':''}}catch(error){console.warn('The component surface could not be synchronized.',error)}
  $(kind).hidden=false;
  if(kind==='gallery') {
    try { showGallery(args,first); } catch(error) {reportError(error);}
  } else if(kind==='color') {
    try { showColor(args,first); } catch(error) {reportError(error);}
    sourceId=args.source_id;
  } else if(kind==='object') {
    args.world=cachedEnvironmentRoot(normalizeEnvironmentRoot(args.world));
    showVoxelCreator(args,first).catch(reportError);
  } else if(kind==='world') {
    args.state=cachedEnvironmentRoot(normalizeEnvironmentRoot(args.state));
    showVoxelWorld(args,first).catch(reportError);
  }
});
const componentBody=document.body;
if(componentBody)new ResizeObserver(()=>post('streamlit:setFrameHeight',{height:Math.ceil(componentBody.getBoundingClientRect().height)+4}))
  .observe(componentBody);
post('streamlit:componentReady',{apiVersion:1});
window.addEventListener('pagehide',()=>{if(voxelHand)disableHandControl()});
