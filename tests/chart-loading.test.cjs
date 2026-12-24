const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['feed','core'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n');
const base=Date.parse('2026-12-01T12:00:10Z'),minute=60000,flush=()=>new Promise(resolve=>setImmediate(resolve));
function snapshot(symbol='BTCUSDT',iv=1,n=1000,time=base,price=100){
 const d=iv*minute,t=Math.floor(time/d)*d;
 const list=Array.from({length:n},(_,i)=>[t-i*d,price,price+2,price-1,price+1,20]);
 return {time,result:{symbol,list}};
}
const meta=symbol=>({result:{list:[{symbol,contractType:'LinearPerpetual',settleCoin:'USDT',status:'Trading',
 priceFilter:{tickSize:'0.01'},lotSizeFilter:{qtyStep:'0.1',minOrderQty:'0.1'}}]}});

// All messages pass through the real socket handler. A fake fetch can resolve
// even after abort, to exercise the generation guard independently of the browser.
async function setup(){
 let elapsed=100,ws,calculations=0;
 const requests=[],sent=[],nodes={},timer=new Map();let seq=0;
 const node=id=>nodes[id]??={style:{},textContent:'',classList:{toggle(){}},options:[],add(o){this.options.push(o)}};
 node('pair').value='BTCUSDT';
 const ctx={Option:class{constructor(_,value){this.value=value}},document:{getElementById:node,addEventListener(){}},
  addEventListener(){},setInterval(){},setTimeout(fn,ms){timer.set(++seq,{fn,ms});return seq},clearTimeout:id=>timer.delete(id),
  performance:{now:()=>elapsed},AbortController,localStorage:{getItem:()=>null,setItem(){}},navigator:{onLine:true},
  WebSocket:class{constructor(){ws=this}readyState=1;send(raw){sent.push(JSON.parse(raw))}close(){this.readyState=3}},
  Chart:{reset(){},loading(){},sync(){},precision(){},stale(){}},calculate(){calculations++},
  fetch(url,{signal}){
   if(url.endsWith('/time'))return Promise.resolve({ok:true,json:()=>({retCode:0,time:base+elapsed})});
   const q=new URL(url).searchParams;
   return new Promise(resolve=>requests.push({symbol:q.get('symbol'),limit:+q.get('limit'),signal,
    reply:data=>resolve({ok:true,json:()=>({retCode:0,...data})}),error:()=>resolve({ok:false,status:503})}));
  }};
 vm.createContext(ctx);
 vm.runInContext(source+`
 globalThis.api={connect,chartCache,drop,cacheChart,cachedChart,historyRows,loadOlder,
  get ready(){return ready},get bars(){return bars},get preview(){return preview},get id(){return 'c'+chartGen},
  get queue(){return queue},get key(){return chartKey},get price(){return PX[pair.value]?.last},
  select(sym,iv='1'){pair.value=sym;frame=iv;openChart(true)},
  seed(key,n){chartKey=key;ready=true;chartFreshUntil=now()+60000;bars=Array.from({length:n},(_,i)=>({t:i*60000,final:true,tape:[{}]}));cacheChart()},
  position(){const a=createAccount('base',10000);a.positions.push({sym:pair.value,qty:2,side:1,entry:100,liq:20});return ()=>equity(a)}
 };`,ctx);
 const a=ctx.api,msg=m=>ws.onmessage({data:JSON.stringify(m)}),ack=(id=a.id,success=true)=>msg({op:'subscribe',req_id:id,success});
 const tick=price=>msg({topic:'tickers.BTCUSDT',ts:base+elapsed,data:{lastPrice:String(price),bid1Price:price-1,ask1Price:price+1}});
 await a.connect();ws.onopen();ack('feed');elapsed+=20;tick(100);await flush();
 const start=async()=>{
  requests[0].reply(meta('BTCUSDT'));requests[1].reply(snapshot('BTCUSDT',1,250));ack();
  requests[2].reply(snapshot());await flush();assert.equal(a.ready,true);
 };
 return {a,ack,msg,requests,sent,start,tick,node,timer,advance:ms=>elapsed+=ms,get calculations(){return calculations}};
}

test('metadata, preview and subscription start together, only post-ack history is final',async()=>{
 const {a,requests:r,sent,ack}=await setup();
 assert.equal(sent.at(-1).req_id,a.id);assert.deepEqual(r.map(x=>x.limit),[0,250]);
 r[1].reply(snapshot('BTCUSDT',1,250));await flush();assert.equal(a.bars.length,0);
 r[0].reply(meta('BTCUSDT'));await flush();
 assert.equal(a.preview,true);assert.equal(a.ready,false);assert.equal(a.bars.length,250);
 ack();ack();assert.deepEqual(r.map(x=>x.limit),[0,250,1000]);
 r[2].reply(snapshot('BTCUSDT',1,1000,base,120));await flush();
 assert.equal(a.ready,true);assert.equal(a.preview,false);assert.equal(a.bars.length,1000);
 assert.equal(a.bars.at(-1).c,121);
});

test('ticker, PnL and order UI keep updating during an outstanding history request',async()=>{
 const s=await setup(),equity=s.a.position(),n=s.calculations;
 s.advance(50);s.tick(108);
 assert.equal(s.a.ready,false);assert.equal(s.node('price').textContent,'108');
 assert.equal(equity(),10014);assert.ok(s.calculations>n);
});

test('REST bridges the preview to subscription gap, duplicate trades and kline overlap count once',async()=>{
 const {a,msg,ack,requests:r}=await setup();
 const trade=(i,T,p,v)=>msg({topic:'publicTrade.BTCUSDT',ts:T,data:[{i,p,T,v}]});
 r[0].reply(meta('BTCUSDT'));r[1].reply(snapshot('BTCUSDT',1,250));await flush();
 trade('already',base-5,100,3);ack();
 trade('new',base+1,110,4);trade('new',base+1,110,4);
 r[2].reply(snapshot());await flush();
 const b=a.bars.at(-1);assert.equal(b.v,24);assert.equal(b.c,110);assert.equal(a.queue.length,0);
 msg({topic:'kline.1.BTCUSDT',ts:base+5,data:[{start:b.t,interval:'1',timestamp:base+1,open:100,high:110,low:99,close:110,volume:24}]});
 trade('new',base+1,110,4);trade('later',base+6,111,2);
 assert.equal(b.v,26);assert.equal(b.c,111);assert.equal(b.approx,false);
 assert.equal(new Set(a.bars.map(x=>x.t)).size,1000);
});

test('a late preview cannot replace full history, including a bar opened while REST was in flight',async()=>{
 const {a,msg,ack,requests:r}=await setup();
 ack();r[0].reply(meta('BTCUSDT'));
 const t=base+50000;
 msg({topic:'publicTrade.BTCUSDT',ts:t,data:[{i:'after',p:123,v:1,T:t}]});
 r[2].reply(snapshot());await flush();
 r[1].reply(snapshot('BTCUSDT',1,250));await flush();
 assert.equal(a.bars.length,1001);assert.equal(a.bars.at(-1).t,t);assert.equal(a.bars.at(-1).c,123);
});

test('recent pair plus frame is immediately available, then a short overlap replaces the tail',async()=>{
 const {a,requests:r,start,ack}=await setup();await start();
 a.select('BTCUSDT','5');assert.equal(a.bars.length,0);
 a.select('BTCUSDT','1');assert.equal(a.ready,false);assert.equal(a.bars.length,1000);
 assert.equal(a.bars.at(-1).c,101);assert.equal(r.at(-1).signal.aborted,true);
 ack();assert.equal(r.at(-1).limit,12);
 r.at(-1).reply(snapshot('BTCUSDT',1,12,base+minute,103));await flush();
 assert.ok(a.ready);assert.equal(a.bars.length,1001);assert.equal(a.bars.at(-1).c,104);
 assert.ok(a.bars.every((b,i)=>!i||a.bars[i-1].t+minute===b.t));
});

test('switch bursts cancel in-flight loads and isolate old acks, symbols, frames and errors',async()=>{
 const {a,requests:r,msg,ack}=await setup();
 const first=a.id;ack();a.select('SOLUSDT');const second=a.id;a.select('ETHUSDT','5');
 ack(first);ack(second,false);ack();
 assert.deepEqual(r.map(x=>x.limit),[0,250,1000,0,250,0,250,1000]);
 assert.ok(r.slice(0,5).every(req=>req.signal.aborted));
 msg({topic:'publicTrade.BTCUSDT',data:[{p:50,v:1,T:base+1,i:'old'}]});
 msg({topic:'kline.1.ETHUSDT',data:[]});assert.equal(a.queue.length,0);
 r[5].reply(meta('ETHUSDT'));r[7].reply(snapshot('ETHUSDT',5));await flush();
 r[0].error();r[2].reply(snapshot());r[3].reply(meta('SOLUSDT'));r[4].error();await flush();
 assert.equal(a.key,'ETHUSDT:5');assert.equal(a.ready,true);assert.equal(a.bars.at(-1).t-a.bars.at(-2).t,5*minute);
});

test('LRU has both a key and candle cap, drops tapes and expires entries',async()=>{
 const {a,advance}=await setup();
 for(let i=0;i<6;i++)a.seed(String(i),1000);
 assert.equal(a.cachedChart('0').data[0].tape,undefined);
 a.seed('6',1000);assert.equal(a.chartCache.size,6);assert.ok(!a.chartCache.has('1'));
 a.seed('big',20000);assert.equal(a.chartCache.size,5);
 assert.equal([...a.chartCache.values()].reduce((s,c)=>s+c.data.length,0),24000);
 advance(300001);assert.equal(a.cachedChart('big'),undefined);
});

test('failed refresh leaves cached candles unverified, releases queue and schedules retry',async()=>{
 const {a,start,ack,requests:r,node,timer}=await setup();await start();
 a.select('ETHUSDT');a.select('BTCUSDT');ack();
 r.at(-1).error();await flush();
 assert.equal(a.ready,false);assert.equal(a.bars.length,1000);assert.match(node('info').textContent,/503/);
 assert.ok([...timer.values()].some(t=>t.ms===2000));assert.equal(a.queue.length,0);
});

test('missing bars, duplicate rows and incorrect contracts are handled before committing history',async()=>{
 const {a}=await setup(),j=snapshot();
 assert.throws(()=>a.historyRows(j,'ETHUSDT'),/контракта/);
 j.result.list.unshift(j.result.list[0]);assert.equal(a.historyRows(j,'BTCUSDT').length,1000);
 j.result.list.splice(40,1);assert.throws(()=>a.historyRows(j,'BTCUSDT'),/Пропуск/);
});

test('disconnect cancels both requests and ignores responses arriving after the socket closes',async()=>{
 const {a,ack,requests:r}=await setup();ack();a.drop();
 assert.ok(r.every(x=>x.signal.aborted));
 r[0].reply(meta('BTCUSDT'));r[1].reply(snapshot('BTCUSDT',1,250));r[2].reply(snapshot());
 await flush();assert.equal(a.bars.length,0);assert.equal(a.ready,false);
});

test('a stream gap keeps the preview marked as provisional until retry',async()=>{
 const {a,ack,msg,requests:r,node}=await setup();
 r[0].reply(meta('BTCUSDT'));r[1].reply(snapshot('BTCUSDT',1,250));await flush();ack();
 msg({topic:'publicTrade.BTCUSDT',ts:base+2*minute,data:[{i:'gap',T:base+2*minute,p:120,v:1}]});
 r[2].reply(snapshot());await flush();
 assert.equal(a.ready,false);assert.equal(a.preview,true);assert.equal(a.bars.length,250);
 assert.match(node('info').textContent,/Пропуск/);
});

test('timeouts abort the chart generation while the ticker remains live',async()=>{
 const {a,requests:r,timer,tick,node}=await setup();
 const timeout=[...timer.values()].find(x=>x.ms===15000);
 timeout.fn();assert.ok(r.every(x=>x.signal.aborted));assert.equal(a.ready,false);
 tick(106);assert.equal(a.price,106);assert.match(node('info').textContent,/15 секунд/);
});

test('a stale response cannot become a fresh cache entry',async()=>{
 const {a,start,advance,ack,requests:r}=await setup();await start();
 a.select('SOLUSDT');advance(301000);a.select('BTCUSDT');
 assert.equal(a.bars.length,0);assert.equal(r.at(-1).limit,250);
 ack();r.at(-1).reply(snapshot());await flush();assert.equal(a.ready,false);
});

test('restoring a time range preserves historical times and price zoom while the market advances',()=>{
 const chart=fs.readFileSync('src/chart.js','utf8');
 const section=(start,end)=>chart.slice(chart.indexOf(start),chart.indexOf(end,chart.indexOf(start)));
 let range={from:600,to:700},price={from:90,to:110};
 const ctx={pair:{value:'BTCUSDT'},frame:'1',span:()=>minute,box:{clientWidth:1024},bars:Array(1001),
  ts:{getVisibleLogicalRange:()=>range,setVisibleLogicalRange:r=>range=r},
  scale:()=>({options:()=>({autoScale:!price}),getVisibleRange:()=>price,setVisibleRange:r=>price=r,setAutoScale:()=>price=null}),
  requestAnimationFrame(){},cancelAnimationFrame(){},preview:false};
 vm.runInNewContext(section('let settled=','let nowLine=')+section('function fit(','function needMore(')+`
  let fitted=true,fedLast=1000*span();settled=true;fedCount=1000;viewKey='BTCUSDT:1';rememberView();
  globalThis.show=key=>{fedLast=1001*span();viewKey=key;fit()};`,ctx);
 ctx.show('BTCUSDT:5');assert.equal(range.from,861);assert.equal(price,null);
 ctx.show('BTCUSDT:1');assert.equal(range.from,600);assert.equal(range.to,700);
 assert.deepEqual(price,{from:90,to:110});
});

test('no indicator is published for the preview, full EMA and anchored VWAP use the complete history',()=>{
 const chart=fs.readFileSync('src/chart.js','utf8'),indicators=fs.readFileSync('src/indicators.js','utf8');
 const history=Array.from({length:1000},(_,i)=>{
  const c=100+i%37;return {t:base-10000-(999-i)*minute,h:c+1,l:c-1,c,v:1+i%3};
 });
 const ctx={bars:history.slice(-250),preview:true,ready:false,frame:'1'};
 vm.runInNewContext(indicators+chart.slice(chart.indexOf('function point('),chart.indexOf('function sync()'))+`
  const runs=['ema','vwap'].map(type=>({def:IND[type],cfg:newInd(type),series:[{setData(data){this.data=data}}]}));
  runs[0].cfg.p.n=500;
  globalThis.draw=()=>{runs.forEach(feedRun);return runs.map(r=>r.series[0].data?.at(-1).value)};
 `,ctx);
 assert.deepEqual([...ctx.draw()],[undefined,undefined]);
 ctx.bars=history;ctx.preview=false;ctx.ready=true;
 const [ema,vwap]=ctx.draw();
 let expected=history.slice(0,500).reduce((s,b)=>s+b.c,0)/500;
 for(const b of history.slice(500))expected+=(b.c-expected)*2/501;
 const today=history.filter(b=>b.t>=Date.parse('2026-12-01T00:00:00Z'));
 assert.ok(Math.abs(ema-expected)<1e-10);
 assert.equal(vwap,today.reduce((s,b)=>s+b.c*b.v,0)/today.reduce((s,b)=>s+b.v,0));
});
