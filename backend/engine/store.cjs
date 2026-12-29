'use strict';
const {Client} = require('pg');
const {settle} = require('./rules.cjs');

async function acquire(connectionString) {
  const db = new Client({connectionString,application_name:'peak-engine',connectionTimeoutMillis:5000});
  await db.connect();
  try {
    const {rows:[row]} = await db.query("SELECT current_user AS role, pg_try_advisory_lock(9156088) AS leader");
    if (row.role!=='peak_engine' || !row.leader) throw Error('Wrong database role or another engine owns the lock');
    return db;
  } catch (e) {
    await db.end();
    throw e;
  }
}

function dailyTotals(a) {
  const daily={...a.daily};
  if (a.status==='active') {
    const day = new Date(a.clock).toISOString().slice(0,10);
    daily[day]=(daily[day]||0)+a.equity-a.dayStart;
  }
  return daily;
}

async function persist(db, uid, account, before, risk) {
  const {hist,curve,balanceLog,...a} = account;
  const key = [uid,a.id];
  // The checkpoint retains exact rule inputs (including tick size and fees).
  // Time series and closed trades live outside it, so it stays bounded per trade.
  const snapshot = {...a,curve:curve.slice(-1),balanceLog:balanceLog.slice(-1),hist:[]};
  await db.query(`INSERT INTO peak.accounts(user_id,account_id,plan,size,balance,stage,status,progress,created_at,live_risk)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (user_id,account_id) DO UPDATE SET balance=excluded.balance,
        stage=excluded.stage,status=excluded.status,progress=excluded.progress,live_risk=excluded.live_risk`,
    [...key,a.plan,a.size,a.bal,a.stage,a.status,snapshot,new Date(a.created),risk]);
  if (before?.positions!==JSON.stringify(a.positions)) {
    await db.query('DELETE FROM peak.positions WHERE user_id=$1 AND account_id=$2',key);
    for (const p of a.positions) await db.query(`INSERT INTO peak.positions
      (user_id,account_id,id,symbol,side,quantity,entry_price,margin,take_profit,stop_loss,opened_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...key,p.id,p.sym,p.side,p.qty,p.entry,p.margin,p.tp||null,p.sl||null,new Date(p.opened)]);
  }
  if (before?.orders!==JSON.stringify(a.orders)) {
    await db.query('DELETE FROM peak.orders WHERE user_id=$1 AND account_id=$2',key);
    for (const o of a.orders) await db.query(`INSERT INTO peak.orders
      (user_id,account_id,id,symbol,side,kind,quantity,price,take_profit,stop_loss,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...key,o.id,o.sym,o.side,o.type,Math.floor(o.margin*o.lev/o.price/o.step+1e-9)*o.step,
       o.price,o.tp||null,o.sl||null,new Date(o.created)]);
  }
  for (const h of hist) await db.query(`INSERT INTO peak.trades
    (user_id,account_id,symbol,side,quantity,entry_price,exit_price,fees,funding,net,opened_at,closed_at,details)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [...key,h.sym,h.side,h.qty,h.entry,h.exit,h.fee,h.fund,h.net,new Date(h.opened),new Date(h.closed),h]);
  for (const [at,balance] of balanceLog.slice(before?.logLength||0))
    await db.query('INSERT INTO peak.balance_history(user_id,account_id,recorded_at,balance) VALUES ($1,$2,$3,$4)',
      [...key,new Date(at),balance]);
  // Keep the last sample in the checkpoint, write flat segments at minute
  // boundaries and explicitly retain changes and replay/gap markers.
  let previous = before?.curve;
  for (const [at,value,kind] of curve) {
    if (previous && value===previous[1] && (at===previous[0] ||
        (!kind && Math.floor(at/60000)===Math.floor(previous[0]/60000)))) continue;
    previous=[at,value];
    await db.query(`INSERT INTO peak.equity_history(user_id,account_id,recorded_at,equity,kind)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,account_id,recorded_at)
      DO UPDATE SET equity=excluded.equity,kind=excluded.kind`,[...key,new Date(at),a.size+value,kind||'live']);
  }
  for (const [day,value] of Object.entries(dailyTotals(a))) {
    if (before?.daily[day]===value) continue;
    await db.query(`INSERT INTO peak.daily_stats(user_id,account_id,day,net) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id,account_id,day) DO UPDATE SET net=excluded.net`,[...key,day,value]);
  }
}

async function processUser(db,uid,batch,wall=Date.now) {
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('peak.user_id',$1,true)",[uid]);
    // Serialize the entire read/settle/write cycle with owner grants, resets and corrections.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text,113))",[uid]);
    const {rows:commands}=await db.query(`SELECT request_id,payload,submitted_at FROM peak.trade_commands
      WHERE user_id=$1 AND result IS NULL AND submitted_at<=$2 ORDER BY seq LIMIT 32 FOR UPDATE`,
      [uid,new Date(batch.end)]);
    const {rows}=await db.query(`SELECT progress FROM peak.accounts
      WHERE user_id=$1 AND status='active' ORDER BY created_at,account_id FOR UPDATE`,[uid]);
    const accounts=rows.map(row=>row.progress);
    const before=new Map(accounts.map(a=>[a.id,{
      positions:JSON.stringify(a.positions), orders:JSON.stringify(a.orders),
      curve:a.curve.at(-1),logLength:a.balanceLog.length,
      daily:dailyTotals(a)
    }]));
    const {rows:[wallet]}=await db.query('SELECT balance FROM peak.wallets WHERE user_id=$1',[uid]);
    const previousTours=commands.some(c=>c.payload.action==='join_tour')
      ? (await db.query("SELECT progress->>'tour' AS week FROM peak.accounts WHERE user_id=$1 AND status<>'active' AND progress->>'tour' IS NOT NULL",[uid])).rows.map(x=>x.week)
      : [];
    const {rows:credits}=await db.query(`SELECT id,account_id,amount,share,profit FROM peak.payout_requests
      WHERE user_id=$1 AND state='queued' ORDER BY created_at,id`,[uid]);
    const result=await settle({accounts,previousTours,credits,wallet:Number(wallet.balance),
      commands:commands.map(cmd=>({...cmd,submitted:cmd.submitted_at.getTime()}))},batch,wall);
    for (const a of accounts) await persist(db,uid,a,before.get(a.id),result.risks.get(a.id));
    for (const {id,amount} of result.settlements)
      await db.query('SELECT peak.finish_payout($1,$2)',[id,amount]);
    for (const {request_id,result:out,delta,application} of result.results) {
      if (delta>0) throw Error('Unexpected wallet credit');
      if (delta<0) await db.query("SELECT peak.post_entry($1,'challenge',$2)",[request_id,delta]);
      if (application) {
        const {profit,share,days,amount}=application;
        const {rows:[row]}=await db.query('SELECT peak.request_payout($1,$2,$3,$4,$5,$6) AS created',
          [out.account_id,request_id,profit,share,days,amount]);
        if (!row.created) {
          await db.query('UPDATE peak.trade_commands SET result=$3 WHERE user_id=$1 AND request_id=$2',
            [uid,request_id,{error:'По этому счёту уже есть заявка на выплату'}]);
          continue;
        }
      }
      await db.query('UPDATE peak.trade_commands SET result=$3 WHERE user_id=$1 AND request_id=$2',
        [uid,request_id,out]);
    }
    for (const n of result.notes) await db.query('INSERT INTO peak.notifications(user_id,message,created_at,kind) VALUES ($1,$2,$3,$4)',
      [uid,n.text,new Date(n.t),n.kind]);
    for (const c of result.certs) await db.query('INSERT INTO peak.certificates(user_id,account_id,title,issued_at,amount) VALUES ($1,$2,$3,$4,$5)',
      [uid,c.accountId,c.title,new Date(c.t),c.sum]);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function cycle(db,batch) {
  let failures = 0;
  const {rows}=await db.query('SELECT peak.engine_users() AS uid');
  for (const {uid} of rows) {
    try { await processUser(db,uid,batch) }
    catch (error) {
      failures++;
      console.error('Account transaction rolled back',error.code||error.message);
      if (error.code?.startsWith('08')) throw error;
    }
  }
  const quotes={...batch.initial};
  for (const {sym,quote} of batch.events) quotes[sym]=quote;
  const times=Object.values(quotes).map(q=>q.ts);
  await db.query(`UPDATE peak.engine_status
      SET completed_at=clock_timestamp(),quote_at=$1,newest_quote_at=$3,
          feed_error_at=NULL,failures=failures+$2::bigint,
          failed_at=CASE WHEN $2::bigint>0 THEN clock_timestamp() ELSE failed_at END
      WHERE singleton`,[new Date(Math.min(...times)),failures,new Date(Math.max(...times))]);
}

module.exports={acquire,processUser,cycle};
