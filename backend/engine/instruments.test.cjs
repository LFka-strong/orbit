'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,writeFileSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {symbols,instruments,validate,install}=require('./instruments.cjs');
const {marketData}=require('./market.cjs');
const {settle}=require('./rules.cjs');

const T=Date.UTC(2026,1,1,12);
const rows=symbols.map(symbol=>({symbol,time:T,status:'Trading',contractType:'LinearPerpetual',
  settleCoin:'USDT',priceFilter:{tickSize:'0.010'},lotSizeFilter:{minOrderQty:'0.001',qtyStep:'0.001'}}));

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'peak-instruments-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'instruments.json');
  writeFileSync(file,JSON.stringify(rows));
  t.mock.timers.enable({apis:['Date'],now:T});
  return file;
}

test('only an explicit country block can use a configured contract snapshot',async t=>{
  const file=fixture(t);
  const http=t.mock.method(global,'fetch',async()=>new Response('Forbidden',{status:403}));
  await assert.rejects(instruments(file),/HTTP 403/);
  http.mock.mockImplementation(async()=>new Response('configured to block access from your country',{status:403}));
  await assert.rejects(instruments(),/country restriction/);
  const fallback=await instruments(file);
  assert.equal(http.mock.callCount(),3);
  assert.equal(fallback.offline,true);
  assert.equal(fallback.expires,T+7*86400000);
  assert.deepEqual(fallback.meta.BTCUSDT,{tick:0.01,step:0.001,min:0.001,dec:2});
  assert.equal(Object.keys(fallback.meta).length,10);
  await assert.rejects(instruments(file,null,async()=>({result:{category:'linear',list:[]}})),/Contract unavailable/);
  await assert.rejects(instruments(file,null,async()=>{throw Error('timeout')}),/timeout/);
});

test('scheduled refresh rejects invalid or replayed input before replacing a good file',t=>{
  const file=fixture(t);
  const update=rows.map(r=>({...r,time:T+1000}));
  assert.throws(()=>install(file,rows,T),/not newer/);
  assert.throws(()=>install(file,update.slice(1),T+1000),/Incomplete/);
  assert.throws(()=>install(file,update,T+400000),/Stale/);
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),rows);
  assert.equal(install(file,update,T+1000),T+1000);
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),update);
});

test('reject mixed, incomplete, untradable and malformed snapshots',()=>{
  assert.throws(()=>validate(rows.slice(1),T),/Incomplete/);
  for (const change of [{time:T+2000},{time:T-61000},{symbol:rows[1].symbol},{status:'Closed'},
    {contractType:'InversePerpetual'},{settleCoin:'USDC'},{priceFilter:{tickSize:'0'}},
    {lotSizeFilter:{minOrderQty:'0.1',qtyStep:'NaN'}}])
    assert.throws(()=>validate([{...rows[0],...change},...rows.slice(1)],T));
});

test('refresh while streaming, return to REST, never roll back newer filters on another block',async t=>{
  const file=fixture(t);
  let blocked=true;
  const http=t.mock.method(global,'fetch',async url=>{
    if (blocked) return new Response('configured to block access from your country',{status:403});
    const symbol=new URL(url).searchParams.get('symbol');
    const row={...rows.find(r=>r.symbol===symbol),priceFilter:{tickSize:'0.1'}};
    return Response.json({retCode:0,result:{category:'linear',list:[row]},time:Date.now()});
  });
  let reads=0;
  const market=marketData(file,{read:()=>{reads++;return {result:{list:[[T,100,101,99,100]]}}}});
  await market.ready();
  const batch=()=>market.batch(Date.now(),Date.now());
  await batch().history('kline?category=linear&symbol=BTCUSDT&interval=1&start='+T+'&limit=1000');
  assert.equal(reads,1);
  assert.equal(http.mock.callCount(),1);
  blocked=false;
  t.mock.timers.tick(600000);
  assert.equal(batch().meta.BTCUSDT.tick,0.01);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(batch().meta.BTCUSDT.tick,0.1);
  assert.equal(http.mock.callCount(),11);
  blocked=true;
  t.mock.timers.tick(600000);
  batch();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(batch().meta.BTCUSDT.tick,0.1);
  assert.equal(http.mock.callCount(),12);
});

test('a later country block on history immediately switches to buffered candles',async t=>{
  const file=fixture(t);
  let blocked=0,reads=0;
  t.mock.method(global,'fetch',async url=>{
    if (url.includes('/kline?')) {
      blocked++;
      return new Response('configured to block access from your country',{status:403});
    }
    const symbol=new URL(url).searchParams.get('symbol');
    return Response.json({retCode:0,result:{category:'linear',list:rows.filter(r=>r.symbol===symbol)},time:T});
  });
  const market=marketData(file,{read:()=>{reads++;return {result:{list:[[T,100,101,99,100]]}}}});
  await market.ready();
  for (const at of [T,T+500]) {
    const r=await market.batch(at,at).history('kline?category=linear&symbol=BTCUSDT&interval=1&start='+T+'&limit=1000');
    assert.deepEqual(r.result.list,[[T,100,101,99,100]]);
  }
  assert.equal(reads,2);
  assert.equal(blocked,1);
});

test('expired filters reject purchases and new orders without a debit, still allow exits',async()=>{
  const {meta,expires}=validate(rows,T);
  const run=(accounts,payload,at)=>settle({accounts,wallet:1000,commands:[{
    submitted:at,payload,request_id:randomUUID()}]},{
    at,end:at,initial:{BTCUSDT:{bid:100,ask:100,mark:100,last:100,rate:0,ts:at}},
    meta,filtersExpire:expires,events:[]
  },()=>at);
  const create={action:'create',size:10000,plan:'base'};
  const rejected=await run([],create,expires);
  assert.match(rejected.results[0].result.error,/устарели/);
  assert.equal(rejected.wallet,1000);
  assert.equal(rejected.accounts.length,0);
  const {accounts}=await run([],create,expires-1);
  const a=accounts[0];
  const order={action:'order',account_id:a.id,sym:'BTCUSDT',type:'market',side:1,lev:2,margin:500};
  assert.ok((await run(accounts,order,expires-1)).results[0].result.ok);
  assert.match((await run(accounts,order,expires)).results[0].result.error,/устарели/);
  assert.equal(a.positions.length,1);
  assert.ok((await run(accounts,{action:'close_all',account_id:a.id},expires)).results[0].result.ok);
  assert.equal(a.positions.length,0);
});
