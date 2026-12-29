const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const core=fs.readFileSync('src/core.js','utf8'),ui=fs.readFileSync('src/ui.js','utf8');
const part=(start,end)=>ui.slice(ui.indexOf(start),ui.indexOf(end,ui.indexOf(start)));
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,actual+' != '+expected);

function setup(planId='base'){
 const sym='TESTUSDT',values=Array.from({length:4},()=>({})),nodes={out:{querySelectorAll:()=>values}};
 const ctx={pair:{options:[],value:sym},sym,planId,online:true,now:()=>1000,fresh:()=>true,
  localStorage:{getItem:()=>null,setItem(){}},addEventListener(){},setInterval(){},toast(){},decimals:()=>2,
  $:id=>nodes[id]??={},fmt:String,liveCoins(){},liveRows(){},liveLimits(){},
  form:{side:1,type:'market',lev:2}};
 vm.runInNewContext(core+part('const usd=','function h(')+part('const setText=','function setSlider(')+
  part('const maxMargin=','const clampShare=')+part('function calculate()','function renderTrade()')+`
  const a=createAccount(planId,10000);
  S.view='trade';setFlat(sym,100);
  const meta=META[sym]={dec:2,tick:.01,step:.01,min:.01};
  globalThis.api={a,meta,calculate,maxMargin,quote:PX[sym],closeCost:()=>closeCost(a),
   open:o=>submitOrder(a,{sym,side:1,type:'market',lev:2,margin:500,...o}),
   fill:(price,half)=>{Object.assign(PX[sym],{last:price,mark:price,bid:price-half,ask:price+half});onPrice(sym,price)},
   close:(price,qty)=>closePos(a,a.positions[0],price,'Вручную',qty)};
 `,ctx);
 return {...ctx.api,preview(margin,type='market'){
  ctx.form.type=type;ctx.$('margin').value=margin;ctx.$('ordPrice').value=110;
  ctx.api.calculate();return values.map(x=>x.textContent);
 }};
}

for(const plan of ['base','fast','turbo','tour'])test(plan+': planned entry, actual charges, goal and history agree',()=>{
 const s=setup(plan),{a}=s;
 assert.equal(s.preview(500)[2],'$0,55');
 assert.equal(s.open(),null);
 assert.equal(a.positions[0].qty,10);
 near(a.positions[0].fee,.55);near(a.bal,9999.45);
 s.quote.bid=110;near(s.closeCost(),.22);
 s.close(110);
 const t=a.hist[0];
 near(t.fee,.77);near(t.net,99.23);near(a.bal,10099.23);
 near(a.balanceLog.at(-1)[1],a.size+t.net);
});

test('preview separates spread and uses planned notional before lot rounding',()=>{
 const s=setup();
 s.meta.step=1;Object.assign(s.quote,{bid:100,ask:102,last:101});
 assert.deepEqual(s.preview(500).slice(2),['$0,55','$9,00']);
 assert.equal(s.preview(500,'stop')[2],'$0,55');
 assert.equal(s.preview(1)[2],'$0,0011');
 assert.equal(s.open(),null);
 const p=s.a.positions[0];
 assert.equal(p.qty,9);assert.equal(p.entry,102);near(p.fee,.5049);
});

test('stop fills use the execution price and a short closes at the actual ask',()=>{
 const s=setup();
 assert.equal(s.open({type:'stop',side:-1,price:95}),null);
 assert.equal(s.a.bal,10000);
 s.fill(91,1);
 const p=s.a.positions[0];
 assert.equal(p.entry,90);assert.equal(p.qty,11.11);
 near(p.fee,11.11*90*.00055);near(s.closeCost(),11.11*92*.00020);
 s.close(92);near(s.a.hist[0].fee,11.11*(90*.00055+92*.00020));
});

test('partial closes allocate the entry fee once and charge each exit on its own quantity',()=>{
 const s=setup(),{a}=s;
 assert.equal(s.open(),null);
 s.close(110,4);
 near(a.hist[0].fee,.22+.088);near(a.hist[0].net,39.692);
 near(a.bal,10000-.55+40-.088);near(a.positions[0].fee,.33);
 s.close(90);
 near(a.hist[0].fee,.33+.108);
 near(a.bal,10000-20-.55-.088-.108);
 near(a.hist[0].net+a.hist[1].net,a.bal-a.size);
});

test('the first fill survives additions and multiple partial closes',()=>{
 const s=setup(),{a}=s;
 assert.equal(s.open(),null);
 s.fill(110,0);
 assert.equal(s.open({margin:550}),null);
 const p=a.positions[0];
 assert.equal(p.entry,105);assert.equal(p.qty,20);
 s.close(106,4);s.close(107,5);s.close(108);
 assert.equal(a.hist.length,3);
 for(const trade of a.hist){
  assert.equal(trade.initialQty,10);assert.equal(trade.initialEntry,100);
  assert.equal(trade.entry,105);
 }
 assert.equal(a.hist.reduce((sum,t)=>sum+t.qty,0),20);
 near(a.hist.reduce((sum,t)=>sum+t.net,0),a.bal-a.size);
});

test('legacy positions never invent a first fill',()=>{
 const s=setup();assert.equal(s.open(),null);
 delete s.a.positions[0].initialQty;delete s.a.positions[0].initialEntry;
 s.close(110,4);
 assert.equal(s.a.hist[0].initialQty,undefined);
 assert.equal(s.a.hist[0].initialEntry,undefined);
});

test('previously charged fees survive a new fill and are not recalculated at exit',()=>{
 const s=setup(),{a}=s;
 assert.equal(s.open(),null);
 // Simulate an existing 10-coin position opened under the former tariff.
 a.positions[0].fee=.08;a.bal=9999.92;
 assert.equal(s.open(),null);
 near(a.positions[0].fee,.63);
 s.close(100);near(a.hist[0].fee,1.03);near(a.bal,9998.97);
});

test('maximum size and pending order validation allow for the entry fee',()=>{
 const s=setup(),{a}=s;
 near(s.maxMargin(a),Math.floor(10000*.999/1.0011*100)/100);
 for(const type of ['limit','market']){
  assert.match(s.open({type,price:90,margin:9995}),/Не хватает/);
 }
 assert.equal(a.orders.length,0);assert.equal(a.bal,10000);
 assert.equal(s.open({margin:s.maxMargin(a)}),null);
});
