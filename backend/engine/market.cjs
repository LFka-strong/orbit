'use strict';
const WebSocket = require('ws');
const {setTimeout: delay} = require('node:timers/promises');
const {valid,MAX_AGE} = require('./rules.cjs');
const {get,symbols,instruments} = require('./instruments.cjs');

function mergeTicker(previous, msg, now) {
  const symbol = msg.topic.slice(8);
  if (!symbols.includes(symbol) || msg.data.symbol!==symbol) throw Error('Unexpected symbol');
  if (msg.type!=='snapshot' && (!previous || msg.type!=='delta')) throw Error('Missing ticker snapshot');
  const data = {...(msg.type==='delta' ? previous.data : {}), ...msg.data};
  const quote = {last:+data.lastPrice,mark:+data.markPrice,bid:+data.bid1Price,
    ask:+data.ask1Price,rate:+data.fundingRate,ts:+msg.ts};
  if (!valid(quote,now) || (previous && quote.ts<previous.quote.ts)) throw Error('Stale or invalid ticker');
  return {data,quote};
}

function historyFor(end, read=get) {
  const cache = new Map();
  return path=>{
    if (!cache.has(path)) cache.set(path, (async()=>{
      const params = new URLSearchParams(path.split('?')[1]);
      const start = Number(params.get('start')), step=Number(params.get('interval'))*60000;
      const last = Math.floor(end/step)*step, rows=[];
      // Page from oldest to newest, including the two partial edge candles.
      for (let first=start; first<=last; first+=1000*step) {
        const until = Math.min(end,first+1000*step-1);
        params.set('start',String(first));
        params.set('end',String(until));
        const page = await read('kline?'+params);
        const candles = [...page.result.list].reverse();
        if (candles.length!==Math.floor((until-first)/step)+1) throw Error('Incomplete Bybit history');
        candles.forEach((row,i)=>{
          const [,open,high,low,close] = row.map(Number);
          if (+row[0]!==first+i*step || ![open,high,low,close].every(x=>Number.isFinite(x)&&x>0)
              || low>Math.min(open,close) || high<Math.max(open,close)) throw Error('Invalid candle');
          rows.push(row);
        });
      }
      return {result:{list:rows}};
    })());
    return cache.get(path);
  };
}

// Keep refreshes off the ticker loop. A healthy connection has no replay gap.
function marketData(file,candles) {
  let current,next=0,pending,failure;
  async function refresh() {
    const fresh=await instruments(file,current);
    if (fresh.offline) console.warn('Bybit HTTP 403 (country restriction), WS candles, instrument snapshot expires',
      new Date(fresh.expires).toISOString());
    else if (current?.offline) console.info('Bybit REST restored');
    current=fresh;
    next=Date.now()+600000;
  }
  async function historyPage(path) {
    const source=current;
    if (source.offline) return candles.read(path);
    try {return await get(path)}
    catch (e) {
      if (!file || e.code!=='BYBIT_GEO') throw e;
      // History can be denied before the next instrument refresh. Do not
      // overwrite a newer successful refresh with an older request's error.
      if (source===current && !source.offline) {
        console.warn('Bybit kline HTTP 403 (country restriction), using WS candles');
        source.offline=true;
      }
      return candles.read(path);
    }
  }
  return {
    async ready() {
      if (!current || (Date.now()>=next && !pending)) await refresh();
    },
    batch(at,now) {
      if (failure) {const err=failure;failure=null;throw err}
      if (now>=next && !pending)
        pending=refresh().catch(e=>{failure=e}).finally(()=>{pending=null});
      return {meta:current.meta,filtersExpire:current.expires,history:historyFor(at,historyPage)};
    }
  };
}

// A reconnect always discards deltas until a full snapshot has arrived.
async function stream(processBatch,market=marketData()) {
  await market.ready();
  const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear',{handshakeTimeout:8000});
  let error, events=[], initial, start, last=Date.now();
  const raw={};
  ws.on('open',()=>ws.send(JSON.stringify({op:'subscribe',args:symbols.map(s=>'tickers.'+s)})));
  ws.on('error',e=>{error=e});
  ws.on('close',()=>{error??=Error('Bybit disconnected')});
  ws.on('message',buffer=>{
    try {
      const msg=JSON.parse(buffer);
      if (msg.success===false) throw Error('Bybit subscription rejected');
      if (!msg.topic?.startsWith('tickers.')) return;
      const sym=msg.topic.slice(8);
      raw[sym]=mergeTicker(raw[sym],msg,Date.now());
      last=Date.now();
      if (initial) events.push({sym,quote:raw[sym].quote});
      if (events.length>5000) throw Error('Ticker backlog');
    } catch (e) { error=e; ws.terminate() }
  });
  const ping=setInterval(()=>{if(ws.readyState===WebSocket.OPEN) ws.send('{"op":"ping"}')},15000);
  const snapshot=()=>Object.fromEntries(symbols.map(s=>[s,raw[s].quote]));
  const opened=Date.now();
  try {
    while (!error) {
      await delay(500);
      if (error) break;
      const end=Date.now();
      if (end-last>=MAX_AGE || (!initial && end-opened>15000)) throw Error('Ticker timeout');
      if (!initial) {
        if (!symbols.every(s=>raw[s])) continue;
        initial=snapshot();
        start=end;
      }
      if (!symbols.every(s=>valid(raw[s].quote,end))) throw Error('Expired snapshot');
      const batch = {...market.batch(start,end),initial,at:start,events,end};
      initial=snapshot(); start=end; events=[];
      await processBatch(batch);
    }
    throw error;
  } finally {clearInterval(ping);ws.terminate()}
}

module.exports={stream,mergeTicker,historyFor,symbols,marketData};
