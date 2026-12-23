// Run from the repository root: node --test tests/draw-levels.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');

function setup(side=1){
 const events={},globals={},capture=new Set(),messages=[];
 const p={sym:'TESTUSDT',side,entry:100,tp:side>0?140:60,sl:side>0?90:110,liq:side>0?50:150,dec:2,qty:1};
 const account={positions:[p],orders:[]},pair={value:p.sym};let active=account,saves=0,blocked=null;
 const box={addEventListener:(n,f)=>events[n]=f,getBoundingClientRect:()=>({left:0,top:0}),
  classList:{toggle(){},add(){},remove(){}},setPointerCapture:id=>capture.add(id),
  hasPointerCapture:id=>capture.has(id),releasePointerCapture:id=>capture.delete(id)};
 const ctx={box,pair,green:'#00ff00',red:'#ff0000',warn:'#ffff00',CH:{draw:{}},
  bars:[{t:0}],meta:{tick:.05,dec:2},PX:{[p.sym]:{last:side>0?120:80}},current:()=>active,
  candles:{priceToCoordinate:p=>200-p,coordinateToPrice:y=>200-y,attachPrimitive(){}},
  chart:{paneSize:()=>({height:200})},ts:{logicalToCoordinate:n=>n*10,width:()=>300},
  upnl:()=>0,usd:v=>String(v),act:fn=>()=>{const err=fn();if(err)messages.push(err)},
  changed:()=>saves++,tradeBlock:()=>blocked,editLevels(){},objBar(){},toolState(){},
  addEventListener:(n,f)=>globals[n]=f,document:{hidden:false,addEventListener:(n,f)=>globals[n]=f}};
 vm.createContext(ctx);
 const core=fs.readFileSync('src/core.js','utf8');
 vm.runInContext(core.slice(core.indexOf('function checkLevels('),core.indexOf('function cancelOrder(')),ctx);
 const draw=fs.readFileSync('src/draw.js','utf8');
 vm.runInContext(draw.slice(0,draw.indexOf("$('tools').append"))+`
 globalThis.api={moveLevel,tradeLines,cancelTradeDrag,get drag(){return drag},get held(){return held},
 hit(k){const p=current().positions[0];hits=[{line:[0,yOf(p[k]),300,yOf(p[k])],kind:'level',acc:current(),pos:p,which:k}]},
 label(k){hits=[{box:[240,140,50,18],kind:'level',acc:current(),pos:current().positions[0],which:k}]},
 overlap(){CH.draw[pair.value]=[{id:'drawing',type:'rect',p:[{t:0,p:150},{t:100,p:50}]}]},
 };view.w=300;view.h=200;view.dx=10;`,ctx);
 const pointer=(type,y,extra={})=>events[type]({type,clientX:100,clientY:y,pointerId:1,pointerType:'mouse',button:0,...extra});
 return {p,account,pair,ctx,api:ctx.api,capture,messages,pointer,events,globals,
  get saves(){return saves},set active(a){active=a},set blocked(v){blocked=v}};
}

for(const side of [1,-1])for(const which of ['tp','sl'])test(`${side>0?'long':'short'} ${which}: touch drag, snap and save`,()=>{
 const s=setup(side),{p,api,pointer}=s,original=p[which];
 s.ctx.PX[p.sym].last=which==='tp'?100-side*20:100+side*20;
 p[which==='tp'?'sl':'tp']=0;
 api.hit(which);api.overlap();pointer('pointerdown',200-original,{pointerType:'touch'});
 assert.equal(api.drag.kind,'level');pointer('pointermove',103,{pointerType:'touch'});
 assert.equal(api.drag.price,100);assert.equal(api.drag.snapped,true);
 assert.equal(p[which],original);assert.equal(s.saves,0);
 assert.match(api.tradeLines().find(x=>x.active).parts[0].text,/100\.00.*ТВХ/);
 pointer('pointerup',103);assert.equal(p[which],100);assert.equal(s.saves,1);
 assert.equal(api.held,false);assert.equal(s.capture.size,0);
});

test('magnet release zone and tick rounding',()=>{
 const s=setup(),d={acc:s.account,pos:s.p,which:'sl',touch:false,snapped:false};
 s.api.moveLevel(d,109);assert.equal(d.price,100);
 s.api.moveLevel(d,116);assert.equal(d.price,100);
 s.api.moveLevel(d,119.123);assert.equal(d.price,80.9);assert.equal(d.snapped,false);
 s.api.moveLevel(d,111);assert.equal(d.snapped,false);
 s.api.moveLevel(d,109);assert.equal(d.snapped,true);
});

test('invalid side, equal quote and liquidation disable the entry magnet',()=>{
 const s=setup(),d={acc:s.account,pos:s.p,which:'tp',touch:false,snapped:false};
 s.api.moveLevel(d,102);assert.equal(d.snapped,false);
 s.ctx.PX[s.p.sym].last=100;s.api.moveLevel(d,100);assert.equal(d.snapped,false);
 d.which='sl';s.ctx.PX[s.p.sym].last=120;s.p.liq=101;
 s.api.moveLevel(d,100);assert.equal(d.snapped,false);
});

test('quote is rechecked on release; invalid preview never changes saved levels',()=>{
 const s=setup();s.api.hit('sl');s.pointer('pointerdown',110);s.pointer('pointermove',100);
 assert.equal(s.api.drag.price,100);s.ctx.PX[s.p.sym].last=99;
 assert.match(s.api.tradeLines().find(x=>x.active).parts[0].text,/Недопустимо/);
 s.pointer('pointerup',100);assert.equal(s.p.sl,90);assert.equal(s.saves,0);assert.equal(s.messages.length,1);
});

for(const reason of ['pointercancel','lostpointercapture','Escape','blur','hidden','reset'])test(`cancel via ${reason}`,()=>{
 const s=setup();s.api.hit('sl');s.pointer('pointerdown',110);s.pointer('pointermove',100);
 if(reason==='Escape')s.globals.keydown({key:'Escape',preventDefault(){}});
 else if(reason==='blur')s.globals.blur();
 else if(reason==='hidden'){s.ctx.document.hidden=true;s.globals.visibilitychange()}
 else if(reason==='reset')s.api.cancelTradeDrag();else s.pointer(reason,100);
 assert.equal(s.api.drag,null);assert.equal(s.api.held,false);assert.equal(s.capture.size,0);
 assert.equal(s.p.sl,90);assert.equal(s.saves,0);
});

test('closed position, changed account/pair and offline state cannot save a drag',()=>{
 for(const change of [s=>s.account.positions=[],s=>s.active=null,s=>s.pair.value='OTHERUSDT',s=>s.blocked='Нет связи']){
  const s=setup();s.api.hit('sl');s.pointer('pointerdown',110);s.pointer('pointermove',100);change(s);
  s.pointer('pointerup',100);assert.equal(s.p.sl,90);assert.equal(s.saves,0);
 }
});

test('displaced label preserves pointer offset',()=>{
 const s=setup();s.api.label('sl');s.pointer('pointerdown',149,{clientX:260});
 s.pointer('pointermove',139,{clientX:260});assert.equal(s.api.drag.price,100);
});

test('unrelated pointer cannot move or release a level',()=>{
 const s=setup();s.api.hit('sl');s.pointer('pointerdown',110);
 s.pointer('pointermove',100,{pointerId:2});s.pointer('pointerup',100,{pointerId:2});
 assert.equal(s.api.drag.price,90);assert.equal(s.api.held,true);assert.equal(s.saves,0);
});

test('mouse drag saves a tick-rounded level and suppresses chart scrolling',()=>{
 const s=setup();s.api.hit('sl');s.pointer('pointerdown',110);
 let prevented=false,stopped=false;
 s.events.mousedown({cancelable:true,preventDefault(){prevented=true},stopImmediatePropagation(){stopped=true}});
 assert.equal(prevented,true);assert.equal(stopped,true);
 s.pointer('pointermove',120.123);assert.equal(s.api.drag.price,79.9);
 s.pointer('pointerup',120.123);assert.equal(s.p.sl,79.9);assert.equal(s.saves,1);
});

for(const side of [1,-1])for(const which of ['tp','sl'])test(`${side} ${which}: forbidden quote side cannot be saved`,()=>{
 const s=setup(side);s.api.hit(which);s.pointer('pointerdown',200-s.p[which]);
 const quote=s.ctx.PX[s.p.sym].last,price=quote+(which==='tp'?-side:side)*10;
 s.pointer('pointermove',200-price);const original=s.p[which];
 s.pointer('pointerup',200-price);assert.equal(s.p[which],original);assert.equal(s.saves,0);
});
