// Календарная арифметика идёт по полям МСК, независимо от зоны устройства.
const statsText=globalThis.tr??(s=>s);
function statsStart(range,t,created){
 if(range==='all')return created;
 const d=new Date(mskWall(t));
 if(range==='1h')d.setUTCMinutes(0,0,0);
 else d.setUTCHours(0,0,0,0);
 if(range==='1w')d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
 if(range==='1m')d.setUTCDate(1);
 return range==='1h'?+d-3*3600000:mskMidnight(+d);
}
function statsTimestamp(t){
 const s=new Date(t).toISOString();
 const day=globalThis.I18n?.date(s)??s.slice(8,10)+'.'+s.slice(5,7)+'.'+s.slice(0,4);
 return day+' '+s.slice(11,16);
}
function statsWhen(t){return statsTimestamp(mskWall(t))+statsText(' МСК')}

// Вычитаем до округления, чтобы на графике оставались комиссии меньше цента.
const balanceChange=(value,base)=>+(value-base).toFixed(8);

// Одна наблюдаемая история капитала для основной кривой и календаря.
// Старые редкие точки сохраняем; внутрисделочную историю не выдумываем.
function equitySeries(a,until){
 const end=Math.min(until,a.closed??until);
 const points=(a.curve||[]).filter(p=>p[0]<=end&&p[2]!=='replay').map(([t,v,source])=>[t,a.size+v,...(source==='gap'?['gap']:[])]);
 if(!catching&&until>=Math.min(now(),a.closed??now())&&!a.positions.some(p=>!fresh(p.sym))){
  const e=equity(a),prev=points.at(-1);
  if(e!=null&&end>=(prev?.[0]??a.created))points.push([end,a.banked+e,...(prev&&end-prev[0]>5000&&a.positions.length?['gap']:[])]);
 }
 return points;
}
function equityDays(a,month,until,observed=until){
 const days=balanceDays({...a,balanceLog:equitySeries(a,Math.min(until,observed))},month,until,observed);
 for(const d of Object.values(days)){
  d.linear=true;
  d.gaps=d.points.some(p=>p[2]==='gap');
  if(a.mskOpen?.[d.start]!=null){
   d.base=a.mskOpen[d.start];d.points[0]=[d.start,d.base];
   d.plotChange=balanceChange(d.points.at(-1)[1],d.base);
   d.change=d.pending?null:d.plotChange;
  }else if(d.points[1]?.[2]==='gap'&&d.points[0][0]===d.start){
   // Первая котировка после разрыва не подтверждает капитал в полночь.
   d.points.shift();d.base=null;d.opened=false;
   d.plotChange=balanceChange(d.points.at(-1)[1],d.points[0][1]);d.change=null;
  }
 }
 return days;
}

// Для отрисовки сохраняем первый/последний отсчёт и экстремумы в каждом
// пикселе по времени. Историю не меняем; разрывы никогда не склеиваем.
function utcWhen(t){return statsTimestamp(t)+' UTC'}
// Для «Всё»: покупка, закрытия суток UTC и последний доступный капитал.
function dailyCapital(a,until){
 const end=Math.min(until,a.closed??until),samples=equitySeries(a,end);
 const out=[[a.created,a.size]];
 let i=0;
 for(let boundary=(Math.floor(a.created/DAY)+1)*DAY;boundary<=end;boundary+=DAY){
  const at=boundary-1;
  while(i+1<samples.length&&samples[i+1][0]<=at)i++;
  const p=samples[i],next=samples[i+1];
  if(!p||p[0]>at||next?.[2]==='gap'&&p[0]<at)continue;
  out.push([at,p[1]]);
 }
 const last=samples.at(-1);
 // Отрезки показывают изменение между дневными итогами, а не путь котировок.
 if(last&&last[0]>out.at(-1)[0])out.push(last.slice(0,2));
 return out;
}
function hourlySamples(points){
 if(!points.length)return [];
 const hour=3600000,first=points[0],last=points.at(-1),out=[first.slice(0,2)];
 let i=0;
 for(let boundary=(Math.floor(first[0]/hour)+1)*hour;boundary<=last[0];boundary+=hour){
  const at=boundary-1;
  while(i+1<points.length&&points[i+1][0]<=at)i++;
  // Не подставляем старую оценку на конец часа внутри неизвестного участка.
  if(points[i+1]?.[2]==='gap'&&points[i][0]<at)continue;
  out.push([at,points[i][1]]);
 }
 if(last[0]>out.at(-1)[0])out.push(last.slice(0,2));
 return out;
}
function minuteSamples(points){
 if(!points.length)return [];
 const first=points[0],last=points.at(-1),out=[[...first]];
 let i=0,gap=false;
 for(let at=(Math.floor(first[0]/60000)+1)*60000;at<=last[0];at+=60000){
  while(i+1<points.length&&points[i+1][0]<=at){i++;if(points[i][2]==='gap')gap=true}
  // В пропуске котировок неизвестный капитал не продолжаем.
  if(points[i+1]?.[2]==='gap'&&points[i][0]<at){gap=true;continue}
  out.push([at,points[i][1],...(gap?['gap']:[])]);gap=false;
 }
 while(i+1<points.length){i++;if(points[i][2]==='gap')gap=true}
 if(last[0]>out.at(-1)[0])out.push([last[0],last[1],...(gap?['gap']:[])]);
 return out;
}
// Одинаковая модель кривой для «Обзора» и «Статистики».
function capitalCurve(a,range,t,stats=accountStats(a,range,t)){
 const points=range==='all'?dailyCapital(a,t):range==='1w'?hourlySamples(stats.points):minuteSamples(stats.points);
 return {...stats,points,sampled:true,utc:range==='all',sampleStep:range==='1w'?3600000:60000,
  activation:['1d','1w'].includes(range)&&a.created>stats.start&&a.created<=stats.until?[a.created,a.size]:null};
}
function curveHover(model,t){
 if(model.activation&&t<model.activation[0])return [Math.floor(t/(model.sampleStep||60000))*(model.sampleStep||60000),model.activation[1]];
 return model.points.reduce((best,p)=>!best||Math.abs(p[0]-t)<Math.abs(best[0]-t)?p:best,null);
}
function curveValue(points,t){
 if(!points.length||t<points[0][0]||t>points.at(-1)[0])return null;
 for(let i=points.length-1;i>=0;i--){
  const p=points[i];if(p[0]>t)continue;
  if(p[0]===t||i===points.length-1)return p[1];
  const next=points[i+1];
  return next[2]==='gap'?null:p[1]+(next[1]-p[1])*(t-p[0])/(next[0]-p[0]);
 }
 return null;
}
function curveWindow(points,start,stop){
 const out=points.filter(p=>p[0]>start&&p[0]<stop).map(p=>[...p]);
 const first=curveValue(points,start),last=curveValue(points,stop);
 if(first!=null)out.unshift([start,first]);
 if(last!=null&&stop>start)out.push([stop,last,...(points.some(p=>p[0]===stop&&p[2]==='gap')?['gap']:[])]);
 return out;
}
function chartSamples(points,width,start,stop){
 const out=[];let group=[],column=null;
 function flush(){
  if(!group.length)return;
  let min=0,max=0;const indices=new Set([0,group.length-1]);
  group.forEach((p,i)=>{if(p[1]<group[min][1])min=i;if(p[1]>group[max][1])max=i;if(p[2]==='gap'){indices.add(i);if(i)indices.add(i-1)}});
  indices.add(min);indices.add(max);
  for(const i of [...indices].sort((a,b)=>a-b))out.push(group[i]);
 }
 for(const p of points){
  const x=Math.floor(width*(p[0]-start)/Math.max(1,stop-start));
  if(x!==column){flush();group=[];column=x}group.push(p);
 }
 flush();return out;
}

// Один проход по журналу для видимого месяца. На границе суток переносим
// последний известный баланс, а проводка ровно в 00:00 относится к новому дню.
function balanceDays(a,month,until,observed=until){
 // У закрытого счёта без журнала достоверен хотя бы конечный баланс.
 const log=a.balanceLog?.length?a.balanceLog:a.closed!=null?[[a.closed,a.bal]]:[],days={};
 if(!log.length)return days;
 const [y,m]=month.split('-').map(Number),limit=Math.min(until,a.closed??until),end=Math.min(limit,observed);
 let date=Date.UTC(y,m-1,1),start=mskMidnight(date),i=0;
 while(i<log.length&&log[i][0]<start)i++;
 for(;date<Date.UTC(y,m,1)&&start<=end;date+=DAY){
  const stop=mskMidnight(date+DAY),to=Math.min(end,stop),points=[];
  const previous=log[i-1];
  if(previous)points.push([start,previous[1]]);
  let replay=false;
  while(i<log.length&&log[i][0]<stop&&log[i][0]<=to){
   const [time,balance,source]=log[i++];
   points.push([time,balance,...(source==='gap'?['gap']:[])]);
   if(source==='replay')replay=true;
  }
  if(points.length){
   const first=points[0],tail=points.at(-1);
   // Первая точка фрагмента уже может включать сделку. Она годится
   // для графика, но не подтверждает баланс на начало дня.
   const opened=!previous&&first[0]===a.created;
   const base=(previous||opened)?first[1]:null;
   const pending=to<Math.min(stop,limit);
   const plotChange=balanceChange(tail[1],first[1]);
   if(tail[0]<to)points.push([to,tail[1]]);
   days[dayKey(date)]={start,stop,points,replay,base,opened,pending,plotChange,change:base==null||pending?null:plotChange};
  }
  start=stop;
 }
 return days;
}

// Окно для сегодняшней ячейки: переносим известный баланс на левую
// границу, сохраняя исходную дневную базу и доступность истории.
function balanceWindow(day,minutes,until){
 const stop=Math.min(day.stop,until),start=Math.max(day.start,stop-minutes*60000);
 if(stop<=start||day.points.at(-1)[0]<start)return null;
 const points=day.points.filter(p=>p[0]>=start&&p[0]<=stop).map(p=>[...p]);
 const previous=day.points.filter(p=>p[0]<start).at(-1);
 if(previous&&!(day.linear&&points[0]?.[2]==='gap')){
  const next=points[0];
  const value=day.linear&&next&&next[0]>start?previous[1]+(next[1]-previous[1])*(start-previous[0])/(next[0]-previous[0]):previous[1];
  points.unshift([start,value]);
 }
 return points.length?{...day,base:day.base??day.points[0][1],start,stop,points}:null;
}
// Между проводками баланс постоянен. Заливка затухает к дневной базе.
function balanceSpark({start,stop,points,linear=false},base){
 // Для неполного дня нулём служит первая точка доступного интервала.
 if(base===null)base=points[0][1];
 const values=points.map(p=>base==null?p[1]:balanceChange(p[1],base));
 const reference=base==null?values[0]:0;
 const low=Math.min(reference,...values),high=Math.max(reference,...values);
 const X=t=>160*(t-start)/(stop-start),Y=v=>high===low?18:3+25*(high-v)/(high-low);
 const zero=base==null?null:Y(0);
 let x=X(points[0][0]),y=Y(values[0]),path='M'+x+' '+y,fill='';
 for(let i=1;i<points.length;i++){
  const next=X(points[i][0]),level=Y(values[i]);
  if(linear){
   if(points[i][2]==='gap'){path+='M'+next+' '+level}
   else{
    const add=(a,b,c,d)=>{
     const below=(b+d)/2>zero,k=below?-1:1;
     fill+='<path d="M'+a+' '+b*k+'L'+c+' '+d*k+'V'+zero*k+'H'+a+'Z"'+(below?' transform="scale(1 -1)"':'')+'/>';
    };
    if((y-zero)*(level-zero)<0){const cross=x+(next-x)*(zero-y)/(level-y);add(x,y,cross,zero);add(cross,zero,next,level)}
    else add(x,y,next,level);
    path+='L'+next+' '+level;
   }
   x=next;y=level;continue;
  }
  if(next>x){
   const depth=zero==null?14:zero-y;
   if(depth)fill+='<rect x="'+x+'" y="'+(depth<0?-y:y)+'" width="'+(next-x)+'" height="'+Math.abs(depth)+'"'+
    (depth<0?' transform="scale(1 -1)"':'')+'/>';
   path+='H'+next;
  }
  if(level!==y)path+='V'+level;
  x=next;y=level;
 }
 return {path,fill,zero,x,y};
}

function accountStats(a,range,t){
 const start=statsStart(range,t,a.created),from=Math.max(start,a.created);
 const end=Math.min(t,a.closed??t),until=range==='all'?end:t;
 const history=a.hist.filter(x=>x.closed>=from&&x.closed<=end);
 const daily={},points=[],warnings=[];
 const result={start,until,history,daily,points,warnings,capital:null,change:null,best:null};
 if(end<from){warnings.push(statsText('Счёт закрыт до начала периода.'));return result}
 if(from>start)warnings.push(statsText('Счёт открыт ')+statsWhen(from)+statsText('. История начинается с этого момента.'));
 if(a.equitySince==null||from<a.equitySince)warnings.push(statsText('Старая история содержит редкие замеры капитала. Не записанные движения внутри сделок восстановить нельзя.'));

 // Кривая хранит изменение с открытия счёта, включая прошлые этапы и выплаты.
 const samples=equitySeries(a,end).filter(([at])=>at>=from&&at<=end);
 const measured=new Map(samples);
 const e=a.positions.some(p=>!fresh(p.sym))?null:equity(a),last=e==null?null:a.banked+e;
 result.capital=last;
 if(last==null)warnings.push(statsText('Для текущего капитала не хватает котировок.'));
 const cents=x=>Math.round(x*100);

 // Идём от текущего баланса назад по сделкам. Без переносов капитал точно
 // восстанавливается по net, даже когда старые точки кривой уже прорежены.
 let balance=a.banked+a.bal,earliest=Infinity,i=0;
 const fills=new Set();
 for(const p of a.positions){
  balance+=p.fee+p.fund;
  earliest=Math.min(earliest,p.opened);
  fills.add(p.opened);
 }
 const truncated=a.hist.length>=1000&&a.hist.at(-1).closed>=from;
 if(truncated)warnings.push(statsText('Сохранены только последние 1 000 сделок. Показатели по сделкам могут быть неполными.'));
 const incomplete=a.hist.length<1000&&Math.abs(balance-a.size-a.hist.reduce((sum,x)=>sum+x.net,0))>.005;
 if(incomplete)warnings.push(statsText('История сделок не совпадает с балансом счёта. Показатели по сделкам могут быть неполными.'));
 function opening(at){
  if(at===a.created)return a.size;
  while(i<a.hist.length&&a.hist[i].closed>=at){
   const x=a.hist[i++];
   balance-=x.net;
   earliest=Math.min(earliest,x.opened);
   fills.add(x.opened);fills.add(x.closed);
  }
  if(a.mskOpen?.[at]!=null)return a.mskOpen[at];
  // Точка исполнения в 00:00 уже включает сделку нового дня.
  if(measured.has(at)&&!fills.has(at))return measured.get(at);
  if(incomplete||earliest<at||truncated&&i===a.hist.length)return null;
  return balance;
 }
 let right=last,base=null;
 const firstDay=Math.floor(mskWall(from)/DAY)*DAY;
 for(let date=Math.floor(mskWall(end)/DAY)*DAY;date>=firstDay;date-=DAY){
  const at=date===firstDay?from:mskMidnight(date);
  base=opening(at);
  if(base!=null)points.push([at,base]);
  daily[dayKey(date)]=base==null||right==null?null:(cents(right)-cents(base))/100;
  right=base;
 }
 points.push(...samples);
 if(last!=null)points.push([end,last]);
 points.sort((a,b)=>a[0]-b[0]);
 if(base==null)warnings.push(statsText('Нет точного капитала на ')+statsWhen(from)+statsText('. Изменение за период неизвестно.'));
 else if(last!=null)result.change=(cents(last)-cents(base))/100;
 const values=Object.values(daily);
 if(values.includes(null))warnings.push(statsText('Для части дней не хватает данных. Дневной PnL и итоги за неполные интервалы отмечены прочерком.'));
 else result.best=Math.max(...values);
 return result;
}
