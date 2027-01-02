// ═════════ ГРАФИК ═════════
// Только показ: читает bars и счёт, на исполнение сделок не влияет. Свечи рисует TradingView Lightweight Charts.
const LC=LightweightCharts,CHART_KEY='orbit_chart_v1',GLIDE=25,ANIM=120,OSC=112;   // OSC: высота панели осциллятора
const box=$('chart'),stageBox=$('stage'),nav=$('frames');
let CH=loadCH();
function loadCH(source){
 const d={v:1,frame:'1',tools:true,inds:[newInd('vol'),newInd('ema')],draw:{}};
 try{
  const s=source===undefined?JSON.parse(localStorage.getItem(CHART_KEY)):source;if(!s||s.v!==1)return d;
  s.inds=(s.inds||[]).filter(i=>i&&Object.hasOwn(IND,i.type)).map(i=>{const n=newInd(i.type);return {...n,...i,p:{...n.p,...i.p},c:n.c.map((x,k)=>i.c?.[k]||x),w:n.w.map((x,k)=>i.w?.[k]??x)}});
  return {...d,...s,draw:s.draw||{}};
 }catch{return d}
}
function saveCH(){if(S.pending)return;if(S.remote)return ProfileSync.preferences();if(!leader)return;try{localStorage.setItem(CHART_KEY,JSON.stringify(CH))}catch{toast(chartText('Браузер не сохраняет настройки графика и рисунки: место закончилось или хранилище закрыто'),'bad')}}
if(FRAMES.some(f=>f[0]===CH.frame))frame=CH.frame;

const MONTHS=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'].map(month=>globalThis.tr?.(month)??month);
const chartText=globalThis.tr??(key=>key);
const chartDate=(s,yearDigits=0)=>globalThis.I18n?.date(s,yearDigits)??s.slice(8,10)+'.'+s.slice(5,7)+(yearDigits?'.'+s.slice(2,4):'');
const stampOf=t=>{const s=new Date(t).toISOString();return chartDate(s,2)+' '+s.slice(11,16)};
const chart=LC.createChart(box,{
 autoSize:true,
 layout:{background:{type:'solid',color:'transparent'},textColor:'#849ab6',fontSize:11,fontFamily:'ui-monospace,Consolas,monospace',attributionLogo:false,panes:{separatorColor:'#223044',separatorHoverColor:'#3b557366',enableResize:true}},
 grid:{vertLines:{color:'#121c2a'},horzLines:{color:'#182334'}},
 crosshair:{mode:0,vertLine:{color:'#5b7391',style:2,labelBackgroundColor:'#2c405b'},horzLine:{color:'#5b7391',style:2,labelBackgroundColor:'#2c405b'}},
 rightPriceScale:{borderColor:'#1a2331',scaleMargins:{top:.12,bottom:.2}},
 timeScale:{borderColor:'#1a2331',timeVisible:true,secondsVisible:false,minBarSpacing:.4,rightOffset:6,
  allowShiftVisibleRangeOnWhitespaceReplacement:true,tickMarkMaxCharacterLength:5,
  tickMarkFormatter:(t,k)=>{const s=new Date(t*1000).toISOString();return k===0?s.slice(0,4):k===1?MONTHS[+s.slice(5,7)-1]:k===2?chartDate(s):s.slice(11,16)}},
 localization:{locale:globalThis.I18n?.locale??'ru-RU',timeFormatter:t=>stampOf(t*1000)},
 handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:true},
 trackingMode:{exitMode:0}, // OnTouchEnd: после перекрестия следующий жест сразу двигает график
 handleScale:{mouseWheel:true,pinch:true,axisPressedMouseMove:{time:true,price:true},axisDoubleClickReset:{time:true,price:true}}
});
const ts=chart.timeScale(),scale=()=>chart.priceScale('right',0);
const candles=chart.addSeries(LC.CandlestickSeries,{upColor:green,downColor:red,wickUpColor:green,wickDownColor:red,borderVisible:false,lastValueVisible:false,priceLineVisible:false},0);
// Только метки времени (WhitespaceData). В bars и расчёты индикаторов они не попадают.
const future=chart.addSeries(LC.LineSeries,{lineVisible:false,lastValueVisible:false,priceLineVisible:false,crosshairMarkerVisible:false},0);
const FUTURE_PAD=16;
let futureBase=null,futureSize=0,futureFrame=0;
function extendTime(){
 cancelAnimationFrame(futureFrame);
 futureFrame=0;
 if(!bars.length)return;
 const n=bars.length,base=bars[n-1].t,right=ts.getVisibleLogicalRange()?.to??n;
 const need=Math.ceil(right)-(n-1)+FUTURE_PAD;
 if(base===futureBase&&need<=futureSize)return;
 // Запас справа позволяет прокручивать шкалу без перестройки на каждом движении.
 futureSize=Math.max(128,Math.ceil(need/128)*128);
 futureBase=base;
 future.setData(Array.from({length:futureSize},(_,i)=>({time:toTime(n+i)/1000})));
}
let settled=false;                               // первый масштаб уже применён библиотекой
const chartViews=new Map();                       // максимум по одному виду на контракт и интервал
let viewKey='',fedCount=0,fitFrame=0;
function rememberView(){
 const r=ts.getVisibleLogicalRange();
 if(!viewKey||!settled||!fitted||!r||!fedCount)return;
 chartViews.set(viewKey,{width:r.to-r.from,offset:r.to-fedCount,end:fedLast,
  price:scale().options().autoScale?null:scale().getVisibleRange()});
}
let nowLine=null,meta={dec:2,tick:.01},runs=[],fitted=false,fedLast=0,hoverT=null;
let disp=null,goal=null,anim=0,moved=0,glided=0;
const cv=b=>({time:b.t/1000,open:b.o,high:b.h,low:b.l,close:b.c}),sigOf=b=>b.o+'|'+b.h+'|'+b.l+'|'+b.c+'|'+b.v;
const calm=matchMedia('(prefers-reduced-motion: reduce)'),visible=()=>S.view==='trade'&&!document.hidden;

function precisionOf(m){
 meta=m;const f={type:'price',precision:m.dec,minMove:m.tick||10**-m.dec};candles.applyOptions({priceFormat:f});
 for(const r of runs)for(const s of r.series)s.applyOptions({priceFormat:formatFor(r.def)});
}
const formatFor=d=>d.int?{type:'volume'}:d.dec!=null?{type:'price',precision:d.dec,minMove:10**-d.dec}:d.pane?{type:'price',precision:meta.dec+1,minMove:10**-(meta.dec+1)}:{type:'price',precision:meta.dec,minMove:meta.tick||10**-meta.dec};

// ───────── подача данных ─────────
function point(r,k,i){
 const v=r.calc.v[k][i],time=bars[i].t/1000,pl=r.def.plots[k];
 if(v===undefined||!isFinite(v))return {time};
 return pl.hist?{time,value:v,color:r.cfg.c[pl.hist[r.calc.up(i)?0:1]]+(r.cfg.type==='vol'?'59':'99')}:{time,value:v};
}
function feedRun(r){                               // вся история одного индикатора
 if(!ready&&preview)return;                       // 250 баров недостаточно для прогрева
 r.calc=r.def.make(r.cfg.p);for(let i=0;i<bars.length;i++)r.calc.at(i);
 r.series.forEach((s,k)=>s.setData(bars.map((_,i)=>point(r,k,i))));
}
function sync(){
 if(!bars.length||!visible()){if(bars.length)full=true;return}
 const n=bars.length,b=bars[n-1];
 if(full){
  full=false;cancelAnimationFrame(anim);anim=0;disp=goal=null;
  candles.setData(bars.map(cv));for(const x of bars)x.sig=sigOf(x);
  for(const r of runs)feedRun(r);
  fedLast=b.t;viewKey=pair.value+':'+frame;
  if(!fitted||!settled){fitted=true;fit()}
  needMore();
 }else{
  let from=n;for(let i=Math.max(0,n-5);i<n;i++)if(bars[i].sig!==sigOf(bars[i])){from=i;break}
  if(from<n){
   const fresh=b.t>fedLast;if(fresh)from=Math.max(0,Math.min(from,n-2));
   for(let i=from;i<n-1;i++)candles.update(cv(bars[i]),bars[i].t<fedLast);
   for(const r of runs)for(let i=from;i<n;i++){r.calc.at(i);r.series.forEach((s,k)=>s.update(point(r,k,i),bars[i].t<fedLast))}
   for(let i=from;i<n;i++)bars[i].sig=sigOf(bars[i]);
   // новый бар растёт от открытия, дальше свеча догоняет данные. Числа на экране всегда берутся из данных, не отсюда
   if(fresh||!disp)disp=fresh?{t:b.t,o:b.o,h:b.o,l:b.o,c:b.o}:{t:b.t,o:b.o,h:b.h,l:b.l,c:b.c};
   fedLast=b.t;goal={t:b.t,o:b.o,h:b.h,l:b.l,c:b.c};moved=performance.now();
   if(calm.matches){disp=goal;candles.update(cv(disp))}
   else if(!anim){glided=moved;anim=requestAnimationFrame(glide)}
  }
 }
 fedCount=n;
 if(futureBase!==b.t)extendTime();
 const line={price:b.c,color:b.c>=b.o?green:red};
 if(!nowLine)nowLine=candles.createPriceLine({...line,lineWidth:1,lineStyle:1,axisLabelVisible:true,title:'',axisLabelTextColor:'#07111c'});
 else if(nowLine.options().price!==line.price||nowLine.options().color!==line.color)nowLine.applyOptions(line);
 if(ready){box.classList.remove('stale');$('staleNote').hidden=true}else stale();
 legendValues();buttons();redraw();
}
function glide(time){
 const u=1-Math.exp(-Math.min(100,Math.max(1,time-glided))/GLIDE);glided=time;anim=0;
 if(!goal||!disp)return;
 if(time-moved>=ANIM)disp={...goal};
 else{for(const k of ['o','h','l','c'])disp[k]+=(goal[k]-disp[k])*u;anim=requestAnimationFrame(glide)}
 candles.update(cv(disp));
}
function reset(remember=false){                    // другой контракт или интервал: старые свечи с новыми не смешиваем
 if(remember)rememberView();
 cancelAnimationFrame(fitFrame);settled=false;fedCount=0;
 cancelTradeDrag();
 cancelAnimationFrame(futureFrame);futureFrame=futureSize=0;futureBase=null;future.setData([]);
 cancelAnimationFrame(anim);anim=0;disp=goal=null;fitted=false;fedLast=0;hoverT=null;
 if(nowLine){candles.removePriceLine(nowLine);nowLine=null}
 for(const r of runs){for(const s of r.series)s.setData([]);r.calc=null}
 candles.setData([]);dropDraft();sel=null;objBar();legendValues();redraw();
 $('staleNote').textContent=chartText('Загружаем свечи…');$('staleNote').hidden=false;box.classList.remove('stale');
}
function stale(){
 box.classList.toggle('stale',!!bars.length&&!online);
 const action=!online?chartText('Нет связи'):preview?chartText('Загружаем индикаторы…'):chartText('Обновляем свечи…');
 $('staleNote').textContent=bars.length?action+' · '+utc(staleAt||now())+' UTC':chartText('Нет данных биржи');$('staleNote').hidden=false;redraw();
}
function fit(){
 const n=bars.length,k=box.clientWidth<700?60:140,v=chartViews.get(viewKey);
 // У правого края следуем за рынком. При прокрутке в прошлое фиксируем время.
 const to=v?n+v.offset-(v.offset<0?(fedLast-v.end)/span():0):0;
 if(v&&to>0){
  if(v.price)scale().setVisibleRange(v.price);else scale().setAutoScale(true);
  ts.setVisibleLogicalRange({from:to-v.width,to});
 }else{
  if(v&&preview)fitted=false; // нужный участок может появиться с полной историей
  scale().setAutoScale(true);ts.setVisibleLogicalRange({from:n-k,to:n+Math.round(k/6)});
 }
 settled=false;cancelAnimationFrame(fitFrame);
 fitFrame=requestAnimationFrame(()=>fitFrame=requestAnimationFrame(()=>settled=true));
}
function needMore(){                               // подгрузка истории: у левого края или если VWAP не хватает начала периода
 const r=ts.getVisibleLogicalRange(),n=bars.length;if(!n||older.busy)return;
 const vwap=runs.some(x=>x.calc?.anchored&&x.calc.v[0][n-1]===undefined);
 if(r&&r.from<150||vwap)loadOlder();
}
ts.subscribeVisibleLogicalRangeChange(r=>{
 if(!r||!bars.length||!ready)return;
 if(r.from<150)loadOlder();
 if(!futureFrame&&r.to>bars.length-1+futureSize-FUTURE_PAD)futureFrame=requestAnimationFrame(extendTime);
 buttons();
});
setInterval(()=>{if(ready&&visible()&&bars.length)needMore()},1500);   // повтор, если порция не пришла
chart.subscribeCrosshairMove(p=>{hoverT=p.time?p.time*1000:null;legendValues()});

// ───────── индикаторы на графике ─────────
function build(){
 for(const r of runs)for(const s of r.series)chart.removeSeries(s);
 runs=[];let pane=0;
 for(const cfg of CH.inds){
  if(!cfg.on)continue;const def=IND[cfg.type],at=def.pane?++pane:0,r={cfg,def,pane:at,calc:null,series:[]};
  for(const pl of def.plots){
   const o={priceFormat:formatFor(def),lastValueVisible:!!def.pane,priceLineVisible:false,priceScaleId:def.scale||'right'};
   if(def.range)o.autoscaleInfoProvider=()=>({priceRange:{minValue:def.range[0],maxValue:def.range[1]}});
   const s=pl.hist?chart.addSeries(LC.HistogramSeries,{...o,base:0},at):chart.addSeries(LC.LineSeries,{...o,color:cfg.c[pl.line],lineWidth:cfg.w[pl.line]||1,crosshairMarkerRadius:3},at);
   r.series.push(s);
  }
  if(def.scale)chart.priceScale(def.scale,0).applyOptions({scaleMargins:{top:.84,bottom:0}});
  for(const g of def.guides||[])r.series[0].createPriceLine({price:g,color:'#4a5f7c',lineWidth:1,lineStyle:2,axisLabelVisible:false,title:''});
  if(def.pane)chart.priceScale('right',at).applyOptions({scaleMargins:{top:.18,bottom:.08}});
  runs.push(r);if(bars.length)feedRun(r);
 }
 const base=Math.max(200,chartHeight.update(pane)-pane*OSC);
 if(!pane)stageBox.style.removeProperty('--main-height');
 chart.panes().forEach((p,i)=>p.setStretchFactor(i?OSC:base));
 legendBuild();if(bars.length&&ready)needMore();redraw();
}
const icon=(d,s=18)=>{const e=document.createElement('span');e.className='ic';e.innerHTML='<svg width="'+s+'" height="'+s+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+d+'"/></svg>';return e};   // d только из констант
const I={eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',gear:'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',cross:'M6 6l12 12M18 6L6 18',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13'};
const tool2=(title,d,on,cls='')=>h('button',{title,'aria-label':title,on,class:cls},icon(d,15));
const params=c=>Object.entries(IND[c.type].p).map(([k,v])=>typeof v[2]==='object'?v[2][c.p[k]].toLowerCase():c.p[k]).filter(x=>x!==0).join(', ');
let legends=[];
function legendBuild(){
 const L=$('legend');legends=[];L.replaceChildren(h('div',{class:'lg',id:'bars'}));
 for(const cfg of CH.inds){
  const def=IND[cfg.type],r=runs.find(x=>x.cfg===cfg),vals=def.plots.map(p=>h('b',{style:'color:'+cfg.c[p.hist?p.hist[0]:p.line]}));
  const el=h('div',{class:'lg'+(cfg.on?'':' off'),'data-ind':cfg.id},h('span',{},def.name+' '+params(cfg)),...vals,h('i',{},
   tool2(cfg.on?chartText('Скрыть'):chartText('Показать'),I.eye,()=>{cfg.on=!cfg.on;saveCH();build()}),tool2(tr('Настроить {name}',{name:def.name}),I.gear,()=>editInd(cfg)),tool2(tr('Убрать {name}',{name:def.name}),I.cross,()=>{CH.inds=CH.inds.filter(x=>x!==cfg);saveCH();build()})));
  L.append(el);legends.push({r,el,vals});
 }
 legendValues();
}
function legendValues(){
 if(!$('bars'))return;
 const ahead=hoverT!=null&&bars.length&&hoverT>last(bars).t;
 const i=ahead?-1:hoverT!=null?indexAt(hoverT):bars.length-1,b=bars[i],head=$('bars');
 const text=b||ahead?[coinOf(pair.value)+' · '+FRAMES.find(f=>f[0]===frame)[1],stampOf(ahead?hoverT:b.t)+' UTC']:[];
 if(b)text.push('O '+fmt(b.o),'H '+fmt(b.h),'L '+fmt(b.l),'C '+fmt(b.c),pct(b.c/b.o-1,true),'V '+(b.approx?'≈':'')+b.v.toFixed(decimals(qtyStep)));
 const key=text.join('|');if(head.dataset.key!==key){head.dataset.key=key;head.replaceChildren(...text.map((t,k)=>h('span',{class:k===6?tone(b.c-b.o):k>1&&k<6?'num':''},t)))}
 let top=0;const tops=chart.panes().map(p=>{const t=top;top+=p.getHeight()+1;return t});
 // Кнопки остаются у нижнего края свечей, не перекрывая короткие панели индикаторов.
 if(tops.length>1&&stageBox.style.getPropertyValue('--main-height')!==tops[1]+'px'){
  stageBox.style.setProperty('--main-height',tops[1]+'px');
 }
 for(const l of legends){
  if(l.r?.pane){l.el.classList.add('pane');const y=(tops[l.r.pane]??0)+3+'px';if(l.el.style.top!==y)l.el.style.top=y}
  l.vals.forEach((e,k)=>{const v=b&&l.r?.calc?.v[k]?.[i],f=l.r?.def;setText(e,v===undefined||!isFinite(v)?l.r?'—':'':f.int?Number(v).toLocaleString(globalThis.I18n?.locale??'ru-RU',{notation:'compact',maximumFractionDigits:2}):v.toFixed(f.dec??(f.pane?meta.dec+1:meta.dec)))});
 }
}
function indMenu(){
 const d=$('dialog'),many=t=>IND[t].many||!CH.inds.some(i=>i.type===t);
 const draw=()=>d.replaceChildren(h('h3',{},chartText('Индикаторы')),
  h('div',{class:'indlist'},CH.inds.length?CH.inds.map(c=>h('div',{class:'indrow'},h('label',{class:'switch'},h('input',{type:'checkbox',checked:c.on,onchange:e=>{c.on=e.target.checked;saveCH();build()}}),h('i',{class:'dot',style:'background:'+c.c[0]}),IND[c.type].name+' '+params(c)),tool2(chartText('Настроить'),I.gear,()=>editInd(c,true)),tool2(chartText('Убрать'),I.trash,()=>{CH.inds=CH.inds.filter(x=>x!==c);saveCH();build();draw()}))):h('p',{},chartText('Ничего не включено'))),
  h('h3',{},chartText('Добавить')),h('div',{class:'indadd'},Object.entries(IND).map(([t,x])=>h('button',{disabled:!many(t),title:x.full,'data-add':t,on:()=>{if(CH.inds.length>=20)return toast(chartText('Не больше 20 индикаторов'),'bad');CH.inds.push(newInd(t));saveCH();build();draw()}},h('b',{},x.name),h('small',{},x.full)))),
  h('div',{class:'btns'},h('button',{class:'main',on:()=>d.close()},chartText('Готово'))));
 draw();if(!d.open)d.showModal();
}
function widths(v,fn){return h('select',{'aria-label':chartText('Толщина'),onchange:e=>fn(+e.target.value)},[1,2,3,4].map(w=>h('option',{value:w,selected:w===v},w+' px')))}
function editInd(cfg,back=false){
 const def=IND[cfg.type],d=$('dialog'),p={...cfg.p},c=[...cfg.c],w=[...cfg.w];
 d.replaceChildren(h('h3',{},def.name+': '+def.full.toLowerCase()),
  ...Object.entries(def.p).map(([k,v])=>h('label',{},v[0],typeof v[2]==='object'?h('select',{'data-p':k,onchange:e=>p[k]=e.target.value},Object.entries(v[2]).map(([x,t])=>h('option',{value:x,selected:p[k]===x},t))):h('input',{type:'number','data-p':k,inputMode:'decimal',min:v[2],max:v[3],step:Number.isInteger(v[1])&&v[2]>=0&&Number.isInteger(v[2])?1:.1,value:p[k],oninput:e=>p[k]=+e.target.value}))),
  ...def.c.map(([t,,wd],k)=>h('div',{class:'indrow'},h('span',{},t),h('input',{type:'color',value:c[k],'aria-label':tr('Цвет: {name}',{name:t}),oninput:e=>c[k]=e.target.value}),wd?widths(w[k],x=>w[k]=x):null)),
  h('div',{class:'btns'},h('button',{on:()=>back?indMenu():d.close()},chartText('Отмена')),h('button',{on:()=>{const n=newInd(cfg.type);Object.assign(p,n.p);n.c.forEach((x,k)=>c[k]=x);n.w.forEach((x,k)=>w[k]=x);save()}},chartText('По умолчанию')),h('button',{class:'main',on:()=>save()},chartText('Применить'))));
 function save(){
  for(const [k,v] of Object.entries(def.p)){
   if(typeof v[2]==='object')continue;const whole=Number.isInteger(v[2]);
   if(!(p[k]>=v[2]&&p[k]<=v[3])||whole&&!Number.isInteger(p[k]))return toast(tr(whole?'{name}: целое число от {min} до {max}':'{name}: число от {min} до {max}',{name:v[0],min:v[2],max:v[3]}),'bad');
  }
  if(cfg.type==='macd'&&p.f>=p.s)return toast(chartText('Быстрый период должен быть меньше медленного'),'bad');
  Object.assign(cfg,{p,c,w});saveCH();build();if(back)indMenu();else d.close();
 }
 if(!d.open)d.showModal();
}

// ───────── кнопки ─────────
for(const [f,t] of FRAMES)nav.append(h('button',{'data-frame':f,class:f===frame?'on':'',on:()=>{if(frame===f)return;frame=CH.frame=f;saveCH();for(const b of nav.querySelectorAll('[data-frame]'))b.classList.toggle('on',b.dataset.frame===f);openChart(true)}},t));
nav.append(h('i'));
function zoom(k){const r=ts.getVisibleLogicalRange();if(!r)return;const w=(r.to-r.from)*k,edge=ts.scrollPosition()>=-1;if(w<8||w>bars.length+200&&k>1)return;const to=edge?r.to:(r.from+r.to+w)/2;ts.setVisibleLogicalRange({from:to-w,to})}
const shift=n=>ts.scrollToPosition(ts.scrollPosition()+n,false);
function toNow(){scale().setAutoScale(true);ts.scrollToPosition(6,false);redraw()}
const autoBtn=h('button',{title:chartText('Подбирать масштаб цены автоматически'),on:()=>{scale().setAutoScale(!scale().options().autoScale);buttons()}},chartText('Авто')),logBtn=h('button',{title:chartText('Логарифмическая шкала цены'),on:()=>{CH.log=!CH.log;saveCH();applyLog()}},chartText('Лог'));
const applyLog=()=>{scale().applyOptions({mode:CH.log?1:0});scale().setAutoScale(true);buttons();redraw()};
nav.append(h('button',{class:'wideBtn',id:'indBtn',on:indMenu},chartText('Индикаторы')),h('button',{title:chartText('Показать или убрать панель рисования'),id:'toolsBtn',on:()=>{CH.tools=!CH.tools;saveCH();toolsShow()}},chartText('Рисование')),autoBtn,logBtn,
 h('span',{class:'zoom'},
 ...[['−',chartText('Мельче'),()=>zoom(1.25)],['+',chartText('Крупнее'),()=>zoom(.8)],['←',chartText('Назад'),()=>shift(-20)],['→',chartText('Вперёд'),()=>shift(20)],[chartText('Сейчас'),chartText('К текущей цене'),toNow]].map(([t,title,fn])=>h('button',{title,'aria-label':title,on:()=>{if(bars.length)fn()}},t)),
 h('button',{title:chartText('На весь экран'),id:'fullBtn',on:()=>setFull(!isFull())},'⛶')));
$('toNow').onclick=toNow;$('full2').onclick=()=>setFull(!isFull());
// Lightweight Charts сам меняет размер холста. Обновляем подписи после раскладки панелей.
new ResizeObserver(()=>requestAnimationFrame(legendValues)).observe(box);
function buttons(){
 const set=(e,on)=>{if(e.classList.contains('on')!==on)e.classList.toggle('on',on)};
 set(autoBtn,scale().options().autoScale);set(logBtn,!!CH.log);const away=!bars.length||ts.scrollPosition()>-3;if($('toNow').hidden!==away)$('toNow').hidden=away;
}
function toolsShow(){$('tools').hidden=!CH.tools;$('toolsBtn').classList.toggle('on',CH.tools);if(!CH.tools)setTool('cursor')}

// ───────── полный экран ─────────
const isFull=()=>document.body.classList.contains('full');
function setFull(on){
 chartHeight.cancel();
 document.body.classList.toggle('full',on);$('fullBtn').classList.toggle('on',on);
 const tg=window.Telegram?.WebApp,inTg=tg?.platform&&tg.platform!=='unknown';
 try{
  if(inTg){if(tg.isVersionAtLeast?.('8.0'))on?tg.requestFullscreen():tg.isFullscreen&&tg.exitFullscreen()}
  else if(on)document.documentElement.requestFullscreen?.().catch(()=>{});            // iPhone не умеет: остаётся на всё окно
  else if(document.fullscreenElement)document.exitFullscreen();
 }catch{}
}
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&isFull())setFull(false)});

function replaceSettings(data,symbol){
 const prev=frame,old=pair.value;
 chartHeight.cancel();cancelTradeDrag();
 draft=drag=sel=null;held=false;hits=[];
 for(const key of Object.keys(undoOf))delete undoOf[key];
 CH=loadCH(data);
 frame=FRAMES.some(f=>f[0]===CH.frame)?CH.frame:'1';
 pair.value=S.pair=COIN_LIST.includes(symbol)?symbol:COIN_LIST[0];
 pairLabel();
 for(const b of nav.querySelectorAll('[data-frame]'))b.classList.toggle('on',b.dataset.frame===frame);
 toolsShow();applyLog();build();toolState();objBar();redraw();
 if(old!==pair.value){$('ordPrice').value='';orderTP.reset();orderSL.reset();rowsSig=''}
 if(online&&(prev!==frame||old!==pair.value))openChart(true);
}
function start(){                                  // после загрузки всех частей
 toolsShow();applyLog();build();toolState();
 addEventListener('storage',e=>{if(!S.pending&&!S.remote&&e.key===CHART_KEY&&!drag&&!draft){CH=loadCH();build();toolsShow()}});
}
