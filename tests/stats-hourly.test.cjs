const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ctx={};vm.createContext(ctx);
vm.runInContext(fs.readFileSync('src/stats.js','utf8')+';globalThis.sample=hourlySamples;',ctx);
const hour=3600000;
test('weekly curve uses opening, completed hourly closes and current capital',()=>{
 const points=[[40*60000,10000],[45*60000,9990],[hour-1,10010],[hour,10020],[hour+20*60000,9950],[2*hour-1,10030],[2*hour+30*60000,10040]];
 const before=JSON.stringify(points);
 assert.equal(JSON.stringify(ctx.sample(points)),JSON.stringify([points[0],points[2],points[5],points[6]]));
 assert.equal(JSON.stringify(points),before);
});
test('activation within the current hour has just two connected endpoints',()=>{
 assert.equal(JSON.stringify(ctx.sample([[60000,10000],[120000,9990],[180000,10010,'gap']])),JSON.stringify([[60000,10000],[180000,10010]]));
 assert.equal(JSON.stringify(ctx.sample([])),'[]');
});
test('missing quotes across an hour do not invent its closing value',()=>{
 assert.equal(JSON.stringify(ctx.sample([[60000,10000],[hour+60000,10020,'gap']])),JSON.stringify([[60000,10000],[hour+60000,10020]]));
});
