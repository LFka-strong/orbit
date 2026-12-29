// The desk is not part of the trader's state, local storage or WebSocket updates.
const AdminDesk=(()=>{
 const api='/api/trading/admin/users';
 const time=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const title=(user)=>user.name||'Без имени';
 const fmt=value=>value==null?'—':Number(value).toLocaleString('ru-RU',{maximumFractionDigits:16});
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
  return (n>=86400?Math.floor(n/86400)+' д ':'')+pad(Math.floor(n/3600)%24)+':'+pad(Math.floor(n/60)%60)+':'+pad(n%60);
 }
 let root,body,search,request,selected,query='',usersPage=1,tradePage=1,mode='closed',account='',pairFilter='';
 function suspend(){
  request?.abort();request=null;
  root?.replaceChildren();root=body=search=null;
 }
 function leave(){
  suspend();selected=null;
  query=account=pairFilter='';usersPage=tradePage=1;
 }
 function back(){
  if(!selected)return go('profile');
  if(!TG&&history.state?.deskDetail)return history.back();
  list();
 }
 function list(){
  selected=null;
  mount();
 }
 function detail(person){
  if(!TG&&!history.state?.deskDetail)history.pushState({...history.state,deskDetail:true},'');
  selected=person;tradePage=1;mode=person.trades||!person.positions?'closed':'open';
  account=pairFilter='';
  mount();
 }
 addEventListener('popstate',()=>{if(root&&selected&&!history.state?.deskDetail)list()});
 function mount(){
  const backBtn=button(selected?'← Пользователи':'← В профиль',back,{class:'desk-back'});
  const refresh=button([icon('M20 5v6h-6 M20 11a8 8 0 1 0-2 7'), 'Обновить'],()=>load(),{class:'desk-refresh'});
  const top=h('div',{class:'desk-bar'},backBtn,h('span',{class:'dim'},'Только просмотр'),refresh);
  const heading=h('div',{class:'desk-title'},h('h1',{},selected?title(selected):'Пользователи'),
   selected?h('span',{class:'desk-id'},'TG ID '+selected.telegramId):null);
  body=h('div',{class:'desk-body','aria-live':'polite'});
  search=null;
  if(!selected){
   search=h('input',{type:'search',placeholder:'Имя или Telegram ID',value:query,maxLength:80,'aria-label':'Имя или Telegram ID'});
   const form=h('form',{class:'desk-search',onsubmit:e=>{
    e.preventDefault();query=search.value.trim();usersPage=1;load();
   }},icon('M17 17l5 5 M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0'),search,h('button',{type:'submit'},'Найти'));
   search.oninput=()=>{if(!search.value&&query){query='';usersPage=1;load()}};
   heading.append(form);
  }
  root.replaceChildren(top,heading,body);
  scrollTo(0,0);load();
 }
 function page(){
  if(!root){root=h('section',{class:'desk'});mount()}
  return root;
 }
 async function load(){
  request?.abort();
  const controller=request=new AbortController();
  const params=new URLSearchParams({page:selected?tradePage:usersPage});
  if(selected){
   params.set('state',mode);
   if(account)params.set('account',account);
   if(pairFilter)params.set('pair',pairFilter);
  }else if(query)params.set('q',query);
  const path=api+(selected?'/'+selected.telegramId+'/trades':'')+'?'+params;
  body.replaceChildren(h('p',{class:'desk-empty dim'},'Загрузка…'));
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(path,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(request!==controller)return;
   if(response.status===401||response.status===403){
    leave();go('profile');TelegramAuth.load();toast('Доступ к панели закрыт','bad');return;
   }
   if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();
   if(request!==controller)return;
   if(selected&&data.profile.telegramId!==selected.telegramId)throw Error('Unexpected profile');
   if(selected){
    selected=data.profile;
    root.querySelector('h1').textContent=title(selected);
   }
   body.replaceChildren(...(selected?journal(data):directory(data)));
  }catch(error){
   if(request!==controller)return;
   body.replaceChildren(h('div',{class:'desk-empty'},h('p',{},'Не удалось загрузить данные.'),button('Повторить',()=>load())));
  }finally{clearTimeout(timer)}
 }
 function nav(data){
  const {page,pageSize,total}=data,pages=Math.ceil(total/pageSize);
  if(pages<=1&&page===1)return null;
  const jump=n=>{if(selected)tradePage=n;else usersPage=n;scrollTo(0,0);load()};
  return h('div',{class:'desk-pages'},button('← Назад',()=>jump(page-1),{disabled:page===1}),
   h('span',{class:'dim'},pages?page+' из '+pages:'Страница '+page),
   button('Далее →',()=>jump(page+1),{disabled:page>=pages}));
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
   stamp(u.registered),u.accounts,u.positions,u.trades,pnl(u.net),h('span',{'aria-hidden':'true'},'→')
  ]}));
  return [h('div',{class:'desk-line dim'},(query?'Найдено: ':'Всего: ')+data.total,h('span',{},'Время МСК · PnL в USD')),
   rows.length?grid(['Пользователь','Регистрация','Счета','Позиции','Закрытия','Чистый PnL',''],rows,'desk-users'):
    h('div',{class:'desk-empty'},h('b',{},query?'Пользователи не найдены':'Пользователей пока нет'),
     query&&button('Сбросить поиск',()=>{query='';search.value='';usersPage=1;load()})),nav(data)].filter(Boolean);
 }
 function filter(name,value,options,change){
  return h('select',{'aria-label':name,onchange:e=>{change(e.target.value);tradePage=1;load()}},
   ...[['',name],...options].map(([key,text])=>h('option',{value:key,selected:key===value},text)));
 }
 function journal(data){
  const user=data.profile,open=mode==='open',accounts=new Map(data.accounts.map(a=>[a.id,
   (a.demo?'Демо':PLANS[a.plan]?.name||a.plan)+' · '+cash(Number(a.size))]));
  const tab=(key,text,total)=>button([text,h('span',{},total)],()=>{
   if(mode!==key){mode=key;tradePage=1;load()}
  },{'aria-pressed':String(mode===key)});
  const tools=h('div',{class:'desk-tools'},
   h('div',{class:'desk-tabs'},tab('closed','Закрытые',user.trades),tab('open','Открытые',user.positions)),
   filter('Все счета',account,[...accounts].map(([id,name])=>[id,name+' · '+id.slice(0,8)]),v=>account=v),
   filter('Все пары',pairFilter,COIN_LIST.map(s=>[s,pairName(s)]),v=>pairFilter=v));
  const summary=h('div',{class:'desk-stats'},two(user.accounts,'Счетов'),two(user.positions,'Открытых позиций'),
   two(user.trades,'Закрытий'),two(pnl(user.net),'Чистый PnL · все счета'));
  const rows=data.items.map(t=>{
   const unit=coinOf(t.pair),entryChanged=t.initialEntry!=null&&Number(t.initialEntry)!==Number(t.entry);
   const first=t.initialQty==null?two('—','Нет данных'):two(fmt(t.initialQty)+' '+unit,usd(Number(t.initialValue)));
   return {cells:[
    two(h('b',{},pairName(t.pair)),h('span',{class:t.side===1?'ok':'bad'},t.side===1?'Лонг':'Шорт')),
    two(accounts.get(t.accountId),t.accountId.slice(0,8)),
    stamp(t.opened),stamp(t.closed),
    elapsed(t.seconds??(Date.now()-Date.parse(t.opened))/1000),
    first,fmt(t.quantity)+' '+unit,
    two(fmt(t.entry),entryChanged?'Первый: '+fmt(t.initialEntry):null),
    fmt(t.exit),pnl(t.net)
   ]};
  });
  const note=h('div',{class:'desk-line dim'},'Записей: '+data.total,h('span',{},'МСК · цены и PnL в USD'));
  const emptyText=account||pairFilter?'Нет записей по этим фильтрам':open?'Нет открытых позиций':'Закрытых сделок пока нет';
  return [summary,tools,note,rows.length?
   grid(['Пара','Счёт','Открытие','Закрытие','Длительность','При открытии',open?'Сейчас':'Закрыто','Вход, ср.','Выход','Чистый PnL'],rows,'desk-trades'):
   h('div',{class:'desk-empty'},emptyText),nav(data),
   h('p',{class:'desk-help dim'},'«При открытии» — объём первого исполнения и его стоимость. Для старых позиций размер может быть неизвестен. '+
    (open?'Длительность указана на момент обновления. Чистый PnL появится после закрытия.':
     'Каждое частичное закрытие показано отдельно. Чистый PnL учитывает комиссии и фандинг.'))].filter(Boolean);
 }
 return {page,suspend,leave,back};
})();
