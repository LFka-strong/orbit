const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ui=fs.readFileSync('src/ui.js','utf8');
const part=(start,end)=>ui.slice(ui.indexOf(start),ui.indexOf(end,ui.indexOf(start)));

// No animation clock. Every change must be usable by calculations in the same event.
function setup(){
 const nodes={},updates=[];
 function input(min=0,max=100){
  const css=new Map();
  return {min,max,value:'0',get valueAsNumber(){return Number(this.value)},
   style:{getPropertyValue:k=>css.get(k),setProperty:(k,v)=>css.set(k,v)},
   get target(){return parseFloat(css.get('--pos'))}};
 }
 const $=id=>nodes[id]??=input();
 Object.assign($('share'),{getBoundingClientRect:()=>({left:10,width:316}),focus(){},
  setPointerCapture(id){this.id=id},hasPointerCapture(id){return id===this.id},releasePointerCapture(){this.id=null}});
 const ctx={$,current:()=>({}),maxMargin:()=>1000,floorTo:n=>Math.floor(n*100+1e-8)/100,
  calculate:()=>updates.push([+$('share').value,+$('margin').value])};
 vm.runInNewContext(part('function setSlider(','for(const [k,t]')+part('const clampShare=','const setLev=')+
  'globalThis.api={setSlider,setShare}',ctx);
 const point=p=>({isPrimary:true,button:0,pointerId:1,clientX:18+3*p,preventDefault(){}});
 return {...ctx.api,input,$,point,updates,share:$('share')};
}

test('share snaps within 3%, releases beyond 6%, and stays put after release',()=>{
 const {share,point,updates}=setup();
 share.onpointerdown(point(22));
 for(const p of [31,32,49,44,43,78,101,-1,50])share.onpointermove(point(p));
 share.onpointerup(point(50));share.onpointermove(point(75));
 assert.deepEqual(updates,[25,25,32,50,50,43,75,100,0,50].map(x=>[x,10*x]));
 assert.equal(share.target,50);assert.equal(+share.value,50);
});

test('manual share, rapid reversals and keyboard steps use the latest selection',()=>{
 const {$,share,updates}=setup(),pct=$('sharePct');
 for(const v of ['85','2','72.30']){
  pct.value=v;pct.oninput();
  assert.equal(pct.value,v);assert.equal(+share.value,+v);assert.equal(share.target,+v);
 }
 for(const key of ['ArrowRight','PageDown','Home','End'])share.onkeydown({key,preventDefault(){}});
 assert.deepEqual(updates,[[85,850],[2,20],[72.3,723],[73.3,733],[63.3,633],[0,0],[100,1000]]);
 assert.equal(share.target,100);
});

test('the rounded thumb never overwrites a precise margin or a value outside the track',()=>{
 const {$,share}=setup(),margin=$('margin');
 for(const [text,expected] of [['123.456',12.3],['1005.12',100],['0.01',0]]){
  margin.value=text;margin.oninput();
  assert.equal(margin.value,text);assert.equal(+share.value,expected);
  assert.equal(share.target,expected);assert.equal(+$('sharePct').value,expected);
 }
});

test('leverage accounts for its nonzero minimum and changes of account limits',()=>{
 const {input,setSlider}=setup(),lever=input(1,5);
 for(const [max,value,expected] of [[5,1,0],[5,2,25],[5,5,100],[5,2,25],[2,2,100],[2,1,0]]){
  lever.max=max;setSlider(lever,value);
  assert.equal(+lever.value,value);assert.equal(lever.target,expected);
 }
});

test('native slider events update the target even when the browser has already set the value',()=>{
 const {input,setSlider}=setup(),slider=input();
 for(const v of [100,0,80,40,41]){
  slider.value=String(v);setSlider(slider,v);
  assert.equal(slider.value,String(v));assert.equal(slider.target,v);
 }
});
