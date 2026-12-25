const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const day=86400000,created=Date.parse('2026-12-23T12:21Z'),midnight=Date.parse('2026-12-24T00:00Z');
function setup(samples){
 const ctx={DAY:day,equitySeries:()=>samples};vm.createContext(ctx);
 vm.runInContext(fs.readFileSync('src/stats.js','utf8').replace('function equitySeries(a,until){','function unusedEquitySeries(a,until){')+';globalThis.api={dailyCapital,utcWhen};',ctx);
 return ctx.api;
}
test('all-time curve contains purchase, UTC daily closes and now, excluding intraday swings',()=>{
 const end=midnight+day+10*3600000,samples=[[created,10000],[created+60000,9000],[midnight-1,10006.42],[midnight,10100],[midnight+day-1,10142.78],[end,10150]];
 const {dailyCapital,utcWhen}=setup(samples),a={created,size:10000},before=JSON.stringify(samples);
 assert.equal(JSON.stringify(dailyCapital(a,end)),JSON.stringify([[created,10000],[midnight-1,10006.42],[midnight+day-1,10142.78],[end,10150]]));
 assert.equal(utcWhen(midnight-1),'23.12.2026 23:59 UTC');
 assert.equal(JSON.stringify(samples),before);
});
test('purchase today has only opening and current point, closed accounts stop at closure',()=>{
 const end=created+3600000,{dailyCapital}=setup([[created,10000],[end,10020]]);
 assert.equal(JSON.stringify(dailyCapital({created,size:10000,closed:end},end+day)),JSON.stringify([[created,10000],[end,10020]]));
});
test('missing overnight observations do not invent a daily closing value or bridge a gap',()=>{
 const end=midnight+3600000,{dailyCapital}=setup([[created,10000],[end,10030,'gap']]);
 assert.equal(JSON.stringify(dailyCapital({created,size:10000},end)),JSON.stringify([[created,10000],[end,10030,'gap']]));
});
