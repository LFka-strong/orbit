'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {startCandles}=require('./candles.cjs');
const {historyFor}=require('./market.cjs');

const T=Date.UTC(2026,1,1,12), M=60000;
const path=(start,end,sym='BTCUSDT')=>
  'kline?category=linear&symbol='+sym+'&interval=1&start='+start+'&limit=1000&end='+end;
function setup(t) {
  t.mock.timers.enable({apis:['Date','setInterval','setTimeout'],now:T});
  const sockets=[];
  class Socket extends EventEmitter {
    static OPEN=1;
    readyState=1;
    sent=[];
    constructor(){super();sockets.push(this)}
    send(msg){this.sent.push(JSON.parse(msg))}
    terminate(){if(this.readyState===1){this.readyState=3;this.emit('close')}}
    bar(start,confirm=false,ts=Date.now(),extra={}) {
      const k={start,end:start+M-1,interval:'1',timestamp:Math.min(ts,start+M-1),confirm,
        open:'100',high:'104',low:'99',close:'102',volume:'3',turnover:'306',...extra};
      this.emit('message',JSON.stringify({type:'snapshot',topic:'kline.1.BTCUSDT',ts,data:[k]}));
    }
  }
  const candles=startCandles(['BTCUSDT','ETHUSDT'],Socket);
  t.after(()=>candles.close());
  return {...candles,sockets,ws:sockets[0],tick:ms=>t.mock.timers.tick(ms)};
}

test('one-minute snapshots survive ticker gaps, preserve confirmed bars and match REST ordering',async t=>{
  const {ws,read,tick}=setup(t);
  ws.emit('open');
  assert.deepEqual(ws.sent[0],{op:'subscribe',args:['kline.1.BTCUSDT','kline.1.ETHUSDT']});
  ws.bar(T-M,true);
  ws.bar(T-M,false,T,{close:'99'});
  tick(2000);
  ws.bar(T);
  ws.bar(T,false,T+1000,{close:'101'});
  const input=path(T-M,T+2000);
  const recent=[String(T),'100','104','99','102','3','306'];
  const old=[String(T-M),...recent.slice(1)];
  assert.deepEqual(read(input).result.list,[recent,old]);
  assert.deepEqual((await historyFor(T+2000,read)(input)).result.list,[old,recent]);
  assert.throws(()=>read(path(T,T+2000,'ETHUSDT')),/Incomplete/);
  assert.throws(()=>read(input.replace('interval=1','interval=5')),/Unsupported/);
});

test('missing, unconfirmed, stale or future bars cannot fill gaps',t=>{
  const {ws,read,tick}=setup(t);
  ws.bar(T-2*M,true,T-M);
  tick(1000);
  ws.bar(T);
  const full=path(T-2*M,T+1000);
  assert.throws(()=>read(full),/Incomplete/);
  ws.bar(T-M,false,T-10);
  assert.throws(()=>read(full),/Incomplete/);
  ws.bar(T-M,true,T);
  assert.equal(read(full).result.list.length,3);
  assert.throws(()=>read(path(T,T+900)),/Incomplete/);
  assert.throws(()=>read(path(T-M,T-2000)),/Incomplete/);
  tick(10000);
  assert.throws(()=>read(full),/Incomplete/);
  assert.throws(()=>read(path(T,T+11000)),/Incomplete/);
});

test('a rollover snapshot can share a timestamp across both bars',t=>{
  const {ws,read,tick}=setup(t);
  tick(1095);
  const ts=T+1095, k={timestamp:ts,interval:'1',open:'0.2831',high:'0.2832',low:'0.2831',close:'0.2832'};
  ws.emit('message',JSON.stringify({type:'snapshot',topic:'kline.1.BTCUSDT',ts,data:[
    {...k,start:T-M,end:T-1,confirm:true},
    {...k,start:T,end:T+M-1,confirm:false}
  ]}));
  assert.deepEqual(read(path(T-M,ts)).result.list.map(row=>Number(row[0])),[T,T-M]);
});

test('bounded cache, heartbeat, delayed reconnect, retained history and shutdown',t=>{
  const {ws,read,sockets,tick,close}=setup(t);
  for(let n=990;n>0;n--)ws.bar(T-n*M,true,T-(n-1)*M);
  ws.bar(T);
  assert.equal(read(path(T-989*M,T)).result.list.length,990);
  assert.throws(()=>read(path(T-990*M,T)),/Unsupported/);
  assert.throws(()=>read(path(T-990*M,T-990*M+M-1)),/Incomplete/);
  tick(15000);
  assert.deepEqual(ws.sent[0],{op:'ping'});
  tick(75000);
  assert.equal(ws.readyState,3);
  tick(4999);
  assert.equal(sockets.length,1);
  tick(1);
  assert.equal(sockets.length,2);
  assert.equal(read(path(T-M,T-1)).result.list.length,1);
  sockets[1].terminate();
  close();
  tick(60000);
  assert.equal(sockets.length,2);
});
