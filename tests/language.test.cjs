const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync('src/'+name,'utf8');
const en=Object.assign({},...fs.readdirSync('src/locales')
 .filter(name=>name.endsWith('.en.json')).map(name=>JSON.parse(read('locales/'+name))));
const script=read('i18n.js');

test('English dictionary preserves placeholders and covers static markup and direct calls',()=>{
 const params=s=>s.match(/\{\w+\}/g)?.sort()??[];
 for(const [key,value] of Object.entries(en)){
  assert.deepEqual(params(value),params(key),key);
  assert.doesNotMatch(value,/[а-яё]/i,key);
 }
 function check(key){
  if(/[а-яё]/i.test(key))assert.ok(Object.hasOwn(en,key),'Missing translation for '+JSON.stringify(key));
 }
 for(const match of read('index.html').matchAll(/>([^<>\n]+)<|(?:aria-label|placeholder|title)="([^"]+)"/g))
  check(match[1]??match[2]);
 for(const file of fs.readdirSync('src').filter(name=>name.endsWith('.js'))){
  for(const [,key] of read(file).matchAll(/\b(?:tr|(?:ui|feed|stats|sync|card|chart|indicator|height|draw)Text)\('([^']*)'[,)]/g))check(key);
 }
});

test('language changes are scoped to this browser and preserve navigation state',()=>{
 let saved='unknown',reloads=0;
 const history={state:{peakAccountHistory:true},replaceState(state){this.state=state}};
 const env={translations:{en},history,location:{reload(){reloads++}},
  localStorage:{getItem:key=>key==='peak_language'?saved:null,setItem(key,value){assert.equal(key,'peak_language');saved=value}}};
 const load=()=>vm.runInNewContext(script+'\nI18n',{...env});
 const ru=load();
 assert.equal(ru.lang,'ru');
 ru.change('fr','accounts');ru.change('ru','accounts');
 assert.equal(reloads,0);
 ru.change('en','accountHistory');
 assert.equal(reloads,1);
 assert.equal(history.state.peakLocaleView,'accountHistory');
 assert.equal(history.state.peakAccountHistory,true);
 const english=load();
 assert.equal(english.locale,'en-US');
 assert.equal(english.text('Дневная просадка'),'Daily drawdown');
 assert.equal(english.text('Плечо'),'Leverage');
 assert.equal(english.text('constructor'),'constructor');
 english.change('ru','accountHistory');
 assert.equal(load().text('Плечо'),'Плечо');
});

test('a tab can still switch languages if browser storage is disabled',()=>{
 const denied=()=>{throw Error('Storage disabled')};
 const history={state:{},replaceState(state){this.state=state}};
 const warnings=[];
 const load=()=>vm.runInNewContext(script+'\nI18n',{translations:{en},history,
  console:{warn:message=>warnings.push(message)},location:{reload(){}},localStorage:{getItem:denied,setItem:denied}});
 load().change('en','profile');
 assert.equal(load().lang,'en');
 assert.equal(history.state.peakLocaleView,'profile');
 assert.ok(warnings.includes('Using tab-only language preference'));
});

test('English timestamps keep the UTC and Moscow calendar days, including across midnight',()=>{
 const date=Date.parse('2026-03-31T22:44:00Z');
 const ctx={translations:{en},localStorage:{getItem:()=> 'en'},mskWall:t=>t+3*3600000,date};
 vm.runInNewContext(script+'\n'+read('stats.js'),ctx);
 assert.equal(ctx.statsWhen(date),'04/01/2026 01:44 MSK');
 assert.equal(ctx.utcWhen(date),'03/31/2026 22:44 UTC');
 assert.equal(ctx.I18n.date('2026-03-31',2),'03/31/26');
});
