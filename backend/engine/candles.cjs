'use strict';
const WebSocket=require('ws');
const {MAX_AGE}=require('./rules.cjs');

const MINUTE=60000, CAPACITY=990;
const topic=s=>'kline.1.'+s;
const slot=start=>(start/MINUTE)%CAPACITY;

// Keep the candle connection and ring buffers independent of ticker reconnects.
function startCandles(symbols,Socket=WebSocket) {
  const rings=new Map(symbols.map(s=>[s,new Array(CAPACITY)]));
  let socket,retry,heartbeat,closed=false;

  function record(sym,ring,k,sent) {
    const {start,end,timestamp,confirm}=k;
    const prices=[k.open,k.high,k.low,k.close].map(Number);
    const [open,high,low,close]=prices;
    // At a rollover both bars can carry the same timestamp in the new minute.
    if ((k.symbol!=null && k.symbol!==sym) || String(k.interval)!=='1' ||
        !Number.isSafeInteger(start) || start<=0 || start%MINUTE ||
        end!==start+MINUTE-1 || typeof confirm!=='boolean' || (confirm && sent<end) ||
        !Number.isSafeInteger(timestamp) || timestamp<start || timestamp>sent ||
        !prices.every(p=>Number.isFinite(p)&&p>0) || low>Math.min(open,close) || high<Math.max(open,close))
      throw Error('Invalid Bybit candle');
    const i=slot(start), prev=ring[i];
    if (prev && (prev.start>start || (prev.start===start &&
        (prev.confirm || prev.sent>sent || prev.timestamp>timestamp)))) return;
    ring[i]={start,sent,timestamp,confirm,row:[String(start),k.open,k.high,k.low,k.close,k.volume,k.turnover]};
  }

  function connect() {
    const ws=socket=new Socket('wss://stream.bybit.com/v5/public/linear',{handshakeTimeout:8000});
    const seen=new Map(symbols.map(s=>[s,Date.now()]));
    ws.on('open',()=>ws.send(JSON.stringify({op:'subscribe',args:symbols.map(topic)})));
    ws.on('message',buffer=>{
      try {
        const msg=JSON.parse(buffer);
        if (msg.success===false) throw Error('Bybit candle subscription rejected');
        if (!msg.topic) return;
        const sym=msg.topic.slice(8),ring=rings.get(sym),now=Date.now();
        if (!ring || msg.topic!==topic(sym) || msg.type!=='snapshot' || !Array.isArray(msg.data) ||
            !msg.data.length || !Number.isSafeInteger(msg.ts) || msg.ts>now+1000)
          throw Error('Invalid Bybit candle message');
        for (const k of msg.data) record(sym,ring,k,msg.ts);
        seen.set(sym,msg.ts);
      } catch (e) { console.error('Candle feed rejected',e.message);ws.terminate() }
    });
    ws.on('error',e=>{console.error('Candle feed interrupted',e.message);ws.terminate()});
    ws.on('close',()=>{
      clearInterval(heartbeat);
      if (!closed) retry=setTimeout(connect,5000);
    });
    heartbeat=setInterval(()=>{
      if ([...seen.values()].some(t=>Date.now()-t>75000)) ws.terminate();
      else if (ws.readyState===Socket.OPEN) ws.send('{"op":"ping"}');
    },15000);
  }

  function read(path) {
    const params=new URLSearchParams(path.split('?')[1]),ring=rings.get(params.get('symbol'));
    const start=Number(params.get('start')),end=Number(params.get('end')),now=Date.now();
    if (!path.startsWith('kline?') || !ring || params.get('category')!=='linear' || params.get('interval')!=='1' ||
        !Number.isSafeInteger(start) || start<=0 || start%MINUTE || !Number.isSafeInteger(end) ||
        end<start || end>now || end-start>=CAPACITY*MINUTE) throw Error('Unsupported candle range');
    const list=[];
    for (let t=Math.floor(end/MINUTE)*MINUTE;t>=start;t-=MINUTE) {
      const bar=ring[slot(t)];
      if (bar?.start!==t || (bar.confirm ? end<t+MINUTE-1 :
          now>=t+MINUTE || bar.sent>end || now-bar.sent>=MAX_AGE)) throw Error('Incomplete Bybit history');
      list.push(bar.row.slice());
    }
    return {result:{list}};
  }

  connect();
  return {read,close(){closed=true;clearTimeout(retry);clearInterval(heartbeat);socket.terminate()}};
}

module.exports={startCandles};
