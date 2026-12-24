const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('src/chart-height.js','utf8');

function setup(height,panes=0){
 const classes=new Set(),captured=new Set(),events={},saved=[],attrs={};
 const root={classList:{add:k=>classes.add(k),remove:k=>classes.delete(k)}};
 const work={style:{setProperty(k,v){assert.equal(k,'--chart-height');work.height=parseInt(v)}}};
 const handle={setAttribute:(k,v)=>attrs[k]=v,focus(){},
  setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id),releasePointerCapture:id=>captured.delete(id)};
 const ctx={innerWidth:1440,innerHeight:940,OSC:112,CH:{height},drag:null,full:false,
  document:{documentElement:root},$:id=>({work,chartResize:handle})[id],
  isFull:()=>ctx.full,saveCH:()=>saved.push(ctx.CH.height),addEventListener:(k,fn)=>events[k]=fn};
 vm.runInNewContext(source+'\nglobalThis.control=chartHeight',ctx);
 ctx.control.update(panes);
 function send(type,opts={}){
  const e={pointerId:1,isPrimary:true,button:0,pointerType:'mouse',clientY:500,clientX:150,
   preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true},...opts};
  handle['on'+type](e);return e;
 }
 function resize(width,height){ctx.innerWidth=width;ctx.innerHeight=height;events.resize()}
 return {ctx,work,attrs,send,events,resize,saved,captured,classes};
}

test('mouse resize moves the whole chart and persists only on release',()=>{
 const {work,send,attrs,saved,captured,classes}=setup();
 assert.equal(work.height,610);
 assert.ok(send('pointerdown').prevented);
 assert.ok(captured.has(1)&&classes.has('sizingChart'));
 send('pointermove',{clientY:380});
 assert.equal(work.height,490);assert.equal(attrs['aria-valuenow'],490);
 send('pointermove',{pointerId:2,clientY:300});send('pointerup',{pointerId:2});
 assert.equal(work.height,490);assert.deepEqual(saved,[]);
 send('pointerup');assert.deepEqual(saved,[490]);
 assert.equal(captured.size,0);assert.equal(classes.size,0);
 assert.equal(setup(saved[0]).work.height,490);
 send('dblclick');assert.equal(work.height,610);assert.equal(saved.at(-1),undefined);
});

test('one finger can resize both ways and a double tap restores the responsive default',()=>{
 const {work,send,resize,saved}=setup();
 resize(390,800);
 const touch=(type,opts)=>send('pointer'+type,{pointerType:'touch',...opts});
 assert.equal(work.height,416);
 touch('down');touch('move',{clientY:580});touch('up');
 touch('down');touch('move',{clientY:440});touch('up');
 assert.deepEqual(saved,[496,436]);
 for(const timeStamp of [100,350]){touch('down');touch('up',{timeStamp})}
 assert.equal(work.height,416);assert.equal(saved.at(-1),undefined);
 resize(390,860);assert.equal(work.height,447);
});

test('clamping across orientation and indicator changes does not overwrite the preferred height',()=>{
 const {ctx,work,resize,saved,attrs,send}=setup(550);
 resize(810,390);
 assert.equal(work.height,attrs['aria-valuemax']);assert.ok(work.height<390);
 send('pointerdown');send('pointermove',{clientY:950});send('pointerup');
 assert.equal(ctx.CH.height,550);assert.deepEqual(saved,[]);
 resize(390,844);assert.equal(work.height,550);
 resize(1440,940);
 ctx.control.update(1);assert.equal(work.height,550);
 const min=attrs['aria-valuemin'];
 ctx.control.update(2);assert.ok(attrs['aria-valuemin']>min);
 assert.equal(work.height,550);assert.deepEqual(saved,[]);
});

test('bounds apply to drag and keyboard, Enter restores automatic sizing with indicators',()=>{
 const {send,work,attrs}=setup(500,1);
 for(const [clientY,bound] of [[-3000,'min'],[3000,'max']]){
  send('pointerdown');send('pointermove',{clientY});send('pointerup');
  assert.equal(work.height,attrs['aria-value'+bound]);
 }
 const key=key=>assert.ok(send('keydown',{key}).prevented);
 key('Home');assert.equal(work.height,attrs['aria-valuemin']);
 key('ArrowDown');assert.equal(work.height,attrs['aria-valuemin']+10);
 key('End');key('ArrowUp');assert.equal(work.height,attrs['aria-valuemax']-10);
 key('Enter');assert.equal(work.height,610+112);
});

test('interrupted gestures restore the previous height and clear capture',()=>{
 for(const reason of ['pointercancel','lostpointercapture','blur','Escape','resize','fullscreen']){
  const {ctx,work,send,events,saved,captured,classes}=setup(470);
  send('pointerdown');send('pointermove',{clientY:370});
  assert.equal(work.height,340);
  if(reason==='fullscreen')ctx.control.cancel();
  else if(reason==='Escape')assert.ok(send('keydown',{key:'Escape'}).stopped);
  else if(events[reason])events[reason]();
  else send(reason);
  send('pointerup');
  assert.equal(work.height,470,reason);assert.deepEqual(saved,[]);
  assert.equal(captured.size,0);assert.equal(classes.size,0);
 }
});

test('fullscreen, competing drawing gestures and non-primary pointers cannot start a resize',()=>{
 const {ctx,send,captured,work}=setup(440);
 ctx.full=true;send('pointerdown');ctx.full=false;
 ctx.drag={kind:'level'};send('pointerdown');ctx.drag=null;
 send('pointerdown',{button:2});send('pointerdown',{isPrimary:false});
 send('pointermove',{clientY:680});
 assert.equal(captured.size,0);assert.equal(work.height,440);
});
