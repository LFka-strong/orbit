'use strict';
const fs = require('node:fs');
const {decimals} = require('./precision.cjs');

const symbols = 'BTC ETH SOL ZEC TRX XRP BNB DOGE ADA LINK'.split(' ').map(coin=>coin+'USDT');
const REST = 'https://api.bybit.com/v5/market/';
const MAX_SNAPSHOT_AGE = 7*86400000;

async function get(path) {
  const response = await fetch(REST+path, {signal:AbortSignal.timeout(6000), redirect:'error'});
  if (!response.ok) {
    if (response.status===403 && (await response.text()).includes('configured to block access from your country'))
      throw Object.assign(Error('Bybit HTTP 403 (country restriction)'),{code:'BYBIT_GEO'});
    throw Error('Bybit HTTP '+response.status);
  }
  const data = await response.json();
  if (data.retCode!==0 || !Array.isArray(data.result?.list)) throw Error('Bad Bybit response');
  return data;
}

function validate(rows,now) {
  if (!Array.isArray(rows) || rows.length!==symbols.length) throw Error('Incomplete Bybit instruments');
  const meta={};
  for (const symbol of symbols) {
    const m=rows.find(x=>x.symbol===symbol);
    if (!m || m.status!=='Trading' || m.contractType!=='LinearPerpetual' || m.settleCoin!=='USDT')
      throw Error('Contract unavailable: '+symbol);
    if (!Number.isSafeInteger(m.time) || m.time<=0 || m.time>now+1000) throw Error('Invalid instrument time');
    const fields=[m.priceFilter?.tickSize,m.lotSizeFilter?.qtyStep,m.lotSizeFilter?.minOrderQty];
    if (!fields.every(x=>typeof x==='string' && /^\d+(\.\d+)?$/.test(x) && Number.isFinite(+x) && +x>0))
      throw Error('Bad lot metadata: '+symbol);
    const [tick,step,min]=fields.map(Number);
    meta[symbol]={tick,step,min,dec:decimals(tick)};
  }
  const at=Math.min(...rows.map(m=>m.time));
  if (Math.max(...rows.map(m=>m.time))-at>60000) throw Error('Mixed Bybit instrument snapshots');
  return {meta,at,expires:at+MAX_SNAPSHOT_AGE};
}

async function download(read=get) {
  async function one(s) {
    const {time,result}=await read('instruments-info?category=linear&symbol='+s);
    if (result.category!=='linear' || result.list.length!==1 || result.list[0].symbol!==s)
      throw Error('Contract unavailable: '+s);
    const {symbol,status,contractType,settleCoin,priceFilter,lotSizeFilter}=result.list[0];
    return {time,symbol,status,contractType,settleCoin,priceFilter:{tickSize:priceFilter.tickSize},
      lotSizeFilter:{minOrderQty:lotSizeFilter.minOrderQty,qtyStep:lotSizeFilter.qtyStep}};
  }
  // A country-wide rejection should cost one request, not ten.
  const rows=[await one(symbols[0]),...await Promise.all(symbols.slice(1).map(one))];
  if (Date.now()-validate(rows,Date.now()).at>60000) throw Error('Stale Bybit instrument response');
  return rows;
}

async function instruments(file,previous,read=get) {
  try {
    const rows=await download(read);
    return {...validate(rows,Date.now()),offline:false};
  } catch (e) {
    if (!file || e.code!=='BYBIT_GEO') throw e;
    const snapshot=validate(JSON.parse(fs.readFileSync(file,'utf8')),Date.now());
    // Never roll back newer filters obtained from the live endpoint.
    const latest=previous?.at>snapshot.at ? previous : snapshot;
    return {...latest,offline:true};
  }
}

function install(file,rows,now) {
  const {at}=validate(rows,now);
  if (now-at>300000) throw Error('Stale instrument upload');
  const previous=validate(JSON.parse(fs.readFileSync(file,'utf8')),now);
  if (at<=previous.at) throw Error('Instrument snapshot is not newer');
  const tmp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(rows,null,2)+'\n',{flag:'wx',mode:0o644});
  fs.renameSync(tmp,file);
  return at;
}

// Generate locally or atomically replace an existing, operator-owned snapshot on stdin.
async function main() {
  if (process.argv[2]==='--install') {
    let input='';
    for await (const chunk of process.stdin) {
      input+=chunk;
      if (input.length>16384) throw Error('Instrument upload too large');
    }
    console.log(install(process.argv[3],JSON.parse(input),Date.now()));
  } else {
    const rows=await download();
    fs.writeFileSync(process.argv[2],JSON.stringify(rows,null,2)+'\n',{flag:'wx'});
  }
}
if (require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1});

module.exports={symbols,get,instruments,validate,download,install};
