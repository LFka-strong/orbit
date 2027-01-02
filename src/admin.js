// The desk is not part of the trader's state, local storage or WebSocket updates.
const AdminDesk=(()=>{
 const api='/api/trading/admin';
 const time=new Intl.DateTimeFormat(I18n.locale,{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const title=(user)=>user.name||tr('Без имени');
 const fmt=value=>value==null?'—':Number(value).toLocaleString(I18n.locale,{maximumFractionDigits:16});
 const money=value=>value==null?'—':usd(Number(value),true,Number(value)!==0&&Math.abs(Number(value))<.01?8:2);
 const pairName=s=>s.endsWith('USDT')?coinOf(s)+'/USDT':s;
 const button=(text,on,props={})=>h('button',{type:'button',on,...props},text);
 const icon=path=>svg(24,24,'<path d="'+path+'" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>','desk-icon');
 const two=(main,sub)=>h('div',{class:'desk-two'},main,sub&&h('small',{class:'dim'},sub));
 const pnl=net=>h('b',{class:tone(Number(net))},money(net));
 function stamp(at){
  if(!at)return '—';
  const [day,clock]=time.format(new Date(at)).split(', ');
  return two(clock,day);
 }
 function elapsed(seconds){
  const n=Math.max(0,Math.floor(seconds)),pad=x=>String(x).padStart(2,'0');
  return (n>=86400?tr('{days} д ',{days:Math.floor(n/86400)}):'')+pad(Math.floor(n/3600)%24)+':'+pad(Math.floor(n/60)%60)+':'+pad(n%60);
 }
 let root,body,search,request,selected,query='',usersPage=1,tradePage=1,mode='closed',account='',pairFilter='';
 const screens={dashboard:tr('Сводка'),users:tr('Пользователи'),positions:tr('Открытые позиции'),access:tr('Роли и доступ'),system:tr('Состояние системы'),reviews:tr('Антифрод'),finance:tr('Финансы'),support:tr('Поиск для поддержки')};
 let monitor,screen='dashboard',direction=1,period='day',offset=0,metric='closures';
 const reviewStart=()=>({page:1,state:'',kind:'',item:''});
 let reviewView=reviewStart();
 let section='accounts',cardAccount='',range='all',walletPage=1;
 function suspend(){
  monitor?.stop();monitor=null;
  request?.abort();request=null;
  root?.replaceChildren();root=body=search=null;
 }
 function leave(){
  suspend();reviewView=reviewStart();selected=null;screen='dashboard';direction=1;period='day';offset=0;metric='closures';
  query=account=pairFilter=cardAccount='';usersPage=tradePage=walletPage=1;
 }
 function back(){
  if(!selected&&(screen==='dashboard'||screen==='support'))return go('profile');
  if(!TG&&(history.state?.deskDetail||history.state?.deskScreen))return history.back();
  if(selected)selected=null;else screen='dashboard';
  mount();
 }
 function show(next){
  if(!TG)history.pushState({...history.state,deskScreen:next,deskDetail:false},'');
  if(next==='reviews')reviewView=reviewStart();
  screen=next;mount();
 }
 function detail(person,tab='accounts',id=''){
  if(!TG)history.pushState({...history.state,deskScreen:screen,deskDetail:true},'');
  selected=person;tradePage=1;mode=person.trades||!person.positions?'closed':'open';
  section=tab;range='all';walletPage=1;cardAccount=id;account=pairFilter='';
  mount();
 }
 addEventListener('popstate',()=>{
  if(!root||TG||history.state?.deskDetail)return;
  selected=null;screen=history.state?.deskScreen||'dashboard';mount();
 });
 function mount(){
  monitor?.stop();monitor=null;
  request?.abort();request=null;
  const role=TelegramAuth.role();
  if(role==='support'){selected=null;screen='support'}
  else if(screen==='support'||(screen==='access'||screen==='finance')&&role!=='owner')screen='dashboard';
  const backBtn=button(selected?'← '+screens[screen]:screen==='dashboard'||screen==='support'?tr('← В профиль'):tr('← Сводка'),back,{class:'desk-back'});
  const refresh=button([icon('M20 5v6h-6 M20 11a8 8 0 1 0-2 7'), tr('Обновить')],()=>load(),{class:'desk-refresh'});
  const top=h('div',{class:'desk-bar'},backBtn,h('span',{class:'dim'},role==='owner'?tr('Владелец'):role==='support'?tr('Поддержка'):tr('Только просмотр')),refresh);
  const heading=h('div',{class:'desk-title'},h('h1',{},selected?title(selected):screens[screen]),
   selected?h('span',{class:'desk-id'},'TG ID '+selected.telegramId):null);
  body=h('div',{class:'desk-body','aria-live':'polite'});
  search=null;
  if(!selected&&screen==='dashboard')heading.append(h('div',{class:'dash-actions'},
   role==='owner'&&button(screens.finance,()=>show('finance'),{class:'dash-finance'}),
   button(screens.reviews,()=>show('reviews'),{class:'dash-reviews'}),
   button(screens.system,()=>show('system'),{class:'dash-system'}),
   role==='owner'&&button(screens.access,()=>show('access'),{class:'dash-access'}),
   button(screens.positions,()=>show('positions'),{class:'dash-positions'}),
   button(tr('Пользователи →'),()=>show('users'),{class:'main dash-users'})));
  if(!selected&&screen==='users'){
   search=h('input',{type:'search',placeholder:tr('Имя или Telegram ID'),value:query,maxLength:80,'aria-label':tr('Имя или Telegram ID')});
   const form=h('form',{class:'desk-search',onsubmit:e=>{
    e.preventDefault();query=search.value.trim();usersPage=1;load();
   }},icon('M17 17l5 5 M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0'),search,h('button',{type:'submit'},tr('Найти')));
   search.oninput=()=>{if(!search.value&&query){query='';usersPage=1;load()}};
   heading.append(form);
  }
  root.replaceChildren(top,heading,body);
  if(!selected&&screen==='positions')monitor=positionMonitor();
  if(!selected&&screen==='finance')monitor=adminFinance({api,body,denied,button,two,grid,stamp,msk,fmt,actor:TelegramAuth.actor()});
  if(!selected&&screen==='reviews')monitor=adminReviews({api,body,denied,button,two,grid,stamp,msk,pairName,fmt,pnl,priceText,elapsed,tradeTable,
   view:reviewView,owner:role==='owner',actor:TelegramAuth.actor(),openProfile:p=>detail(p,'accounts',p.accountId)});
  if(!selected&&screen==='system')monitor=systemMonitor({api,body,denied,msk});
  if(!selected&&(screen==='access'||screen==='support')){
   monitor=adminAccess({api,body,denied,button,two,grid,stamp,title,support:screen==='support',actor:TelegramAuth.actor()});
  }
  scrollTo(0,0);load();
 }
 function page(){
  if(!root){root=h('section',{class:'desk'});mount()}
  return root;
 }
 function denied(){
  leave();go('profile');TelegramAuth.load();toast(tr('Доступ к панели закрыт'),'bad');
 }
 async function load(){
  if(monitor)return monitor.refresh();
  request?.abort();
  const controller=request=new AbortController();
  const overview=!selected&&screen==='dashboard';
  const card=selected&&section!=='trades';
  const params=new URLSearchParams(overview?{period,offset}:{page:selected?tradePage:usersPage});
  if(card){
   params.set('section',section);params.set('period',range);params.set('page',walletPage);
   if(section==='accounts'&&cardAccount)params.set('account',cardAccount);
  }else if(selected){
   params.set('state',mode);
   if(account)params.set('account',account);
   if(pairFilter)params.set('pair',pairFilter);
  }else if(screen==='users'&&query)params.set('q',query);
  const path=api+(overview?'/dashboard':selected?'/users/'+selected.telegramId+(card?'':'/trades'):'/users')+'?'+params;
  const tabs=selected?[cardTabs()]:[];
  body.replaceChildren(...tabs,h('p',{class:'desk-empty dim'},tr('Загрузка…')));
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(path,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(request!==controller)return;
   if(response.status===401||response.status===403){
    return denied();
   }
   if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();
   if(request!==controller)return;
   if(selected&&data.profile.telegramId!==selected.telegramId)throw Error('Unexpected profile');
   if(selected){
    selected=data.profile;
    root.querySelector('h1').textContent=title(selected);
   }
   const parts=overview?dashboard(data):card?personCard(data):selected?journal(data):directory(data);
   if(card&&data.management&&TelegramAuth.role()==='owner'){
    const chosen=section==='accounts'&&data.accounts.find(a=>a.id===cardAccount);
    parts.splice(1,0,adminOperations({api,data,chosen,button,denied,signal:controller.signal,complete:result=>{
     if(result?.account){section='accounts';cardAccount=result.account}
     if(result)toast(tr('Действие выполнено · TG ID {id}',{id:data.profile.telegramId}),'ok');
     load();
    }}));
   }
   body.replaceChildren(...tabs,...parts);
  }catch(error){
   if(request!==controller)return;
   body.replaceChildren(...tabs,h('div',{class:'desk-empty'},h('p',{},tr('Не удалось загрузить данные.')),button(tr('Повторить'),()=>load())));
  }finally{clearTimeout(timer)}
 }
 const msk=t=>time.format(new Date(t));
 const warning=.10;
 const priceText=value=>value==null?'—':fmt(Number(value).toPrecision(12));
 const room=r=>r?Math.min(r.daily?.fraction??Infinity,r.total.fraction):Infinity;
 function positionGroup(item){
  const {risk,accountId,telegramId}=item;
  const open=()=>detail(item,'accounts',accountId);
  const plan=(item.demo?tr('Демо'):tr(PLANS[item.plan]?.name||item.plan))+' · '+cash(Number(item.size))+' · '+accountId.slice(0,8);
  const near=room(risk)<=warning;
  function remaining(limit,label){
   const warn=limit&&limit.fraction<=warning;
   const amount=limit?usd(limit.usd)+' · '+pct(limit.fraction):risk?tr('Нет лимита'):'—';
   return two(h('b',{class:warn?'live-warn':''},amount),label+(warn?tr(' · Риск'):''));
  }
  const header=h('div',{class:'live-head'},
   two(h('b',{},title(item)),'TG ID '+telegramId),
   two(h('b',{},plan),risk?tr('Снимок в {time} МСК',{time:msk(risk.at).split(', ').pop()}):tr('Нет снимка')),
   remaining(risk?.daily,tr('Дневной запас')),remaining(risk?.total,tr('Общий запас')));
  const rows=item.positions.map(p=>{
   const mark=risk?.marks[p.id],long=p.side===1;
   return {action:open,cells:[
    button([pairName(p.pair),h('small',{class:long?'ok':'bad'},long?tr('Лонг'):tr('Шорт'))],
     e=>{e.stopPropagation();open()},{class:'live-pair','data-position':p.id,'aria-label':tr('{pair} · Открыть счёт {id}',{pair:pairName(p.pair),id:accountId.slice(0,8)})}),
    fmt(p.qty)+' '+coinOf(p.pair),priceText(p.entry),
    two(priceText(mark?.last),mark&&(long?'Bid ':'Ask ')+priceText(mark.exit)),
    mark?fmt(+mark.leverage.toFixed(2))+'×':'—',feeAmount(+p.margin),priceText(p.tp),priceText(p.sl),mark?pnl(mark.pnl):'—'
   ]};
  });
  return h('section',{class:'live-account'+(near?' live-risk':'')},header,
   grid([tr('Пара'),tr('Объём'),tr('Вход'),tr('Текущая'),tr('Плечо'),tr('Маржа'),'TP','SL',tr('Плавающий PnL')],rows,'live-grid'));
 }
 function positionMonitor(){
  let data,received,offline=false,stopped=false,pending,retry,expiry;
  const status=h('b',{role:'status'},tr('Загрузка…')),updated=h('small',{class:'dim'});
  const summary=h('div',{class:'live-count'}),groups=h('div',{class:'live-groups'});
  const sort=h('select',{'aria-label':tr('Сортировка по запасу'),onchange:e=>{direction=+e.target.value;draw()}},
   h('option',{value:'1',selected:direction===1},tr('Меньше запаса сначала')),
   h('option',{value:'-1',selected:direction===-1},tr('Больше запаса сначала')));
  body.setAttribute('aria-live','off');
  body.replaceChildren(h('div',{class:'live-bar'},two(status,updated),summary,sort),
   h('small',{class:'dim'},tr('Запас в % от допустимой просадки. Риск при остатке ≤ {limit}. Сортировка по меньшему из двух процентов. Новый торговый день в 00:00 UTC. PnL по Bid для лонга и Ask для шорта.',{limit:pct(warning,false,0)})),groups);
  function freshness(){
   clearTimeout(expiry);
   if(stopped)return;
   const now=data&&data.now+performance.now()-received;
   let until=data?Math.min(data.engineAt,data.quoteAt)+10000:0;
   if(data)for(const item of data.items)until=Math.min(until,item.risk?.expires||0);
   const stale=offline||!(until>now);
   status.textContent=offline?tr('Нет связи · повторяем запрос'):stale?tr('Данные устарели · проверьте котировки'):tr('Данные актуальны');
   status.className=stale?'live-warn':'ok';
   groups.classList.toggle('live-stale',stale);
   updated.textContent=data?tr('Обновлено {time} МСК · Котировки {quotes}',{time:msk(data.now),quotes:data.quoteAt?tr('{time} МСК',{time:msk(data.quoteAt)}):'—'}):tr('Обновлений пока нет');
   if(!stale)expiry=setTimeout(freshness,until-now+1);
  }
  function draw(snapshot=data){
   if(!snapshot)return;
   const items=[...snapshot.items].sort((a,b)=>a.risk&&b.risk?direction*(room(a.risk)-room(b.risk)):Number(!!b.risk)-Number(!!a.risk));
   summary.textContent=tr('Счетов {accounts} · Позиций {positions} · В зоне риска {risk}',{
    accounts:fmt(items.length),positions:fmt(items.reduce((sum,i)=>sum+i.positions.length,0)),risk:fmt(items.filter(i=>room(i.risk)<=warning).length)});
   const focus=document.activeElement?.dataset?.position;
   groups.replaceChildren(...(items.length?items.map(positionGroup):[h('div',{class:'desk-empty'},tr('Открытых позиций нет'))]));
   if(focus)groups.querySelector('[data-position="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
  }
  async function refresh(){
   if(stopped||pending||document.hidden)return;
   clearTimeout(retry);
   const controller=pending=new AbortController(),started=performance.now();
   const timeout=setTimeout(()=>controller.abort(),5000);
   try{
    const response=await fetch(api+'/positions',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
    if(stopped)return;
    if(response.status===401||response.status===403)return denied();
    if(!response.ok)throw Error('HTTP '+response.status);
    const next=await response.json();
    if(stopped)return;
    draw(next);
    data=next;received=started;offline=false;
   }catch(error){
    if(!stopped&&error.name!=='AbortError')console.warn('Admin positions',error.message);
    offline=true;
   }finally{
    pending=null;clearTimeout(timeout);
    if(!stopped){freshness();retry=setTimeout(refresh,2000)}
   }
  }
  return {refresh,stop(){stopped=true;clearTimeout(retry);clearTimeout(expiry);pending?.abort()}};
 }
 function activity(data){
  const chart=h('div',{class:'dash-chart'});
  function draw(){
   const trades=metric==='closures',points=data.points;
   const switcher=(key,label)=>button(label,()=>{metric=key;draw()},{'aria-pressed':String(key===metric)});
   const tabs=h('div',{class:'desk-tabs'},switcher('closures',tr('Закрытия')),switcher('registrations',tr('Регистрации')));
   const total=fmt(data[metric]);
   const heading=h('div',{class:'dash-row'},h('h2',{},tr('Активность')),tabs);
   const detail=h('div',{class:'dash-caption dim','aria-live':'polite'});
   const describe=p=>{
    detail.textContent=p?msk(p.at).slice(0,period==='day'?17:10)+' · '+fmt(p[metric])+(trades?' · '+money(p.net):''):
     tr(trades?'Закрытий за период · {total}':'Регистраций за период · {total}',{total});
   };
   describe(null);
   if(!data[metric]){
    chart.replaceChildren(heading,h('div',{class:'dash-empty dim'},trades?tr('За этот период нет закрытий'):tr('За этот период нет регистраций')));
    return;
   }
   const max=Math.max(...points.map(p=>p[metric])),step=Math.ceil(max/4),scale=step*Math.min(4,max);
   const plot=h('div',{class:'dash-plot'});
   for(let v=0;v<=scale;v+=step){
    plot.append(h('div',{class:'dash-guide',style:'bottom:'+v/scale*100+'%'},h('small',{},fmt(v))));
   }
   const stride=Math.ceil(points.length/(period==='week'?4:5));
   points.forEach((p,i)=>{
    const label=period==='day'?p.at.slice(11,16):msk(p.at).slice(0,5);
    const column=button([h('i',{style:'height:'+p[metric]/scale*100+'%'}),
     i%stride===0&&h('small',{},label)],()=>describe(p),
     {class:'dash-col','aria-label':label+' · '+fmt(p[metric])+(trades?' · '+money(p.net):''),
      onfocus:()=>describe(p),onblur:()=>describe(null),onpointerenter:()=>describe(p)});
    plot.append(column);
   });
   plot.onpointerleave=()=>describe(null);
   chart.replaceChildren(heading,detail,plot);
  }
  draw();return chart;
 }
 function dashboard(d){
  const stat=(path,label,value,note)=>h('section',{class:'dash-stat'},
   h('div',{},icon(path),label),h('strong',{},fmt(value)),h('small',{class:'dim'},note));
  const stats=h('div',{class:'dash-counts'},
   stat('M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2 M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M16 4a3 3 0 0 1 0 6 M18 14q3 1 3 5',tr('Пользователи'),d.users,tr('Все зарегистрированные профили')),
   stat('M2 12h5l3-9 4 18 3-9h5',tr('Сейчас онлайн'),d.online,tr('Уникальные профили на связи за 15 с')),
   stat('M2 19 9 6l4 7 3-5 6 11H2 M7 10l2 2 2-2',tr('Активные челленджи'),d.active,tr('На этапе отбора · без демо и турниров')));
  const switchPeriod=(key,label)=>button(label,()=>{period=key;offset=0;load()},{'aria-pressed':String(period===key)});
  const tabs=h('div',{class:'desk-tabs'},switchPeriod('day',tr('День')),switchPeriod('week',tr('Неделя')),switchPeriod('month',tr('Месяц')));
  const first=msk(d.start).slice(0,10),last=msk(Date.parse(d.end)-(offset?1:0)).slice(0,10);
  const range=first===last?first:first+' — '+last;
  const dates=h('div',{class:'dash-dates'},
   button('‹',()=>{offset++;load()},{disabled:offset>=120,'aria-label':tr('Предыдущий период')}),
   h('span',{},tr('{time} МСК',{time:range})),
   button('›',()=>{offset--;load()},{disabled:!offset,'aria-label':tr('Следующий период')}));
  const controls=h('div',{class:'dash-controls'},tabs,dates,
   h('small',{class:'dim'},tr('Обновлено {time} МСК',{time:msk(d.updated)})));
  const row=(label,n,cls)=>h('div',{class:'dash-row'},h('span',{},label),h('b',{class:cls},fmt(n)));
  const total=d.passed+d.failed;
  const results=h('section',{class:'dash-results'},
   h('h2',{},tr('Чистый PnL трейдеров')),pnl(d.net),
   h('small',{class:'dim'},tr('Все счета · после комиссий и фандинга')),
   h('div',{class:'dash-stage'},row(tr('Пройдено этапов'),d.passed,'ok'),row(tr('Провалено этапов'),d.failed,'bad'),
    h('div',{class:'dash-split'+(total?' filled':''),'aria-hidden':'true'},
     h('i',{style:'width:'+(total?100*d.passed/total:0)+'%'}))));
  const recent=h('section',{class:'dash-recent'},h('h2',{},tr('Последние закрытия')),
   ...d.recent.map(r=>button([
    two(title(r),'TG ID '+r.telegramId),h('span',{},pairName(r.pair)),h('small',{class:'dim'},tr('{time} МСК',{time:msk(r.closed)})),
    pnl(r.net),h('span',{'aria-hidden':'true'},'→')
   ],()=>detail(r,'trades'),{class:'dash-trade'})));
  return [stats,controls,h('div',{class:'dash-panels'},activity(d),results),...(d.recent.length?[recent]:[])];
 }
 function nav(data){
  const {page,pageSize,total}=data,pages=Math.ceil(total/pageSize);
  if(pages<=1&&page===1)return null;
  const jump=n=>{if(selected&&section==='wallet')walletPage=n;else if(selected)tradePage=n;else usersPage=n;scrollTo(0,0);load()};
  return h('div',{class:'desk-pages'},button(tr('← Назад'),()=>jump(page-1),{disabled:page===1}),
   h('span',{class:'dim'},pages?tr('{page} из {pages}',{page,pages}):tr('Страница {page}',{page})),
   button(tr('Далее →'),()=>jump(page+1),{disabled:page>=pages}));
 }
 function grid(labels,rows,kind){
  return h('div',{class:'desk-grid '+kind},h('table',{},
   h('thead',{},h('tr',{},...labels.map(label=>h('th',{scope:'col'},label)))),
   h('tbody',{},...rows.map(({action,cells})=>h('tr',{on:action},
    ...cells.map((c,i)=>h('td',{'data-label':labels[i]},c)))))));
 }
 function directory(data){
  const rows=data.items.map(u=>({action:()=>detail(u),cells:[
   button([h('span',{class:'desk-avatar','aria-hidden':'true'},Array.from(u.name.trim())[0]?.toUpperCase()||'•'),two(title(u),'TG ID '+u.telegramId)],
    event=>{event.stopPropagation();detail(u)},{class:'desk-user'}),
   stamp(u.registered),fmt(u.accounts),fmt(u.positions),fmt(u.trades),pnl(u.net),h('span',{'aria-hidden':'true'},'→')
  ]}));
  return [h('div',{class:'desk-line dim'},tr(query?'Найдено: {total}':'Всего: {total}',{total:fmt(data.total)}),h('span',{},tr('Время МСК · PnL в USD'))),
   rows.length?grid([tr('Пользователь'),tr('Регистрация'),tr('Счета'),tr('Позиции'),tr('Закрытия'),tr('Чистый PnL'),''],rows,'desk-users'):
    h('div',{class:'desk-empty'},h('b',{},query?tr('Пользователи не найдены'):tr('Пользователей пока нет')),
     query&&button(tr('Сбросить поиск'),()=>{query='';search.value='';usersPage=1;load()})),nav(data)].filter(Boolean);
 }
 function filter(name,value,options,change){
  return h('select',{'aria-label':name,onchange:e=>{change(e.target.value);tradePage=1;load()}},
   ...[['',name],...options].map(([key,text])=>h('option',{value:key,selected:key===value},text)));
 }
 function cardTabs(){
  return h('div',{class:'desk-tabs person-tabs',role:'group','aria-label':tr('Раздел карточки')},
   ...[['accounts',tr('Счета')],['wallet',tr('Баланс')],['trades',tr('Журнал сделок')]].map(([key,label])=>
    button(label,()=>{if(section!==key){section=key;load()}},{'aria-pressed':String(section===key)})));
 }
 function personCard(data){
  const summary=h('div',{class:'person-summary'},
   two(usd(data.balance==null?null:Number(data.balance)),tr('Баланс профиля')),
   two(msk(data.profile.registered),tr('Регистрация · МСК')),
   two(data.lastLogin?msk(data.lastLogin):tr('Нет данных'),tr('Последний вход · МСК')));
  if(section==='wallet'){
   const reasons={welcome:tr('Стартовый баланс'),adjustment:tr('Коррекция владельцем'),challenge:tr('Покупка челленджа'),payout:tr('Выплата')};
   const rows=data.items.map(t=>({cells:[stamp(t.at),reasons[t.kind]||t.kind||tr('Нет данных'),pnl(t.amount),usd(Number(t.balance))]}));
   return [summary,h('div',{class:'desk-line dim'},tr('Операций: {total}',{total:fmt(data.total)}),tr('МСК · USD')),
    rows.length?grid([tr('Дата'),tr('Основание'),tr('Изменение'),tr('Баланс после')],rows,'person-wallet'):
     h('div',{class:'desk-empty'},tr('Нет записей об изменении баланса')),nav(data)].filter(Boolean);
  }
  if(!data.accounts.length)return [summary,h('div',{class:'desk-empty'},tr('У пользователя пока нет счетов'))];
  const perf=data.performance;
  cardAccount=perf.accountId;
  const chosen=data.accounts.find(a=>a.id===cardAccount);
  const statuses={active:tr('Активен'),failed:tr('Провален'),closed:tr('Закрыт'),finished:tr('Завершён')};
  const item=a=>{
   const plan=PLANS[a.plan],stageName=tr(plan?.stages[a.stage]?.name||'Этап неизвестен');
   const label=(a.demo?tr('Демо · '):'')+tr(plan?.name||a.plan)+' · '+cash(Number(a.size));
   const failed=a.status==='failed';
   return button([
    h('span',{class:'person-plan'},label),
    h('small',{class:'dim'},stageName+' · '+a.id.slice(0,8)),
    h('small',{class:failed?'bad':a.status==='active'?'ok':'dim'},statuses[a.status]||a.status),
    !a.demo&&a.plan!=='tour'&&h('small',{class:'person-reason'},a.origin==='gift'?tr('Бесплатная выдача'):a.origin==='reset'?tr('Сброс этапа'):tr('Покупка челленджа')),
    (failed||a.reason)&&h('small',{class:'person-reason'},a.reason?messageText(a.reason):tr('Причина не указана'))
   ],()=>{if(a.id!==cardAccount){cardAccount=a.id;load()}},{'aria-pressed':String(a.id===cardAccount)});
  };
  const accounts=h('div',{class:'person-list',role:'group','aria-label':tr('Счета пользователя')},...data.accounts.map(item));
  const controls=h('div',{class:'seg',role:'group','aria-label':tr('Период статистики')},
   ...[['1h',tr('1 час')],['1d',tr('1 день')],['1w',tr('1 неделя')],['all',tr('Всё')]].map(([key,label])=>
    button(label,()=>{if(key!==range){range=key;load()}},{class:range===key?'on':'','aria-pressed':String(range===key)})));
  const journalBtn=button(tr('Сделки счёта →'),()=>{
   account=cardAccount;mode='closed';pairFilter='';tradePage=1;section='trades';load();
  },{class:'desk-link'});
  const header=h('div',{class:'person-controls'},controls,journalBtn);
  return [summary,h('div',{class:'person-content'},accounts,
   h('section',{class:'person-report'},header,...performanceReport(chosen,perf)))];
 }
 function performanceReport(a,p){
  const start=Date.parse(p.start),until=Date.parse(p.end);
  if(start>until)return [h('div',{class:'desk-empty'},tr('Счёт закрыт до начала периода.'))];
  const {winRate,factor,holding}=tradeIndicators(p.count,p.wins,Number(p.grossProfit),Number(p.grossLoss),p.meanMs);
  const metrics=h('div',{class:'person-metrics'},two(pct(p.drawdown),tr('Макс. просадка')),
   two(winRate,tr('Прибыльных')),two(factor,tr('Профит-фактор')),two(holding,tr('Среднее удержание')));
  const warnings=[];
  if(!p.count)warnings.push(tr('За период нет закрытий.'));
  else if(!Number(p.grossLoss))warnings.push(tr('Убыточных закрытий нет, профит-фактор не определён.'));
  if(p.count>1000)warnings.push(tr('Учтён полный журнал. В статистике пользователя видны последние 1 000 закрытий.'));
  const points=p.points,capital=points.at(-1)?.[1];
  if(points.length<2)warnings.push(tr('Для расчёта просадки нужно минимум два замера капитала.'));
  else if(a.equitySince==null||a.equitySince>start||p.gaps)
   warnings.push(tr('Замеры капитала неполные. Просадка рассчитана по доступным точкам.'));
  if(a.status!=='active'&&a.closed==null)warnings.push(tr('Время закрытия счёта неизвестно.'));
  const chart=points.length?curveCard({start,until,points,capital,sampled:true,
   change:points.length>1?balanceChange(capital,points[0][1]):null}):h('div',{class:'desk-empty dim'},tr('Нет данных о капитале'));
  const help=h('details',{class:'person-help dim'},h('summary',{},tr('Как рассчитаны показатели · закрытий: {total}',{total:fmt(p.count)})),
   h('p',{},tr('Каждое частичное закрытие учитывается отдельно по времени закрытия. Результат включает комиссии и фандинг. Доля прибыльных — процент закрытий с чистой прибылью. Профит-фактор — сумма прибылей, делённая на сумму убытков по модулю.')),
   h('p',{},tr('Удержание — среднее время от открытия до каждого закрытия. Просадка — максимальное падение капитала от предшествующего пика в процентах за период. Кривая показывает сохранённые замеры, включая результаты прошлых этапов. Периоды начинаются с границы часа, суток или понедельника по МСК.')));
  return [metrics,chart,...warnings.map(text=>h('small',{class:'dim'},text)),help];
 }
 function journal(data){
  const user=data.profile,open=mode==='open',accounts=new Map(data.accounts.map(a=>[a.id,
   (a.demo?tr('Демо'):tr(PLANS[a.plan]?.name||a.plan))+' · '+cash(Number(a.size))]));
  const tab=(key,text,total)=>button([text,h('span',{},fmt(total))],()=>{
   if(mode!==key){mode=key;tradePage=1;load()}
  },{'aria-pressed':String(mode===key)});
  const tools=h('div',{class:'desk-tools'},
   h('div',{class:'desk-tabs'},tab('closed',tr('Закрытые'),user.trades),tab('open',tr('Открытые'),user.positions)),
   filter(tr('Все счета'),account,[...accounts].map(([id,name])=>[id,name+' · '+id.slice(0,8)]),v=>account=v),
   filter(tr('Все пары'),pairFilter,COIN_LIST.map(s=>[s,pairName(s)]),v=>pairFilter=v));
  const summary=h('div',{class:'desk-stats'},two(fmt(user.accounts),tr('Счетов')),two(fmt(user.positions),tr('Открытых позиций')),
   two(fmt(user.trades),tr('Закрытий')),two(pnl(user.net),tr('Чистый PnL · все счета')));
  const note=h('div',{class:'desk-line dim'},tr('Записей: {total}',{total:fmt(data.total)}),h('span',{},tr('МСК · цены и PnL в USD')));
  const emptyText=account||pairFilter?tr('Нет записей по этим фильтрам'):open?tr('Нет открытых позиций'):tr('Закрытых сделок пока нет');
  return [summary,tools,note,tradeTable(data,accounts,open)||h('div',{class:'desk-empty'},emptyText),nav(data),
   h('p',{class:'desk-help dim'},tr('«При открытии» — объём первого исполнения и его стоимость. Для старых позиций размер может быть неизвестен. ')+
    (open?tr('Длительность указана на момент обновления. Чистый PnL появится после закрытия.'):
     tr('Каждое частичное закрытие показано отдельно. Чистый PnL учитывает комиссии и фандинг.')))].filter(Boolean);
 }
 function tradeTable(data,accounts,open=false){
  const rows=data.items.map(t=>{
   const unit=coinOf(t.pair),entryChanged=t.initialEntry!=null&&Number(t.initialEntry)!==Number(t.entry);
   const first=t.initialQty==null?two('—',tr('Нет данных')):two(fmt(t.initialQty)+' '+unit,usd(Number(t.initialValue)));
   return {cells:[
    two(h('b',{},pairName(t.pair)),h('span',{class:t.side===1?'ok':'bad'},t.side===1?tr('Лонг'):tr('Шорт'))),
    two(accounts.get(t.accountId),t.accountId.slice(0,8)),
    stamp(t.opened),stamp(t.closed),
    elapsed(t.seconds??(Date.now()-Date.parse(t.opened))/1000),
    first,fmt(t.quantity)+' '+unit,
    two(fmt(t.entry),entryChanged?tr('Первый: {price}',{price:fmt(t.initialEntry)}):null),
    fmt(t.exit),pnl(t.net)
   ]};
  });
  return rows.length?grid([tr('Пара'),tr('Счёт'),tr('Открытие'),tr('Закрытие'),tr('Длительность'),tr('При открытии'),open?tr('Сейчас'):tr('Закрыто'),tr('Вход, ср.'),tr('Выход'),tr('Чистый PnL')],rows,'desk-trades'):null;
 }
 return {page,suspend,leave,back};
})();
