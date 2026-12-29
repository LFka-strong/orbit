'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const {settle}=require('./rules.cjs');
const {mergeTicker,historyFor}=require('./market.cjs');
const sym='BTCUSDT', T=Date.UTC(2026,1,1,12), hour=3600000;
const meta={dec:2,tick:0.01,step:0.01,min:0.01};
const quote=(ts,price)=>({ts,last:price,bid:price,ask:price,mark:price,rate:0.001});
const batch=(t,price=100)=>({at:t,end:t,events:[],meta:{[sym]:meta},initial:{[sym]:quote(t,price)}});
const entry={action:'order',sym,side:1,type:'market',lev:2,margin:500};
const command=(payload,t)=>({request_id:randomUUID(),submitted:t,payload});

async function open(t=T,options={}) {
  const x=await settle({accounts:[],wallet:1000,commands:[command({
    action:'create',plan:'base',size:10000,...options},t)]},batch(t),()=>t);
  assert.equal(x.results[0].result.ok,true);
  return x.accounts[0];
}
function tick(a,b,...payloads) {
  const commands=payloads.map(c=>command({...c,account_id:a.id},b.end));
  return settle({accounts:[a],wallet:900,commands},b,()=>b.end);
}

test('a Funded request reserves no funds and only the server queue can credit once',async()=>{
  for (const boost of [false,true]) {
    const a=await open(T,{boost});
    Object.assign(a,{stage:2,bal:10200,days:5});
    const x=await tick(a,batch(T),{action:'payout'});
    const amount=boost?180:160;
    assert.deepEqual(x.results[0].application,{profit:200,days:5,share:boost?90:80,amount});
    assert.equal(x.results[0].delta,0);
    assert.equal(x.certs.length,0);
    assert.equal(a.bal,10200);
    const credit={id:randomUUID(),account_id:a.id,...x.results[0].application};
    const pay=credits=>settle({accounts:[a],commands:[],wallet:900,credits},batch(T),()=>T);
    const stale=await pay([{...credit,profit:201}]);
    assert.equal(stale.settlements[0].amount,null);
    assert.equal(stale.wallet,900);
    const paid=await pay([credit,credit]);
    assert.equal(paid.certs.length,1);
    assert.equal(paid.wallet,900+amount);
    assert.equal(a.bal,10000);
    assert.equal(a.days,0);
    assert.equal(a.banked,200);
  }
});

test('admin snapshot uses bid/ask and combines long and short across the account',async()=>{
  const a=await open();
  const b=batch(T);
  b.initial.ETHUSDT=quote(T,50);
  b.meta.ETHUSDT=meta;
  await tick(a,b,entry,{...entry,sym:'ETHUSDT',side:-1});
  const [long,short]=a.positions;
  assert.equal(short.side,-1);
  const c=batch(T+1000,103);
  c.meta.ETHUSDT=meta;
  c.initial[sym].bid=102;
  c.initial.ETHUSDT={...quote(T,48),ask:49};
  const risk=(await tick(a,c)).risks.get(a.id);
  assert.equal(risk.expires,T+10000);
  assert.deepEqual(risk.marks[long.id],{last:103,exit:102,quoteAt:T+1000,pnl:20,leverage:2});
  assert.equal(risk.marks[short.id].pnl,20);
  assert.equal(a.equity,a.bal+40);
  assert.deepEqual(risk.daily,{usd:a.equity-9500,fraction:(a.equity-9500)/500});
  assert.deepEqual(risk.total,{usd:a.equity-9000,fraction:(a.equity-9000)/1000});
  assert.ok(!JSON.stringify(a).includes('"marks"'));
});

test('admin snapshot follows scale-in, partial and full exit',async()=>{
  const a=await open();
  await tick(a,batch(T),entry);
  const id=a.positions[0].id;
  const added=await tick(a,batch(T+1000,110),{...entry,lev:4,margin:275});
  assert.equal(a.positions.length,1);
  assert.equal(a.positions[0].entry,105);
  const mark=added.risks.get(a.id).marks[id];
  assert.equal(mark.leverage,2100/775);
  assert.equal(mark.pnl,100);
  const close={action:'close',position_id:id,percent:50};
  const half=(await tick(a,batch(T+2000,110),close)).risks.get(a.id);
  assert.equal(half.marks[id].pnl,50);
  assert.equal(half.marks[id].leverage,mark.leverage);
  assert.equal(half.total.usd,a.bal+50-9000);
  const closed=await tick(a,batch(T+3000,110),{...close,percent:100});
  assert.equal(a.positions.length,0);
  assert.equal(closed.risks.get(a.id),null);
});

test('admin risk resets at UTC midnight, respects trailing and stage-specific caps',async()=>{
  const t=Date.UTC(2026,1,1,23,59,59);
  const a=await open(t);
  await tick(a,batch(t),entry);
  const before=(await tick(a,batch(t+500,98))).risks.get(a.id);
  assert.ok(before.daily.usd<480);
  const after=(await tick(a,batch(t+1000,98))).risks.get(a.id);
  assert.equal(a.dayStart,a.equity);
  assert.deepEqual(after.daily,{usd:500,fraction:1});
  const turbo=await open(T,{plan:'turbo'});
  await tick(turbo,batch(T),entry);
  await tick(turbo,batch(T+1000,110));
  const trailing=(await tick(turbo,batch(T+2000,108))).risks.get(turbo.id);
  assert.equal(trailing.daily,null);
  assert.ok(turbo.hwm>10000);
  assert.equal(trailing.total.usd,turbo.equity-turbo.hwm*.94);
  const large=await open();
  large.size=large.bal=large.dayStart=large.hwm=200000;
  large.stage=1;
  const stage=(await tick(large,batch(T),entry)).risks.get(large.id);
  assert.equal(stage.total.usd,large.equity-184000);
  assert.equal(stage.total.fraction,stage.total.usd/16000);
});

test('same fills as browser core: fees, partial close, funding and TP',async()=>{
  const a=await open();
  const t=Date.UTC(2026,1,1,16);
  const c={pair:{options:[]},now:()=>c.time,online:true,fresh:()=>true,time:T,
    decimals:()=>2,localStorage:{getItem:()=>null,setItem(){}},addEventListener(){},setInterval(){},
    toast(){},usd:String,cash:String,sym,meta,order:{...entry,tp:110}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../../src/core.js'),'utf8')+`
    const a=createAccount('base',10000);
    META[sym]=meta; setFlat(sym,100);PX[sym].rate=.001;
    submitOrder(a,order);
    globalThis.account=a;
  `,c);
  await tick(a,batch(T),{...entry,tp:110});
  assert.equal(a.bal,c.account.bal);
  assert.equal(a.bal,9999.45);
  c.time=t-1000;
  vm.runInNewContext("clock(now());setFlat(sym,105);closePos(a,a.positions[0],105,'Вручную',5)",c);
  a.clock=t-1001;
  await tick(a,batch(t-1000,105),{action:'close',position_id:a.positions[0].id,percent:50});
  c.time=t;
  vm.runInNewContext("clock(now());setFlat(sym,111);onPrice(sym,111)",c);
  const b=batch(t,105);
  b.events=[{sym,quote:quote(t,111)}];
  await tick(a,b);
  assert.equal(a.bal,c.account.bal);
  assert.deepEqual(a.hist,JSON.parse(JSON.stringify(c.account.hist)));
  assert.equal(a.hist[0].fund,0.525);
  assert.equal(a.positions.length,0);
});

test('server rejects excessive leverage, margin, tiny size and invalid prices',async()=>{
  const a=await open();
  for(const opts of [{lev:6},{margin:10000},{margin:0.001},{sl:10},{tp:99},{price:1},
    {type:'limit',price:101},{type:'stop',price:95},{tpPct:10,tp:125}]){
    const out=await tick(a,batch(T),{...entry,...opts});
    assert.ok(out.results[0].result.error,JSON.stringify(opts));
  }
  assert.equal(a.bal,10000);
  assert.equal(a.positions.length+a.orders.length,0);
});

test('ticks between checkpoints fill limit and stop, levels, cancel and liquidation',async()=>{
  const a=await open();
  await tick(a,batch(T),{...entry,type:'limit',price:98},{...entry,type:'stop',price:103},
    {...entry,type:'stop',price:105});
  assert.equal(a.orders.length,3);
  await tick(a,batch(T),{action:'cancel',order_id:a.orders[2].id});
  const b=batch(T); b.end=T+500;
  b.events=[97,104,101].map((p,i)=>({sym,quote:quote(T+i*100,p)}));
  await tick(a,b);
  assert.equal(a.orders.length,0);
  assert.equal(a.positions.length,1);
  assert.ok(a.positions[0].qty>19);
  await tick(a,batch(T+700),{action:'levels',position_id:a.positions[0].id,tp:106,sl:99});
  await tick(a,batch(T+800,98));
  assert.equal(a.hist[0].reason,'Стоп-лосс');
  await tick(a,batch(T+1000),entry);
  const end=batch(T+1500);
  end.initial[sym].mark=1;
  await tick(a,end);
  assert.equal(a.hist[0].reason,'Ликвидация');
});

test('restart replays candles, including a crossed target while disconnected',async()=>{
  const a=await open();
  await tick(a,batch(T),{...entry,tp:106});
  const restored=structuredClone(a);
  const b=batch(T+90000);
  b.history=historyFor(b.at,async()=>({result:{list:[
    [T+60000,100,101,99,100],[T,100,108,99,100]
  ]}}));
  await tick(restored,b);
  assert.equal(restored.positions.length,0);
  assert.equal(restored.hist[0].exit,106);
  const gap=batch(T+90000);
  gap.history=historyFor(gap.at,async()=>({result:{list:[]}}));
  await assert.rejects(tick(a,gap),/Incomplete Bybit history/);
});

test('short reconnect uses history and keeps the original position on a flat partial candle',async()=>{
  const a=await open(T+500);
  await tick(a,batch(T+500),{...entry,tp:106});
  const b=batch(T+1800);
  let reads=0;
  b.history=historyFor(b.at,async()=>{
    reads++;
    return {result:{list:[[T,100,112,95,100]]}};
  });
  await tick(a,b);
  assert.equal(reads,1);
  assert.equal(a.positions.length,1);
  assert.equal(a.hist.length,0);
});

test('stale quotes and expired commands are never used',async()=>{
  const a=await open(), b=batch(T);
  b.initial[sym].ts=T-11000;
  assert.ok((await tick(a,b,entry)).results[0].result.error);
  const old=command({...entry,account_id:a.id},T-15000);
  const result=await settle({accounts:[a],wallet:50,commands:[old]},batch(T),()=>T);
  assert.ok(result.results[0].result.error);
  assert.equal(a.positions.length,0);
});

test('drawdown shield pauses until UTC, total loss fails, profitable days lead to Funded',async()=>{
  const a=await open(T,{shield:true});
  await tick(a,batch(T),{...entry,margin:2000});
  await tick(a,batch(T+500,86));
  assert.ok(a.paused && a.shieldUsed);
  assert.ok((await tick(a,batch(T+1000),entry)).results[0].result.error);
  await tick(a,batch(T+12*hour));
  assert.equal(a.paused,false);
  await tick(a,batch(T+12*hour+100),{...entry,margin:2000});
  await tick(a,batch(T+12*hour+200,80));
  assert.equal(a.status,'failed');
  const winner=await open();
  for(let day=0;day<8;day++){
    winner.bal+=200;
    await tick(winner,batch(T+12*hour+day*24*hour));
    if(day===2)assert.equal(winner.stage,1);
  }
  assert.equal(winner.stage,2);
  assert.equal(winner.banked,1600);
  assert.equal(winner.bal,10000);
});

test('public ticker: merge deltas, reject stale data and snapshots without prices',()=>{
  const m={topic:'tickers.'+sym,ts:T,type:'snapshot',data:{symbol:sym,lastPrice:'100',
    markPrice:'99',bid1Price:'99',ask1Price:'101',fundingRate:'0.001'}};
  const first=mergeTicker(null,m,T);
  const delta={...m,type:'delta',ts:T+1,data:{symbol:sym,lastPrice:'102'}};
  assert.equal(mergeTicker(first,delta,T+2).quote.ask,101);
  assert.throws(()=>mergeTicker(null,delta,T+2));
  assert.throws(()=>mergeTicker(null,m,T+12000));
  assert.throws(()=>mergeTicker(first,{...delta,type:'snapshot'},T+1));
});
