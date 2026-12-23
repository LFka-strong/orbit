const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ui=fs.readFileSync('src/ui.js','utf8'),feed=fs.readFileSync('src/feed.js','utf8');

class Element{
 constructor(tag,props={},...kids){this.tag=tag;this.children=kids.filter(x=>x instanceof Element);this.textContent=kids.filter(x=>typeof x==='string').join('');this.dataset={};this.style={};this.hidden=false;this.replacements=0;
  if(props.style)this.style.width=props.style.replace('width:','');
 }
 querySelector(tag){return this.children.find(x=>x.tag===tag)||this.children.map(x=>x.querySelector(tag)).find(Boolean)}
 querySelectorAll(){return []}
 replaceChildren(...kids){this.children=kids;this.replacements++}
}
function setup(){
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,new Element('div'));return nodes.get(id)};
 const ctx={pair:{value:'TESTUSDT',options:[]},localStorage:{getItem:()=>null},setInterval(){},addEventListener(){},
  $:node,h:(...args)=>new Element(...args),kv:(k,v)=>new Element('div',{},new Element('span',{},k),new Element('b',{},v)),
  online:true,fresh:()=>true,liveCoins(){},liveRows(){},tradeBlock:()=>null,form:{lev:2,type:'market',side:1,tpsl:false}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('src/core.js','utf8'),ctx);
 vm.runInContext(ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf('const barWidth='),ui.indexOf('const empty='))+
  ui.slice(ui.indexOf('function limitValues('),ui.indexOf('function table('))+
  ui.slice(ui.indexOf('const setText='),ui.indexOf('for(const [k,t]'))+
  ui.slice(ui.indexOf('function calculate('),ui.indexOf('function renderTrade('))+`
  S.view='trade';globalThis.state=S;globalThis.quotes=PX;
  globalThis.api={calculate,limits,liveLimits,limitValues};`,ctx);
 const a={id:'a',status:'active',plan:'base',stage:0,size:10000,bal:10000,dayStart:10000,hwm:10000,days:0,positions:[],orders:[]};
 ctx.state.accounts=[a];ctx.state.active=a.id;node('margin').value='0';
 const position=(sym='TESTUSDT',side=1)=>({sym,side,entry:100,qty:10,margin:500});
 const quote=(sym,price)=>ctx.quotes[sym]={last:price,bid:price,ask:price};
 const snapshot=()=>node('riskBox').children.map(row=>({value:row.querySelector('b').textContent,width:row.querySelector('i').style.width}));
 return {ctx,a,node,position,quote,snapshot,update:()=>ctx.api.calculate()};
}

test('ticks update goal and both drawdowns immediately, preserving nodes and financial state',()=>{
 const s=setup();s.a.positions=[s.position()];s.quote('TESTUSDT',135);s.update();
 assert.match(s.snapshot()[0].value,/\+\$349,89/);assert.equal(s.snapshot()[0].width,'70.0%');
 const rows=[...s.node('riskBox').children],before=JSON.stringify(s.a);
 s.quote('TESTUSDT',99);s.update();
 assert.match(s.snapshot()[0].value,/−\$10,08/);assert.equal(s.snapshot()[0].width,'0.0%');
 assert.match(s.snapshot()[2].value,/\$10,00/);assert.equal(s.snapshot()[2].width,'2.0%');assert.equal(s.snapshot()[3].width,'1.0%');
 s.quote('TESTUSDT',110);s.update();assert.match(s.snapshot()[0].value,/\+\$99,91/);
 assert.equal(s.node('riskBox').replacements,1);rows.forEach((row,i)=>assert.equal(s.node('riskBox').children[i],row));
 assert.equal(JSON.stringify(s.a),before);
});

test('other instruments and shorts contribute even when they are not the displayed chart',()=>{
 const s=setup();s.a.positions=[s.position(),s.position('OTHERUSDT',-1)];
 s.quote('TESTUSDT',100);s.quote('OTHERUSDT',90);s.update();const before=s.snapshot()[0].value;
 s.quote('OTHERUSDT',110);s.update();assert.notEqual(s.snapshot()[0].value,before);assert.match(s.snapshot()[0].value,/−\$100,17/);
});

test('partial/full close, charges and account changes immediately update the panel',()=>{
 const s=setup();s.a.positions=[s.position()];s.quote('TESTUSDT',110);s.update();
 s.a.positions[0].qty=5;s.a.bal+=49;s.update();assert.match(s.snapshot()[0].value,/\+\$98,96/);
 s.a.positions=[];s.a.bal=10090;s.update();assert.match(s.snapshot()[0].value,/\+\$90,00/);
 s.a.bal-=10;s.update();assert.match(s.snapshot()[0].value,/\+\$80,00/);
 const other={...s.a,id:'b',bal:9990,days:2};s.ctx.state.accounts.push(other);s.ctx.state.active='b';s.update();
 assert.match(s.snapshot()[0].value,/−\$10,00/);assert.equal(s.snapshot()[1].value,'2 из 3');
 other.status='failed';s.update();assert.equal(s.snapshot().length,0);assert.equal(s.node('riskStatus').hidden,true);
});

test('stage and trailing-limit changes preserve existing calculation rules',()=>{
 const s=setup();s.update();s.a.stage=2;s.update();assert.equal(s.snapshot().length,3);assert.equal(s.snapshot()[0].value,'0 из 5');
 s.a.plan='turbo';s.a.stage=0;s.a.hwm=11000;s.a.bal=10500;s.update();
 assert.equal(s.snapshot().length,2);assert.match(s.snapshot()[1].value,/\$500,00 из \$660/);
 assert.equal(s.a.hwm,11000);assert.equal(s.a.days,0);
});

test('disconnect, missing quotes, stale instrument and reconnect are visible',()=>{
 const s=setup();s.a.positions=[s.position()];s.quote('TESTUSDT',110);s.update();
 s.ctx.fresh=sym=>!sym;s.update();assert.equal(s.node('riskStatus').hidden,false);assert.match(s.node('riskStatus').textContent,/устарели/);
 s.ctx.online=false;delete s.ctx.quotes.TESTUSDT;s.ctx.fresh=()=>false;s.update();
 assert.match(s.node('riskStatus').textContent,/Нет связи/);assert.match(s.snapshot()[0].value,/^— из/);assert.equal(s.snapshot()[0].width,'0.0%');
 s.ctx.online=true;s.ctx.fresh=()=>true;s.quote('TESTUSDT',105);s.update();
 assert.equal(s.node('riskStatus').hidden,true);assert.match(s.snapshot()[0].value,/\+\$49,92/);
});

function feedSetup(){
 let time=100,calculations=0,syncs=0;const timers=[],intervals=[],handlers={};
 const ctx={queued:0,ready:false,painted:0,bars:[],performance:{now:()=>time},
  calculate:()=>calculations++,Chart:{sync:()=>syncs++},setTimeout:f=>{timers.push(f);return timers.length},
  setInterval:(f,ms)=>intervals.push({f,ms}),document:{hidden:false,addEventListener:(n,f)=>handlers[n]=f},
  addEventListener:(n,f)=>handlers[n]=f,hiddenAt:0,connecting:true,dataAt:Date.now(),Date};
 vm.createContext(ctx);vm.runInContext(feed.slice(feed.indexOf('function refresh('),feed.indexOf('// Сравнение 10')),ctx);
 return {ctx,timers,intervals,handlers,get calculations(){return calculations},get syncs(){return syncs},set time(v){time=v}};
}

test('ticker refresh updates financial UI while chart is loading, with frame throttling',()=>{
 const s=feedSetup();s.ctx.refresh();assert.equal(s.calculations,1);assert.equal(s.syncs,0);
 s.time=105;s.ctx.refresh();s.ctx.refresh();assert.equal(s.timers.length,1);assert.equal(s.calculations,1);
 s.time=117;s.timers.shift()();assert.equal(s.calculations,2);
});

test('fallback and returning to a visible tab refresh even when no chart bars are loaded',()=>{
 const s=feedSetup();s.time=2000;s.intervals.find(x=>x.ms===250).f();assert.equal(s.calculations,1);
 s.handlers.visibilitychange();assert.equal(s.calculations,2);
});
