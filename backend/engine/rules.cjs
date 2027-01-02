'use strict';
const fs = require('node:fs');
const {compileFunction} = require('node:vm');
const {randomUUID} = require('node:crypto');
const {decimals} = require('./precision.cjs');

// Compile only the checked-in rules. Quotes, commands and snapshots are arguments,
// never source text. Each invocation gets its own S, PX, META and simulation clock.
const core = fs.readFileSync(require.resolve('../../src/core.js'), 'utf8');
const instantiate = compileFunction(`
  const {now, get, fresh, decimals} = env;
  const pair={options:[]}, online=true, link=1, TK={};
  const row=([t,o,h,l,c])=>({t:+t,o:+o,h:+h,l:+l,c:+c});
  const localStorage={getItem:()=>null,setItem(){}};
  const toast=()=>{}, setInterval=()=>{}, addEventListener=()=>{};
  const cash=x=>'$'+x.toFixed(2), usd=cash;
  const fail=message=>{throw new Error(message)};
  ${core}
  return {S, PX, META, PLANS, MAX_ACTIVE, createAccount, joinTour, finish, buy, current, onPrice, clock, catchUp, curve, equity,
          submitOrder, setLevels, closePos, closeAll, cancelOrder, payout, payoutState, payoutTerms, isFunded,
          tradeBlock, exitPx, upnl, dayStop, totalStop, floorTo, checkRisk, levelPrice,
          resume:t=>{lastLiveTick=t}, setWallet:x=>{S.wallet=x}};
`, ['env'], {filename: 'peak-trading-rules.js'});

function execute(r, c) {
  if (c.action === 'demo' || c.action === 'join_tour') {
    if (c.action === 'demo') {
      if (r.S.accounts.filter(a=>a.status==='active' && !a.tour).length >= r.MAX_ACTIVE)
        return 'Достигнут лимит активных счетов';
      r.createAccount('base',10000,{demo:true});
    } else {
      const error = r.joinTour();
      if (error) return error;
    }
    r.S.active = r.current().id = randomUUID();
    return null;
  }
  if (c.action === 'create') {
    const plan = r.PLANS[c.plan];
    if (!plan?.price?.[c.size] || (c.shield && !plan.daily)) return 'Недоступный тариф или размер';
    const error = r.buy(c.plan, c.size, {boost:c.boost, shield:c.shield});
    if (!error) r.S.active = r.current().id = randomUUID();
    return error;
  }
  const a = r.S.accounts.find(x => x.id === c.account_id && x.status === 'active');
  if (!a) return 'Нет активного счёта';
  const p = a.positions.find(x => x.id === c.position_id);
  const symbols = a.positions.map(x => x.sym);
  if (c.action === 'cancel') {
    const o = a.orders.find(x => x.id === c.order_id);
    return o ? r.cancelOrder(a,o) : 'Заявки уже нет';
  }
  if (c.action === 'close_account') {
    r.finish(a,'closed','Закрыт вручную');
    return null;
  }
  const blocked = r.tradeBlock(a,...symbols);
  if (blocked) return blocked;
  switch (c.action) {
    case 'order': {
      const {sym,side,type,lev,margin,price,tp,sl,tpPct,slPct} = c;
      const meta = r.META[sym];
      if (!meta || !r.PX[sym]) return 'Нет котировки';
      if (type !== 'market' && !(price > 0)) return 'Нужна цена заявки';
      if (type === 'market' && price != null) return 'Цена исполнения определяется сервером';
      if ((tp && tpPct != null) || (sl && slPct != null)) return 'Укажите цену или процент';
      return r.submitOrder(a,{sym,side,type,lev,margin,price,tp,sl,tpPct,slPct});
    }
    case 'levels':
      return p ? r.setLevels(a,p,c.tp,c.sl,r.META[p.sym]) : 'Позиция закрыта';
    case 'close': {
      if (!p) return 'Позиция закрыта';
      const qty = c.percent === 100 ? p.qty : r.floorTo(p.qty*c.percent/100,p.step);
      if (!(qty > 0 && qty <= p.qty) || (c.percent < 100 && (qty < p.min || p.qty-qty < p.min)))
        return 'Часть меньше минимального размера';
      r.closePos(a,p,r.exitPx(p.sym,p.side),'Вручную',qty);
      r.checkRisk(a);
      return null;
    }
    case 'close_all':
      r.closeAll(a,'Вручную');
      r.checkRisk(a);
      return null;
    case 'payout':
      if (!r.isFunded(a)) return 'Счёт ещё не Funded';
      return r.payoutState(a) || (r.payoutTerms(a).amount>0 ? null : 'Сумма выплаты меньше цента');
    default:
      return 'Неизвестная команда';
  }
}

function assignIds(accounts) {
  for (const a of accounts) for (const x of [...a.positions,...a.orders])
    if (typeof x.id === 'number') x.id = randomUUID();
}

const MAX_AGE = 10000;
function valid(q, t) {
  return q && [q.last,q.mark,q.bid,q.ask].every(x=>Number.isFinite(x) && x>0)
    && q.ask>=q.bid && Number.isFinite(q.rate) && t-q.ts>=-1000 && t-q.ts<MAX_AGE;
}

// Read the final portfolio and the same bid/ask quotes used by checkRisk.
// Keep volatile marks out of positions, so a tick does not rewrite every row.
function riskSnapshot(r,a,at) {
  if (!a.positions.length || a.status!=='active') return null;
  const quotes=a.positions.map(p=>r.PX[p.sym]);
  if (!quotes.every(q=>valid(q,at)) || !Number.isFinite(a.equity)) return null;
  const room=(stop,base)=>Number.isFinite(stop)
    ? {usd:a.equity-stop, fraction:(a.equity-stop)/(base-stop)}
    : null;
  return {
    at, expires:Math.min(...quotes.map(q=>q.ts))+MAX_AGE,
    daily:room(r.dayStop(a),a.dayStart),
    total:room(r.totalStop(a),r.PLANS[a.plan].trail?a.hwm:a.size),
    marks:Object.fromEntries(a.positions.map((p,i)=>[p.id,{
      last:quotes[i].last, quoteAt:quotes[i].ts, exit:r.exitPx(p.sym,p.side),
      pnl:r.upnl(p), leverage:p.qty*p.entry/p.margin
    }]))
  };
}

async function settle({accounts,wallet,commands,previousTours=[],credits=[]}, batch, wall=Date.now) {
  let t = batch.at;
  const fresh = sym => !sym || valid(r.PX[sym],t);
  const r = instantiate({now:()=>t,get:batch.history,fresh,decimals});
  Object.assign(r.PX, batch.initial);
  Object.assign(r.META, batch.meta);
  const S = r.S;
  S.accounts = accounts;
  r.setWallet(wallet);
  S.previousTours=previousTours;
  S.clock = accounts[0]?.clock || t;
  if (S.clock > t) throw Error('Exchange clock moved backwards');
  const required = new Set(accounts.flatMap(a=>[...a.positions,...a.orders].map(p=>p.sym)));
  for (const sym of required) if (!fresh(sym)) throw Error('Missing or stale quote: '+sym);
  // Successive server batches share a boundary. A gap means a restart or missed
  // transaction, even if it is shorter than the browser's five-second threshold.
  if (t===S.clock) r.resume(S.clock);
  else await r.catchUp(batch.history ? 1 : 5000);
  if (!r.clock(t)) throw Error('Incomplete price snapshot');
  for (const sym of required) r.onPrice(sym,r.PX[sym].last);
  for (const {sym,quote} of batch.events) {
    t = Math.min(batch.end,Math.max(t,quote.ts));
    r.PX[sym] = quote;
    if (!required.has(sym)) continue;
    if (![...required].every(fresh)) throw Error('Stale portfolio quote');
    r.clock(t);
    r.onPrice(sym,quote.last);
  }
  t = Math.max(t,batch.end);
  if (![...required].every(fresh)) throw Error('Stale portfolio quote');
  r.clock(t);
  // Only a server-side queue row can settle a payout. Recheck the live account
  // before touching the wallet. A changed basis requires a new application.
  const settlements = [];
  for (const credit of credits) {
    const a=accounts.find(a=>a.id===credit.account_id && a.status==='active');
    let amount=null;
    if (a && r.isFunded(a) && !r.tradeBlock(a) && !r.payoutState(a)) {
      const current=r.payoutTerms(a);
      if (current.amount===Number(credit.amount) && current.share===credit.share &&
          current.profit.toFixed(8)===Number(credit.profit).toFixed(8) && !r.payout(a)) {
        amount=current.amount;
      }
    }
    settlements.push({id:credit.id,amount});
  }
  const results = [];
  for (const cmd of commands) {
    const before = S.wallet;
    const c = cmd.payload;
    const age = wall()-cmd.submitted;
    const stale = age>MAX_AGE || age < -1000 || wall()-t>=MAX_AGE ||
      [...required].some(sym=>!valid(r.PX[sym],wall())) ||
      (c.action==='order' && !valid(r.PX[c.sym],wall()));
    // Keep monitoring existing risk and allow exits even if filters cannot be renewed.
    const expired = batch.filtersExpire!=null && wall()>=batch.filtersExpire &&
      ['create','demo','join_tour','order'].includes(c.action);
    const error = stale ? 'Котировка или команда устарела' :
      expired ? 'Параметры контрактов устарели' : execute(r,c);
    assignIds(accounts);
    const result = error ? {error} : {ok:true, account_id:c.account_id || S.active};
    const application=!error && c.action==='payout'
      ? r.payoutTerms(accounts.find(a=>a.id===c.account_id)) : null;
    results.push({request_id:cmd.request_id,result,application,delta:+(S.wallet-before).toFixed(8)});
  }
  assignIds(accounts);
  const risks=new Map();
  for (const a of accounts) {
    if (a.status==='active') r.curve(a);
    a.equity = r.equity(a);
    a.clock = S.clock;
    risks.set(a.id,riskSnapshot(r,a,t));
  }
  return {accounts,risks,results,settlements,notes:S.notes,certs:S.certs,wallet:S.wallet};
}

module.exports = {settle,valid,decimals,MAX_AGE};
