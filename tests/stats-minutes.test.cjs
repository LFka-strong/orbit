const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
test('minute curve removes intraminute noise while preserving activation, final values and gaps',()=>{
 const ctx={};vm.createContext(ctx);
 vm.runInContext(fs.readFileSync('src/stats.js','utf8')+';globalThis.sample=minuteSamples;',ctx);
 const points=[[1000,10000],[2000,9990],[3000,10020],[60000,10010],[61000,10005],[120000,10030,'gap'],[121000,10040],[122000,10035]];
 const before=JSON.stringify(points),out=ctx.sample(points);
 assert.equal(JSON.stringify(out),JSON.stringify([[1000,10000],[60000,10010],[120000,10030,'gap'],[122000,10035]]));
 assert.equal(JSON.stringify(points),before);
});
test('flat compressed history supplies every minute before a new trade',()=>{
 const ctx={};vm.createContext(ctx);
 vm.runInContext(fs.readFileSync('src/stats.js','utf8')+';globalThis.sample=minuteSamples;',ctx);
 const points=[[0,24904.57],[9*60000+1000,24904.57],[9*60000+2000,24705.64],[10*60000,24788.44]];
 const out=ctx.sample(points);
 assert.equal(out.length,11);
 for(let i=0;i<10;i++)assert.equal(JSON.stringify(out[i]),JSON.stringify([i*60000,24904.57]));
 assert.equal(JSON.stringify(out[10]),JSON.stringify([10*60000,24788.44]));
});
test('curve hover displays Moscow time and capital at the nearest minute',()=>{
 const ctx={chartSamples:p=>p,minuteSamples:p=>p,statsWhen:t=>'MSK '+t,usd:n=>'$'+n,tone:()=>'',
  h:(tag,props)=>({...props,style:{}}),card:(title,...children)=>children,
  svg:()=>({style:{},firstChild:{setAttribute(){}},append(...nodes){this.nodes=nodes},addEventListener(k,f){this[k]=f},getBoundingClientRect:()=>({left:0,width:640})})};
 vm.createContext(ctx);const stats=fs.readFileSync('src/stats.js','utf8');vm.runInContext(stats.slice(stats.indexOf('function curveHover('),stats.indexOf('function curveValue(')),ctx);const ui=fs.readFileSync('src/ui.js','utf8');
 vm.runInContext(ui.slice(ui.indexOf('function curveCard('),ui.indexOf('function daySpark('))+';globalThis.draw=curveCard;',ctx);
 const plot=ctx.draw({start:0,until:120000,points:[[0,10000],[60000,10010],[120000,9990]],capital:9990,change:-10})[1];
 plot.pointermove({clientX:320});assert.equal(plot.nodes[1].textContent,'MSK 60000 · $10010');
 assert.equal(plot.nodes[0].style.left,'50%');assert.equal(plot.nodes[1].hidden,false);
 plot.pointerleave();assert.equal(plot.nodes[1].hidden,true);
 const weekly=ctx.draw({start:0,until:7*86400000,points:[[4*86400000,25000],[7*86400000,24900]],capital:24900,change:-100,activation:[4*86400000,25000],sampled:true,sampleStep:3600000})[1];
 weekly.pointermove({clientX:32});
 assert.equal(weekly.nodes[1].textContent,'MSK 28800000 · $25000');
 assert.equal(weekly.nodes[1].hidden,false);
});
