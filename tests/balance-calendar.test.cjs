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

test('calendar uses successive Moscow closing balances for +100 and -648.99',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup(start-day);
 a.bal=10100;recordBalance(a,start+12*hour);
 a.bal=9451.01;recordBalance(a,start+day+6*hour);
 const days=balanceDays(a,'2024-01',start+2*day);
 const up=days['2024-01-01'],down=days['2024-01-02'];
 assert.equal(up.base,10000);assert.equal(up.change,100);
 assert.equal(down.base,10100);assert.equal(down.change,-648.99);
 const gain=balanceSpark(up,up.base),loss=balanceSpark(down,down.base);
 assert.equal(gain.zero,28);assert.equal(gain.path,'M0 28H80V3H160');
 assert.equal(loss.zero,3);assert.equal(loss.path,'M0 3H40V28H160');
 assert.equal(gain.fill,'<rect x="80" y="3" width="80" height="25"/>');
 assert.equal(loss.fill,'<rect x="40" y="-28" width="120" height="25" transform="scale(1 -1)"/>');
});

test('a losing day keeps its positive peak and both gradients stop at the baseline',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup(start-day);
 for(const [h,value] of [[6,10100],[12,9850],[18,9950]]){
  a.bal=value;recordBalance(a,start+h*hour);
 }
 const data=balanceDays(a,'2024-01',start+day)['2024-01-01'];
 assert.equal(data.change,-50);
 const {zero,path,fill}=balanceSpark(data,data.base);
 assert.equal(zero,13);
 assert.equal(path,'M0 13H40V3H80V28H120V18H160');
 assert.match(fill,/y="3" width="40" height="10"\/>/);
 assert.match(fill,/y="-28" width="40" height="15" transform="scale\(1 -1\)"/);
 assert.match(fill,/y="-18" width="40" height="5" transform="scale\(1 -1\)"/);
});

test('an unchanged balance stays on zero and midnight settlement belongs to the new day',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup(start-day);
 a.bal=9975;recordBalance(a,start+day);
 const days=balanceDays(a,'2024-01',start+day);
 const flat=days['2024-01-01'],next=days['2024-01-02'];
 const {zero,path,fill}=balanceSpark(flat,flat.base);
 assert.equal(flat.change,0);assert.equal(path,'M0 '+zero+'H160');assert.equal(fill,'');
 assert.equal(next.base,10000);assert.equal(next.change,-25);
 assert.equal(balanceSpark(next,next.base).path,'M0 3V28');
});

test('a new account uses its opening balance without extending the curve into unknown hours',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup(start+6*hour);
 a.bal=10010;recordBalance(a,start+9*hour);
 a.bal=9990;recordBalance(a,start+18*hour);
 const d=balanceDays(a,'2024-01',start+12*hour)['2024-01-01'];
 assert.equal(d.opened,true);assert.equal(d.base,10000);assert.equal(d.change,10);
 assert.equal(balanceSpark(d,d.base).path,'M40 28H60V3H80');
});

test('a partial journal cannot supply the first baseline but can seed the following day',()=>{
 const {a,balanceDays}=setup(start-day);
 for(const time of [start,start+10*hour]){
  a.balanceLog=[[time,10000],[start+12*hour,9980],[start+day+hour,9985]];
  const days=balanceDays(a,'2024-01',start+2*day);
  assert.equal(days['2024-01-01'].base,null);
  assert.equal(days['2024-01-01'].change,null);
  assert.equal(days['2024-01-02'].base,9980);
  assert.equal(days['2024-01-02'].change,5);
 }
});

test('activation uses the recorded balance even when it differs from the nominal size',()=>{
 const created=start+13*hour+125;
 const {a,balanceDays,recordBalance}=setup(created);
 a.bal=a.balanceLog[0][1]=9800;
 const today=t=>balanceDays(a,'2024-01',t)['2024-01-01'];
 const first=today(created);
 assert.equal(first.opened,true);
 assert.equal(first.base,9800);
 assert.equal(first.points.length,1);
 assert.equal(first.points[0][0],created);
 assert.equal(first.change,0);
 a.bal+=205.83;recordBalance(a,created+1000);
 assert.equal(today(created+999).change,0);
 assert.equal(today(created+1000).change,205.83);
});

test('an intraday activation and first real close update the calendar without a prior day',()=>{
 const created=start+14*hour;
 const {a,open,close,at,tick,stats,balanceDays}=setup(created);
 at(created+1000);assert.equal(open(),null);
 at(created+2000);tick(110);close();
 const d=balanceDays(a,'2024-01',created+2000)['2024-01-01'];
 assert.equal(d.points[0][0],created);
 assert.equal(d.points.length,3);
 assert.equal(d.change,+stats().history[0].net.toFixed(8));
 assert.equal(d.change,19.9664);
});

test('the first reliable point anchors only the fragment, never a full-day total',()=>{
 const {a,balanceDays,balanceSpark}=setup(start-day);
 a.balanceLog=[[start+6*hour,10205.83],[start+9*hour,10195.83],[start+13*hour,10400]];
 const d=balanceDays(a,'2024-01',start+12*hour)['2024-01-01'];
 assert.equal(d.opened,false);
 assert.equal(d.base,null);assert.equal(d.change,null);
 assert.equal(d.plotChange,-10);
 const spark=balanceSpark(d,d.base);
 assert.equal(spark.zero,3);
 assert.equal(spark.path,'M40 3H60V28H80');
 assert.match(spark.fill,/scale\(1 -1\)/);
});

test('the final millisecond and exact midnight are assigned once across a month boundary',()=>{
 const {a,balanceDays,recordBalance}=setup(start-day);
 for(const [offset,v] of [[-1,10205.83],[0,10200],[1,10300]]){
  a.bal=v;recordBalance(a,start+offset);
 }
 const dec=balanceDays(a,'2023-12',start+day)['2023-12-31'];
 assert.equal(dec.change,205.83);
 assert.deepEqual(Array.from(dec.points,p=>p[1]),[10000,10205.83,10205.83]);
 const jan=balanceDays(a,'2024-01',start)['2024-01-01'];
 assert.equal(jan.base,10205.83);assert.equal(jan.change,-5.83);
 assert.deepEqual(Array.from(jan.points,p=>p[1]),[10205.83,10200]);
 assert.equal(balanceDays(a,'2024-01',start+1)['2024-01-01'].change,94.17);
});

test('legacy closed accounts expose just the closing point when no journal survives',()=>{
 const {a,balanceDays}=setup(start-day);
 delete a.balanceLog;a.closed=start+15*hour;a.bal=10205.83;
 assert.deepEqual(Object.keys(balanceDays(a,'2024-01',a.closed-1)),[]);
 const days=balanceDays(a,'2024-01',start+2*day);
 assert.deepEqual(Object.keys(days),['2024-01-01']);
 const d=days['2024-01-01'];
 assert.equal(d.points.length,1);assert.deepEqual([...d.points[0]],[a.closed,a.bal]);
 assert.equal(d.change,null);assert.equal(a.balanceLog,undefined);
});

test('a sync gap leaves past complete days intact and stops at the last observation',()=>{
 const {a,balanceDays,recordBalance}=setup(start-day);
 a.bal=10100;recordBalance(a,start+hour);
 a.bal=10200;recordBalance(a,start+day+hour);
 const days=balanceDays(a,'2024-01',start+2*day,start+day+6*hour);
 assert.deepEqual(Object.keys(days),['2024-01-01','2024-01-02']);
 assert.equal(days['2024-01-01'].change,100);
 const partial=days['2024-01-02'];
 assert.equal(partial.points.at(-1)[0],start+day+6*hour);
 assert.equal(partial.pending,true);
 assert.equal(partial.base,10100);assert.equal(partial.plotChange,100);
 assert.equal(partial.change,null);
 assert.equal(balanceDays(a,'2024-01',start+2*day)['2024-01-02'].change,100);
});

test('small commissions determine the calendar result independently of floating gains',()=>{
 const {a,at,open,tick,stats,balanceDays,balanceSpark}=setup();
 at(start+hour);assert.equal(open(),null);tick(110);
 at(start+12*hour);
 const d=balanceDays(a,'2024-01',start+12*hour)['2024-01-01'];
 assert.equal(stats().daily['2024-01-01'],19.98);
 assert.equal(d.change,-.016);
 const chart=balanceSpark(d,d.base);
 assert.equal(chart.zero,3);assert.match(chart.path,/V28H80$/);
});

test('sub-cent moves and a return to the opening balance remain visible',()=>{
 const {a,recordBalance,balanceDays,balanceSpark}=setup(start-day);
 a.bal-=.001;recordBalance(a,start+6*hour);
 a.bal+=.001;recordBalance(a,start+12*hour);
 const d=balanceDays(a,'2024-01',start+day)['2024-01-01'];
 assert.equal(d.change,0);assert.equal(balanceSpark(d,d.base).path,'M0 3H40V28H80V3H160');
});

test('calendar cell and total use equity instead of the balance ledger',()=>{
 const ui=fs.readFileSync('src/ui.js','utf8');
 const h=(tag,props,...kids)=>({tag,...props,kids,setAttribute(k,v){this[k]=v}});
 const ctx={pair:{options:[]},addEventListener(){},setInterval(){},localStorage:{getItem:()=>null},
  h,card:(title,...kids)=>kids,svg:(w,height,body)=>({...h('div'),firstChild:h('svg'),body}),month:null,now:()=>start+day};
 const calendar=vm.runInNewContext(source+ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf('function daySpark('),ui.indexOf('const histTable='))+'\ncalendar',ctx);
 const a={size:10000,banked:0,bal:10135,created:start-day,positions:[],orders:[],curve:[[start-1,0],[start+hour,135]],balanceLog:[[start-1,10000],[start+hour,9960]]};
 const render=()=>calendar(a,{'2024-01-01':135},start+12*hour);
 const [head,grid]=render(),cell=grid.kids.find(e=>e.tag==='button');
 assert.equal(head.kids[0].kids[1].kids[0],'+$135,00');
 assert.equal(cell.class,'day ok');
 assert.equal(cell.kids[1].kids[0].kids[0],'+$135,00');
 assert.match(cell.title,/PnL.*\+\$135,00/);
 const {body}=cell.kids[2];
 assert.match(body,/<line x1="0" x2="160" y1="28" y2="28"/);
 assert.ok(body.indexOf('<line ')>body.indexOf('<path '));
 assert.match(body,/stop-opacity="0"/);
 a.curve.shift();
 const [incomplete,partial]=render();
 assert.equal(incomplete.kids[0].kids[1].kids[0],'—');
 assert.equal(partial.kids.find(e=>e.tag==='button').kids[2].class,'noBalance');
});

test('calendar separates a known trade from an incomplete balance and labels all three bases',()=>{
 const ui=fs.readFileSync('src/ui.js','utf8');
 const h=(tag,props,...kids)=>({tag,...props,kids,setAttribute(k,v){this[k]=v}});
 const ctx={pair:{options:[]},addEventListener(){},setInterval(){},localStorage:{getItem:()=>null},
  h,card:(title,...kids)=>kids,svg:(w,height,body)=>({...h('div'),firstChild:h('svg'),body}),month:null,now:()=>start+day};
 const calendar=vm.runInNewContext(source+ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf('function daySpark('),ui.indexOf('const histTable='))+'\ncalendar',ctx);
 const a={size:10000,banked:0,bal:10205.83,positions:[],orders:[],created:start+6*hour,curve:[]};
 const trade={sym:'ZECUSDT',closed:start+7*hour,net:205.83};
 const render=until=>{
  const [head,grid,detail]=calendar(a,{'2024-01-01':null},until,[trade]);
  const cell=grid.kids.find(e=>e.tag==='button');
  cell.on();
  assert.equal(detail.textContent,cell.title);
  cell.on();
  assert.equal(detail.textContent,'');
  return {cell,total:head.kids[0].kids[1].kids[0],title:cell.title};
 };
 assert.match(render(trade.closed).title,/итог сделок \+\$205,83/);
 a.curve.push([start+9*hour,205.83]);
 const first=render(start+9*hour);
 assert.match(first.cell.kids[2].kids[0].body,/<circle cx="60" cy="18"/);
 a.curve.push([start+12*hour,195.83]);
 const part=render(start+15*hour);
 assert.equal(part.total,'—');
 assert.match(part.title,/первая доступная точка в 09:00:00 МСК/);
 assert.match(part.title,/фрагмент.*−\$10,00.*итог сделок \+\$205,83/);
 assert.equal(part.cell.kids[1].kids[0],'с 09:00');
 assert.equal(part.cell.class,'day bad');
 assert.match(part.cell.kids[2].kids[0].body,/M60 3L80 28L100 28/);
 a.curve.unshift([a.created,0]);
 assert.match(render(start+15*hour).title,/при активации счёта в 06:00:00/);
 a.created=start-day;a.curve[0][0]=a.created;
 assert.match(render(start+15*hour).title,/База на 00:00 МСК/);
});
