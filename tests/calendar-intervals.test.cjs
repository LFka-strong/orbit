const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const start=Date.parse('2023-12-31T21:00Z'),hour=3600000,day=24*hour;
const source=['core','stats'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n');
const ui=fs.readFileSync('src/ui.js','utf8');
function setup(){
 const h=(tag,props,...kids)=>({tag,...props,kids,setAttribute(k,v){this[k]=v}});
 const ctx={pair:{options:[]},addEventListener(){},setInterval(){},localStorage:{getItem:()=>null},
  h,card:(title,...kids)=>kids,svg:(w,height,body)=>({...h('div'),firstChild:h('svg'),body}),
  month:null,t:start+12*hour,now:()=>ctx.t,render:()=>ctx.renders++,renders:0};
 vm.createContext(ctx);
 vm.runInContext(source+ui.slice(ui.indexOf('const usd='),ui.indexOf('function h('))+
  ui.slice(ui.indexOf('function daySpark('),ui.indexOf('const histTable='))+
  '\nglobalThis.api={calendar,balanceWindow,balanceDays};',ctx);
 return ctx;
}
const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree&&typeof tree==='object'?[tree,...nodes(tree.kids||[])]:[];

test('calendar arrows navigate empty months and across years with a single selected day',()=>{
 const ctx=setup(),a={id:'a',positions:[],orders:[],created:start,size:10000,bal:10000,banked:0,curve:[[start,0]]};
 const daily={'2024-01-01':0},render=()=>ctx.api.calendar(a,daily,ctx.t);
 const click=label=>{const button=nodes(render()).find(n=>n['aria-label']===label);assert.ok(!button.disabled);button.on()};
 click('Прошлый месяц');assert.equal(ctx.month,'2023-12');
 assert.match(render()[0].kids[1].kids[1].kids[0],/^Декабрь 2023/);
 click('Прошлый месяц');assert.equal(ctx.month,'2023-11');
 click('Следующий месяц');click('Следующий месяц');assert.equal(ctx.month,'2024-01');
 click('Следующий месяц');assert.equal(ctx.month,'2024-02');
 assert.match(render()[0].kids[1].kids[1].kids[0],/^Февраль 2024/);
 assert.equal(JSON.stringify(daily),JSON.stringify({'2024-01-01':0}));
});

test('window clips stepwise balance, carries previous value and preserves the daily base',()=>{
 const {api}=setup(),original={start,stop:start+day,base:10000,points:[[start,10000],[start+hour,10050],[start+2*hour,9990],[start+3*hour,10020]]};
 const before=JSON.stringify(original),window=api.balanceWindow(original,60,start+2.5*hour);
 assert.equal(window.start,start+1.5*hour);assert.equal(window.stop,start+2.5*hour);assert.equal(window.base,10000);
 assert.equal(JSON.stringify(window.points),JSON.stringify([[start+1.5*hour,10050],[start+2*hour,9990]]));
 assert.equal(JSON.stringify(original),before);
 const fragment={...original,base:null,points:[[start+hour,10050],[start+2*hour,9990]]};
 assert.equal(api.balanceWindow(fragment,60,start+2.5*hour).base,10050);
});

test('windows respect midnight, activation and the end of observed data',()=>{
 const {api}=setup(),d={start,stop:start+day,base:10000,points:[[start+5*60000,10000],[start+10*60000,10010]]};
 const window=api.balanceWindow(d,240,start+10*60000);
 assert.equal(window.start,start);assert.equal(window.points[0][0],start+5*60000);
 assert.equal(api.balanceWindow(d,15,start+hour),null);
 assert.equal(api.balanceWindow(d,15,start),null);
});

test('today alone has intervals; switching changes only its preview, not totals or other days',()=>{
 const ctx=setup(),a={id:'a',positions:[],orders:[],created:start-day,balanceLog:[[start-day,10000],[start-day+hour,10050],[start+hour,10020],[start+11.5*hour,10100],[start+11.9*hour,10080]]};
 a.size=10000;a.banked=0;a.bal=10080;a.curve=a.balanceLog.map(([t,v])=>[t,v-10000]);
 const daily={'2023-12-31':50,'2024-01-01':30};ctx.month='2024-01';
 const render=()=>ctx.api.calendar(a,daily,ctx.t),before=render(),today=nodes(before).find(n=>n.class==='dayToday');
 assert.ok(today);const controls=nodes(today).filter(n=>n.tag==='button'&&n['aria-label']?.startsWith('Последние'));
 assert.equal(controls.length,3);assert.equal(nodes(today).find(n=>n['aria-label']==='Весь день')['aria-pressed'],'true');
 const oldChart=nodes(today).find(n=>n.body).body,total=before[0].kids[0].kids[1].kids[0];
 controls[0].on();assert.equal(ctx.renders,1);
 const after=render(),newToday=nodes(after).find(n=>n.class==='dayToday');
 assert.equal(after[0].kids[0].kids[1].kids[0],total);
 assert.notEqual(nodes(newToday).find(n=>n.body).body,oldChart);
 assert.equal(nodes(newToday).find(n=>n['aria-label']==='Последние 15 минут')['aria-pressed'],'true');
 nodes(newToday).find(n=>n['aria-label']==='Весь день').on();
 const restored=render();
 assert.equal(nodes(restored).find(n=>n.body).body,oldChart);
 assert.equal(restored[0].kids[0].kids[1].kids[0],total);
 assert.equal(nodes(after).filter(n=>n.class==='dayRanges').length,1);
 assert.match(after[0].kids[1].kids[1].kids[0],/^Январь/);
 assert.doesNotMatch(after.at(-1).kids[0],/\* — база при активации/);
 // The preceding month's chart is unaffected and has no current-day controls.
 ctx.month='2023-12';assert.equal(nodes(render()).filter(n=>n.class==='dayRanges').length,0);
 ctx.month=null;ctx.t=start+day+hour;daily['2024-01-02']=0;
 const next=nodes(render()).find(n=>n.class==='dayToday');
 assert.ok(next);assert.match(next.kids[0].title,/02\.01\.2024/);
 assert.equal(nodes(next).find(n=>n['aria-label']==='Весь день')['aria-pressed'],'true');
});
