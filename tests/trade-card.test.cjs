const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['core','stats','trade-card'].map(f=>fs.readFileSync('src/'+f+'.js','utf8')).join('\n');
function setup(){
 let saved;
 const ctx={pair:{options:[],value:'BTCUSDT'},online:true,now:()=>Date.parse('2026-01-03T11:10:00Z'),
  fresh:()=>true,performance:{now:()=>0},toast(){},addEventListener(){},setInterval(){},
  localStorage:{getItem:()=>saved,setItem:(_,s)=>saved=s},decimals:()=>2};
 vm.runInNewContext(source+`
  const a=createAccount('base',10000),sym=pair.value;
  META[sym]={dec:2,tick:.01,step:.01,min:.01};
  setFlat(sym,100);
  globalThis.api={a,card:tradeCardData,open:(side=1,lev=2)=>submitOrder(a,{sym,side,type:'market',lev,margin:500}),
   close:(exit,qty)=>closePos(a,a.positions[0],exit,'Вручную',qty),
   reload:()=>{save();return loadState().accounts[0]}};
 `,ctx);
 return ctx.api;
}

for(const [side,lev,exit,art,amount,percent] of [[1,2,110,'profit','+99,23','+19,85'],[-1,4,103,'loss','−61,51','−12,30']]){
 test(art+': both card formats use the same saved trade and net PnL',()=>{
  const s=setup();
  assert.equal(s.open(side,lev),null);s.close(exit);
  const t=s.reload().hist[0],before=JSON.stringify(t);
  const money=s.card(t,false),ratio=s.card(t,true);
  assert.equal(money.result,amount);assert.equal(money.unit,'USDT');
  assert.equal(ratio.result,percent);assert.equal(ratio.unit,'%');
  for(const view of [money,ratio]){
   assert.equal(view.art,art);assert.equal(view.pair,'BTC/USDT');
   assert.equal(view.side,side===1?'Long':'Short');assert.equal(view.leverage,lev+'×');
   assert.equal(view.entry,'100.00');assert.equal(view.exit,exit.toFixed(2));
   assert.equal(view.date,'03.01.2026 14:10 МСК');
  }
  assert.equal(JSON.stringify(t),before);
 });
}

test('multiple entries and partial exits use effective leverage and the margin of each fill',()=>{
 const s=setup();
 assert.equal(s.open(1,2),null);assert.equal(s.open(1,4),null);
 s.close(110,6);s.close(95);
 const [last,first]=s.reload().hist;
 assert.equal(first.margin,200);assert.equal(last.margin,800);
 assert.equal(s.card(first,false).volume,'6.00 BTC');
 for(const t of [first,last])assert.equal(s.card(t,false).leverage,'3×');
 assert.equal(s.card(first,true).result,'+29,77');
 assert.equal(s.card(last,true).result,'−15,22');
});

test('card volume retains fractional coins and uses the traded symbol',()=>{
 const s=setup();s.open();s.close(110);
 const t={...s.a.hist[0],sym:'ETHUSDT',qty:.00001234};
 assert.equal(s.card(t,false).volume,'0.00001234 ETH');
 assert.equal(s.card({...t,qty:.1},true).volume,'0.10 ETH');
});

test('fees and funding can turn a positive price move into a losing card',()=>{
 const s=setup();s.open();s.a.positions[0].fund=2;s.close(100.1);
 const t=s.a.hist[0];
 assert.ok(t.pnl>0);assert.equal(s.card(t,false).art,'loss');
 assert.equal(s.card(t,false).result,'−1,75');assert.equal(s.card(t,true).result,'−0,35');
});

test('old trades show no invented leverage and manual input never rewrites the ledger',()=>{
 const s=setup();s.open();s.close(110);
 const t=s.a.hist[0];delete t.margin;
 const before=JSON.stringify(t);
 for(const input of [undefined,0,Infinity,NaN,-2]){
  const old=s.card(t,false,input);
  assert.equal(old.leverage,'—');assert.equal(old.canPercent,false);
  assert.equal(old.result,'+99,23');assert.equal(s.card(t,true,input).result,'—');
 }
 const manual=s.card(t,true,2);
 assert.equal(manual.leverage,'2×');assert.equal(manual.result,'+19,85');assert.equal(manual.manual,true);
 assert.equal(JSON.stringify(t),before);
});

test('amounts below a cent keep their sign and price precision',()=>{
 const s=setup();s.open();s.close(100);
 const t={...s.a.hist[0],net:-.00032,dec:6,entry:.000142,exit:.000141};
 const data=s.card(t,false);
 assert.equal(data.result,'−0,00032');assert.equal(data.entry,'0.000142');assert.equal(data.exit,'0.000141');
 assert.equal(s.card({...t,net:0},false).result,'0,00');
});

test('carousel wraps, retains ROI and exports the selected PNG to each action',async()=>{
 const nodes=[],downloads=[],clipboard=[],shares=[];
 const dialog={replaceChildren(){},showModal(){}};
 const h=(tag,props,...kids)=>{
  const node={tag,...props,kids,setAttribute(k,v){this[k]=v},click(){downloads.push(this.download)},
   toBlob(done,type){done(new Blob([this.frame],{type}))}};
  nodes.push(node);return node;
 };
 const ctx={h,$:()=>dialog,document:{querySelector:()=>({decode(){}})},Image:class{decode(){}},
  statsWhen:()=>'',coinOf:()=> 'BTC',File,Blob,URL,setTimeout:fn=>fn(),
  ClipboardItem:class{constructor(entry){this.png=entry['image/png']}},
  navigator:{clipboard:{write:items=>clipboard.push(...items)},canShare:()=>true,share:data=>shares.push(...data.files)}};
 vm.runInNewContext(fs.readFileSync('src/trade-card.js','utf8')+`
  paintTradeCard=(canvas,art,logo,data,other,theme)=>canvas.frame=theme+data.unit;
  showTradeCard({sym:'BTCUSDT',qty:.1,entry:50000,exit:52486,margin:1000,side:1,net:248.6,dec:2,closed:42},{demo:true});
 `,ctx);
 await new Promise(resolve=>setImmediate(resolve));
 const buttons=nodes.filter(n=>n.tag==='button'),press=label=>buttons.find(n=>n.kids.includes(label)).on();
 const dots=nodes.find(n=>n.class==='cardDots').kids,canvas=nodes.find(n=>n.tag==='canvas');
 assert.equal(dots.length,3);
 press('Доходность');press('‹');assert.equal(canvas.frame,'2%');
 press('›');assert.equal(canvas.frame,'0%');
 dots[1].on();assert.equal(canvas.frame,'1%');
 assert.deepEqual(dots.map(n=>n['aria-pressed']),['false','true','false']);
 await press('Копировать');await press('Telegram');await press('Скачать');
 assert.equal(await (await clipboard[0].png).text(),'1%');
 assert.equal(await shares[0].text(),'1%');
 assert.equal(shares[0].type,'image/png');
 assert.deepEqual(downloads,['PeakFunded-BTCUSDT-42-percent.png']);
});
