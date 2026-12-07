/* Pure integer-grid operations shared by the viewport and executed tests. */
(function(root){
'use strict';
const key=b=>b.slice(0,3).join(',');
const axis=mode=>({'Row · X':0,'Column · Z':2,'Depth · Y':1}[mode]);
function segment(blocks,clicked,mode){
 const map=new Map(blocks.map(b=>[key(b),b])),hit=map.get(typeof clicked==='string'?clicked:key(clicked));
 if(!hit)return [];const a=axis(mode);if(a===undefined)return [key(hit)];
 const out=[key(hit)];for(const sign of [-1,1]){let p=hit.slice(0,3);for(;;){p[a]+=sign;if(!map.has(p.join(',')))break;out.push(p.join(','));}}
 return out.sort((x,y)=>Number(x.split(',')[a])-Number(y.split(',')[a]));
}
function resize(blocks,selection,mode,count,from,limit){
 count=Math.max(0,Math.floor(count));const a=axis(mode),set=new Set(selection),chosen=blocks.filter(b=>set.has(key(b))).sort((x,y)=>x[a]-y[a]);
 if(a===undefined||!chosen.length)return {blocks,selected:selection,message:'Choose a row, column or depth segment.'};
 let result=blocks.filter(b=>!set.has(key(b))),line=chosen.map(b=>b.slice()),delta=count-line.length;
 const amounts=n=>from==='Start'?[n,0]:from==='End'?[0,n]:[Math.floor(n/2),Math.ceil(n/2)];
 let [start,end]=amounts(Math.abs(delta)),limited=false;
 if(delta<0){line.splice(Math.max(0,line.length-end),end);line.splice(0,start);}
 else{
  const occupied=new Set(result.map(key));
  for(const [sign,n] of [[-1,start],[1,end]])for(let i=0;i<n;i++){
   const b=line[sign<0?0:line.length-1].slice();b[a]+=sign;
   if(occupied.has(key(b))||result.length+line.length>=limit||Math.abs(b[a])>4096){limited=true;break;}
   if(sign<0)line.unshift(b);else line.push(b);
  }
 }
 result.push(...line);return {blocks:result,selected:line.map(key),message:limited?'Extension limited by a collision, coordinate bound, or total block limit.':`${line.length} blocks in segment.`};
}
function move(blocks,selection,a,step){
 const set=new Set(selection),fixed=new Set(blocks.filter(b=>!set.has(key(b))).map(key));
 const next=blocks.map(b=>{const q=b.slice();if(set.has(key(b)))q[a]+=step;return q;});
 if(next.some((b,i)=>set.has(key(blocks[i]))&&(fixed.has(key(b))||Math.abs(b[a])>4096)))return {blocks,selected:selection,message:'Move blocked by occupied coordinates or grid bounds.'};
 return {blocks:next,selected:next.filter((b,i)=>set.has(key(blocks[i]))).map(key),message:'Moved by one grid step.'};
}
const api={key,axis,segment,resize,move};
if(typeof module!=='undefined')module.exports=api;else root.BlockGrid=api;
})(typeof window!=='undefined'?window:globalThis);
