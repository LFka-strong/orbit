// Run from the repository root: node --test tests/edit-levels.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const core=fs.readFileSync('src/core.js','utf8'),ui=fs.readFileSync('src/ui.js','utf8'),feed=fs.readFileSync('src/feed.js','utf8');

function setup(side=1,overrides={},tick=.05,last=100,get){
 const sym='TESTUSDT',p={sym,side,entry:100,qty:2,margin:100,liq:100-side*50,dec:2,tp:0,sl:0,...overrides};
 const a={id:'a',status:'active',plan:'base',bal:10000,positions:[p],orders:[]};
 let saves=0;
 const dialog={replaceChildren(el){this.root=el},showModal(){this.open=true},
  addEventListener(name,fn){if(name==='close')this.onclose=fn},close(){this.open=false;this.onclose()}};
 const h=(tag,props,...kids)=>({tag,...props,kids,validity:{badInput:false},setAttribute(k,v){this[k]=v}});
 const ctx={pair:{value:'OTHERUSDT',options:[]},localStorage:{getItem:()=>null,setItem:()=>saves++},
  setInterval(){},addEventListener(){},$:()=>dialog,h,online:true,fresh:()=>true,toast(){},render(){},
  account:a,sym,tick,last,get,decimals:s=>(String(s).split('.')[1]||'').length};
 vm.createContext(ctx);
 vm.runInContext(core+feed.slice(feed.indexOf('async function instrumentMeta('),feed.indexOf('async function openChart('))+
  ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf("let tab='pos'"),ui.indexOf('for(const [k,t]'))+
  ui.slice(ui.indexOf('function editLevels('))+`
  S.accounts=[account];S.active=account.id;
  if(tick)META[sym]={dec:2,tick};META[pair.value]={dec:0,tick:1};PX[sym]={last};
  globalThis.api={state:S,meta:META,quote:PX[sym],refresh:()=>refreshLevels?.()};
  editLevels(account,account.positions[0]);`,ctx);
 function find(match,node=dialog.root){
  if(match(node))return node;
  for(const k of node.kids)if(typeof k==='object'){const el=find(match,k);if(el)return el}
 }
 function field(key){
  const el=find(x=>x.class==='levelField '+key),price=find(x=>x.type==='number',el),slider=find(x=>x.type==='range',el);
  return {price,slider,percent:find(x=>x.tag==='b',el),hint:find(x=>x.tag==='small',el),
   enter:x=>{price.value=String(x);price.oninput()},slide:x=>{slider.value=x;slider.oninput()},
   zero:find(x=>x.tag==='button',el).on};
 }
 return {p,a,ctx,dialog,...ctx.api,tp:field('tp'),sl:field('sl'),get saves(){return saves},
  rr:find(x=>x.tag==='b',find(x=>x.class==='levelRR')),error:find(x=>x.role==='alert'),
  commit:find(x=>x.class==='main').on,cancel:find(x=>x.kids.includes('Отмена')).on};
}

for(const side of [1,-1])for(const lev of [1,2,5])test(`${side>0?'long':'short'} ${lev}x: 50% TP, 25% SL and RR use actual margin`,()=>{
 const s=setup(side,{margin:200/lev,liq:100-side*100/lev});
 assert.equal(s.rr.textContent,'—');
 s.tp.slide(50);s.sl.slide(25);
 assert.equal(+s.tp.price.value,100+side*50/lev);assert.equal(+s.sl.price.value,100-side*25/lev);
 assert.equal(s.tp.percent.textContent,'50,00%');assert.equal(s.sl.percent.textContent,'25,00%');
 assert.equal(s.rr.textContent,'2,00');assert.deepEqual([s.p.tp,s.p.sl,s.saves],[0,0,0]);
 s.commit();assert.equal(s.dialog.open,false);assert.equal(s.saves,1);
 assert.deepEqual([s.p.tp,s.p.sl],[100+side*50/lev,100-side*25/lev]);
});

test('averaged entry and non-decimal tick: RR and preview use executable prices of the position symbol',()=>{
 const s=setup(1,{entry:100.11,qty:3,margin:61.1},.25);
 s.tp.slide(50);s.sl.slide(25);
 assert.equal(+s.tp.price.value,110.25);assert.equal(+s.sl.price.value,95);
 assert.equal(s.rr.textContent,'1,98');
 s.tp.enter('110.13');s.sl.enter('94.996');
 assert.equal(s.tp.price.value,'110.13');assert.match(s.tp.hint.textContent,/110\.25/);
 assert.equal(s.rr.textContent,'1,98');
 s.commit();assert.deepEqual([s.p.tp,s.p.sl],[110.25,95]);
});

test('manual prices reposition sliders, partial close and averaging update percentages without rewriting input',()=>{
 const s=setup();
 s.tp.enter('120.00');s.sl.enter('90');
 assert.equal(+s.tp.slider.value,40);assert.equal(+s.sl.slider.value,20);
 Object.assign(s.p,{entry:105,margin:50,qty:1});s.refresh();
 assert.equal(s.tp.price.value,'120.00');assert.equal(+s.tp.slider.value,30);
 assert.equal(+s.sl.slider.value,30);assert.equal(s.rr.textContent,'1,00');
 s.cancel();assert.equal(s.dialog.open,false);assert.deepEqual([s.p.tp,s.p.sl,s.saves],[0,0,0]);
});

for(const side of [1,-1]){
 test(`${side}: profitable stop survives editing and a manual TP can exceed the scale`,()=>{
  const s=setup(side,{sl:100+side*5,tp:100+side*25},.05,100+side*10);
  assert.match(s.sl.percent.textContent,/Прибыль 10,00%/);
  s.tp.enter(100+side*75);assert.equal(s.tp.percent.textContent,'150,00%');
  assert.equal(+s.tp.slider.value,100);assert.equal(s.tp.hint.textContent,'Вне шкалы');
  assert.equal(s.rr.textContent,'—');s.commit();
  assert.deepEqual([s.p.tp,s.p.sl],[100+side*75,100+side*5]);
 });
 test(`${side}: zero risk sets entry, clearing removes only the chosen level`,()=>{
  const s=setup(side,{tp:100+side*25,sl:100-side*10},.05,100+side*5);
  s.sl.zero();assert.equal(+s.sl.price.value,100);assert.equal(s.rr.textContent,'—');
  s.tp.enter('');assert.equal(s.tp.percent.textContent,'—');s.commit();
  assert.deepEqual([s.p.tp,s.p.sl],[0,100]);
 });
 test(`${side}: zero TP and a TP on the losing side do not produce a classic RR`,()=>{
  const s=setup(side,{sl:100-side*15},.05,100-side*10);
  s.tp.enter(100-side*5);assert.equal(s.rr.textContent,'—');
  s.tp.slide(0);assert.equal(s.rr.textContent,'—');s.commit();assert.equal(s.p.tp,100);
 });
 for(const key of ['tp','sl'])test(`${side} ${key}: quote crossing or equalling a rounded level blocks save`,()=>{
  const s=setup(side),direction=key==='tp'?side:-side;
  s[key].enter(100+direction*5.01);
  for(const move of [5,6]){
   s.quote.last=100+direction*move;s.commit();
   assert.match(s.error.textContent,key==='tp'?/Тейк-профит/:/Стоп-лосс/);
   assert.equal(s.dialog.open,true);assert.equal(s.saves,0);assert.equal(s.p[key],0);
  }
 });
}

test('invalid, incomplete and rounded-to-zero prices never remove an existing level',()=>{
 const s=setup(1,{sl:90});
 for(const value of ['0','-1','0.001','1e309','']){
  s.sl.price.validity.badInput=value==='';s.sl.enter(value);s.commit();
  assert.match(s.error.textContent,/цену/);assert.equal(s.saves,0);assert.equal(s.p.sl,90);
 }
});

test('liquidation, stale or missing quote, closed position and changed account block saving',()=>{
 for(const [change,why] of [
  [s=>s.sl.enter(50),/ликвидации/],[s=>s.ctx.fresh=()=>false,/устарела/],
  [s=>delete s.quote.last,/котировки/],[s=>s.a.positions=[],/закрыта/],[s=>s.state.active=null,/недоступен/]
 ]){
  const s=setup(1,{tp:115});s.tp.slide(50);change(s);s.commit();
  assert.match(s.error.textContent,why);assert.equal(s.saves,0);assert.equal(s.p.tp,115);
 }
});

test('uses stored tick after reload and current tick when it changes before saving',()=>{
 const s=setup(1,{tick:.25},null);
 s.tp.enter('123.14');assert.match(s.tp.hint.textContent,/123\.25/);
 s.meta[s.p.sym]={tick:.05,dec:2};s.refresh();assert.match(s.tp.hint.textContent,/123\.15/);
 s.commit();assert.equal(s.p.tp,123.15);
});

test('legacy position on another instrument waits for its own tick and remembers it after save',async()=>{
 let request;
 const s=setup(1,{},null,100,async path=>{
  request=path;
  return {result:{list:[{symbol:'TESTUSDT',contractType:'LinearPerpetual',settleCoin:'USDT',
   status:'Trading',priceFilter:{tickSize:'0.25'}}]}};
 });
 assert.equal(request,'instruments-info?category=linear&symbol=TESTUSDT');
 s.tp.enter('110.13');s.commit();assert.equal(s.saves,0);assert.match(s.error.textContent,/шага цены/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(s.tp.hint.textContent,/110\.25/);s.commit();
 assert.equal(s.p.tick,.25);assert.equal(s.p.tp,110.25);assert.equal(s.saves,1);
});

test('metadata error is visible and a legacy position is not saved with a guessed tick',async()=>{
 const s=setup(1,{tp:110},null,100,async()=>{throw Error('Биржа не отвечает')});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(s.error.textContent,/Биржа не отвечает/);
 s.tp.slide(50);s.commit();assert.match(s.error.textContent,/шага цены/);
 assert.equal(s.p.tp,110);assert.equal(s.saves,0);
});
