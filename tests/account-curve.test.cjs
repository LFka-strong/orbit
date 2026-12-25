const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const accounts=fs.readFileSync('src/accounts.js','utf8'),stats=fs.readFileSync('src/stats.js','utf8');
const hour=3600000,DAY=24*hour,now=Date.parse('2026-12-25T13:40:00Z');
const {ranges,accountPeriod,equityWindow,equityAt,equityScale,chartSamples}=vm.runInNewContext(
 stats.slice(stats.indexOf('function chartSamples('),stats.indexOf('function balanceDays('))+
 accounts.slice(accounts.indexOf('const ACCOUNT_RANGES='),accounts.indexOf('const Equity='))+
 '({ranges:ACCOUNT_RANGES,accountPeriod,equityWindow,equityAt,equityScale,chartSamples})',{DAY});
const account=curve=>({size:200000,banked:0,created:curve[0][0],positions:[],curve});

test('eleven days of history give distinct account windows, each ending at live equity',()=>{
 const a=account([[now-11*DAY,0],[now-7*DAY,60],[now-DAY,12],[now-hour,19],[now-30000,17]]);
 const before=JSON.stringify(a);
 assert.deepEqual(Array.from(ranges,r=>r.label),['1Ч','1Д','1Н','Всё']);
 const windows=Array.from(ranges,r=>accountPeriod(a,200020,now,r.duration));
 assert.deepEqual(windows.map(w=>w.from),[now-hour,now-DAY,now-7*DAY,a.created]);
 assert.deepEqual(windows.map(w=>w.points[0][1]),[19,12,60,0]);
 for(const w of windows){
  assert.equal(w.end,now);
  assert.deepEqual([...w.points.at(-1)],[now,20]);
  assert.ok(w.points.every(p=>p[0]>=w.from&&p[0]<=w.end));
 }
 assert.equal(JSON.stringify(a),before);
});

test('short drawdowns and recoveries within one minute survive sampling and zoom',()=>{
 const a=account([[now-11*DAY,0],[now-hour,50],[now-30000,50],[now-29900,49.5],
  [now-29800,50.4],[now-29700,50],[now-12000,49.7],[now-11000,50.2],[now-10000,50]]);
 const {points,from,end}=accountPeriod(a,200050,now,hour);
 const samples=chartSamples(points,1000,from,end);
 for(const point of a.curve.slice(2))assert.ok(samples.includes(point));
 const {lo,hi}=equityScale(points);
 assert.ok(lo<49.5&&hi>50.4&&hi-lo<3);
 const zoom=equityWindow(points,now-72000,now);
 assert.equal(zoom[0][1],50);
 assert.deepEqual(Array.from(zoom,p=>p[1]),[50,50,49.5,50.4,50,49.7,50.2,50,50]);
});

test('short accounts keep rolling axes without inventing equity before activation',()=>{
 const a=account([[now-60000,0]]);
 for(const r of ranges){
  const {points,from}=accountPeriod(a,a.size,now,r.duration);
  assert.equal(from,r.duration===Infinity?a.created:now-r.duration);
  assert.equal(points[0][0],a.created);
  assert.equal(equityAt(points,a.created-1),null);
  assert.equal(equityWindow(points,now-hour,a.created-1).length,0);
  const {lo,hi}=equityScale(points);assert.ok(lo<0&&hi>0);
 }
});

test('replay and missing quotes never fabricate a path or a hover value across a gap',()=>{
 const a=account([[now-2*hour,0],[now-hour,10],[now-30000,999,'replay'],[now-20000,20,'gap'],[now-10000,25]]);
 a.positions.push({sym:'BTCUSDT'});
 const {points}=accountPeriod(a,200021,now,hour);
 assert.ok(points.every(p=>p[1]!==999));
 assert.equal(equityAt(points,now-30000),null);
 assert.equal(equityAt(points,now-15000),22.5);
 assert.equal(equityAt(points,now-5000),null);
 assert.equal(equityWindow(points,now-45000,now-30000).length,0);
 assert.equal(accountPeriod(a,null,now,hour).points.at(-1)[0],now-10000);
});

test('a trade at the current millisecond keeps both its peak and the latest value',()=>{
 const a=account([[now-hour,0],[now,8],[now,6]]);a.banked=4;
 const {points}=accountPeriod(a,200001,now,hour);
 assert.deepEqual(Array.from(points,p=>p[1]),[0,8,6,5]);
 assert.equal(equityAt(points,now),5);
});
