const reviewStates={new:'Новый',checking:'На проверке',dismissed:'Отклонён',confirmed:'Подтверждён'};
function adminReviews({api,body,denied,button,two,grid,stamp,msk,pairName,fmt,pnl,priceText,elapsed,tradeTable,owner,actor,openProfile,view}){
 const types={match:'Совпадение',copy:'Возможный копитрейдинг',opposite:'Встречные позиции',short:'Короткая сделка'};
 const reasons={
  match:'Два профиля открыли и закрыли похожие позиции в одном направлении.',
  copy:'У двух профилей совпали три отдельные сделки за 24 часа. Ниже показаны все три пары.',
  opposite:'На разных счетах синхронно открыли и закрыли позиции в противоположных направлениях.',
  short:'Между открытием и полным закрытием позиции прошло не более 10 секунд.'
 };
 const rules=()=>h('details',{class:'person-help dim'},h('summary',{},'Как отбираются сделки'),
  h('p',{},'Для одной пары разница во времени входа и выхода не превышает 5 с по каждому событию. Цены входа и выхода различаются максимум на 0,1%, объём — на 10% от большего значения.'),
  h('p',{},'Совпадения в одном направлении учитываются между разными профилями. Три независимых совпадения за 24 ч дают признак копирования. Встречные позиции проверяются и на разных счетах одного профиля.'),
  h('p',{},'Позиции до 10 с включительно отмечаются отдельно. Частичные закрытия объединяются после полного выхода. Цены взвешены по объёму.'));
 const hint=text=>h('div',{class:'desk-empty dim'},text);
 const badge=state=>h('span',{class:'review-state '+state},reviewStates[state]);
 const option=(value,text)=>h('option',{value},text);
 const pages=(data,move)=>data.total>data.pageSize||data.page>1?h('div',{class:'desk-pages'},
  button('← Назад',()=>move(data.page-1),{disabled:data.page===1}),'Страница '+data.page,
  button('Далее →',()=>move(data.page+1),{disabled:data.page*data.pageSize>=data.total})):null;
 let request,stopped=false,saving=false,source=null,part=1;
 function move(change){
  Object.assign(view,change);source=null;part=1;scrollTo(0,0);refresh();
 }
 function filter(name,key,map){
  const menu=h('select',{'aria-label':name,onchange:e=>move({[key]:e.target.value,page:1})},
   option('',name),...Object.entries(map).map(([v,t])=>option(v,t)));
  menu.value=view[key];return menu;
 }
 function queue(data){
  const controls=h('div',{class:'desk-tools'},filter('Все статусы','state',reviewStates),filter('Все причины','kind',types),
   h('small',{class:'dim'},'Сигналов '+data.total+' · Время МСК'));
  const rows=data.items.map(s=>{
   const open=()=>move({item:s.id});
   return {action:open,cells:[two('#'+s.id,msk(s.at)),two(types[s.kind],pairName(s.pair)),
    two(s.first,s.second),stamp(s.closed),badge(s.state),button('Открыть →',e=>{e.stopPropagation();open()},{class:'desk-link'})]};
  });
  return [controls,data.pending&&h('small',{class:'live-warn'},'Обработка закрытий продолжается. Обновите список позже.'),
   rows.length?grid(['Сигнал','Причина','Telegram ID','Закрытие','Статус',''],rows,'review-list'):hint('Нет сигналов по выбранным фильтрам'),
   pages(data,page=>move({page})),rules()];
 }
 function comparison(positions){
  const rows=positions.map(p=>({cells:[
   two(button(p.telegramId,()=>openProfile(p),{class:'desk-link'}),'Счёт '+p.accountId.slice(0,8)),
   two(pairName(p.pair),h('span',{class:p.side===1?'ok':'bad'},p.side===1?'Лонг':'Шорт')),
   stamp(p.opened),stamp(p.closed),elapsed((Date.parse(p.closed)-Date.parse(p.opened))/1000),
   fmt(p.quantity),two(priceText(p.entry),priceText(p.exit)),pnl(p.net),
   button('Журнал · '+p.fills,()=>{source=p;part=1;scrollTo(0,0);refresh()},{class:'desk-link review-source'})
  ]}));
  return grid(['Профиль','Пара','Вход','Выход','Длительность','Объём','Цены входа и выхода','Чистый PnL','Закрытия'],rows,'review-compare');
 }
 function editor(data){
  const select=h('select',{'aria-label':'Решение'},...Object.entries(reviewStates).filter(([v])=>v!=='new').map(([v,t])=>option(v,t)));
  if(data.state!=='new')select.value=data.state;
  const note=h('textarea',{placeholder:'Основание решения без личных данных и секретов',required:true,maxLength:500,rows:2,'aria-label':'Комментарий'});
  const submit=button('Сохранить решение',null,{class:'main',type:'submit',disabled:true});
  const message=h('small',{class:'live-warn',role:'status'});
  note.oninput=()=>{submit.disabled=saving||!note.value.trim()};
  const form=h('form',{class:'review-edit',onsubmit:async e=>{
   e.preventDefault();
   if(saving||submit.disabled)return;
   saving=submit.disabled=select.disabled=note.disabled=true;
   message.textContent='Сохранение…';
   try{
    const response=await send('/reviews/'+data.id,{state:select.value,revision:data.revision,comment:note.value.trim()});
    if(!response)return;
    saving=false;
    if(response.status===409){
     message.textContent='Другой разбор уже сохранён. Обновите карточку и сверьте историю.';return;
    }
    if(!response.ok)throw Error('Decision failed');
    await refresh();
   }catch(error){
    if(!stopped)message.textContent='Не удалось подтвердить запись. Обновите карточку и проверьте историю.';
   }finally{saving=false}
  }},select,note,submit,message);
  return form;
 }
 function cardView(data){
  const content=[h('div',{class:'desk-tools'},button('← К очереди',()=>move({item:''})),badge(data.state),
   h('small',{class:'dim'},'Сигнал №'+data.id+' · '+msk(data.at)+' МСК')),
   h('section',{class:'review-reason'},h('h2',{},types[data.kind]),h('p',{},reasons[data.kind]),rules())];
  for(let i=0;i<data.positions.length;i+=2){
   const [a,b]=data.positions.slice(i,i+2);
   if(b){
    const delta=key=>fmt(Math.abs(Date.parse(a[key])-Date.parse(b[key]))/1000)+' с';
    content.push(h('div',{class:'desk-line dim'},'Сравнение '+(i/2+1)+' · МСК',
     h('span',{},'Разница во входе '+delta('opened')+' · в выходе '+delta('closed'))));
   }
   content.push(comparison(data.positions.slice(i,i+2)));
  }
  content.push(h('h3',{},'История разбора'),owner&&editor(data),
   data.history.length?grid(['Время · МСК','Автор · TG ID','Изменение','Комментарий'],
    data.history.map(e=>({cells:[stamp(e.at),e.actor,reviewStates[e.before]+' → '+reviewStates[e.state],e.comment]})),
    'review-history'):hint('Решений пока нет'));
  return content;
 }
 function journal(data){
  if(data.profile.telegramId!==source.telegramId||data.items.some(t=>t.accountId!==source.accountId))throw Error('Journal mismatch');
  return [h('div',{class:'desk-tools'},button('← К сигналу №'+view.item,()=>move({})),h('h3',{},'Журнал сделок')),
   h('div',{class:'review-ref'},'TG ID '+source.telegramId+' · Счёт '+source.accountId+' · МСК'),
   tradeTable(data,new Map([[source.accountId,'Счёт']]))||hint('Записей нет'),pages(data,n=>{part=n;refresh()})];
 }
 async function send(path,edit){
  request?.abort();
  const controller=request=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const r=await fetch(api+path,{credentials:'same-origin',cache:'no-store',signal:controller.signal,
    ...(edit?{method:'POST',headers:{'Content-Type':'application/json','X-Peak-Profile':actor},body:JSON.stringify(edit)}:{})});
   if(stopped||controller!==request)return;
   if(r.status===401||r.status===403){denied();return}
   return r;
  }finally{clearTimeout(timer)}
 }
 async function refresh(){
  if(stopped||saving)return;
  const params=new URLSearchParams({page:view.page});
  for(const key of ['state','kind'])if(view[key])params.set(key,view[key]);
  const path=source?'/users/'+source.telegramId+'/trades?source='+source.source+'&page='+part:
   view.item?'/reviews/'+view.item:'/reviews?'+params;
  body.replaceChildren(hint('Загрузка…'));
  const pending=send(path),current=request;
  try{
   const response=await pending;
   if(!response)return;
   if(!response.ok)throw Error('Report unavailable');
   const data=await response.json();
   if(stopped||current!==request)return;
   const content=source?journal(data):view.item?cardView(data):queue(data);
   body.replaceChildren(h('small',{class:'dim'},'Только ручная проверка. Сигналы и решения не блокируют счета и не влияют на выплаты.'),...content.filter(Boolean));
  }catch(error){
   if(!stopped&&current===request)body.replaceChildren(button('← К очереди',()=>move({item:''})),hint('Не удалось загрузить данные. Попробуйте обновить раздел.'));
  }
 }
 return {refresh,stop(){stopped=true;request?.abort()}};
}
