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

function gesture(width=300){
 const {share,point,$}=setup();
 share.getBoundingClientRect=()=>({left:10,width:width+16});
 function send(type,p,timeStamp,extra={}){
  share['on'+type]({...point(p),type,clientX:18+width*p/100,timeStamp,...extra});
  const v=+share.value;
  assert.equal(share.target,v);
  assert.equal(+$('sharePct').value,v);
  assert.equal(+$('margin').value,10*v);
  return v;
 }
 return {share,send,down:(p,t=0)=>send('pointerdown',p,t),move:(p,t)=>send('pointermove',p,t),
  up:(p,t)=>send('pointerup',p,t)};
}

for(const width of [236,690]){
 test('fast drags cross every quarter without snapping on a '+width+'px track',()=>{
  const {down,move,up}=gesture(width);
  down(10);
  let t=0;
  for(let p=12;p<=90;p+=2)assert.equal(move(p,t+=16),p);
  for(let p=88;p>=10;p-=2)assert.equal(move(p,t+=16),p);
  assert.equal(up(10,t+5),10);
 });

 test('slow drags snap from both sides on a '+width+'px track',()=>{
  const {down,move,up}=gesture(width);
  for(const q of [25,50,75])for(const dir of [-1,1]){
   down(q-5*dir);
   assert.equal(move(q-3*dir,80),q);
   assert.equal(move(q+2*dir,240),q);
   assert.equal(up(q+2*dir,260),q);
  }
 });
}

test('the thumb follows the pointer without a transition until the active drag ends',()=>{
 for(const end of ['pointerup','pointercancel','lostpointercapture']){
  const {share,down,move,send}=gesture();
  down(100);
  assert.equal(share.style.transition,'none');
  assert.equal(move(8,16),8);
  send('pointerup',8,17,{pointerId:2});
  assert.equal(share.style.transition,'none');
  assert.equal(send(end,85,32),end==='pointerup'?85:8);
  assert.equal(share.style.transition,'');
 }
});

test('one continuous drag grabs 25, accelerates through 50, then grabs 75',()=>{
 const {down,move,up}=gesture();
 down(18);
 assert.equal(move(23,160),25);
 assert.equal(move(24,190),25);
 assert.equal(move(27,206),27);
 assert.equal(move(48,260),48);
 assert.equal(move(52,276),52);
 assert.equal(move(70,344),70);
 assert.equal(move(73,440),75);
 assert.equal(up(74,480),75);
});

test('the middle speed band preserves the current snap state without chatter',()=>{
 const {down,move}=gesture();
 down(20);
 assert.equal(move(24,60),24);
 assert.equal(move(25.5,120),25);
 assert.equal(move(29.5,180),25);
 assert.equal(move(27,196),27);
 assert.equal(move(23,256),23);
});

test('fast release, a stationary pointer and a final coalesced move never force a snap',()=>{
 const {down,move,up,send}=gesture();
 down(10);
 assert.equal(move(23,40),23);
 assert.equal(send('pointermove',23,150,{clientY:800}),23);
 assert.equal(up(23,240),23);
 down(90);
 assert.equal(up(77,40),77);
 down(12);
 assert.equal(move(100,50),100);assert.equal(up(0,100),0);
});

test('high-frequency samples retain fast motion while a small noisy step stays attached',()=>{
 const {down,move}=gesture();
 down(24);
 assert.equal(move(24.2,1),25);
 for(let i=2;i<=20;i++)move(24+i*.2,i);
 assert.equal(move(28.2,21),28);
});

test('late native touch input cannot desynchronise share, percentage and margin',()=>{
 const {down,move,share,send,up}=gesture();
 down(19);assert.equal(move(23,120),25);
 share.value='23';assert.equal(send('input',23,121),25);
 assert.equal(move(28,135),28);
 share.value='27.9';assert.equal(send('input',28,136),28);
 assert.equal(up(28,140),28);
});

test('cancellation and lost capture clear the motion history and ignore other pointers',()=>{
 for(const type of ['pointercancel','lostpointercapture']){
  const {down,move,share,send}=gesture();
  down(10);assert.equal(move(52,50),52);
  assert.equal(send('pointermove',80,51,{pointerId:2}),52);
  assert.equal(send(type,80,52),52);
  assert.equal(share.id,null);
  assert.equal(move(80,53),52);
  assert.equal(down(52,54),50);
 }
});

test('direct slider gestures suppress transitions through the last update and clean up on release, cancel or blur',()=>{
 for(const end of ['pointerup','pointercancel','blur']){
  const win=new EventTarget(),events=[];
  const control={classList:{add:k=>events.push('add '+k),remove:k=>events.push('remove '+k)},
   get offsetWidth(){events.push('layout');return 250}};
  const target={closest:()=>control};
  vm.runInNewContext(part('function startSliderDrag(','const PAGES='),{AbortController,addEventListener:win.addEventListener.bind(win)});
  function send(type,extra={}){
   const e=Object.assign(new Event(type),{pointerId:1,isPrimary:true,button:0,...extra});
   Object.defineProperty(e,'target',{value:target});
   win.dispatchEvent(e);
  }
  send('pointerdown',{button:2});send('pointerdown',{isPrimary:false});
  assert.deepEqual(events,[]);
  send('pointerdown');send('pointerup',{pointerId:2});
  assert.deepEqual(events,['add dragging']);
  send(end);send('pointerup');send('blur');
  assert.deepEqual(events,['add dragging','layout','remove dragging']);
 }
});

test('leverage input and buttons sync the label and range with one calculation per event',()=>{
 const {input}=setup(),nodes={lever:input(1,5),lev:{},levUp:{},levDown:{}},updates=[];
 const {lever,lev,levUp,levDown}=nodes,form={lev:2};
 vm.runInNewContext(part('const setText=','function levelScale(')+part('const setLev=','function orderField('),
  {form,$:id=>nodes[id],calculate:()=>updates.push([form.lev,+lever.value,lever.target,lev.textContent])});
 lever.value='4';lever.oninput();levUp.onclick();levDown.onclick();
 lever.max=2;levDown.onclick();levDown.onclick();levDown.onclick();
 assert.deepEqual(updates,[[4,4,75,'4×'],[5,5,100,'5×'],[4,4,75,'4×'],[2,2,100,'2×'],[1,1,0,'1×'],[1,1,0,'1×']]);
});
