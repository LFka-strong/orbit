const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const core=fs.readFileSync('src/core.js','utf8'),ui=fs.readFileSync('src/ui.js','utf8');
const onTick=x=>Math.round(x*20)/20; // Test contract trades in increments of 0.05.

function setup(side=1){
 const sym='TESTUSDT',nodes={},messages=[];
 let saved;
 const h=(_,attrs)=>{
  const el={value:'',...attrs,validity:{badInput:false},classList:{toggle(){}},append(){},
   get valueAsNumber(){return this.value===''?NaN:+this.value}};
  if(el.id)nodes[el.id]=el;return el;
 };
 const $=id=>nodes[id]??=h();
 const ctx={pair:{options:[],value:sym},sym,side,online:true,fresh:()=>true,now:()=>1000,
  localStorage:{getItem:()=>saved,setItem:(_,s)=>saved=s},setInterval(){},addEventListener(){},
  toast:t=>messages.push(t),decimals:n=>(String(n).split('.')[1]||'').length,document:{},$,h};
 vm.createContext(ctx);
 vm.runInContext(core+ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf('const setText='),ui.indexOf('for(const [k,t]'))+
  ui.slice(ui.indexOf('function orderField('),ui.indexOf("$('tpsl').onchange"))+`
  const form={side,type:'market',tpsl:true,lev:2},a=createAccount('base',10000);
  const meta=META[sym]={dec:2,tick:.05,step:.01,min:.01};
  const q=PX[sym]={last:100,mark:100,bid:99,ask:101};
  function calculate(){previewLevels(orderEntry(form.type,form.side,+$('ordPrice').value,q,meta),2,meta,q)}
  globalThis.api={form,meta,q,selectedLevels,calculate,orderLevels,rewardRisk,
   get account(){return current()},reload(){S=loadState()},
   submit:o=>submitOrder(current(),{sym,side:form.side,margin:100,lev:form.lev,type:'market',...o}),
   fill:(price,half=0)=>{Object.assign(q,{last:price,mark:price,bid:price-half,ask:price+half});onPrice(sym,price)}};
  `,ctx);
 function input(id,value){
  const e=nodes[id];e.value=String(value);e.oninput();
 }
 return {api:ctx.api,nodes,ctx,input,messages};
}

for(const side of [1,-1]){
 for(const lev of [1,2,5])test(`${side} market ${lev}x: entry uses the executable quote, not Last`,()=>{
  const {api:s}=setup(side);
  assert.equal(s.submit({lev,tpPct:50,slPct:25}),null);
  const p=s.account.positions[0],entry=100+side;
  assert.equal(p.entry,entry);
  assert.equal(p.tp,onTick(entry+side*entry*.5/lev));
  assert.equal(p.sl,onTick(entry-side*entry*.25/lev));
  assert.equal(s.rewardRisk(side*(p.tp-entry),side*(entry-p.sl)),'2,00');
 });

 test(`${side} limit: both percentages survive storage and fill, even across a gap`,()=>{
  const {api:s}=setup(side),at=100-side*10;
  assert.equal(s.submit({type:'limit',price:at+.01,tpPct:50,slPct:25}),null);
  s.reload();const [o]=s.account.orders;
  assert.equal(o.price,at);assert.equal(o.tpPct,50);assert.equal(o.slPct,25);
  s.fill(at-side);const [p]=s.account.positions;
  assert.equal(p.entry,at);assert.equal(p.tp,at+side*at*.25);assert.equal(p.sl,at-side*at*.125);
 });

 test(`${side} stop: recalculate percentages from actual execution and preserve manual prices`,()=>{
  const at=100+side*10,trigger=100+side*15,entry=trigger+side*.2;
  for(const manual of ['tp','sl']){
   const {api:s}=setup(side);
   const levels=manual==='sl'?{tpPct:50,sl:100}:{tp:100+side*40,slPct:25};
   assert.equal(s.submit({type:'stop',price:at,...levels}),null);
   s.reload();s.fill(trigger,.2);
   assert.equal(s.account.orders.length,0);
   const [p]=s.account.positions;assert.equal(p.entry,entry);
   assert.equal(p.tp,manual==='tp'?levels.tp:onTick(entry+side*entry*.25));
   assert.equal(p.sl,manual==='sl'?levels.sl:onTick(entry-side*entry*.125));
  }
 });

 test(`${side} trigger crossed a fixed TP or SL: reject the entire order before charging`,()=>{
  for(const type of ['limit','stop']){
   const {api:s,messages}=setup(side),dir=type==='limit'?-side:side;
   const levels=type==='limit'?{sl:100+dir*11}:{tp:100+dir*11};
   assert.equal(s.submit({type,price:100+dir*10,...levels}),null);
   s.fill(100+dir*12);
   assert.equal(s.account.positions.length,0);assert.equal(s.account.orders.length,0);
   assert.equal(s.account.bal,10000);assert.match(messages.at(-1),/отменена.*текущей цены/);
  }
 });

 test(`${side} zero percent means entry and must pass strict Last validation`,()=>{
  const {api:s}=setup(side);
  assert.match(s.submit({slPct:0}),/Стоп-лосс/);
  assert.match(s.submit({type:'stop',price:100+side*5,tpPct:0}),/цены заявки/);
  assert.equal(s.submit({tpPct:0}),null);
  const [p]=s.account.positions;assert.equal(p.tp,p.entry);assert.equal(p.sl,0);
 });
}

test('invalid input, liquidation, non-positive rounded prices and negative percentages fail before mutation',()=>{
 const {api:s}=setup();
 for(const levels of [{tpPct:-1},{slPct:NaN},{slPct:Infinity},{slPct:100},{sl:0.001},{sl:-1},{tp:NaN},{tp:100.02}]){
  assert.ok(s.submit(levels));assert.equal(s.account.positions.length,0);assert.equal(s.account.bal,10000);
 }
});

test('a change in tick size cannot silently move an absolute price at execution',()=>{
 const {api:s,messages}=setup();
 assert.equal(s.submit({type:'stop',price:110,tp:125.05,slPct:25}),null);
 s.meta.tick=.1;s.fill(111);assert.equal(s.account.bal,10000);assert.equal(s.account.positions.length,0);
 assert.match(messages.at(-1),/шаг цены/);
});

test('old price-only orders without tick or percentage fields still execute',()=>{
 const {api:s}=setup();
 s.account.orders.push({sym:'TESTUSDT',type:'limit',side:1,lev:2,margin:100,price:90,tp:111,sl:80,dec:2,step:.01,min:.01});
 s.fill(90);const [p]=s.account.positions;assert.equal(p.tp,111);assert.equal(p.sl,80);
});

test('independent level modes survive quote, leverage, side, type and order price changes',()=>{
 const {api:s,nodes:n,input}=setup();
 input('tpRange',50);input('slPct',25);
 assert.equal(+n.tp.value,126.25);assert.equal(+n.sl.value,88.4);
 assert.equal(n.orderRR.textContent,'2,00');assert.equal(+n.slRange.value,25);
 input('sl','90.00');s.q.ask=104;s.calculate();
 assert.equal(n.sl.value,'90.00');assert.equal(+n.tp.value,130);
 assert.equal(+n.tpPct.value,50);assert.equal(+n.slPct.value,26.9231);
 s.form.lev=4;s.calculate();assert.equal(+n.tp.value,117);assert.equal(+n.slRange.value,54);
 s.form.side=-1;s.calculate();assert.equal(+n.tp.value,86.65);
 assert.equal(n.sl.value,'90.00');assert.match(n.orderError.textContent,/Стоп-лосс/);
 s.form.type='limit';n.ordPrice.value='112.01';s.calculate();assert.equal(+n.tp.value,98);
 n.ordPrice.value='120';s.calculate();assert.equal(+n.tp.value,105);
 assert.equal(s.selectedLevels().sl,90);assert.equal(s.selectedLevels().tpPct,50);
});

test('clearing one level, explicit entry, invalid typed zero price, and disabled levels are distinct',()=>{
 const {api:s,nodes:n,input}=setup();
 input('tpPct',0);input('sl',90);assert.equal(+n.tp.value,101);assert.equal(n.orderRR.textContent,'—');
 input('sl','');assert.equal(n.slPct.value,'');assert.equal(s.selectedLevels().sl,undefined);
 input('sl',0);assert.ok(s.submit(s.selectedLevels()));assert.equal(s.account.positions.length,0);
 n.sl.validity.badInput=true;input('sl','');assert.ok(s.submit(s.selectedLevels()));
 s.form.tpsl=false;assert.equal(s.submit(s.selectedLevels()),null);
 const [p]=s.account.positions;assert.equal(p.tp,0);assert.equal(p.sl,0);
});

test('RR uses prices on the tick grid and active input is not overwritten',()=>{
 const {api:s,nodes:n,input,ctx}=setup();
 s.q.ask=100.11;s.form.lev=5;s.meta.tick=.25;
 input('tpPct','50.00');input('slRange',25);
 assert.equal(n.tpPct.value,'50.00');assert.equal(+n.tp.value,110);assert.equal(+n.sl.value,95);
 assert.equal(n.orderRR.textContent,'1,94');
 ctx.document.activeElement=n.tp;s.q.ask=102;s.calculate();assert.equal(+n.tp.value,110);
 ctx.document.activeElement=null;s.calculate();assert.equal(+n.tp.value,112.25);
 input('tp','135.13');assert.equal(n.tp.value,'135.13');assert.equal(+n.tpRange.value,100);
 assert.equal(s.submit(s.selectedLevels()),null);assert.equal(s.account.positions[0].tp,135.25);
});

test('adding to a position uses the new fill, retains the other level and rejects invalid changes atomically',()=>{
 const {api:s}=setup();
 assert.equal(s.submit({sl:85}),null);
 s.fill(110,1);
 const before=JSON.stringify(s.account);
 assert.match(s.submit({tp:110,slPct:25}),/Тейк-профит/);
 assert.equal(JSON.stringify(s.account),before);
 assert.equal(s.submit({tpPct:50,lev:5}),null);
 assert.equal(s.account.positions.length,1);
 const [p]=s.account.positions;
 assert.equal(p.tp,122.1);assert.equal(p.sl,85);
 assert.ok(p.entry>101&&p.entry<111);
});

test('a stop order with a tight percentage SL that lands inside the spread is cancelled before charging',()=>{
 const {api:s,messages}=setup();
 assert.equal(s.submit({type:'stop',price:105,slPct:.5}),null);
 s.fill(110,1);assert.equal(s.account.positions.length,0);
 assert.match(messages.at(-1),/отменена.*Стоп-лосс/);assert.equal(s.account.bal,10000);
});

test('a manual target that is legal against Last but below the new stop execution price is rejected',()=>{
 const {api:s,messages}=setup();
 assert.equal(s.submit({type:'stop',price:105,tp:110.5}),null);
 s.fill(110,1);assert.equal(s.account.positions.length,0);
 assert.match(messages.at(-1),/отменена.*цены исполнения/);assert.equal(s.account.bal,10000);
});
