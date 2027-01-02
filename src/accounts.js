
// ═════════ СТРАНИЦА «СЧЕТА» ═════════
const left=ms=>{const m=Math.max(0,Math.floor(ms/60000));return m>=1440?Math.floor(m/1440)+tr(' д ')+Math.floor(m%1440/60)+tr(' ч'):(m>=60?Math.floor(m/60)+tr(' ч '):'')+m%60+tr(' мин')};
const whole=x=>Math.min(100,Math.max(0,Math.floor((x||0)*100+1e-6)))+'%';
const plural=(n,a,b,c)=>I18n.lang==='en'?(n===1?a:c):n%10===1&&n%100!==11?a:n%10>1&&n%10<5&&(n%100<10||n%100>20)?b:c;
const goalOf=a=>stage(a).goal?a.size*stage(a).goal:0;
const gotOf=(a,e)=>e==null?null:e-a.size-closeCost(a);          // результат этапа после закрытия сделок
const share=a=>Math.max(0,a.bal-a.size)*(a.boost?.9:.8);
const canOpen=()=>!online?tr('Дождитесь связи с биржей'):live().filter(a=>!a.tour).length>=MAX_ACTIVE?tr('Можно держать не больше ')+MAX_ACTIVE+tr(' активных счетов'):null;
const openDemo=act(()=>{const w=canOpen();if(w)return w;if(S.remote)return ProfileSync.command({action:'demo'});createAccount('base',10000,{demo:true})});
function explain(title,text){const d=$('dialog');d.replaceChildren(h('h3',{},title),h('p',{},text),h('div',{class:'btns'},h('button',{class:'main',on:()=>d.close()},tr('Понятно'))));d.showModal()}

function pageAccounts(){
 const list=live(),a=current()||list[0]||null,e=a?equity(a):null;
 if(a&&S.active!==a.id)S.active=a.id;
 const main=a?[overviewHero(a,e,list),h('div',{class:'overview-grid'},h('div',{'data-slot':'equity'}),h('div',{class:'overview-side'},overviewGoals(a,e),overviewLimits(a,e)))]:
  h('section',{class:'hero'},h('div',{class:'rings'}),empty(tr('Активных счетов нет'),tr('Откройте челлендж или бесплатный демо-счёт на $10 000. Доллары виртуальные, цены настоящие.'),h('button',{class:'main',on:()=>go('new')},tr('＋ Новый челлендж')),h('button',{on:openDemo},tr('Открыть демо'))));
 return h('div',{class:'overview'},h('div',{class:'overview-caption dim'},tr('Ваш путь к Funded')),
  h('div',{class:'dashmain','data-key':a?a.id:'none'},main));
}
function overviewHero(a,e,list){
 const result=e==null?null:e-a.size,st=stage(a);
 return h('section',{class:'overview-hero'},h('peak-trail',{'data-slot':'trail'}),h('div',{class:'overview-info'},
  h('div',{class:'overview-account'},h('select',{class:'account-picker','aria-label':tr('Выбрать счёт'),value:a.id,onchange:event=>{S.active=event.target.value;save();document.activeElement?.blur();render()}},...list.map(x=>h('option',{value:x.id,selected:x===a},messageText(label(x))))),h('span',{class:'stage-badge'},tr(st.name)),h('button',{id:'accMore',class:'more3','aria-label':tr('Действия со счётом'),'aria-haspopup':'menu','aria-expanded':String(menuBtn?.id==='accMore'),on:event=>accMenu(event.currentTarget,a)},'•••')),
  h('div',{class:'overview-balance'},h('b',{},usd(e)),h('span',{class:tone(result)},usd(result,true)+(result==null?'':' ('+pct(result/a.size,true)+')')),h('small',{},tr('за этап'))),
  h('div',{class:'btns'},h('button',{class:'main',on:()=>{S.active=a.id;go('trade')}},tr('Торговать ↗')),h('button',{class:'outline',on:()=>go('new')},tr('＋ Новый челлендж'))),
  (a.paused||a.shield||a.boost)&&h('div',{class:'chips'},a.paused&&chip(tr('Пауза до 00:00 UTC'),'red'),a.shield&&chip(a.shieldUsed?tr('Защита использована'):tr('Защита есть')),a.boost&&chip(tr('Доля 90%')))));
}
function overviewHeading(title,path){
 const image=svg(24,24,'<path d="'+path+'" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>','overview-icon');
 image.setAttribute('aria-hidden','true');return h('h2',{},image,title);
}
function overviewGoals(a,e){
 const goal=goalOf(a),got=gotOf(a,e),st=stage(a),remaining=Math.max(0,st.days-a.days);
 const row=(name,value)=>h('div',{class:'row'},h('span',{},name),h('span',{},value));
 if(a.tour)return h('section',{class:'card overview-goals'},h('h2',{},tr('Цели турнира')),h('div',{class:'goal-block'},row(tr('Результат'),usd(e==null?null:e-a.size,true)),row(tr('Закрыто сделок'),String(a.hist.length)),row(tr('До финиша'),left(a.ends-now()))));
 return h('section',{class:'card overview-goals'},h('div',{class:'cardhead'},overviewHeading(tr('Цели этапа'),'M4 22V3M4 4c5-4 9 4 16 0v11c-7 4-11-4-16 0'),h('button',{class:'text-btn',on:()=>go('rules')},tr('Правила ↗'))),
  goal?h('div',{class:'goal-block'},row(tr('Прибыль'),usd(got)+tr(' из ')+usd(goal,false,0)),bar(got==null?0:got/goal,'good'),row(tr('Осталось ')+usd(got==null?null:Math.max(0,goal-got)),h('b',{class:'ok'},got==null?'—':whole(got/goal)))):
   h('div',{class:'goal-block'},row(tr('Статус'),isFunded(a)?'Funded':tr(st.name)),h('p',{class:'dim'},a.demo?tr('Тренировочный счёт'):messageText(payoutState(a))||tr('Доступно к выводу ')+usd(share(a))),!a.demo&&isFunded(a)&&h('button',{class:'main',on:act(()=>payout(a))},a.remote?tr('Запросить выплату'):tr('Вывести прибыль'))),
  h('div',{class:'goal-block'},row(tr('Прибыльные дни'),a.days+tr(' из ')+st.days),h('div',{class:'day-progress'},...Array.from({length:Math.max(1,st.days)},(_,i)=>h('i',{class:i<a.days?'done':''}))),h('small',{},remaining?tr('Ещё {count} {days} от {amount}',{count:remaining,days:plural(remaining,tr('день'),tr('дня'),tr('дней')),amount:usd(a.size*WIN_DAY,false,0)}):tr('Условие выполнено'))));
}
function overviewLimits(a,e){
 const pl=plan(a),lost=e==null?null:Math.max(0,a.dayStart-e),totalLost=e==null?null:Math.max(0,(pl.trail?a.hwm:a.size)-e),totalCap=(pl.trail?a.hwm:a.size)-totalStop(a);
 const line=(name,value,cap)=>h('div',{class:'limit-block'},h('div',{class:'row'},h('span',{},name),h('span',{},h('b',{class:value>0?'bad':''},usd(value==null?null:value>0?-value:0)), tr(' из ')+usd(cap,false,0))),bar(value==null?0:value/cap,'red'));
 return h('section',{class:'card overview-limits'},overviewHeading(tr('Лимиты просадки'),'M12 2c3 3 6 3 9 4v6c0 5-4 8-9 10-5-2-9-5-9-10V6c3-1 6-1 9-4Z'),pl.daily&&line(tr('За день'),lost,a.size*pl.daily),line(pl.trail?tr('От максимума'):tr('За весь этап'),totalLost,totalCap),h('div',{class:'row reset-row'},h('span',{},tr('◷ До сброса дня')),h('b',{},left((Math.floor(now()/DAY)+1)*DAY-now()))));
}
function accCard(a,on){
 const e=equity(a),st=stage(a),goal=goalOf(a),res=e==null?null:e-a.size;
 const [name,part,text]=a.tour?[tr('До финиша'),1-(a.ends-now())/604800000,left(a.ends-now())]:goal?[tr('Прогресс'),gotOf(a,e)/goal,whole(gotOf(a,e)/goal)]:[tr('Дни до вывода'),a.days/st.days,a.days+tr(' из ')+st.days];
 return h('button',{class:'acc'+(on?' on':''),'data-key':a.id,'aria-pressed':String(on),on:()=>{S.active=a.id;save();render()}},
  h('span',{class:'row'},chip(a.demo?tr('Демо'):a.tour?tr('Неделя'):tr('Челлендж'),'blue'),chip(tr(st.name))),
  h('b',{class:'sum'},usd(e,false,0)),h('span',{class:'name'},(a.demo?tr('Демо · '):'')+tr(plan(a).name)+' · $'+a.size/1000+'K'),
  h('span',{class:'row'},h('b',{class:tone(res)},usd(res,true)),h('small',{},a.tour?tr('за неделю'):tr('за этап'))),bar(part,'good'),
  h('span',{class:'row'},h('small',{},name),h('small',{},text)));
}
function strip(a,e){
 const goal=goalOf(a),got=gotOf(a,e),funded=isFunded(a)&&!a.demo,midnight_=(Math.floor(now()/DAY)+1)*DAY;
 const cell=(k,v,c)=>h('div',{class:'cell'},h('small',{},k),h('b',{class:c||''},v));
 return h('section',{class:'strip'},
  h('div',{class:'who'},h('h1',{},(a.demo?tr('Демо · '):'')+tr(plan(a).name)+' · $'+a.size/1000+'K'),h('small',{},tr('Крипто · бессрочные контракты')),
   (a.paused||a.shield||a.boost)&&h('div',{class:'chips'},a.paused&&chip(tr('Пауза до 00:00 UTC'),'red'),a.shield&&chip(a.shieldUsed?tr('Защита использована'):tr('Защита есть')),a.boost&&chip(tr('Доля 90%')))),
  cell(tr('Баланс'),usd(a.bal)),
  a.tour?cell(tr('До финиша'),left(a.ends-now())):goal?cell(tr('До цели'),got==null?'—':got>=goal-1e-6?tr('Цель взята'):usd(goal-got)):cell(tr('Ваша доля прибыли'),usd(share(a))),
  cell(tr('Сброс дня'),left(midnight_-now())),
  h('div',{class:'btns'},h('button',{id:'accMore',class:'more3','aria-label':tr('Действия со счётом'),'aria-haspopup':'menu','aria-expanded':String(menuBtn?.id==='accMore'),on:ev=>accMenu(ev.currentTarget,a)},'•••'),
   funded&&h('button',{on:act(()=>payout(a))},a.remote?tr('Запросить выплату'):tr('Вывести')),h('button',{class:'tradeBtn',on:()=>{S.active=a.id;go('trade')}},tr('Торговать ↗'))));
}
function accMenu(btn,a){
 const it=(t,fn,c='')=>h('button',{role:'menuitem',class:c,on:()=>{closeMenu();fn()}},t);
 if(menuBtn!==btn)$('accMenu').replaceChildren(it(tr('Статистика счёта'),()=>{statAcc=a.id;go('stats')}),it(tr('Правила'),()=>go('rules')),h('hr'),
  it(tr('Закрыть счёт'),()=>ask(tr('Закрыть счёт ')+messageText(label(a))+'?',tr('Позиции закроются по рынку, вернуть счёт нельзя.'),tr('Закрыть счёт'),()=>{if(S.remote)return ProfileSync.command({action:'close_account',account_id:a.id});const w=tradeBlock({...a,paused:false},...a.positions.map(p=>p.sym));if(w)return w;finish(a,'closed','Закрыт вручную')}),'bad'));
 toggleMenu(btn,$('accMenu'));
}
function progress(a,e){
 const all=plan(a).stages,n=all.length,i=a.stage,st=all[i],goal=goalOf(a),part=a.tour?1-(a.ends-now())/604800000:Math.min(goal?Math.max(0,gotOf(a,e)||0)/goal:1,st.days?a.days/st.days:1);
 const fill=100*((i+.5)/n+Math.min(1,Math.max(0,part))*(i<n-1?1:.5)/n),days=st.days+' '+plural(st.days,tr('прибыльный день'),tr('прибыльных дня'),tr('прибыльных дней'));
 const text=a.tour?tr('Обойти свой лучший результат до конца недели'):goal?tr(st.name)+tr(': заработать ')+usd(goal,false,0)+tr(' и набрать ')+days:a.demo?tr('Этапы пройдены. На демо-счёте вывода нет'):messageText(payoutState(a))||tr('Вывод доступен: ')+cash(share(a));
 return h('section',{class:'card prog'},h('div',{class:'progtitle'},h('h2',{},tr('Прогресс')),h('span',{class:'dim'},text)),
  h('div',{class:'steps',style:'--n:'+n},h('i',{class:'track'},h('i',{style:'width:'+fill.toFixed(1)+'%'})),
   ...all.map((s,k)=>h('div',{class:'step'+(k<i?' done':k===i?' on':''),'aria-current':k===i?'step':null},h('span',{'aria-hidden':'true'},k<i?'✓':'◒'),h('b',{},tr(s.name))))));
}
function metrics(a,e){
 const pl=plan(a),st=stage(a),goal=goalOf(a),got=gotOf(a,e),stop=totalStop(a),day=e==null?null:e-a.dayStart,toReset=left((Math.floor(now()/DAY)+1)*DAY-now()),out=[];
 const box=(title,help,value,of,p,cls,lo,hi,foot,vc='')=>h('section',{class:'card metric'},h('div',{class:'mhead'},h('span',{},title),h('button',{class:'q','aria-label':tr('Что такое «{title}»',{title}),on:()=>explain(title,help)},'?')),
  h('div',{class:'mval'},h('b',{class:vc},value),of&&h('small',{},of)),h('div',{class:'mpct '+(p.c||'')},p.t),bar(p.v,cls),h('div',{class:'row dim'},h('span',{},lo||''),h('span',{},hi||'')),h('p',{class:'dim'},foot));
 if(pl.daily){const cap=a.size*pl.daily,lost=e==null?null:Math.max(0,-day);out.push(box(tr('Дневная просадка'),tr('Сколько капитал потерял с 00:00 UTC. Если потеря дойдёт до лимита, счёт будет провален (защита спасает один раз).'),usd(lost==null?null:lost>0?-lost:0),'/ '+usd(cap,false,0),{t:whole(lost/cap),v:lost/cap,c:lost>0?'bad':''},'red',tr('Использовано'),tr('Лимит'),tr('До сброса ')+toReset,lost>0?'bad':''))}
 else{const room=a.hwm-stop,lost=e==null?null:Math.max(0,a.hwm-e);out.push(box(tr('Просадка от максимума'),tr('Лимит идёт за максимумом капитала вверх и назад не опускается. При касании счёт будет провален.'),usd(lost),'/ '+usd(room,false,0),{t:whole(lost/room),v:lost/room,c:lost/room>=.7?'bad':''},lost/room>=.7?'red':'risk',tr('Использовано'),tr('Лимит'),tr('Максимум ')+usd(a.hwm)))}
 // середина полосы: стартовый размер, слева стоп, справа цель
 const top=goal?a.size+goal:Math.max(a.hwm,a.size*1.01),mid=stop<a.size?a.size:null,pos=e==null?0:mid==null?(e-stop)/(top-stop):e<mid?.5*(e-stop)/(mid-stop):.5+.5*(e-mid)/(top-mid);
 out.push(box(tr('Торговый баланс'),tr('Баланс вместе с открытыми сделками по цене немедленного закрытия. Слева на полосе уровень, на котором счёт будет провален, справа ')+(goal?tr('цель этапа.'):tr('максимум капитала.'))+(mid==null?'':tr(' Середина полосы: стартовый размер счёта.'))+(goal?tr(' Процент показывает путь к цели за вычетом комиссии закрытия.'):''),usd(e),'',{t:goal?whole(got/goal):pct(e==null?null:e/a.size-1,true),v:pos,c:goal?'ok':tone(e-a.size)},'mix',tr('Стоп ')+usd(stop,false,0),goal?tr('Цель ')+usd(top,false,0):tr('Максимум ')+usd(a.hwm,false,0),usd(e==null?null:e-a.size,true)+tr(' к старту')));
 if(a.tour)out.push(box(tr('Сделки'),tr('Закрытые сделки на турнирном счёте.'),String(a.hist.length),tr('закрыто'),{t:whole(a.hist.length?a.hist.filter(t=>t.net>0).length/a.hist.length:0),v:a.hist.length?a.hist.filter(t=>t.net>0).length/a.hist.length:0,c:'ok'},'good',tr('Прибыльных'),'',tr('Открыто позиций: ')+a.positions.length));
 else{const rest=Math.max(0,st.days-a.days);out.push(box(tr('Прибыльные дни'),tr('День засчитывается в 00:00 UTC, если за сутки капитал вырос хотя бы на 0,5% стартового размера. Дни не обязаны идти подряд.'),String(a.days),tr('из ')+st.days,{t:whole(a.days/st.days),v:a.days/st.days,c:'ok'},'good','','',rest?(rest%10===1&&rest%100!==11?tr('Остался '):tr('Осталось '))+rest+' '+plural(rest,tr('прибыльный день'),tr('прибыльных дня'),tr('прибыльных дней')):tr('Дни набраны')))}
 const need=a.size*WIN_DAY;
 out.push(box(tr('Дневной доход'),a.tour?tr('Изменение капитала с 00:00 UTC.'):tr('Изменение капитала с 00:00 UTC. Если к сбросу набрать ')+usd(need,false,0)+tr(' или больше, день станет прибыльным.'),usd(day,true),a.tour?'':'/ '+usd(need,false,0),{t:a.tour?pct(day==null?null:day/a.size,true):whole(day/need),v:a.tour?0:day/need,c:'ok'},'good','','',!a.tour&&day>=need-1e-6?tr('День станет прибыльным через ')+toReset:tr('До сброса ')+toReset,tone(day)));
 return out;
}
function pageAccountHistory(){
 const old=S.accounts.filter(a=>a.status!=='active').reverse();
 return [h('div',{class:'profile-heading'},h('h1',{},tr('История счетов')),
  h('button',{on:backToProfile},tr('← В профиль'))),
  card(null,old.length?table([tr('Счёт'),tr('Этап'),tr('Итог'),tr('Причина'),tr('Закрыт'),''],old.map(a=>{const r=a.banked+a.bal-a.size;return [messageText(label(a))+(a.origin==='gift'?tr(' · Бесплатно'):a.origin==='reset'?tr(' · Сброс этапа'):''),tr(stage(a).name),[usd(r,true),tone(r)],[messageText(a.reason),a.status==='failed'?'bad':''],when(a.closed),h('button',{on:()=>{statAcc=a.id;go('stats')}},tr('Статистика'))]})):h('p',{class:'dim'},tr('Закрытых счетов пока нет.')))];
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
const Equity=(()=>{
 const tr=globalThis.tr??(s=>s);
 const W=1000,H=240,BH=56,MIN=.02,RANGES=[['1h',tr('1Ч'),tr('За час')],['1d',tr('1Д'),tr('За день')],['1w',tr('1Н'),tr('За неделю')],['all',tr('Всё'),tr('Весь период')]];
 let acc=null,eq=null,range='all',win=[0,1],hover=null,v=null,model=null,signature='';
 const MON=[tr('янв'),tr('фев'),tr('мар'),tr('апр'),tr('мая'),tr('июн'),tr('июл'),tr('авг'),tr('сен'),tr('окт'),tr('ноя'),tr('дек')],two=n=>String(n).padStart(2,'0');
 const day=t=>{const d=new Date(t);return globalThis.I18n?.lang==='en'?MON[d.getUTCMonth()]+' '+d.getUTCDate():d.getUTCDate()+' '+MON[d.getUTCMonth()]},time=t=>{const d=new Date(t);return two(d.getUTCHours())+':'+two(d.getUTCMinutes())};
 const val=h('b'),of=h('small'),sub=h('p',{class:'dim'}),plot=svg(W,H,'','eqsvg'),mini=svg(W,BH,'','eqsvg'),ylab=h('div',{class:'ylab'}),xlab=h('div',{class:'xlab'}),line=h('i',{class:'vline',hidden:true}),dot=h('i',{class:'vdot',hidden:true}),tip=h('div',{class:'eqtip',hidden:true});
 for(const s of [plot,mini])s.firstChild.setAttribute('preserveAspectRatio','none');
 const segs=RANGES.map(([k,t,name])=>h('button',{'aria-label':name,on:()=>{range=k;win=[0,1];refresh()}},t));
 const area=h('div',{class:'eqarea'},plot,line,dot,tip),sel=h('div',{class:'bsel'}),grips=[0,1].map(i=>h('button',{class:'grip',role:'slider','aria-label':i?tr('Конец участка'):tr('Начало участка'),'aria-valuemin':'0','aria-valuemax':'100'},i?'›':'‹')),brush=h('div',{class:'brush'},mini,sel,...grips),t0=h('span'),t1=h('span');
 const el=h('section',{class:'card eqcard'},h('div',{class:'cardhead'},h('div',{},h('span',{class:'dim'},tr('Кривая капитала')),h('div',{class:'mval'},val,of),sub),h('div',{class:'seg'},...segs)),h('div',{class:'eqwrap'},area,ylab),xlab,brush,h('div',{class:'row dim btimes'},t0,t1));
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 const path=(p,a,b,lo,hi,ht)=>p.map((q,i)=>(i&&q[2]!=='gap'?'L':'M')+((q[0]-a)/Math.max(1,b-a)*W).toFixed(1)+' '+(ht-(q[1]-lo)/(hi-lo)*ht).toFixed(1)).join('');
 const fills=(p,a,b,lo,hi,ht)=>{
  const segments=[];for(const q of p){if(!segments.length||q[2]==='gap')segments.push([]);segments.at(-1).push(q)}
  return segments.map(s=>'<path d="'+path(s,a,b,lo,hi,ht)+'V'+ht+'H'+((s[0][0]-a)/Math.max(1,b-a)*W).toFixed(1)+'Z" fill="url(#eqg)"/>').join('');
 };
 const updateKey=()=>[acc.id,range,Math.floor(now()/60000),acc.bal,acc.banked,acc.hist.length,acc.positions.length,acc.stage,acc.status].join('/');
 function refresh(){
  const t=now();if(t>=nextMskDay)recordMskOpen(t);
  model=capitalCurve(acc,range,t);signature=updateKey();draw();
 }
 function draw(){
  if(!acc||!model)return;
  const all=model.points.map(([t,value,source])=>[t,value-acc.size,...(source? [source]:[])]),end=model.until,from=model.start;
  if(model.activation)all.unshift([from,model.activation[1]-acc.size]);
  const r=RANGES.find(x=>x[0]===range),L=end-from,a=from+win[0]*L,b=from+win[1]*L,p=curveWindow(all,a,b),full=all;
  const ys=p.map(q=>q[1]);let lo=ys.length?Math.min(...ys):0,hi=ys.length?Math.max(...ys):0;const least=acc.size*.015,pad=Math.max((hi-lo)*.08,(least-(hi-lo))/2);lo-=pad;hi+=pad;
  const raw=(hi-lo)/4,ten=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].find(k=>k*ten>=raw-1e-9)*ten;lo=Math.floor(lo/step+1e-9)*step;hi=Math.ceil(hi/step-1e-9)*step;
  const ticks=[];for(let k=0;k<=Math.round((hi-lo)/step);k++)ticks.push(lo+k*step);
  const name=x=>{const s=acc.size+x;return step>=100?'$'+(s/1000).toLocaleString(globalThis.I18n?.locale??'ru-RU',{maximumFractionDigits:step%1000?step%100?2:1:0})+'K':usd(s,false,step%1?2:0)};
  const d=path(p,a,b,lo,hi,H),selected=win[0]>0||win[1]<1,first=curveValue(all,a),last=curveValue(all,b),chg=selected?(first==null||last==null?null:balanceChange(last,first)):model.change,goal=goalOf(acc),got=gotOf(acc,eq);
  plot.firstChild.innerHTML='<defs><linearGradient id="eqg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="'+H+'"><stop offset="0" stop-color="#d0fa38" stop-opacity=".28"/><stop offset="1" stop-color="#d0fa38" stop-opacity="0"/></linearGradient></defs>'+ticks.map(x=>'<path d="M0 '+(H-(x-lo)/(hi-lo)*H).toFixed(1)+'H'+W+'" stroke="#30332b" vector-effect="non-scaling-stroke"/>').join('')+fills(p,a,b,lo,hi,H)+'<path d="'+d+'" fill="none" stroke="#d0fa38" stroke-width="2" vector-effect="non-scaling-stroke"/>';
  ylab.replaceChildren(...ticks.map(x=>h('span',{style:'top:'+(100-(x-lo)/(hi-lo)*100).toFixed(2)+'%'},name(x))));
  const wall=t=>model.utc?t:mskWall(t),near=b-a<36*3600000;xlab.replaceChildren(...[0,1,2,3,4,5].map(i=>{const t=wall(a+(b-a)*i/6);return near?time(t):day(t)}).map((x,i,m)=>h('span',{},x===m[i-1]?'':x)));
  const fy=full.map(q=>q[1]);let fl=fy.length?Math.min(...fy):0,fh=fy.length?Math.max(...fy):0;const fp=Math.max((fh-fl)*.15,acc.size*.002);fl-=fp;fh+=fp;const fd=path(full,from,end,fl,fh,BH);
  mini.firstChild.innerHTML=fills(full,from,end,fl,fh,BH)+'<path d="'+fd+'" fill="none" stroke="#d0fa38" stroke-opacity=".7" vector-effect="non-scaling-stroke"/>';
  sel.style.left=win[0]*100+'%';sel.style.right=(1-win[1])*100+'%';
  const when=model.utc?utcWhen:statsWhen;
  grips.forEach((g,i)=>{g.style.left=win[i]*100+'%';g.setAttribute('aria-valuenow',Math.round(win[i]*100));g.setAttribute('aria-valuetext',when(i?b:a))});
  setText(t0,when(a));setText(t1,when(b));
  val.textContent=usd(chg,true);val.className=chg<0?'bad':'ok';of.textContent=goal?'/ '+usd(goal,false,0):'';
  sub.textContent=(selected?tr('Выбранный участок'):r[2])+(goal?' · '+whole(got/goal)+tr(' к цели этапа'):'')+(acc.banked?tr(' · с учётом прошлых этапов и выплат'):'');sub.title=model.warnings.join(' ');
  segs.forEach((s,i)=>{const on=RANGES[i][0]===range;s.className=on?'on':'';s.setAttribute('aria-pressed',String(on))});
  v={a,b,p,lo,hi};point();
 }
 function point(){
  const on=hover!=null&&v;line.hidden=dot.hidden=tip.hidden=!on;if(!on)return;
  const t=v.a+hover*(v.b-v.a),q=curveHover({...model,points:model.points.filter(p=>p[0]>=v.a&&p[0]<=v.b)},t);
  if(!q){line.hidden=dot.hidden=tip.hidden=true;return}
  const y=q[1]-acc.size,x=100*clamp((q[0]-v.a)/Math.max(1,v.b-v.a),0,1)+'%';line.style.left=dot.style.left=x;dot.style.top=100-(y-v.lo)/(v.hi-v.lo)*100+'%';
  tip.replaceChildren(h('b',{},usd(q[1])),h('span',{class:tone(y)},usd(y,true)),h('small',{},(model.utc?utcWhen:statsWhen)(q[0])));tip.style.left='clamp(0px,calc('+x+' - 66px),calc(100% - 132px))';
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
 return {el,update(a,e){
  if(acc!==a){acc=a;range='all';win=[0,1];hover=null;signature=''}eq=e;
  const key=updateKey();
  if(key!==signature){signature=key;refresh()}
 }};
})();
function afterAccounts(){
 const s=$('page').querySelector('[data-slot=equity]'),a=current();if(!s||!a)return;
 if(Equity.el.parentNode!==s)s.append(Equity.el);Equity.update(a,equity(a));
 const trail=$('page').querySelector('peak-trail');
 if(trail){const goal=goalOf(a),got=gotOf(a,equity(a));trail.setStage(isFunded(a)?'funded':a.stage===0?'stage1':'stage2',goal&&got!=null?got/goal:0,{animate:false})}
}
