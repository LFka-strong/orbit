// The only write endpoint here decides virtual requests. External receipts are read-only.
function adminFinance({api,body,denied,button,two,grid,stamp,msk,fmt,actor}){
 const decisions={approve:'Одобрить',reject:'Отклонить',credit:'Зачислить в пилоте'};
 const plan=p=>(PLANS[p.plan]?.name||p.plan)+' · $'+fmt(p.size);
 const money=(n,c='USD')=>n==null?'—':Number(n).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:8})+' '+c;
 const hint=text=>h('div',{class:'desk-empty dim'},text);
 const field=(label,control)=>h('label',{class:'desk-two'},h('small',{class:'dim'},label),control);
 const badge=(state,label=payoutLabels[state])=>h('span',{class:'fin-badge '+state},label);
 let query={source:'pilot',section:'payout',page:1},item='',request,stopped=false,saving=false;
 const pilot=()=>query.source==='pilot';
 const payouts=()=>query.section==='payout';
 const options=(set,key,labels)=>h('div',{class:'desk-tabs'},...Object.entries(labels).map(([v,t])=>
  button(t,()=>set({[key]:v,state:''}),{'aria-pressed':String(query[key]===v)})));
 function change(fields){
  query={...query,page:1,...fields};item='';refresh();
 }
 function filters(){
  const target=h('input',{placeholder:'Все пользователи',inputMode:'numeric',pattern:'[1-9][0-9]{0,18}',value:query.target||'',maxLength:19});
  const date=value=>h('input',{type:'date',value,required:true});
  const start=date(query.start),end=date(query.end);
  const state=h('select',{},h('option',{value:''},'Все статусы'),...Object.entries(payoutLabels).map(([value,label])=>h('option',{value},label)));
  state.value=query.state||'';
  const warning=h('small',{role:'alert',class:'live-warn'});
  return h('form',{class:'fin-filters',onsubmit:event=>{
   event.preventDefault();
   const span=end.valueAsNumber-start.valueAsNumber;
   if(span<0||span>=366*86400000){warning.textContent='Выберите период от 1 до 366 дней.';return}
   change({start:start.value,end:end.value,target:target.value,state:state.value});
  }},field('С даты · МСК',start),field('По дату · МСК',end),field('Telegram ID',target),
   pilot()&&payouts()&&field('Статус заявки',state),button('Применить',null,{type:'submit',class:'main'}),
   button('Сбросить',()=>{query={source:query.source,section:query.section,page:1};refresh()}),warning);
 }
 function chart(group){
  const at=new Map(group.days.map(d=>[d.day,d]));
  const peak=Math.max(1,...group.days.flatMap(d=>[Number(d.sales),Number(d.paid)]));
  const graph=h('div',{class:'fin-bars'}),caption=h('div',{class:'fin-caption','aria-live':'polite'});
  const describe=d=>{
   caption.replaceChildren(h('b',{},d.day.split('-').reverse().join('.')),
    h('span',{class:'fin-sale'},'Покупки '+money(d.sales,group.currency)),
    h('span',{class:'fin-paid'},'Выплаты '+money(d.paid,group.currency)));
  };
  const last=Date.parse(query.end),first=Date.parse(query.start);
  const bar=(n,cls)=>h('i',{class:cls,style:'height:'+(Number(n)/peak*100)+'%'});
  for(let i=first;i<=last;i+=86400000){
   const day=new Date(i).toISOString().slice(0,10);
   const d=at.get(day)||{day,sales:0,paid:0};
   const show=()=>describe(d);
   graph.append(button([bar(d.sales,'fin-sale'),bar(d.paid,'fin-paid')],show,{
    onmouseenter:show,onfocus:show,'aria-label':day+' · Покупки '+money(d.sales,group.currency)+' · Выплаты '+money(d.paid,group.currency)}));
  }
  describe(group.days.at(-1));
  return h('div',{class:'fin-chart'},caption,graph,h('div',{class:'desk-line dim'},query.start,h('span',{},query.end)));
 }
 function overview(g){
  const value=key=>money(g[key],g.currency);
  return h('section',{class:'fin-report'},h('div',{class:'desk-stats fin-stats'},
   two(value('sales'),pilot()?'Виртуальные покупки':'Доход от покупок'),
   pilot()&&two(value('pending'),'На проверке'),pilot()&&two(value('approved'),'Одобрено и в очереди'),
   two(value('paid'),pilot()?'Зачислено в пилоте':'Выплачено'),two(fmt(g.requests),pilot()?'Всего заявок':'Выплат')),
   chart(g));
 }
 function list(data){
  query.start=data.start;query.end=data.end;
  const interactive=payouts()&&pilot();
  const rows=data.items.map(p=>{
   const open=()=>{item=p.id;scrollTo(0,0);refresh()};
   return {action:interactive?open:null,cells:[stamp(p.at),p.telegramId,two(plan(p),p.accountId),
    h('b',{},money(p.amount,p.currency)),badge(p.state,interactive?payoutLabels[p.state]:pilot()?'Списано':'Подтверждено'),
    interactive?button('Открыть →',e=>{e.stopPropagation();open()},{class:'desk-link'}):p.operation||p.id]};
  });
  const pages=Math.ceil(data.total/data.pageSize);
  return [options(change,'source',{pilot:'Виртуальный пилот',confirmed:'Подтверждённые операции'}),
   h('p',{class:'dim'},pilot()?'Источник — журнал виртуального кошелька и заявки Funded. Реальные переводы отключены.':
    'Источник — реестр подтверждённых операций. Данные пилота исключены.'),
   filters(),...data.summary.map(overview),
   !data.summary.length&&hint(pilot()?'За выбранный период операций нет':'За выбранный период нет подтверждённых денежных операций'),
   h('small',{class:'dim'},pilot()?'Сводка и график учитывают все статусы по дате покупки или подачи заявки. График выплат включает только зачисленные суммы. Фильтр статуса меняет список заявок.':
    'Суммы сгруппированы по дате подтверждения и валюте.'),
   h('div',{class:'desk-tools'},options(change,'section',{payout:pilot()?'Заявки на выплаты':'Выплаты',purchase:'Покупки'}),
    h('small',{class:'dim'},'Записей '+data.total+' · МСК')),
   rows.length?grid([interactive?'Подана':'Дата','Telegram ID','Тариф и счёт','Сумма','Статус',interactive?'':'ID операции'],rows,'fin-list'):
    data.summary.length&&hint('По этим фильтрам записей нет'),
   (pages>1||query.page>1)&&h('div',{class:'desk-pages'},
    button('← Назад',()=>change({page:query.page-1}),{disabled:query.page===1}),
    'Страница '+query.page,button('Далее →',()=>change({page:query.page+1}),{disabled:query.page>=pages}))];
 }
 function controls(p){
  const area=h('section',{class:'fin-panel'}),actions=h('div',{class:'desk-tools'}),preview=h('div',{class:'fin-confirm'});
  function choose(action){
   if(saving)return;
   const reject=action==='reject',credit=action==='credit';
   const reason=h('textarea',{placeholder:'Укажите причину для пользователя',maxLength:300,rows:2,'aria-label':'Причина отказа'});
   const message=h('small',{role:'alert',class:'live-warn'});
   const confirm=button('Подтвердить',async()=>{
    if(saving||confirm.disabled)return;
    saving=true;
    for(const el of area.querySelectorAll('button,textarea'))el.disabled=true;
    const edit={action,expected:p.state};
    if(reject)edit.reason=reason.value.trim();
    try{
     const r=await fetch(api+'/finance/payouts/'+p.id,{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Peak-Profile':actor},body:JSON.stringify(edit),
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
     if(stopped)return;
     if(r.status===401||r.status===403)return denied();
     if(!r.ok&&r.status!==409)throw Error('Decision failed');
     saving=false;
     if(r.status===409)toast('Статус уже изменился. Проверьте историю.','bad');
     await refresh();
    }catch(error){
     if(!stopped)message.textContent='Результат не подтверждён. Обновите карточку и сверьте статус перед повтором.';
    }finally{saving=false}
   },{class:reject?'danger':'main',disabled:reject});
   reason.oninput=()=>{confirm.disabled=saving||!reason.value.trim()};
   preview.replaceChildren(h('b',{},decisions[action]+' · TG ID '+p.telegramId+' · '+money(p.amount)),
    h('p',{class:'dim'},credit?'Движок повторно проверит условия и зачислит виртуальные USD. Реального перевода не будет.':
     reject?'При отказе прибыль останется на счёте. Пользователь увидит причину.':'Одобрение не меняет баланс. Для зачисления потребуется отдельное действие.'),
    ...(reject?[reason]:[]),h('div',{class:'desk-tools'},confirm,button('Отмена',()=>preview.replaceChildren())),message);
   if(reject)reason.focus();
  }
  const main=p.state==='pending'?'approve':'credit';
  actions.append(button(decisions[main],()=>choose(main),{class:'main'}),button('Отклонить',()=>choose('reject')));
  area.append(actions,preview);return area;
 }
 function card(p){
  const line=(label,text)=>h('div',{class:'fin-entry'},h('small',{class:'dim'},label),h('span',{},text));
  const links=h('section',{class:'fin-panel'},h('h3',{},'Связанные операции'),
   line('Команда',p.request),
   p.purchase&&line('Покупка',money(p.purchase.amount)+' · '+msk(p.purchase.at)+' · '+p.purchase.id),
   p.operation&&line('Зачисление',money(p.credit)+' · '+p.operation),
   p.operation&&line('Баланс после',money(p.balanceAfter)),
   p.reconciled!=null&&h('b',{class:p.reconciled?'ok':'bad'},p.reconciled?'Сумма и счёт сверены с журналом':'Расхождение с журналом кошелька'));
  const info=h('section',{class:'fin-panel'},h('h3',{},'Выплата Funded · пилот'),
   line('Telegram ID',p.telegramId),line('Тариф',plan(p)),line('Счёт',p.accountId),
   p.days!=null&&line('Прибыльных дней',p.days),
   line('Расчёт',p.profit==null?'Историческое зачисление. Расчёт не сохранился.':money(p.profit)+' × '+p.share+'%'),
   line('К выплате',h('strong',{class:'fin-sale'},money(p.amount))));
  return [h('div',{class:'desk-tools'},button('← К заявкам',()=>{if(!saving){item='';refresh()}}),badge(p.state),
   h('small',{class:'dim'},'Заявка от '+msk(p.at)+' МСК')),
   h('div',{class:'fin-columns'},info,links),
   p.finished&&h('p',{class:'dim'},'Завершена '+msk(p.finished)+' МСК'),
   p.state==='stale'&&hint('Условия счёта изменились. Выплата не зачислена. Нужна новая заявка.'),
   p.state==='queued'&&hint('Ожидается проверка движком. Обновите карточку для сверки.'),
   ['approved','pending'].includes(p.state)&&controls(p),
   h('h3',{},'История решений'),p.decisions.length?grid(['Время · МСК','Владелец · TG ID','Действие','Причина отказа'],
    p.decisions.map(d=>({cells:[stamp(d.at),d.actor,({approve:'Одобрено',credit:'Передано движку',reject:'Отказ'})[d.action],d.reason||'—']})),'fin-history'):hint('Нет записанных решений')];
 }
 async function refresh(){
  if(stopped||saving)return;
  request?.abort();
  const controller=request=new AbortController();
  const params=new URLSearchParams(Object.entries(query).filter(([,v])=>v));
  body.replaceChildren(hint('Загрузка…'));
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
   const r=await fetch(api+'/finance'+(item?'/payouts/'+item:'?'+params),{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(stopped||request!==controller)return;
   if(r.status===401||r.status===403)return denied();
   if(!r.ok)throw Error('Finance unavailable');
   const data=await r.json();
   if(stopped||request!==controller)return;
   body.replaceChildren(...(item?card(data):list(data)).filter(Boolean));
  }catch(error){
   if(!stopped&&request===controller)body.replaceChildren(hint('Не удалось загрузить данные. Проверьте фильтры и доступность сервера.'),
    button('Сбросить фильтры',()=>{query={source:query.source,section:query.section,page:1};item='';refresh()}));
  }finally{clearTimeout(timeout)}
 }
 return {refresh,stop(){stopped=true;request?.abort()}};
}
