'use strict';
const {setTimeout: delay} = require('node:timers/promises');
const {acquire,cycle} = require('./store.cjs');
const {stream,marketData,symbols} = require('./market.cjs');
const {startCandles} = require('./candles.cjs');

async function main() {
  const url=process.env.ENGINE_DATABASE_URL;
  if (!url) throw Error('Missing ENGINE_DATABASE_URL');
  const db=await acquire(url);
  // Never reconnect a database session without first reacquiring the leader lock.
  db.on('error',error=>{console.error('Database connection lost',error.code);process.exit(1)});
  const file=process.env.PEAK_BYBIT_INSTRUMENTS;
  const market=marketData(file,file && startCandles(symbols));
  let retry=1000;
  for (;;) {
    try {
      await stream(async batch=>{
        try { await cycle(db,batch) }
        catch (cause) { throw new Error('Database cycle failed',{cause}) }
        retry=1000;
      },market);
    } catch (error) {
      if (error.message==='Database cycle failed') throw error.cause;
      await db.query("UPDATE peak.engine_status SET feed_error_at=clock_timestamp() WHERE singleton");
      console.error('Public market feed interrupted',error.message);
      await delay(retry);
      retry=Math.min(30000,retry*2);
    }
  }
}

main().catch(error=>{console.error('Engine stopped',error.code||error.message);process.exit(1)});
