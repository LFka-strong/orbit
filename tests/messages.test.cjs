const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync('src/'+name+'.js','utf8');
const translations={en:require('../src/locales/messages.en.json')};
const script=read('i18n')+'\n'+read('messages');

function translator(lang){
 return vm.runInNewContext(script+'\nmessageText',{translations,localStorage:{getItem:()=>lang}});
}

test('a guest order and its stored notification can be read in both languages',()=>{
 let saved;
 const context={
  pair:{options:[],value:'BTCUSDT'},online:true,now:()=>1700000000000,fresh:()=>true,
  addEventListener(){},setInterval(){},toast(){},decimals:()=>2,
  localStorage:{getItem:()=>saved,setItem:(_,json)=>saved=json}
 };
 const {message,account,reason}=vm.runInNewContext(read('core')+`
  const sym=pair.value;
  META[sym]={dec:2,tick:.01,step:.01,min:.01};
  setFlat(sym,100);
  buy('base',10000,{});
  const a=current();
  submitOrder(a,{sym,side:1,type:'stop',price:110,tp:111,lev:2,margin:100});
  setFlat(sym,112);onPrice(sym,112);
  const reason=submitOrder(a,{sym,side:-1,type:'market',lev:2,margin:100,sl:110});
  save();
  const [message,account]=loadState().notes.map(note=>note.text);
  ({message,account,reason})
 `,context);
 const en=translator('en'),ru=translator('ru');
 assert.equal(en(account),'Account opened — Basic · $10K');
 assert.equal(en(message),'BTC order canceled — Take profit must be above the current price');
 assert.equal(en(reason),'Stop loss must be above the current price');
 assert.equal(ru(message),'Заявка BTC отменена: Тейк-профит должен быть выше текущей цены');
 assert.equal(ru(account),'Счёт Базовый · $10K открыт');
 assert.equal(JSON.parse(saved).notes[0].text,message);
});

test('historical, server and localized amounts retain their signs and cents',()=>{
 const en=translator('en');
 for(const [text,expected] of [
  ['Тейк-профит: BTC лонг, +$1\u00a0234,50','Take profit — BTC long, +$1,234.50'],
  ['Стоп-лосс: SOL шорт, $-1234.56','Stop loss — SOL short, −$1,234.56'],
  ['Ликвидация: XRP лонг, −$1,234.56','Liquidation — XRP long, −$1,234.56'],
  ['Выплата $1,200 зачислена на баланс','A payout of $1,200 was credited to your balance'],
  ['Не хватает средств на балансе: нужно $1200.00, есть $0.01','Insufficient balance. You need $1,200.00 and have $0.01.']
 ])assert.equal(en(text),expected);
});

test('switching back to Russian relocalizes amounts stored on an English guest session',()=>{
 const ru=translator('ru');
 assert.equal(ru('Тейк-профит: BTC лонг, +$1,492.20'),'Тейк-профит: BTC лонг, +$1\u00a0492,20');
 assert.equal(ru('Стоп-лосс: SOL шорт, −$79.06'),'Стоп-лосс: SOL шорт, −$79,06');
 assert.equal(ru('Ликвидация: XRP лонг, $-1234.56'),'Ликвидация: XRP лонг, −$1\u00a0234,56');
 assert.equal(ru('Выплата $1,193.76 зачислена на баланс'),'Выплата $1\u00a0193,76 зачислена на баланс');
 assert.equal(ru('Выплата $1,200 зачислена на баланс'),'Выплата $1\u00a0200 зачислена на баланс');
 assert.equal(ru('Заметка о сумме $1,200.00'),'Заметка о сумме $1,200.00');
});

test('account, payout and server events translate only the system text',()=>{
 const en=translator('en');
 assert.equal(en('Быстрый · $5K: Этап 1 пройден, открыт Funded'),'Fast · $5K — Phase 1 passed. Funded unlocked.');
 assert.equal(en('Счёт Демо · $10K провален: общая просадка'),'Demo · $10K failed — overall drawdown limit reached');
 assert.equal(en('Прибыльных дней: 0 из 5'),'Profitable days — 0 of 5');
 assert.equal(en('Этап сброшен. Новый счёт ae010af1 · $10000'),'Phase reset. New account ae010af1 · $10,000');
 assert.equal(en('Заявка на выплату отклонена. Причина — Демо\n{reason}'),'Payout request declined. Reason — Демо\n{reason}');
 assert.equal(en('Название от пользователя'),'Название от пользователя');
 assert.equal(en(null),null);
});
