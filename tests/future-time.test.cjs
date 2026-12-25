const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const read=name=>fs.readFileSync('src/'+name+'.js','utf8');
const chart=read('chart'),feed=read('feed'),draw=read('draw');
const part=(source,start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

// Use the chart's actual feed, legend and drawing conversions with a recording chart adapter.
function setup(frame='1',end=Date.parse('2026-12-31T23:59:00Z')){
 const pending=new Map(),values=[],series=[],nodes={};let id=0,range={from:0,to:10},options;
 const ts={getVisibleLogicalRange:()=>range,subscribeVisibleLogicalRangeChange:f=>ts.change=f,
  coordinateToLogical:x=>Math.ceil(x/6)-1};
 const chartApi={timeScale:()=>ts,panes:()=>[],subscribeCrosshairMove:f=>chartApi.hover=f,
  addSeries(type){
   const s={type,sets:0,data:[],setData(rows){this.data=rows;this.sets++},
    update(row){const i=this.data.findIndex(x=>x.time===row.time);this.data[i<0?this.data.length:i]=row},
    createPriceLine:o=>({options:()=>o,applyOptions(){}}),removePriceLine(){},coordinateToPrice:y=>y};
   series.push(s);return s;
  }};
 const node=id=>nodes[id]??={classList:{remove(){}},dataset:{},replaceChildren(...args){this.text=args.join(' ')}};
 const ctx={LC:{CandlestickSeries:'ohlc',LineSeries:'line',createChart:(_,o)=>{options=o;return chartApi}},
  frame,bars:[],ready:true,full:true,older:{busy:true},box:node('chart'),S:{view:'trade'},document:{hidden:false},
  matchMedia:()=>({matches:true}),requestAnimationFrame:f=>{pending.set(++id,f);return id},cancelAnimationFrame:i=>pending.delete(i),
  setInterval(){},buttons(){},redraw(){},cancelTradeDrag(){},dropDraft(){},objBar(){},sel:null,loadOlder(){},performance,
  last:a=>a.at(-1),green:'green',red:'red',pair:{value:'ZECUSDT'},coinOf:s=>s.slice(0,-4),$:node,
  fmt:String,pct:String,tone:()=>'',qtyStep:1,decimals:()=>0,h:(_,props,t)=>t,setText:(e,t)=>e.textContent=t,
  levelPrice:x=>x,indicator:chartApi.addSeries('indicator'),label:{},values};
 vm.createContext(ctx);
 vm.runInContext(part(feed,'const FRAMES=','let frame=')+part(feed,'const span=','const candleStart=')+
  part(feed,'function indexAt(','function place(')+part(chart,'const MONTHS=','// ───────── индикаторы на графике')+
  part(draw,'function toLogical(','const near=')+part(chart,'function legendValues(','function indMenu(')+`
  const legends=[{r:{def:{}},vals:[label]}];
  const r={cfg:{},def:{plots:[{}],make:()=>({v:[values],at(i){values[i]=bars[i].c}})},series:[indicator]};
  runs=[r];legends[0].r=r;fitted=settled=true;
  globalThis.api={span,sync,reset,toLogical,toTime,pointAt,stampOf};`,ctx);
 function append(t){ctx.bars.push({t,o:10,h:12,l:9,c:11,v:4})}
 append(end-ctx.api.span());append(end);ctx.api.sync();
 return {...ctx.api,ctx,end,append,options,series,head:node('bars'),hover:t=>chartApi.hover({time:t/1000}),
  pan(to){range={from:0,to};ts.change(range)},pending,flush(){for(const f of [...pending.values()])f()}};
}

test('touch dragging accepts diagonal movement and releases crosshair tracking on finger lift',()=>{
 const {options}=setup();
 assert.equal(options.handleScroll.horzTouchDrag,true);
 assert.equal(options.handleScroll.vertTouchDrag,true);
 assert.equal(options.trackingMode.exitMode,0);
});

for(const [frame,minutes] of [['1',1],['3',3],['5',5],['15',15],['30',30],['60',60],['120',120],['240',240],['D',1440],['W',10080]]){
 test(frame+': future points follow UTC exchange intervals across a year boundary',()=>{
  const next=Date.parse(frame==='W'?'2027-01-04T00:00:00Z':'2027-01-01T00:00:00Z');
  const s=setup(frame,next-minutes*60000),[indicator,candles,future]=s.series;
  assert.equal(future.type,'line');assert.ok(future.data.length>=10);
  future.data.forEach((point,i)=>{
   assert.deepEqual(Object.keys(point),['time']);
   assert.equal(point.time*1000,next+i*minutes*60000);
   assert.equal(s.toLogical(point.time*1000),i+2);
  });
  assert.equal(candles.data.length,2);assert.equal(indicator.data.length,2);
  assert.equal(s.ctx.bars.length,2);assert.equal(s.ctx.values.length,2);
  assert.equal(s.options.localization.timeFormatter(next/1000),frame==='W'?'04.01.27 00:00':'01.01.27 00:00');
  assert.equal(s.options.timeScale.tickMarkFormatter(next/1000,0),'2027');
 });
}

test('panning and zooming coalesce extensions and cover the right edge without rebuilding on ticks',()=>{
 const s=setup(),future=s.series[2],sets=future.sets;
 s.ctx.bars[1].c=12;s.sync();s.pan(50);assert.equal(future.sets,sets);
 s.pan(300);s.pan(1600);assert.equal(s.pending.size,1);s.flush();
 assert.equal(future.sets,sets+1);assert.equal(future.data[1598].time*1000,s.toTime(1600));
 s.pan(2000);s.ctx.bars=[];s.reset();s.flush();assert.equal(future.data.length,0);
});

test('crosshair and drawing use the same future slot, then the real candle takes its place',()=>{
 const s=setup(),point=s.pointAt({x:18,y:100});
 assert.equal(point.t,s.end+60000);assert.equal(point.t,s.series[2].data[0].time*1000);
 s.hover(point.t);assert.equal(s.head.text,'ZEC · 1м 01.01.27 00:00 UTC');
 assert.equal(s.ctx.label.textContent,'—');
 s.append(point.t);s.sync();assert.equal(s.toLogical(point.t),2);
 assert.equal(s.toTime(2),point.t);assert.match(s.head.text,/00:00 UTC O 10.*V 4/);
 assert.equal(s.ctx.label.textContent,'11.00');assert.equal(s.series[2].data[0].time*1000,point.t+60000);
 assert.equal(s.options.timeScale.allowShiftVisibleRangeOnWhitespaceReplacement,true);
});

test('after a gap no old projections remain between candles and future drawings keep their timestamps',()=>{
 const s=setup(),t=s.toTime(10);s.append(s.end+3*60000);s.sync();
 assert.equal(s.series[2].data[0].time*1000,s.end+4*60000);
 assert.equal(s.toTime(s.toLogical(t)),t);assert.equal(s.series[0].data.length,3);
 assert.equal(s.series[1].data.length,3);
});
