const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['core','stats'].map(file=>fs.readFileSync('src/'+file+'.js','utf8')).join('\n');
const midnight=Date.parse('2023-12-31T21:00Z'); // Monday, 1 January 2024 in Moscow
const day=86400000;
function setup(created=midnight-day){
 let saved;
 const ctx={pair:{options:[],value:'BTCUSDT'},online:true,now:()=>ctx.t,t:created,
  fresh:()=>ctx.online,performance:{now:()=>ctx.t},toast(){},addEventListener(){},setInterval(){},
  localStorage:{getItem:()=>saved,setItem:(_,s)=>saved=s},decimals:()=>2};
 vm.createContext(ctx);
 vm.runInContext(source+`
  const sym=pair.value,a=createAccount('base',10000),tick=price=>readTicker(sym,{lastPrice:price,bid1Price:price-1,ask1Price:price+1},now());
  globalThis.api={a,tick,clock,statsStart,statsWhen,dayKey,weekStart,save,loadState,
   stats:(range='1d',account=a)=>accountStats(account,range,now()),
   close:()=>closePos(a,a.positions[0],exitPx(sym,a.positions[0].side),'Вручную'),
   replay:t=>{catching=true;replayT=t;clock(t);catching=false;replayT=0},
   carry:side=>{clock(now());a.positions.push({sym,qty:2,side,entry:100,fee:1,fund:2,opened:now(),liq:side>0?10:190});a.bal-=3;tick(105)}
  };`,ctx);
 return Object.assign(ctx.api,{at:t=>ctx.t=t,online:value=>ctx.online=value});
}

test('00:00 Moscow starts a new day, Monday, month and year, without changing UTC rules',()=>{
 const {statsStart,statsWhen,dayKey,weekStart}=setup();
 assert.equal(statsWhen(midnight-1),'31.12.2023 23:59 МСК');
 assert.equal(statsWhen(midnight),'01.01.2024 00:00 МСК');
 for(const range of ['1d','1w','1m']){
  assert.equal(statsStart(range,midnight),midnight);
  assert.equal(statsStart(range,midnight+day-1),midnight);
 }
 assert.equal(statsStart('1d',midnight-1),midnight-day);
 assert.equal(statsStart('1h',midnight+65*60000),midnight+60*60000);
 assert.equal(statsStart('1h',midnight-1),midnight-3600000);
 assert.equal(statsStart('1w',midnight-1),midnight-7*day);
 assert.equal(statsStart('1m',midnight-1),midnight-31*day);
 assert.equal(dayKey(midnight),'2023-12-31');
 assert.equal(weekStart(midnight),Date.parse('2023-12-25T00:00Z'));
});

test('leap day and a week spanning two months',()=>{
 const {statsStart}=setup(),march=Date.parse('2024-02-29T21:00Z');
 assert.equal(statsStart('1m',march-1),march-29*day);
 assert.equal(statsStart('1m',march),march);
 assert.equal(statsStart('1w',march),march-4*day);
 assert.equal(statsStart('1w',march+3*day),march+3*day);
});

test('closed trades, daily PnL, best day and curve share the cutoff, including a fill at midnight',()=>{
 const {a,at,stats}=setup();
 a.hist=[{opened:midnight,closed:midnight,net:-8},{opened:midnight-2,closed:midnight-1,net:20}];
 a.curve.push([midnight-1,20],[midnight,12]);a.bal+=12;
 a.daily['2023-12-31']=12345;
 at(midnight+1000);
 const original=JSON.stringify(a);
 for(const range of ['1d','1w','1m']){
  const r=stats(range);
  assert.equal(r.history.length,1);assert.equal(r.history[0].closed,midnight);
  assert.deepEqual([...r.points[0]],[midnight,10020]);
  assert.equal(r.daily['2024-01-01'],-8);assert.equal(r.best,-8);assert.equal(r.change,-8);
 }
 const all=stats('all');
 assert.equal(all.history.length,2);assert.equal(all.best,20);assert.equal(all.change,12);
 assert.equal(all.daily['2023-12-31'],20);assert.equal(all.daily['2024-01-01'],-8);
 assert.equal(JSON.stringify(a),original);
});

test('switching ranges selects calendar dates, even with no points stored near the boundary',()=>{
 const {a,at,stats}=setup();at(midnight+10*day);
 a.hist=[9,7,5].map(i=>({opened:midnight+i*day,closed:midnight+i*day+100,net:i}));
 a.banked=5;a.bal+=16;
 const d=stats(),w=stats('1w'),m=stats('1m');
 assert.equal(d.history.length,0);assert.equal(d.change,0);
 assert.deepEqual([...d.points[0]],[midnight+10*day,10021]);
 assert.equal(w.history.length,2);assert.equal(w.change,16);
 assert.deepEqual([...w.points[0]],[midnight+7*day,10005]);
 assert.equal(m.history.length,3);assert.equal(m.change,21);
 assert.equal(m.daily['2024-01-06'],5);
});

test('new account starts at creation, while the time axis remains at midnight',()=>{
 const {at,stats}=setup(midnight+120000);at(midnight+300000);
 const r=stats();
 assert.equal(r.start,midnight);assert.equal(r.change,0);
 assert.equal(r.points[0][0],midnight+120000);
 assert.match(r.warnings.join(' '),/01.01.2024 00:02 МСК/);
 assert.equal(stats('all').start,midnight+120000);
});

test('late activation keeps the daily history and PnL limited to actual activity',()=>{
 const created=midnight+23*3600000,{a,at,stats}=setup(created);
 at(created+30*60000);a.curve.push([created+10*60000,12]);a.bal+=12;
 const before=JSON.stringify(a),daily=stats('1d'),hour=stats('1h');
 assert.equal(daily.start,midnight);
 assert.deepEqual([...daily.points[0]],[created,10000]);
 assert.ok(daily.points.some(p=>p[0]===created+10*60000&&p[1]===10012));
 assert.equal(daily.change,12);
 assert.equal(hour.start,created);
 assert.equal(hour.change,12);
 assert.equal(daily.history.length,0);
 assert.equal(JSON.stringify(a),before);
});

for(const side of [1,-1])test('carried '+(side>0?'long at bid':'short at ask')+' uses pre-midnight quotes, survives reload and closure',()=>{
 const {a,at,tick,carry,stats,close,save,loadState}=setup();
 at(midnight-1000);carry(side);
 at(midnight);tick(110);
 const base=9997+side*2*((side>0?104:106)-100);
 assert.equal(a.mskOpen[midnight],base);
 assert.equal(a.dayStart,10000);assert.deepEqual(Object.keys(a.daily),[]);
 at(midnight+500);tick(111);
 const r=stats();
 assert.equal(r.points[0][1],base);assert.equal(r.change,side*12);
 assert.equal(r.daily['2024-01-01'],side*12);assert.equal(r.history.length,0);
 close();save();
 const restored=loadState().accounts[0],closed=stats('1d',restored);
 assert.equal(closed.history.length,1);assert.equal(closed.points[0][1],base);
 assert.equal(closed.change,Math.round((restored.bal-base)*100)/100);
 const all=stats('all',restored);
 assert.equal(all.daily['2023-12-31'],base-10000);
 assert.equal(all.change,Math.round(restored.hist[0].net*100)/100);
});

test('clock captures midnight without trades and no funding or challenge reset at 21:00 UTC',()=>{
 const {a,at,clock,carry,stats}=setup(midnight-2000);
 carry(1);at(midnight);clock(midnight);
 assert.equal(a.mskOpen[midnight],10005);assert.equal(stats().change,0);
 assert.equal(a.positions[0].fund,2);assert.equal(a.dayStart,10000);
});

test('offline replay and sparse legacy history cannot supply a missing valuation',()=>{
 const {a,at,carry,stats,replay,tick}=setup();
 at(midnight-100);carry(1);a.curve.push([midnight-100,5]);
 replay(midnight);at(midnight+5000);tick(112);a.curve.push([midnight+2000,9]);
 const r=stats();
 assert.equal(a.mskOpen,undefined);assert.equal(r.change,null);assert.equal(r.best,null);
 assert.equal(r.daily['2024-01-01'],null);assert.equal(r.points[0][0],midnight+2000);
 assert.match(r.warnings.join(' '),/Нет точного капитала/);
 a.curve.push([midnight,5]);
 assert.equal(stats().change,14);
});

test('truncated trades and stale prices give unknown values instead of invented zeroes',()=>{
 const {a,at,stats,carry,online}=setup();
 at(midnight+2000);
 a.hist=Array.from({length:1000},(_,i)=>({opened:midnight,closed:midnight+1000-i,net:1}));
 a.bal+=1000;
 assert.equal(stats().change,null);assert.match(stats().warnings.join(' '),/1 000/);
 carry(1);online(false);
 assert.equal(stats('all').change,null);assert.match(stats().warnings.join(' '),/котировок/);
});

test('a UTC rollover processed late during replay is not a measured Moscow opening',()=>{
 const {a,at,carry,stats,replay}=setup();
 carry(1);at(midnight+100);replay(midnight);
 assert.equal(a.curve.at(-1)[0],midnight);
 assert.equal(a.curve.at(-1)[2],'replay');
 assert.equal(stats().change,null);
 assert.ok(stats().points.every(([t])=>t>midnight));
});

test('a closed account has no samples after closure',()=>{
 const {a,at,stats}=setup();
 a.closed=midnight-1;a.status='closed';at(midnight+1);
 assert.equal(stats().points.length,0);assert.equal(stats().change,null);
 assert.equal(stats('all').until,a.closed);assert.equal(stats('all').points.at(-1)[0],a.closed);
});

test('a balance inconsistent with the saved trades cannot be projected back to midnight',()=>{
 const {a,at,stats}=setup();
 a.bal+=150;at(midnight+8000);
 const r=stats();
 assert.equal(r.capital,10150);assert.equal(r.change,null);
 assert.equal(r.daily['2024-01-01'],null);assert.equal(r.points[0][0],midnight+8000);
 assert.match(r.warnings.join(' '),/История сделок не совпадает/);
});

test('idle statistics refresh at midnight even without a new quote or trade',()=>{
 const ui=fs.readFileSync('src/ui.js','utf8');
 const timer=ui.slice(ui.indexOf('setInterval(',ui.indexOf('function render()')),ui.indexOf('// ───────── счета'));
 let time=midnight-1,renders=0,refresh;
 const ctx={now:()=>time,S:{view:'stats'},$:()=>({open:false}),uiDirty:false,pressing:false,
  pageSig:Math.floor(time/60000),setInterval:fn=>refresh=fn,render:()=>{renders++;ctx.pageSig=Math.floor(time/60000)}};
 vm.runInNewContext(timer,ctx);
 refresh();assert.equal(renders,0);
 time++;refresh();assert.equal(renders,1);
 refresh();assert.equal(renders,1);
});
