// Календарная арифметика идёт по полям МСК, независимо от зоны устройства.
function statsStart(range,t,created){
 if(range==='all')return created;
 const d=new Date(mskWall(t));
 d.setUTCHours(0,0,0,0);
 if(range==='1w')d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
 if(range==='1m')d.setUTCDate(1);
 return mskMidnight(+d);
}
function statsWhen(t){
 const s=new Date(mskWall(t)).toISOString();
 return s.slice(8,10)+'.'+s.slice(5,7)+'.'+s.slice(0,4)+' '+s.slice(11,16)+' МСК';
}

// Один проход по журналу для видимого месяца. На границе суток переносим
// последний известный баланс, а проводка ровно в 00:00 относится к новому дню.
function balanceDays(a,month,until){
 const log=a.balanceLog,days={};
 if(!log?.length)return days;
 const [y,m]=month.split('-').map(Number),end=Math.min(until,a.closed??until);
 let date=Date.UTC(y,m-1,1),start=mskMidnight(date),i=0;
 while(i<log.length&&log[i][0]<start)i++;
 for(;date<Date.UTC(y,m,1)&&start<end;date+=DAY){
  const stop=mskMidnight(date+DAY),to=Math.min(end,stop),points=[];
  if(i)points.push([start,log[i-1][1]]);
  let replay=false;
  while(i<log.length&&log[i][0]<stop&&log[i][0]<=to){
   const [time,balance,source]=log[i++];
   points.push([time,balance]);
   if(source==='replay')replay=true;
  }
  if(points.length&&points[0][0]<to){
   const tail=points.at(-1);
   if(tail[0]<to)points.push([to,tail[1]]);
   days[dayKey(date)]={start,stop,points,replay};
  }
  start=stop;
 }
 return days;
}

// Между проводками баланс постоянен. Каждая ступень получает собственную
// заливку от уровня линии, в том числе в нижней части графика.
function balanceSpark({start,stop,points}){
 const values=points.map(p=>p[1]),low=Math.min(...values),high=Math.max(...values);
 const X=t=>160*(t-start)/(stop-start),Y=v=>high===low?18:3+25*(high-v)/(high-low);
 let x=X(points[0][0]),y=Y(points[0][1]),path='M'+x+' '+y,fill='';
 for(let i=1;i<points.length;i++){
  const [time,balance]=points[i],next=X(time),level=Y(balance);
  if(next>x){
   fill+='<rect x="'+x+'" y="'+y+'" width="'+(next-x)+'" height="14"/>';
   path+='H'+next;
  }
  if(level!==y)path+='V'+level;
  x=next;y=level;
 }
 return {path,fill};
}

function accountStats(a,range,t){
 const start=statsStart(range,t,a.created),from=Math.max(start,a.created);
 const end=Math.min(t,a.closed??t),until=range==='all'?end:t;
 const history=a.hist.filter(x=>x.closed>=from&&x.closed<=end);
 const daily={},points=[],warnings=[];
 const result={start,until,history,daily,points,warnings,capital:null,change:null,best:null};
 if(end<from){warnings.push('Счёт закрыт до начала периода.');return result}
 if(from>start)warnings.push('Счёт открыт '+statsWhen(from)+'. История начинается с этого момента.');

 // Кривая хранит изменение с открытия счёта, включая прошлые этапы и выплаты.
 const samples=a.curve.filter(([at,,source])=>at>=from&&at<=end&&source!=='replay').map(([at,v])=>[at,a.size+v]);
 const measured=new Map(samples);
 const e=a.positions.some(p=>!fresh(p.sym))?null:equity(a),last=e==null?null:a.banked+e;
 result.capital=last;
 if(last==null)warnings.push('Для текущего капитала не хватает котировок.');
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
 if(truncated)warnings.push('Сохранены только последние 1 000 сделок. Показатели по сделкам могут быть неполными.');
 const incomplete=a.hist.length<1000&&Math.abs(balance-a.size-a.hist.reduce((sum,x)=>sum+x.net,0))>.005;
 if(incomplete)warnings.push('История сделок не совпадает с балансом счёта. Показатели по сделкам могут быть неполными.');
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
 if(base==null)warnings.push('Нет точного капитала на '+statsWhen(from)+'. Изменение за период неизвестно.');
 else if(last!=null)result.change=(cents(last)-cents(base))/100;
 const values=Object.values(daily);
 if(values.includes(null))warnings.push('Для части дней не хватает данных. Дневной PnL и итоги за неполные интервалы отмечены прочерком.');
 else result.best=Math.max(...values);
 return result;
}
