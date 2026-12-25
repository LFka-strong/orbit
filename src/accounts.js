
// ═════════ СТРАНИЦА «СЧЕТА» ═════════
let showHist=false;
const left=ms=>{const m=Math.max(0,Math.floor(ms/60000));return m>=1440?Math.floor(m/1440)+' д '+Math.floor(m%1440/60)+' ч':(m>=60?Math.floor(m/60)+' ч ':'')+m%60+' мин'};
const whole=x=>Math.min(100,Math.max(0,Math.floor((x||0)*100+1e-6)))+'%';
const plural=(n,a,b,c)=>n%10===1&&n%100!==11?a:n%10>1&&n%10<5&&(n%100<10||n%100>20)?b:c;
const goalOf=a=>stage(a).goal?a.size*stage(a).goal:0;
const gotOf=(a,e)=>e==null?null:e-a.size-closeCost(a);          // результат этапа после закрытия сделок
const share=a=>Math.max(0,a.bal-a.size)*(a.boost?.9:.8);
const canOpen=()=>!online?'Дождитесь связи с биржей':live().filter(a=>!a.tour).length>=MAX_ACTIVE?'Можно держать не больше '+MAX_ACTIVE+' активных счетов':null;
const openDemo=act(()=>{const w=canOpen();if(w)return w;createAccount('base',10000,{demo:true});showHist=false});
function explain(title,text){const d=$('dialog');d.replaceChildren(h('h3',{},title),h('p',{},text),h('div',{class:'btns'},h('button',{class:'main',on:()=>d.close()},'Понятно')));d.showModal()}

function pageAccounts(){
 const list=live(),a=current()||list[0]||null,e=a?equity(a):null;
 if(a&&S.active!==a.id)S.active=a.id;
 const main=showHist?histCard():a?[strip(a,e),progress(a,e),h('div',{class:'metrics'},...metrics(a,e)),h('div',{'data-slot':'equity'})]:
  h('section',{class:'hero'},h('div',{class:'rings'}),empty('Активных счетов нет','Откройте челлендж или бесплатный демо-счёт на $10 000. Доллары виртуальные, цены настоящие.',h('button',{class:'main',on:()=>go('new')},'＋ Новый челлендж'),h('button',{on:openDemo},'Открыть демо')));
 return h('div',{class:'dash'},h('div',{class:'planet','aria-hidden':'true'}),h('div',{class:'dashmain','data-key':showHist?'hist':a?a.id:'none'},main),
  h('aside',{class:'accs','aria-label':'Счета'},
   h('div',{class:'accshead'},h('h2',{},'Счета'),h('button',{class:'pill'+(showHist?' on':''),'aria-pressed':String(showHist),on:()=>{showHist=!showHist;render()}},'История')),
   h('div',{class:'acclist'},...list.map(x=>accCard(x,x===a&&!showHist)),
    h('button',{class:'addacc','data-key':'add',on:()=>go('new')},'＋ Новый челлендж'),
    list.length>0&&!list.some(x=>x.demo)&&h('button',{class:'addacc small','data-key':'demo',on:openDemo},'Открыть демо'))));
}
function accCard(a,on){
 const e=equity(a),st=stage(a),goal=goalOf(a),res=e==null?null:e-a.size;
 const [name,part,text]=a.tour?['До финиша',1-(a.ends-now())/604800000,left(a.ends-now())]:goal?['Прогресс',gotOf(a,e)/goal,whole(gotOf(a,e)/goal)]:['Дни до вывода',a.days/st.days,a.days+' из '+st.days];
 return h('button',{class:'acc'+(on?' on':''),'data-key':a.id,'aria-pressed':String(on),on:()=>{S.active=a.id;showHist=false;save();render()}},
  h('span',{class:'row'},chip(a.demo?'Демо':a.tour?'Неделя':'Челлендж','blue'),chip(st.name)),
  h('b',{class:'sum'},usd(e,false,0)),h('span',{class:'name'},(a.demo?'Демо · ':'')+plan(a).name+' · $'+a.size/1000+'K'),
  h('span',{class:'row'},h('b',{class:tone(res)},usd(res,true)),h('small',{},a.tour?'за неделю':'за этап')),bar(part,'good'),
  h('span',{class:'row'},h('small',{},name),h('small',{},text)));
}
function strip(a,e){
 const goal=goalOf(a),got=gotOf(a,e),funded=isFunded(a)&&!a.demo,midnight_=(Math.floor(now()/DAY)+1)*DAY;
 const cell=(k,v,c)=>h('div',{class:'cell'},h('small',{},k),h('b',{class:c||''},v));
 return h('section',{class:'strip'},
  h('div',{class:'who'},h('h1',{},(a.demo?'Демо · ':'')+plan(a).name+' · $'+a.size/1000+'K'),h('small',{},'Крипто · бессрочные контракты'),
   (a.paused||a.shield||a.boost)&&h('div',{class:'chips'},a.paused&&chip('Пауза до 00:00 UTC','red'),a.shield&&chip(a.shieldUsed?'Защита использована':'Защита есть'),a.boost&&chip('Доля 90%'))),
  cell('Баланс',usd(a.bal)),
  a.tour?cell('До финиша',left(a.ends-now())):goal?cell('До цели',got==null?'—':got>=goal-1e-6?'Цель взята':usd(goal-got)):cell('Ваша доля прибыли',usd(share(a))),
  cell('Сброс дня',left(midnight_-now())),
  h('div',{class:'btns'},h('button',{id:'accMore',class:'more3','aria-label':'Действия со счётом','aria-haspopup':'menu','aria-expanded':String(menuBtn?.id==='accMore'),on:ev=>accMenu(ev.currentTarget,a)},'•••'),
   funded&&h('button',{on:act(()=>payout(a))},'Вывести'),h('button',{class:'tradeBtn',on:()=>{S.active=a.id;go('trade')}},'Торговать ↗')));
}
function accMenu(btn,a){
 const it=(t,fn,c='')=>h('button',{role:'menuitem',class:c,on:()=>{closeMenu();fn()}},t);
 if(menuBtn!==btn)$('accMenu').replaceChildren(it('Статистика счёта',()=>{statAcc=a.id;go('stats')}),it('Правила',()=>go('rules')),h('hr'),
  it('Закрыть счёт',()=>ask('Закрыть счёт '+label(a)+'?','Позиции закроются по рынку, вернуть счёт нельзя.','Закрыть счёт',()=>{const w=tradeBlock({...a,paused:false},...a.positions.map(p=>p.sym));if(w)return w;finish(a,'closed','Закрыт вручную')}),'bad'));
 toggleMenu(btn,$('accMenu'));
}
function progress(a,e){
 const all=plan(a).stages,n=all.length,i=a.stage,st=all[i],goal=goalOf(a),part=a.tour?1-(a.ends-now())/604800000:Math.min(goal?Math.max(0,gotOf(a,e)||0)/goal:1,st.days?a.days/st.days:1);
 const fill=100*((i+.5)/n+Math.min(1,Math.max(0,part))*(i<n-1?1:.5)/n),days=st.days+' '+plural(st.days,'прибыльный день','прибыльных дня','прибыльных дней');
 const text=a.tour?'Обойти свой лучший результат до конца недели':goal?st.name+': заработать '+usd(goal,false,0)+' и набрать '+days:a.demo?'Этапы пройдены. На демо-счёте вывода нет':payoutState(a)||'Вывод доступен: '+cash(share(a));
 return h('section',{class:'card prog'},h('div',{class:'progtitle'},h('h2',{},'Прогресс'),h('span',{class:'dim'},text)),
  h('div',{class:'steps',style:'--n:'+n},h('i',{class:'track'},h('i',{style:'width:'+fill.toFixed(1)+'%'})),
   ...all.map((s,k)=>h('div',{class:'step'+(k<i?' done':k===i?' on':''),'aria-current':k===i?'step':null},h('span',{'aria-hidden':'true'},k<i?'✓':'◒'),h('b',{},s.name)))));
}
function metrics(a,e){
 const pl=plan(a),st=stage(a),goal=goalOf(a),got=gotOf(a,e),stop=totalStop(a),day=e==null?null:e-a.dayStart,toReset=left((Math.floor(now()/DAY)+1)*DAY-now()),out=[];
 const box=(title,help,value,of,p,cls,lo,hi,foot,vc='')=>h('section',{class:'card metric'},h('div',{class:'mhead'},h('span',{},title),h('button',{class:'q','aria-label':'Что такое «'+title+'»',on:()=>explain(title,help)},'?')),
  h('div',{class:'mval'},h('b',{class:vc},value),of&&h('small',{},of)),h('div',{class:'mpct '+(p.c||'')},p.t),bar(p.v,cls),h('div',{class:'row dim'},h('span',{},lo||''),h('span',{},hi||'')),h('p',{class:'dim'},foot));
 if(pl.daily){const cap=a.size*pl.daily,lost=e==null?null:Math.max(0,-day);out.push(box('Дневная просадка','Сколько капитал потерял с 00:00 UTC. Если потеря дойдёт до лимита, счёт будет провален (защита спасает один раз).',usd(lost),'/ '+usd(cap,false,0),{t:whole(lost/cap),v:lost/cap,c:lost/cap>=.7?'bad':''},lost/cap>=.7?'red':'risk','Использовано','Лимит','До сброса '+toReset))}
 else{const room=a.hwm-stop,lost=e==null?null:Math.max(0,a.hwm-e);out.push(box('Просадка от максимума','Лимит идёт за максимумом капитала вверх и назад не опускается. При касании счёт будет провален.',usd(lost),'/ '+usd(room,false,0),{t:whole(lost/room),v:lost/room,c:lost/room>=.7?'bad':''},lost/room>=.7?'red':'risk','Использовано','Лимит','Максимум '+usd(a.hwm)))}
 // середина полосы: стартовый размер, слева стоп, справа цель
 const top=goal?a.size+goal:Math.max(a.hwm,a.size*1.01),mid=stop<a.size?a.size:null,pos=e==null?0:mid==null?(e-stop)/(top-stop):e<mid?.5*(e-stop)/(mid-stop):.5+.5*(e-mid)/(top-mid);
 out.push(box('Торговый баланс','Баланс вместе с открытыми сделками по цене немедленного закрытия. Слева на полосе уровень, на котором счёт будет провален, справа '+(goal?'цель этапа.':'максимум капитала.')+(mid==null?'':' Середина полосы: стартовый размер счёта.')+(goal?' Процент показывает путь к цели за вычетом комиссии закрытия.':''),usd(e),'',{t:goal?whole(got/goal):pct(e==null?null:e/a.size-1,true),v:pos,c:goal?'ok':tone(e-a.size)},'mix','Стоп '+usd(stop,false,0),goal?'Цель '+usd(top,false,0):'Максимум '+usd(a.hwm,false,0),usd(e==null?null:e-a.size,true)+' к старту'));
 if(a.tour)out.push(box('Сделки','Закрытые сделки на турнирном счёте.',String(a.hist.length),'закрыто',{t:whole(a.hist.length?a.hist.filter(t=>t.net>0).length/a.hist.length:0),v:a.hist.length?a.hist.filter(t=>t.net>0).length/a.hist.length:0,c:'ok'},'good','Прибыльных','','Открыто позиций: '+a.positions.length));
 else{const rest=Math.max(0,st.days-a.days);out.push(box('Прибыльные дни','День засчитывается в 00:00 UTC, если за сутки капитал вырос хотя бы на 0,5% стартового размера. Дни не обязаны идти подряд.',String(a.days),'из '+st.days,{t:whole(a.days/st.days),v:a.days/st.days,c:'ok'},'good','','',rest?(rest%10===1&&rest%100!==11?'Остался ':'Осталось ')+rest+' '+plural(rest,'прибыльный день','прибыльных дня','прибыльных дней'):'Дни набраны'))}
 const need=a.size*WIN_DAY;
 out.push(box('Дневной доход',a.tour?'Изменение капитала с 00:00 UTC.':'Изменение капитала с 00:00 UTC. Если к сбросу набрать '+usd(need,false,0)+' или больше, день станет прибыльным.',usd(day,true),a.tour?'':'/ '+usd(need,false,0),{t:a.tour?pct(day==null?null:day/a.size,true):whole(day/need),v:a.tour?0:day/need,c:'ok'},'good','','',!a.tour&&day>=need-1e-6?'День станет прибыльным через '+toReset:'До сброса '+toReset,tone(day)));
 return out;
}
function histCard(){
 const old=S.accounts.filter(a=>a.status!=='active').reverse();
 return card('История счетов',old.length?table(['Счёт','Этап','Итог','Причина','Закрыт',''],old.map(a=>{const r=a.banked+a.bal-a.size;return [label(a),stage(a).name,[usd(r,true),tone(r)],[a.reason,a.status==='failed'?'bad':''],when(a.closed),h('button',{on:()=>{statAcc=a.id;go('stats')}},'Статистика')]})):h('p',{class:'dim'},'Закрытых счетов пока нет.'));
}

// Обновление по месту: узлы остаются теми же, поэтому не сбиваются фокус, прокрутка и меню
function morph(o,n){
 if(o.nodeName!==n.nodeName||o.nodeType===1&&(o.dataset.key!==n.dataset.key||o.dataset.slot!==n.dataset.slot))return o.replaceWith(n);
 if(o.nodeType!==1){if(o.data!==n.data)o.data=n.data;return}
 for(const x of [...o.attributes])if(!n.hasAttribute(x.name))o.removeAttribute(x.name);
 for(const x of n.attributes)if(o.getAttribute(x.name)!==x.value)o.setAttribute(x.name,x.value);
 o.onclick=n.onclick;if(o.dataset.slot)return;
 const a=[...o.childNodes],b=[...n.childNodes];
 b.forEach((x,i)=>a[i]?morph(a[i],x):o.append(x));a.slice(b.length).forEach(x=>x.remove());
}

// ───────── кривая капитала с выбором участка ─────────
const ACCOUNT_RANGES=[
 {label:'1Ч',duration:3600000,title:'За час'},
 {label:'1Д',duration:DAY,title:'За сутки'},
 {label:'1Н',duration:7*DAY,title:'За неделю'},
 {label:'Всё',duration:Infinity,title:'Весь период'}
];

// Обрезаем линию на границах окна, не продолжая её до открытия счёта или через разрыв.
function equityAt(points,t){
 let l=0,r=points.length;
 while(l<r){const i=(l+r)>>1;if(points[i][0]<=t)l=i+1;else r=i}
 const prev=points[l-1],next=points[l];
 if(!prev)return null;
 if(prev[0]===t)return prev[1];
 if(!next||next[2]==='gap')return null;
 return prev[1]+(next[1]-prev[1])*(t-prev[0])/(next[0]-prev[0]);
}
function equityWindow(points,a,b){
 const result=points.filter(p=>p[0]>=a&&p[0]<=b);
 if(result[0]?.[0]!==a){const y=equityAt(points,a);if(y!=null)result.unshift([a,y])}
 if(result.at(-1)?.[0]!==b){const y=equityAt(points,b);if(y!=null)result.push([b,y])}
 return result;
}
function accountPeriod(acc,eq,t,duration){
 const history=(acc.curve||[]).filter(p=>p[2]!=='replay').sort((a,b)=>a[0]-b[0]);
 const last=history.at(-1),end=Math.max(t,last?.[0]??t);
 const from=duration===Infinity?Math.min(acc.created??history[0]?.[0]??end,end-1):end-duration;
 if(eq!=null){
  const value=+(acc.banked+eq-acc.size).toFixed(8);
  const gap=last&&end-last[0]>5000&&acc.positions.length;
  if(last?.[0]!==end||last[1]!==value)history.push([end,value,...(gap?['gap']:[])]);
 }
 return {from,end,points:equityWindow(history,from,end)};
}

// Масштаб зависит от наблюдаемого движения. Размер счёта подавлял мелкие просадки.
function equityScale(points){
 const ys=points.map(p=>p[1]),min=ys.length?Math.min(...ys):0,max=ys.length?Math.max(...ys):0;
 const pad=min===max?1:Math.max((max-min)*.08,.01);
 const raw=Math.max(.01,(max-min+2*pad)/4),ten=10**Math.floor(Math.log10(raw));
 const step=[1,2,2.5,5,10].find(k=>k*ten>=raw)*ten;
 const lo=Math.floor((min-pad)/step)*step,hi=Math.ceil((max+pad)/step)*step;
 return {lo,hi,step};
}

const Equity=(()=>{
 const W=1000,H=240,BH=56,MIN=.02;
 let acc=null,eq=null,range=ACCOUNT_RANGES.at(-1),period,win=[0,1],hover=null,v=null;
 const MON=['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'],two=n=>String(n).padStart(2,'0');
 const day=t=>{const d=new Date(t);return d.getUTCDate()+' '+MON[d.getUTCMonth()]};
 const time=(t,seconds=false)=>{const d=new Date(t);return two(d.getUTCHours())+':'+two(d.getUTCMinutes())+(seconds?':'+two(d.getUTCSeconds()):'')};
 const val=h('b'),of=h('small'),sub=h('p',{class:'dim'}),plot=svg(W,H,'','eqsvg'),mini=svg(W,BH,'','eqsvg'),ylab=h('div',{class:'ylab'}),xlab=h('div',{class:'xlab'}),line=h('i',{class:'vline',hidden:true}),dot=h('i',{class:'vdot',hidden:true}),tip=h('div',{class:'eqtip',hidden:true});
 for(const s of [plot,mini])s.firstChild.setAttribute('preserveAspectRatio','none');
 const segs=ACCOUNT_RANGES.map(r=>h('button',{title:r.title,on:()=>{range=r;win=[0,1];hover=null;refresh()}},r.label));
 const area=h('div',{class:'eqarea'},plot,line,dot,tip),sel=h('div',{class:'bsel'}),grips=[0,1].map(i=>h('button',{class:'grip',role:'slider','aria-label':i?'Конец участка':'Начало участка','aria-valuemin':'0','aria-valuemax':'100'},i?'›':'‹')),brush=h('div',{class:'brush'},mini,sel,...grips),t0=h('span'),t1=h('span');
 const el=h('section',{class:'card eqcard'},h('div',{class:'cardhead'},h('div',{},h('span',{class:'dim'},'Кривая капитала'),h('div',{class:'mval'},val,of),sub),h('div',{class:'seg'},...segs)),h('div',{class:'eqwrap'},area,ylab),xlab,brush,h('div',{class:'row dim btimes'},t0,t1));
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 // Прореживаем только при отрисовке: при увеличении берём исходные тики, а не миниатюру.
 function paths(points,a,b,lo,hi,ht){
  let line='',fill='',segment='',first;
  function close(){
   if(!segment)return;
   line+=segment+(segment.includes('L')?'':'l0 0');
   fill+=segment+'V'+ht+'H'+first+'Z';segment='';
  }
  for(const [t,y,source] of chartSamples(points,W,a,b)){
   const x=((t-a)/(b-a)*W).toFixed(1);
   if(source==='gap')close();
   if(!segment)first=x;
   segment+=(segment?'L':'M')+x+' '+(ht-(y-lo)/(hi-lo)*ht).toFixed(1);
  }
  close();
  return {line,fill};
 }
 function refresh(){
  const available=!catching&&acc.positions.every(p=>fresh(p.sym));
  period=accountPeriod(acc,available?eq:null,now(),range.duration);
  const {points,from,end}=period,{lo,hi}=equityScale(points);
  const preview=paths(points,from,end,lo,hi,BH);
  mini.firstChild.innerHTML='<path d="'+preview.fill+'" fill="#76ccff" fill-opacity=".12"/><path d="'+preview.line+'" fill="none" stroke="#76ccff" stroke-opacity=".7" vector-effect="non-scaling-stroke"/>';
  draw();
 }
 function draw(){
  const {from,end,points}=period,L=end-from,a=from+win[0]*L,b=from+win[1]*L;
  const p=win[0]===0&&win[1]===1?points:equityWindow(points,a,b);
  const {lo,hi,step}=equityScale(p);
  const ticks=[];for(let k=0;k<=Math.round((hi-lo)/step);k++)ticks.push(lo+k*step);
  const name=x=>{const s=acc.size+x;return step>=100?'$'+(s/1000).toLocaleString('ru-RU',{maximumFractionDigits:step%1000?step%100?2:1:0})+'K':usd(s,false,step%1?2:0)};
  const d=paths(p,a,b,lo,hi,H),chg=p.length?p.at(-1)[1]-p[0][1]:null,goal=goalOf(acc),got=gotOf(acc,eq);
  plot.firstChild.innerHTML='<defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#76ccff" stop-opacity=".28"/><stop offset="1" stop-color="#76ccff" stop-opacity="0"/></linearGradient></defs>'+ticks.map(x=>'<path d="M0 '+(H-(x-lo)/(hi-lo)*H).toFixed(1)+'H'+W+'" stroke="#1c2636" vector-effect="non-scaling-stroke"/>').join('')+'<path d="'+d.fill+'" fill="url(#eqg)"/><path d="'+d.line+'" fill="none" stroke="#76ccff" stroke-width="2" vector-effect="non-scaling-stroke"/>';
  ylab.replaceChildren(...(p.length?ticks:[]).map(x=>h('span',{style:'top:'+(100-(x-lo)/(hi-lo)*100).toFixed(2)+'%'},name(x))));
  const seconds=b-a<6*60000,stamp=t=>day(t)+' '+time(t,seconds)+' UTC';
  const labels=[0,1,2,3,4,5].map(i=>{
   const t=a+(b-a)*i/6;
   if(seconds&&i%2)return '';
   return b-a<36*3600000?time(t,seconds):day(t);
  });
  xlab.replaceChildren(...labels.map((x,i)=>h('span',{},x===labels[i-1]?'':x)));
  sel.style.left=win[0]*100+'%';sel.style.right=(1-win[1])*100+'%';
  grips.forEach((g,i)=>{g.style.left=win[i]*100+'%';g.setAttribute('aria-valuenow',Math.round(win[i]*100));g.setAttribute('aria-valuetext',stamp(i?b:a))});
  setText(t0,stamp(a));setText(t1,stamp(b));
  val.textContent=usd(chg,true);val.className=chg<0?'bad':'ok';of.textContent=goal?'/ '+usd(goal,false,0):'';
  const title=!p.length?'Нет данных за период':win[0]>0||win[1]<1?'Выбранный участок':range.title;
  sub.textContent=title+(goal?' · '+whole(got/goal)+' к цели этапа':'')+(acc.banked?' · с учётом прошлых этапов и выплат':'');
  segs.forEach((s,i)=>{const on=ACCOUNT_RANGES[i]===range;s.className=on?'on':'';s.setAttribute('aria-pressed',String(on))});
  v={a,b,p,lo,hi};point();
 }
 function point(){
  const t=v&&hover!=null?v.a+hover*(v.b-v.a):null,y=t==null?null:equityAt(v.p,t);
  line.hidden=dot.hidden=tip.hidden=y==null;if(y==null)return;
  const x=hover*100+'%';line.style.left=dot.style.left=x;dot.style.top=100-(y-v.lo)/(v.hi-v.lo)*100+'%';
  tip.replaceChildren(h('b',{},usd(acc.size+y)),h('span',{class:tone(y)},usd(y,true)),h('small',{},day(t)+' '+time(t,v.b-v.a<=3600000)+' UTC'));tip.style.left='clamp(0px,calc('+x+' - 66px),calc(100% - 132px))';
 }
 const spot=e=>{const r=area.getBoundingClientRect();hover=clamp((e.clientX-r.left)/r.width,0,1);point()};
 area.onpointermove=area.onpointerdown=spot;area.onpointerleave=area.onpointercancel=()=>{hover=null;point()};
 function move(i,x){win[i]=i?clamp(x,win[0]+MIN,1):clamp(x,0,win[1]-MIN);draw()}
 let drag=null;
 brush.onpointerdown=e=>{
  if(e.button)return;const r=brush.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,i=grips.indexOf(e.target);
  // мимо ручек: внутри участка двигаем его целиком, снаружи тянем ближнюю ручку
  const mode=i>=0?i:x<win[0]?0:x>win[1]?1:'all';drag={mode,x,w:[...win],r};if(i<0&&mode!=='all')move(mode,x);
  brush.setPointerCapture(e.pointerId);if(mode!=='all')grips[mode].focus({preventScroll:true});e.preventDefault();
 };
 brush.onpointermove=e=>{
  if(!drag)return;const x=(e.clientX-drag.r.left)/drag.r.width;if(drag.mode!=='all')return move(drag.mode,x);
  const d=clamp(x-drag.x,-drag.w[0],1-drag.w[1]);win=[drag.w[0]+d,drag.w[1]+d];draw();
 };
 brush.onpointerup=brush.onpointercancel=()=>drag=null;
 grips.forEach((g,i)=>g.onkeydown=e=>{const s={ArrowLeft:-.02,ArrowDown:-.02,ArrowRight:.02,ArrowUp:.02,Home:-1,End:1}[e.key];if(s){e.preventDefault();move(i,win[i]+s)}});
 return {el,update(a,e){if(acc!==a){acc=a;range=ACCOUNT_RANGES.at(-1);win=[0,1];hover=null}eq=e;refresh()}};
})();
function afterAccounts(){const s=$('page').querySelector('[data-slot=equity]'),a=current();if(!s||!a)return;if(Equity.el.parentNode!==s)s.append(Equity.el);Equity.update(a,equity(a))}
