// Integration fixture: one batch in a fresh process, with no network calls to Bybit.
'use strict';
const assert=require('node:assert/strict');
const {acquire,cycle}=require('./store.cjs');

async function run() {
  const url=process.env.ENGINE_DATABASE_URL;
  assert.equal(new URL(url).pathname,'/peak_ci');
  const db=await acquire(url);
  try {
    await assert.rejects(acquire(url),/another engine/);
    const price=Number(process.argv[2]);
    const now=Date.now();
    const batch={at:now,end:now,events:[],
      meta:{BTCUSDT:{tick:0.01,dec:2,step:0.01,min:0.01}},
      initial:{BTCUSDT:{ts:now,last:price,mark:price,bid:price,ask:price,rate:0}},
      history:async()=>({result:{list:[[now,price,price,price,price]]}})};
    await cycle(db,batch);
  } finally {await db.end()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
