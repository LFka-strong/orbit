'use strict';
const WebSocket = require('ws');
const {setTimeout: delay} = require('node:timers/promises');
const {decimals,valid,MAX_AGE} = require('./rules.cjs');

const symbols = 'BTC ETH SOL ZEC TRX XRP BNB DOGE ADA LINK'.split(' ').map(coin=>coin+'USDT');
const REST = 'https://api.bybit.com/v5/market/';

async function get(path) {
  const response = await fetch(REST+path, {signal:AbortSignal.timeout(6000), redirect:'error'});
  if (!response.ok) throw Error('Bybit HTTP '+response.status);
  const data = await response.json();
  if (data.retCode!==0 || !Array.isArray(data.result?.list)) throw Error('Bad Bybit response');
  return data;
}

async function metadata(symbol) {
  const data = await get('instruments-info?category=linear&symbol='+symbol);
  const m = data.result.list.find(x=>x.symbol===symbol && x.status==='Trading');
  if (!m) throw Error('Contract unavailable: '+symbol);
  const tick=+m.priceFilter.tickSize, step=+m.lotSizeFilter.qtyStep, min=+m.lotSizeFilter.minOrderQty;
  if (![tick,step,min].every(x=>Number.isFinite(x) && x>0)) throw Error('Bad lot metadata');
  return {tick,step,min,dec:decimals(tick)};
}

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

// A reconnect always discards deltas until a full snapshot has arrived.
async function stream(processBatch) {
  const meta = Object.fromEntries(await Promise.all(symbols.map(async s=>[s,await metadata(s)])));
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
      const batch = {meta,initial,at:start,events,end,history:historyFor(start)};
      initial=snapshot(); start=end; events=[];
      await processBatch(batch);
      if (end-opened>600000) return; // refresh instrument filters
    }
    throw error;
  } finally {clearInterval(ping);ws.terminate()}
}

module.exports={stream,mergeTicker,historyFor,symbols};
