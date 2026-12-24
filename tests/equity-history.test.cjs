const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['core','stats'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n');
const start=Date.parse('2024-01-01T10:00:00Z');
function setup(){
 let saved;const timers=[];
 const ctx={t:start,online:true,now:()=>ctx.t,fresh:()=>ctx.online,performance:{now:()=>ctx.t},
  pair:{options:[],value:'BTCUSDT'},setInterval:f=>timers.push(f),addEventListener(){},toast(){},
  localStorage:{getItem:()=>saved,setItem:(k,v)=>saved=v},decimals:()=>2};
 vm.createContext(ctx);
 vm.runInContext(source+`
 const a=createAccount('base',10000);
 const tick=(sym,price)=>{META[sym]={dec:2,tick:.01,step:.01,min:.01};readTicker(sym,{lastPrice:price,bid1Price:price,ask1Price:price},now())};
 tick('BTCUSDT',100);tick('ETHUSDT',100);
 globalThis.api={a,curve,equity,equitySeries,equityDays,balanceSpark,balanceWindow,chartSamples,accountStats,save,loadState,createAccount,
 tick,open:(account=a,sym='BTCUSDT',side=1)=>submitOrder(account,{sym,side,type:'market',lev:2,margin:100}),
 close:(account=a,part=1)=>{const p=account.positions[0];closePos(account,p,exitPx(p.sym,p.side),'Вручную',p.qty*part)},
 replay:()=>{replayT=now();curve(a);replayT=0},
 setCatching:v=>catching=v};`,ctx);
 return {...ctx.api,ctx,timers,at:t=>ctx.t=t};
}

test('every changing ticker records intratrade equity, including subsecond reversals, independently of balance',()=>{
 const s=setup();s.at(start+100);assert.equal(s.open(),null);
 const log=JSON.stringify(s.a.balanceLog),fee=s.a.bal-10000;
 for(const [dt,p] of [[200,101],[300,99],[400,103]]){s.at(start+dt);s.tick('BTCUSDT',p)}
 const values=s.a.curve.map(p=>p[1]);
 for(const expected of [fee,fee+2,fee-2,fee+6])assert.ok(values.some(v=>Math.abs(v-expected)<1e-8));
 assert.equal(JSON.stringify(s.a.balanceLog),log);
 assert.equal(s.a.curve.at(-1)[0],start+400);
 const stats=s.accountStats(s.a,'all',s.ctx.t),days=s.equityDays(s.a,'2024-01',s.ctx.t),d=days['2024-01-01'];
 assert.ok(d.linear);assert.equal(d.points.at(-1)[1],stats.capital);assert.ok(Math.abs(d.change-stats.change)<.005);
 const chart=s.balanceSpark(d,d.base);assert.match(chart.path,/L/);assert.doesNotMatch(chart.path,/[HV]/);
 assert.ok(chart.fill.includes('<path'));
});

test('closing records commissions then stays horizontal while the price moves',()=>{
 const s=setup();s.open();s.at(start+100);s.tick('BTCUSDT',103);
 const before=s.equity(s.a);s.at(start+200);s.close();
 const after=s.equity(s.a);assert.ok(after<before);assert.equal(s.a.positions.length,0);
 s.at(start+300);s.tick('BTCUSDT',150);s.timers[0]();
 const d=s.equityDays(s.a,'2024-01',s.ctx.t)['2024-01-01'];
 assert.equal(d.points.at(-1)[1],after);assert.equal(d.points.at(-2)[1],after);
 const stats=s.accountStats(s.a,'all',s.ctx.t);assert.equal(stats.capital,after);
 assert.ok(Math.abs(stats.change-s.a.hist[0].net)<.005);
});

test('all instruments and both directions affect the account and remain isolated by account',()=>{
 const s=setup(),b=s.createAccount('base',10000);s.open(s.a,'BTCUSDT',1);s.open(s.a,'ETHUSDT',-1);s.open(b,'BTCUSDT',-1);
 s.at(start+100);s.tick('ETHUSDT',98);assert.equal(s.a.curve.at(-1)[0],start+100);
 const bBefore=b.curve.at(-1)[1];s.at(start+200);s.tick('BTCUSDT',101);
 assert.equal(b.curve.at(-1)[1],bBefore-2);
 assert.ok(Math.abs(s.a.curve.at(-1)[1]-(s.equity(s.a)-10000))<1e-8);
 assert.equal(s.equityDays(s.a,'2024-01',s.ctx.t)['2024-01-01'].points.at(-1)[1],s.equity(s.a));
});

test('stale prices and replay do not create an observed intratrade path; reconnect leaves a gap',()=>{
 const s=setup();s.open();s.at(start+100);s.tick('BTCUSDT',101);
 const length=s.a.curve.length;s.ctx.online=false;s.at(start+10000);s.curve(s.a);assert.equal(s.a.curve.length,length);
 s.replay();assert.equal(s.a.curve.at(-1)[2],'replay');
 s.ctx.online=true;s.at(start+11000);s.tick('BTCUSDT',102);assert.equal(s.a.curve.at(-1)[2],'gap');
 const d=s.equityDays(s.a,'2024-01',s.ctx.t)['2024-01-01'];assert.ok(d.gaps);
 const path=s.balanceSpark(d,d.base).path;assert.ok((path.match(/M/g)||[]).length>=2);
 s.setCatching(true);const series=s.equitySeries(s.a,s.ctx.t);assert.ok(series.every(p=>p[2]!=='replay'));
});

test('detailed history survives reload, remains bounded and preserves extrema when old samples compact',()=>{
 const s=setup();s.open();
 // Keep the position away from risk limits while exercising >16,000 samples.
 for(let i=1;i<=17000;i++){s.at(start+i);s.tick('BTCUSDT',100+(i%7===0?2:i%7===1?-2:i%100/100))}
 assert.ok(s.a.curve.length<=16000);
 assert.ok(s.a.curve.some(p=>p[1]>3));assert.ok(s.a.curve.some(p=>p[1]<-3));
 s.save();assert.equal(JSON.stringify(s.loadState().accounts[0].curve),JSON.stringify(s.a.curve));
});

test('flat compression preserves the first point and does not invent a pre-activation curve',()=>{
 const s=setup();for(let i=1;i<=50;i++){s.at(start+i*1000);s.curve(s.a)}
 assert.equal(s.a.curve.length,2);assert.equal(s.a.curve[0][0],start);
 const d=s.equityDays(s.a,'2024-01',s.ctx.t)['2024-01-01'];assert.equal(d.opened,true);assert.equal(d.points[0][0],start);
 const clipped=s.balanceWindow(d,15,s.ctx.t);assert.equal(clipped.points[0][0],start);
});

test('a carried position uses the measured Moscow opening instead of the previous sampled value',()=>{
 const s=setup();s.open();const midnight=Date.parse('2024-01-01T21:00:00Z');
 s.a.mskOpen={[midnight]:10004};s.at(midnight+100);s.tick('BTCUSDT',103);
 const d=s.equityDays(s.a,'2024-01',s.ctx.t)['2024-01-02'];
 assert.equal(d.base,10004);assert.equal(d.points[0][1],10004);
 assert.ok(Math.abs(d.change-(s.equity(s.a)-10004))<1e-8);
});

test('drawing reduces points by pixel width without losing extrema or joining a data gap',()=>{
 const s=setup(),points=Array.from({length:10000},(_,i)=>[i,i===3?-999:i===7?999:Math.sin(i)]);
 points[5][2]='gap';const before=JSON.stringify(points),shown=s.chartSamples(points,160,0,10000);
 assert.ok(shown.length<700);assert.ok(shown.some(p=>p[1]===-999));assert.ok(shown.some(p=>p[1]===999));
 assert.ok(shown.includes(points[4]));assert.ok(shown.includes(points[5]));
 assert.equal(shown[0],points[0]);assert.equal(shown.at(-1),points.at(-1));assert.equal(JSON.stringify(points),before);
});
