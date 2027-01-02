// Roles and audit are separate from the trader's state and are never cached locally.
function adminAccess({api,body,denied,button,two,grid,stamp,title,support,actor}){
 const roles={owner:tr('Владелец'),admin:tr('Администратор'),support:tr('Поддержка'),none:tr('Без доступа'),viewer:tr('Просмотр')};
 const reasons={pilot:tr('Виртуальная выплата'),duties:tr('Смена обязанностей'),temporary:tr('Временная замена'),review:tr('Проверка прав'),departure:tr('Завершение работы'),security:tr('Безопасность')};
 const actions={...adminActions,payout_approve:tr('Одобрение выплаты'),payout_reject:tr('Отказ в выплате'),payout_credit:tr('Зачисление в пилоте'),review:tr('Разбор сигнала'),grant:tr('Назначение'),change:tr('Изменение'),revoke:tr('Отзыв'),bootstrap:tr('Первый владелец'),migration:tr('Перенос прав')};
 const outcomes={...adminErrors,ok:tr('Выполнено'),denied:tr('Нет прав'),last_owner:tr('Последний владелец'),self:tr('Своя роль'),conflict:tr('Данные изменились'),missing:tr('Нет профиля')};
 const options=map=>Object.entries(map).map(([value,label])=>h('option',{value},label));
 const field=(label,control)=>h('label',{class:'desk-two'},h('small',{class:'dim'},label),control);
 const idInput=label=>h('input',{'aria-label':label,placeholder:'Telegram ID',inputMode:'numeric',pattern:'[1-9][0-9]{0,18}',maxLength:19});
 const user=u=>two(h('b',{},title(u)),'TG ID '+u.telegramId);
 const hint=text=>h('div',{class:'desk-empty dim'},text);
 const tools=h('div',{class:'access-tools'}),content=h('div',{class:'access-content'});
 const status=h('div',{role:'status',class:'access-status'});
 const lookup=idInput(tr('Telegram ID пользователя'));
 lookup.required=support;
 let tab=support?'support':'roles',request,stopped=false,saving=false,page=1,target='',filters={};
 const tabs=h('div',{class:'desk-tabs'});
 const editor=h('section',{class:'access-editor',hidden:true});
 function resetEditor(){
  editor.hidden=true;editor.replaceChildren();
 }
 function edit(person){
  const next=h('select',{'aria-label':tr('Новая роль')},...options({support:roles.support,admin:roles.admin,owner:roles.owner,none:roles.none}));
  next.value=person.role;
  const reason=h('select',{'aria-label':tr('Причина'),required:true},h('option',{value:''},tr('Выберите причину')),...options(reasons));
  const review=h('div',{class:'access-review'});
  const check=button(tr('Проверить'),null,{type:'submit',class:'main',disabled:true});
  const update=()=>{
   review.replaceChildren();
   check.disabled=person.role===next.value||!reason.value||saving;
  };
  next.onchange=reason.onchange=update;
  const form=h('form',{class:'access-form',onsubmit:event=>{
   event.preventDefault();
   if(saving||check.disabled)return;
   const data={expected:person.role,role:next.value,reason:reason.value};
   const confirm=button(tr('Подтвердить'),async()=>{
    if(saving)return;
    saving=true;
    for(const input of editor.querySelectorAll('button,select'))input.disabled=true;
    const result=await send('/roles/'+person.telegramId,data);
    saving=false;
    if(stopped)return;
    resetEditor();
    await refresh();
    if(stopped)return;
    const success=result?.outcome==='ok';
    status.className='access-status '+(success?'ok':'live-warn');
    status.textContent=success?tr('Доступ обновлён · TG ID {id}',{id:person.telegramId}):
     outcomes[result?.outcome]||tr('Не удалось подтвердить результат. Проверьте журнал перед повтором.');
   },{class:'main access-confirm'});
   review.replaceChildren(h('b',{},title(person)+' · TG ID '+person.telegramId),
    h('span',{},roles[person.role]+' → '+roles[data.role]+' · '+reasons[data.reason]),
    ...(data.role==='owner'?[h('span',{class:'live-warn'},tr('Полный доступ, включая назначение владельцев.'))]:[]),
    confirm);
   confirm.focus();
  }},user(person),field(tr('Новая роль'),next),field(tr('Причина'),reason),check,button(tr('Отмена'),resetEditor));
  editor.replaceChildren(form,review);editor.hidden=false;next.focus();
 }
 function staff(items){
  if(!items.length)return hint(tr('Профиль не найден. Проверьте Telegram ID.'));
  return grid([tr('Пользователь'),tr('Роль'),tr('Разрешения'),tr('Действие')],items.map(p=>({cells:[
   user(p),h('b',{class:p.role==='owner'?'ok':''},roles[p.role]),
   {owner:tr('Полный доступ и журнал'),admin:tr('Статистика, профили и сделки'),support:tr('Статусы счетов по точному ID'),none:tr('Нет доступа к панели')}[p.role],
   p.telegramId===actor?h('small',{class:'dim'},tr('Ваш профиль')):
    button(p.role==='none'?tr('Назначить'):tr('Изменить'),()=>edit(p),{class:'access-edit'})
  ]})),'access-table');
 }
 function caseCard(data){
  const states={active:tr('Активен'),failed:tr('Провален'),closed:tr('Закрыт'),finished:tr('Завершён')};
  return h('div',{class:'access-content'},user(data),data.accounts.length?
   grid([tr('Счёт'),tr('Тариф'),tr('Этап'),tr('Статус')],data.accounts.map(a=>({cells:[
    a.ref,a.demo?tr('Демо'):tr(PLANS[a.plan]?.name||a.plan),tr(PLANS[a.plan]?.stages[a.stage]?.name||'—'),states[a.status]||'—'
   ]})),'access-table'):hint(tr('Счетов пока нет')));
 }
 function auditChange(e){
  if(e.action.startsWith('payout_'))return payoutLabels[e.before]+' → '+payoutLabels[e.after];
  if(e.action==='review')return reviewStates[e.before]+' → '+reviewStates[e.after];
  if(e.action in adminActions){
   if(e.outcome!=='ok')return '—';
   const format=v=>({blocked:tr('Заблокирован'),active:tr('Активен')})[v]??v;
   return (e.before==null?'':format(e.before)+' → ')+format(e.after);
  }
  return e.outcome==='denied'||e.outcome==='missing'?'—':roles[e.before||'none']+' → '+roles[e.after||'none'];
 }
 function historyTable(data){
  const pages=Math.ceil(data.total/data.pageSize);
  const move=n=>{page=n;refresh()};
  return h('div',{class:'access-content'},
   h('small',{class:'dim'},tr('Событий {count} · Время МСК',{count:data.total.toLocaleString(I18n.locale)})),
   data.items.length?grid([tr('Дата'),tr('Исполнитель'),tr('Пользователь'),tr('Действие'),tr('До → После'),tr('Причина'),tr('Результат')],
    data.items.map(e=>({cells:[stamp(e.at),e.actor||tr('Владелец БД'),e.target,
     two(actions[e.action],e.requested&&(roles[e.requested]||e.requested)),
     auditChange(e),
     reasons[e.reason]||adminReasons[e.reason]||({manual:tr('Ручная проверка'),legacy:tr('Перенос прав'),setup:tr('Первичная настройка')})[e.reason],
     h('b',{class:e.outcome==='ok'?'ok':'live-warn'},outcomes[e.outcome])
    ]})),'access-table'):hint(tr('Событий по выбранным фильтрам нет')),
   (pages>1||page>1)&&h('div',{class:'desk-pages'},
    button(tr('← Назад'),()=>move(page-1),{disabled:page===1}),tr('{page} из {pages}',{page,pages}),
    button(tr('Далее →'),()=>move(page+1),{disabled:page>=pages})));
 }
 function auditForm(){
  const controls={actor:idInput(tr('Исполнитель')),target:idInput(tr('Пользователь')),
   action:h('select',{},h('option',{value:''},tr('Все действия')),...options(actions)),
   start:h('input',{type:'date'}),end:h('input',{type:'date'})};
  const form=h('form',{class:'access-form',onsubmit:e=>{
   e.preventDefault();
   if(controls.start.value&&controls.end.value&&controls.start.value>controls.end.value){
    status.textContent=tr('Дата начала позже даты окончания.');return;
   }
   filters={};
   for(const [key,c] of Object.entries(controls))if(c.value)filters[key]=c.value;
   page=1;refresh();
  }},field(tr('Исполнитель'),controls.actor),field(tr('Пользователь'),controls.target),
   field(tr('Действие'),controls.action),field(tr('С даты · МСК'),controls.start),field(tr('По дату · МСК'),controls.end),
   button(tr('Применить'),null,{type:'submit',class:'main'}),
   button(tr('Сбросить'),()=>{form.reset();filters={};page=1;refresh()}));
  return form;
 }
 function choose(next){
  if(saving)return;
  tab=next;page=1;filters={};target=lookup.value='';
  if(!support)tabs.replaceChildren(...[['roles',tr('Команда')],['audit',tr('Журнал действий')]].map(([key,label])=>
   button(label,()=>{if(!saving&&tab!==key){choose(key);refresh()}},{'aria-pressed':String(key===tab)})));
  tools.replaceChildren(tab==='audit'?auditForm():h('form',{class:'access-form',onsubmit:e=>{
   e.preventDefault();target=lookup.value;refresh();
  }},field(tr('Точный Telegram ID'),lookup),button(tr('Найти'),null,{type:'submit',class:'main'}),
   !support&&button(tr('Вся команда'),()=>{target=lookup.value='';refresh()}),
   h('small',{class:'dim'},support?tr('Доступны только тариф, этап и статус счёта.'):tr('Чтобы назначить роль, найдите профиль по Telegram ID.'))));
 }
 async function send(path,edit){
  request?.abort();
  const controller=request=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),10000);
  try{
   const response=await fetch(api+path,{cache:'no-store',credentials:'same-origin',signal:controller.signal,
    ...(edit?{method:'POST',headers:{'Content-Type':'application/json','X-Peak-Profile':actor},body:JSON.stringify(edit)}:{})});
   if(stopped||request!==controller)return;
   if(response.status===401||response.status===403){denied();return}
   if(!edit&&response.status===404)return {missing:true};
   if(!response.ok&&!(edit&&[404,409].includes(response.status)))throw Error('HTTP '+response.status);
   const result=await response.json();
   if(request===controller&&!stopped)return result;
  }catch(error){
   if(request===controller&&!stopped)status.textContent=tr('Не удалось загрузить данные. Проверьте параметры и соединение.');
  }finally{clearTimeout(timeout)}
 }
 async function refresh(){
  if(saving||stopped)return;
  request?.abort();request=null;resetEditor();status.textContent='';status.className='access-status dim';
  if(support&&!target){content.replaceChildren(hint(tr('Введите Telegram ID из обращения.')));return}
  content.replaceChildren(hint(tr('Загрузка…')));
  const path=support?'/support/'+target:tab==='audit'?'/audit?'+new URLSearchParams({...filters,page}):'/roles'+(target?'?target='+target:'');
  const data=await send(path);
  if(stopped)return;
  if(!data){if(status.textContent)content.replaceChildren();return}
  content.replaceChildren(data.missing?hint(tr('Пользователь не найден')):support?caseCard(data):tab==='audit'?historyTable(data):staff(data.items));
 }
 body.replaceChildren(...(support?[]:[tabs]),tools,status,editor,content);
 choose(tab);
 return {refresh,stop(){stopped=true;request?.abort()}};
}
