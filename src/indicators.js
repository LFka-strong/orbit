// ═════════ ИНДИКАТОРЫ ═════════
// Каждый индикатор хранит значения по барам и умеет досчитать один бар i по предыдущим.
// Новая цена пересчитывает только последние бары, вся история считается один раз при загрузке.
const C=i=>bars[i].c;
function avg(src,i,n){                             // undefined, пока не набралось n значений
 if(i-n+1<0)return;let s=0;
 for(let k=i-n+1;k<=i;k++){const x=src(k);if(x===undefined)return;s+=x}
 return s/n;
}
// экспоненциальное сглаживание с шагом k; старт с простой средней за n
function smooth(v,src,i,k,n){const p=v[i-1],q=src(i);v[i]=p===undefined?avg(src,i,n):p+k*(q-p)}
const ema=(v,src,i,n)=>smooth(v,src,i,2/(n+1),n),rma=(v,src,i,n)=>smooth(v,src,i,1/n,n);
function rsiCalc(n){
 const g=[],l=[],v=[],up=i=>i?Math.max(0,C(i)-C(i-1)):undefined,dn=i=>i?Math.max(0,C(i-1)-C(i)):undefined;
 return {v,at(i){rma(g,up,i,n);rma(l,dn,i,n);v[i]=g[i]===undefined?undefined:l[i]?100-100/(1+g[i]/l[i]):g[i]?100:50}};
}
function anchorKey(t,a){                           // номер периода, с начала которого считается VWAP
 if(a==='auto')a=frame==='W'?'year':frame==='D'?'month':'day';
 const d=new Date(t);
 return a==='day'?Math.floor(t/864e5):a==='week'?Math.floor((t-3456e5)/6048e5):a==='month'?d.getUTCFullYear()*12+d.getUTCMonth():d.getUTCFullYear();
}
// p: числовые параметры [подпись, значение, минимум, максимум]. c: линии [подпись, цвет, толщина], толщина 0 у столбцов
// plots: что рисовать. line: номер цвета, hist: номера цветов роста и падения
const indicatorText=globalThis.tr??(key=>key);
const IND={
 ema:{name:'EMA',full:indicatorText('Экспоненциальная средняя'),many:true,p:{n:[indicatorText('Период'),20,1,500]},c:[['EMA','#76ccff',2]],plots:[{line:0}],
  make(p){const v=[];return {v:[v],at:i=>ema(v,C,i,p.n)}}},
 sma:{name:'SMA',full:indicatorText('Простая средняя'),many:true,p:{n:[indicatorText('Период'),50,1,500]},c:[['SMA','#ffbe72',2]],plots:[{line:0}],
  make(p){const v=[];return {v:[v],at:i=>{v[i]=avg(C,i,p.n)}}}},
 bb:{name:'BB',full:'Bollinger Bands',many:true,p:{n:[indicatorText('Период'),20,2,500],k:[indicatorText('Отклонение'),2,.1,10]},c:[[indicatorText('Верхняя'),'#8c9eff',1],[indicatorText('Средняя'),'#b9a6ff',1],[indicatorText('Нижняя'),'#8c9eff',1]],plots:[{line:0},{line:1},{line:2}],
  make(p){const u=[],m=[],l=[];return {v:[u,m,l],at(i){
   const a=avg(C,i,p.n);m[i]=a;if(a===undefined){u[i]=l[i]=undefined;return}
   let s=0;for(let k=i-p.n+1;k<=i;k++)s+=(C(k)-a)**2;s=Math.sqrt(s/p.n)*p.k;u[i]=a+s;l[i]=a-s}}}},
 vwap:{name:'VWAP',full:indicatorText('Средняя цена, взвешенная по объёму'),p:{a:[indicatorText('Считать с начала'),'auto',{auto:indicatorText('Авто'),day:indicatorText('Дня (UTC)'),week:indicatorText('Недели'),month:indicatorText('Месяца'),year:indicatorText('Года')}]},c:[['VWAP','#f58fd0',2]],plots:[{line:0}],
  make(p){const v=[],a=[],b=[];return {v:[v],anchored:p.a,at(i){
   const x=bars[i],k=anchorKey(x.t,p.a),prev=i?anchorKey(bars[i-1].t,p.a):anchorKey(x.t-1,p.a);   // начало периода обязано быть в данных, иначе значение было бы неверным
   const pa=k!==prev?0:a[i-1],pb=k!==prev?0:b[i-1];
   if(pa===undefined){a[i]=b[i]=v[i]=undefined;return}
   a[i]=pa+(x.h+x.l+x.c)/3*x.v;b[i]=pb+x.v;v[i]=b[i]?a[i]/b[i]:undefined}}}},
 vol:{name:indicatorText('Объём'),full:indicatorText('Торговые объёмы'),p:{n:[indicatorText('Период средней (0: нет)'),0,0,500]},c:[[indicatorText('Рост'),'#3dd9aa',0],[indicatorText('Падение'),'#ff7189',0],[indicatorText('Средняя'),'#ffbe72',1]],plots:[{hist:[0,1]},{line:2}],scale:'vol',int:true,
  make(p){const v=[],m=[],V=i=>bars[i].v;return {v:[v,m],up:i=>bars[i].c>=bars[i].o,at(i){v[i]=V(i);m[i]=p.n?avg(V,i,p.n):undefined}}}},
 rsi:{name:'RSI',full:indicatorText('Индекс относительной силы'),pane:true,many:true,p:{n:[indicatorText('Период'),14,1,200]},c:[['RSI','#b9a6ff',2]],plots:[{line:0}],guides:[30,70],range:[0,100],dec:2,
  make(p){const r=rsiCalc(p.n);return {v:[r.v],at:r.at}}},
 macd:{name:'MACD',full:indicatorText('Схождение и расхождение средних'),pane:true,p:{f:[indicatorText('Быстрая'),12,1,200],s:[indicatorText('Медленная'),26,2,400],g:[indicatorText('Сигнальная'),9,1,200]},c:[['MACD','#76ccff',2],[indicatorText('Сигнал'),'#ffbe72',2],[indicatorText('Выше нуля'),'#3dd9aa',0],[indicatorText('Ниже нуля'),'#ff7189',0]],plots:[{hist:[2,3]},{line:0},{line:1}],
  make(p){const f=[],s=[],m=[],g=[],d=[];return {v:[d,m,g],up:i=>d[i]>=0,at(i){
   ema(f,C,i,p.f);ema(s,C,i,p.s);m[i]=f[i]===undefined||s[i]===undefined?undefined:f[i]-s[i];
   if(m[i]===undefined)g[i]=undefined;else ema(g,k=>m[k],i,p.g);
   d[i]=g[i]===undefined?undefined:m[i]-g[i]}}}},
 atr:{name:'ATR',full:indicatorText('Средний истинный диапазон'),pane:true,p:{n:[indicatorText('Период'),14,1,200]},c:[['ATR','#ffbe72',2]],plots:[{line:0}],
  make(p){const v=[],tr=i=>{const b=bars[i],q=bars[i-1];return q?Math.max(b.h,q.c)-Math.min(b.l,q.c):b.h-b.l};return {v:[v],at:i=>rma(v,tr,i,p.n)}}},
 srsi:{name:'Stoch RSI',full:indicatorText('Стохастик по RSI'),pane:true,p:{r:[indicatorText('Период RSI'),14,1,200],n:[indicatorText('Период стохастика'),14,1,200],k:[indicatorText('Сглаживание K'),3,1,50],d:[indicatorText('Сглаживание D'),3,1,50]},c:[['K','#76ccff',2],['D','#ffbe72',2]],plots:[{line:0},{line:1}],guides:[20,80],range:[0,100],dec:2,
  make(p){const r=rsiCalc(p.r),s=[],k=[],d=[];return {v:[k,d],at(i){
   r.at(i);s[i]=undefined;
   if(i>=p.n-1&&r.v[i-p.n+1]!==undefined){let lo=Infinity,hi=-Infinity;for(let j=i-p.n+1;j<=i;j++){lo=Math.min(lo,r.v[j]);hi=Math.max(hi,r.v[j])}s[i]=hi>lo?100*(r.v[i]-lo)/(hi-lo):s[i-1]??50}
   k[i]=avg(j=>s[j],i,p.k);d[i]=avg(j=>k[j],i,p.d)}}}}
};
const newInd=type=>({id:type+Date.now().toString(36)+Math.random().toString(36).slice(2,5),type,on:true,p:Object.fromEntries(Object.entries(IND[type].p).map(([k,v])=>[k,v[1]])),c:IND[type].c.map(x=>x[1]),w:IND[type].c.map(x=>x[2])});
