const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const src=['feed','core'].map(name=>fs.readFileSync('src/'+name+'.js','utf8')).join('\n');
const noon=Date.parse('2026-12-31T12:00:00Z');

// Monotonic time, the device clock, REST replies and real exchange events advance independently.
function setup(){
 let elapsed=1000,wall=Date.parse('2010-01-01T00:00:00Z'),seq=0;
 const nodes={},handlers={},timers=new Map(),samples=[];
 const node=id=>nodes[id]??={textContent:'',style:{},classList:{toggle(){}},options:[],add(o){this.options.push(o)}};
 node('pair').value='BTCUSDT';
 const listen=(name,fn)=>handlers[name]=fn;
 const ctx={document:{getElementById:node,hidden:false,addEventListener:listen},addEventListener:listen,
  Option:class{constructor(_,value){this.value=value}},Date:class extends Date{static now(){return wall}},
  performance:{now:()=>elapsed},setTimeout(fn,delay){timers.set(++seq,{fn,delay});return seq},
  clearTimeout:id=>timers.delete(id),setInterval(){},localStorage:{getItem:()=>null},navigator:{onLine:true},
  AbortController,WebSocket:class{readyState=1;close(){}},Chart:{stale(){},sync(){}},calculate(){},
  async fetch(url){
   if(!url.endsWith('/time'))return {ok:true,json:async()=>({retCode:0,time:noon+86400000,result:{list:[[]]}})};
   const sample=await samples.shift();
   elapsed+=sample.rtt;
   return {ok:true,json:async()=>({retCode:0,time:sample.time})};
  }};
 vm.createContext(ctx);
 vm.runInContext(src+`
 globalThis.api={now,candleStart,span,exchange,syncTime,showClock,connect,fresh,get,paint,route,
  frame:f=>frame=f,get bars(){return bars},
  start(t){
   online=ready=true;connecting=false;socket=new WebSocket();
   bars=[{t:candleStart(t),o:100,h:100,l:100,c:100,v:1,final:true}];
   chartFreshUntil=t+70000;this.quote();showClock();
  },
  quote(){dataAt=performance.now();readTicker(pair.value,{lastPrice:'100'},now())}
 };`,ctx);
 const api=ctx.api;
 return {api,samples,handlers,document:ctx.document,advance:ms=>elapsed+=ms,jump:ms=>wall+=ms,
  get time(){return node('exchangeTime').textContent},get status(){return node('clockStatus').textContent},
  async sync(time,rtt=0){samples.push({time,rtt});await api.syncTime(true)},
  timer:key=>timers.get(api.exchange[key]),
  fire(key){const id=api.exchange[key],{fn}=timers.get(id);timers.delete(id);return fn()}};
}

test('midpoint correction, aligned seconds and delayed callbacks ignore the device clock',async()=>{
 const s=setup();s.api.showClock();assert.equal(s.time,'--:--:--');
 await s.sync(noon+880,120);s.api.start(noon);
 assert.equal(s.api.now(),noon+940);assert.equal(s.timer('timer').delay,60);
 s.jump(10*86400000);s.advance(60);s.fire('timer');
 assert.equal(s.time,'12:00:01');assert.ok(s.api.fresh('BTCUSDT'));
 s.jump(-20*86400000);s.advance(5432);s.fire('timer');
 assert.equal(s.time,'12:00:06');assert.equal(s.timer('timer').delay,568);
 await s.api.get('kline',new AbortController());
 assert.equal(s.api.now(),noon+6432);
});

test('the faster sample wins when connection setup delays the first response',async()=>{
 const s=setup();s.samples.push({time:noon+700,rtt:800},{time:noon+850,rtt:100});
 await s.api.syncTime(true);assert.equal(s.api.now(),noon+900);
 assert.equal(s.timer('retry').delay,60000);
});

test('resync, failure, retry and expiry never present unconfirmed local time',async()=>{
 const s=setup();await s.sync(noon);s.api.start(noon);
 s.advance(60000);s.samples.push({time:noon+60100,rtt:100});await s.fire('retry');
 assert.equal(s.api.now(),noon+60150);
 s.advance(60000);s.samples.push({time:null,rtt:100});await s.fire('retry');
 assert.equal(s.time,'--:--:--');assert.match(s.status,/Нет синхронизации/);
 assert.equal(s.timer('retry').delay,10000);
 s.advance(10000);s.samples.push({time:noon+130000,rtt:20});await s.fire('retry');
 assert.equal(s.time,'12:02:10');
 s.advance(91000);s.fire('timer');assert.equal(s.time,'--:--:--');
});

test('late response cannot replace the sample of a reconnected socket',async()=>{
 const s=setup();let release;
 s.samples.push(new Promise(resolve=>release=resolve));
 const old=s.api.connect();s.handlers.offline();
 assert.equal(s.time,'--:--:--');assert.equal(s.status,'Нет синхронизации');
 s.samples.push({time:noon,rtt:100});await s.handlers.online();
 release({time:noon-3600000,rtt:0});await old;
 assert.equal(s.api.now(),noon+50);assert.equal(s.time,'12:00:00');
});

test('wake refreshes the time even with an active socket after the device was suspended',async()=>{
 const s=setup();await s.sync(noon);s.api.start(noon);
 s.document.hidden=true;s.handlers.visibilitychange();s.jump(3600000);s.advance(200);
 s.samples.push({time:noon+3600000,rtt:100});
 s.document.hidden=false;s.handlers.visibilitychange();
 assert.equal(s.time,'--:--:--');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(s.time,'13:00:00');assert.equal(s.api.now(),noon+3600050);
});

for(const [frame,iso] of [
 ['1','2026-12-31T12:01:00Z'],['3','2026-12-31T12:03:00Z'],
 ['5','2026-12-31T12:05:00Z'],['15','2026-12-31T12:15:00Z'],['30','2026-12-31T12:30:00Z'],
 ['60','2026-12-31T13:00:00Z'],['120','2026-12-31T14:00:00Z'],['240','2026-12-31T16:00:00Z'],
 ['D','2027-01-01T00:00:00Z'],['W','2027-01-04T00:00:00Z']
])test(frame+': the clock, UTC boundary and exchange trades agree without synthetic bars',async()=>{
 const s=setup(),a=s.api,t=Date.parse(iso);
 await s.sync(t-1);a.frame(frame);a.start(t-1);
 assert.equal(a.candleStart(a.now()),t-a.span());
 const snapshot=JSON.stringify(a.bars);
 s.advance(1);s.fire('timer');
 assert.equal(s.time,iso.slice(11,19));assert.equal(a.candleStart(a.now()),t);
 assert.equal(s.status,'Ждём свечу');s.advance(3000);s.fire('timer');
 assert.equal(s.status,'Задержка свечей');assert.equal(JSON.stringify(a.bars),snapshot);
 a.route({topic:'publicTrade.BTCUSDT',ts:t+3000,data:[{T:t,p:102,v:4,i:'first'}]});a.paint();
 assert.equal(a.bars.length,2);assert.equal(a.bars[1].t,t);
 assert.equal(a.bars[1].c,102);assert.equal(a.bars[1].v,4);
 assert.equal(s.status,'Время биржи');
 a.frame('1');a.showClock();assert.equal(a.now(),t+3000);
});

test('a late stream is flagged independently of ticker traffic and a quiet last trade',async()=>{
 const s=setup(),a=s.api;await s.sync(noon);a.start(noon);
 const update=ts=>a.route({topic:'kline.1.BTCUSDT',ts,data:[{interval:'1',start:noon,timestamp:noon,
  open:'100',high:'100',low:'100',close:'100',volume:'1'}]});
 s.advance(15000);a.showClock();assert.equal(s.status,'Задержка данных');
 a.quote();update(noon);a.paint();assert.equal(s.status,'Задержка данных');
 update(a.now());a.paint();assert.equal(s.status,'Время биржи');
});

test('a trade rendered before the timer callback advances the clock in the same frame',async()=>{
 const s=setup();await s.sync(noon-1);s.api.start(noon-1);
 assert.equal(s.time,'11:59:59');s.advance(1);
 s.api.route({topic:'publicTrade.BTCUSDT',ts:noon,data:[{T:noon,v:1,p:100,i:'boundary'}]});
 s.api.paint();assert.equal(s.time,'12:00:00');assert.equal(s.status,'Время биржи');
 s.fire('timer');assert.equal(s.time,'12:00:00');assert.equal(s.timer('timer').delay,1000);
});

test('a timeout and a timestamp in seconds are not valid time samples',async()=>{
 const s=setup();await s.sync(noon,3001);
 assert.equal(s.status,'Нет синхронизации');assert.equal(s.time,'--:--:--');
 await s.sync(noon/1000);assert.equal(s.status,'Нет синхронизации');
 assert.equal(s.timer('retry').delay,10000);
});
