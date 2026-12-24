const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['core','stats'].map(file=>fs.readFileSync('src/'+file+'.js','utf8')).join('\n');
const start=Date.parse('2023-12-31T21:00Z'),hour=3600000,day=24*hour;
function setup(created=start){
 let saved;
 const ctx={pair:{options:[],value:'BTCUSDT'},online:true,now:()=>ctx.t,t:created,
  fresh:()=>true,performance:{now:()=>ctx.t},toast(){},addEventListener(){},setInterval(){},
  localStorage:{getItem:()=>saved,setItem:(_,s)=>saved=s},decimals:()=>2,cash:String};
 vm.createContext(ctx);
 vm.runInContext(source+`
  const sym=pair.value,a=createAccount('base',10000);
  META[sym]={dec:2,tick:.01,step:.01,min:.01};
  setFlat(sym,100);
  globalThis.api={a,clock,midnight,payout,save,loadState,recordBalance,balanceDays,balanceSpark,
   stats:()=>accountStats(a,'1d',now()),tick:price=>setFlat(sym,price),
   open:()=>submitOrder(a,{sym,type:'market',side:1,lev:2,margin:100}),
   close:qty=>closePos(a,a.positions[0],PX[sym].bid,'Вручную',qty),
   replay:t=>{catching=true;replayT=t;clock(t);catching=false;replayT=0}
  };`,ctx);
 return Object.assign(ctx.api,{at:t=>ctx.t=t});
}

test('fees, averaging and partial closes are persisted separately from floating PnL',()=>{
 const {a,open,close,at,tick,stats,save,loadState}=setup();
 at(start+hour);
 assert.equal(open(),null);
 const log=a.balanceLog;
 assert.deepEqual([...log[0]],[start,10000]);
 assert.deepEqual([...log[1]],[start+hour,10000-.016]);
 tick(110);
 assert.equal(stats().daily['2024-01-01'],19.98);
 assert.equal(log.length,2);
 tick(100);at(start+2*hour);
 assert.equal(open(),null);
 assert.equal(log[2][1],10000-.016-.016);
 at(start+3*hour);tick(110);close(1);
 assert.equal(log[3][1],log[2][1]+(10-110*.00008));
 at(start+4*hour);tick(95);close();
 assert.equal(log.length,5);
 assert.equal(log[4][1],log[3][1]+(-15-3*95*.00008));
 save();
 assert.deepEqual(loadState().accounts[0].balanceLog,log);
});

test('funding uses the settlement time and replayed events are marked',()=>{
 const {a,open,clock,replay,balanceDays}=setup();
 assert.equal(open(),null);
 clock(start+4*hour);
 assert.deepEqual([...a.balanceLog.at(-1)],[start+3*hour,10000-.016-.04]);
 replay(start+12*hour);
 assert.deepEqual([...a.balanceLog.at(-1)],[start+11*hour,10000-.016-.04-.04,'replay']);
 assert.equal(balanceDays(a,'2024-01',start+12*hour)['2024-01-01'].replay,true);
});

test('stage and payout resets affect balance even when banked profits stay in capital',()=>{
 const {a,at,recordBalance,midnight,payout}=setup();
 a.bal=10600;a.days=2;recordBalance(a,start+hour);
 at(start+3*hour);midnight(a,start+3*hour);
 assert.equal(a.stage,1);
 assert.deepEqual([...a.balanceLog.at(-1)],[start+3*hour,10000]);
 a.stage=2;a.days=5;a.bal=10400;recordBalance(a,start+4*hour);
 at(start+5*hour);assert.equal(payout(a),null);
 assert.equal(a.banked,1000);
 assert.deepEqual([...a.balanceLog.at(-1)],[start+5*hour,10000]);
});

test('Moscow midnight carries the prior balance and assigns a boundary fill to the new month',()=>{
 const {a,balanceDays,balanceSpark,recordBalance}=setup(start-day);
 a.bal=10100;recordBalance(a,start);
 a.bal=9800;recordBalance(a,start+6*hour);
 a.bal=10200;recordBalance(a,start+18*hour);
 const prev=balanceDays(a,'2023-12',start+day)['2023-12-31'];
 assert.equal(prev.stop,start);
 assert.equal(balanceSpark(prev).path,'M0 18H160');
 const days=balanceDays(a,'2024-01',start+12*hour);
 assert.deepEqual(Object.keys(days),['2024-01-01']);
 const today=days['2024-01-01'];
 assert.deepEqual(Array.from(today.points,p=>p[1]),[10000,10100,9800,9800]);
 const {path,fill}=balanceSpark(today);
 assert.match(path,/V3H40V28H80$/);
 assert.equal(fill,'<rect x="0" y="3" width="40" height="14"/><rect x="40" y="28" width="40" height="14"/>');
});

test('legacy equity samples do not invent a balance before the first sync or after closure',()=>{
 const {a,clock,balanceDays,balanceSpark}=setup(start-day);
 delete a.balanceLog;
 a.curve.push([start+hour,200]);
 assert.deepEqual(Object.keys(balanceDays(a,'2024-01',start+day)),[]);
 clock(start+6*hour);clock(start+7*hour);
 assert.equal(a.balanceLog.length,1);
 a.closed=start+18*hour;
 const days=balanceDays(a,'2024-01',start+2*day);
 assert.deepEqual(Object.keys(days),['2024-01-01']);
 assert.equal(balanceSpark(days['2024-01-01']).path,'M40 18H120');
});

test('simultaneous events preserve extrema even when the day ends flat',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup();
 for(const v of [10200,9600,10000]){a.bal=v;recordBalance(a,start+12*hour)}
 const data=balanceDays(a,'2024-01',start+day)['2024-01-01'];
 assert.match(balanceSpark(data).path,/H80V3V28V[\d.]+H160$/);
});

test('bounded ledger drops oldest events without extending the first remaining value backwards',()=>{
 const {a,recordBalance,balanceDays}=setup();
 for(let i=1;i<=5000;i++){a.bal++;recordBalance(a,start+i*1000)}
 assert.ok(a.balanceLog.length<=4096);
 const points=balanceDays(a,'2024-01',start+day)['2024-01-01'].points;
 assert.ok(points[0][0]>start);
 assert.equal(points[0][0],a.balanceLog[0][0]);
 assert.equal(points.at(-1)[1],15000);
});
