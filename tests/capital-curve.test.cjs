const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const created=Date.parse('2026-12-23T09:40Z'),end=created+3*3600000+5*60000;
function setup(){
 const ctx={t:created,now:()=>ctx.t,online:false,pair:{options:[],value:'BTCUSDT'},fresh:()=>true,localStorage:{getItem:()=>null,setItem(){}},addEventListener(){},setInterval(){},toast(){}};
 vm.createContext(ctx);
 vm.runInContext(['core','stats'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n')+`
 const a=createAccount('base',10000);
 globalThis.api={a,capitalCurve,curveHover,curveValue,curveWindow,statsStart};`,ctx);
 return {ctx,...ctx.api};
}
test('shared curve uses calendar periods, minute and hourly samples and a drawing-only pre-purchase guide',()=>{
 const s=setup();s.ctx.t=end;s.a.bal+=50;
 s.a.hist=[{opened:created+1000,closed:created+60000,net:50}];s.a.curve.push([created+60000,50]);
 const original=JSON.stringify(s.a),hour=s.capitalCurve(s.a,'1h',end),day=s.capitalCurve(s.a,'1d',end),week=s.capitalCurve(s.a,'1w',end),all=s.capitalCurve(s.a,'all',end);
 assert.equal(hour.start,s.statsStart('1h',end));assert.equal(hour.sampleStep,60000);
 assert.equal(hour.points[1][0]-hour.points[0][0],60000);
 assert.equal(day.activation[0],created);assert.equal(day.activation[1],10000);
 assert.equal(week.sampleStep,3600000);assert.equal(week.activation[0],created);
 assert.ok(week.points.length<day.points.length);
 assert.equal(week.points[1][0]%3600000,3599999);
 assert.equal(all.utc,true);assert.equal(all.points.length,2);
 assert.equal(all.points[0][0],created);assert.equal(all.points.at(-1)[1],10050);
 assert.equal(all.change,50);assert.equal(day.change,50);
 assert.equal(JSON.stringify(s.a),original);
 const guide=s.curveHover(week,week.start+3600000+1000);assert.equal(guide[0],week.start+3600000);assert.equal(guide[1],10000);
});
test('clipping never bridges missing quotes and hover snaps to observed samples',()=>{
 const {curveWindow,curveValue,curveHover}=setup(),points=[[0,10000],[60000,10010],[180000,10030,'gap'],[240000,10040]];
 assert.equal(curveValue(points,120000),null);
 const clipped=curveWindow(points,120000,210000);
 assert.equal(JSON.stringify(clipped),JSON.stringify([[180000,10030,'gap'],[210000,10035]]));
 assert.equal(curveHover({points},175000)[0],180000);
 assert.equal(JSON.stringify(curveWindow([],0,60000)),'[]');
});
test('overview consumes the shared curve model and refreshes samples once per minute',()=>{
 const s=setup(),nodes=[];
 const h=(tag,props,...kids)=>{const n={tag,...props,kids,style:{},setAttribute(){},replaceChildren(...kids){this.kids=kids},getBoundingClientRect:()=>({left:0,width:1000})};nodes.push(n);return n};
 Object.assign(s.ctx,{h,svg:()=>({firstChild:{setAttribute(){},innerHTML:''}}),usd:String,whole:String,tone:()=>'',setText:(n,t)=>n.textContent=t,goalOf:()=>0,gotOf:()=>0,calls:[]});
 const source=fs.readFileSync('src/accounts.js','utf8');
 vm.runInContext(`const originalCapitalCurve=capitalCurve;capitalCurve=(...args)=>{const result=originalCapitalCurve(...args);calls.push({range:args[1],result});return result};`+
  source.slice(source.indexOf('const Equity='),source.indexOf('function afterAccounts('))+';globalThis.overview=Equity;',s.ctx);
 s.ctx.t=created+5000;s.ctx.overview.update(s.a,10000);
 assert.equal(s.ctx.calls.length,1);assert.equal(s.ctx.calls[0].range,'all');
 s.ctx.t+=1000;s.ctx.overview.update(s.a,10001);assert.equal(s.ctx.calls.length,1);
 s.ctx.t+=60000;s.ctx.overview.update(s.a,10001);assert.equal(s.ctx.calls.length,2);
 nodes.find(n=>n['aria-label']==='За неделю').on();assert.equal(s.ctx.calls.at(-1).range,'1w');
 nodes.find(n=>n['aria-label']==='За час').on();assert.equal(s.ctx.calls.at(-1).range,'1h');
});
