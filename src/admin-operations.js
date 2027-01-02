// The same receipt ID is retained when a response is lost. No command is sent before review.
const adminActions={gift:tr('Выдать челлендж'),reset:tr('Сбросить этап'),adjust:tr('Изменить баланс'),
 logout:tr('Завершить все сессии'),block:tr('Заблокировать'),unblock:tr('Разблокировать')};
const adminReasons={request:tr('Запрос пользователя'),rules:tr('Нарушение правил'),security:tr('Безопасность'),
 correction:tr('Исправление ошибки'),compensation:tr('Компенсация'),promotion:tr('Акция'),testing:tr('Тестирование')};
const adminErrors={protected:tr('Профиль владельца защищён'),exposure:tr('Есть позиции или заявки'),
 pending:tr('Есть необработанные команды'),conflict:tr('Данные изменились'),insufficient:tr('Недостаточно средств'),
 limit:tr('Превышен лимит активных счетов или их суммы'),invalid:tr('Проверьте параметры'),missing:tr('Профиль или счёт не найден')};

function adminOperations({api,data,chosen,button,denied,signal,complete}){
 const info=data.management,tg=data.profile.telegramId,actor=TelegramAuth.actor();
 const account=chosen&&info.accounts[chosen.id];
 const panel=h('details',{class:'admin-ops'});
 const blocked=info.blocked;
 const summary=h('summary',{},h('b',{},tr('Управление профилем')),
  h('span',{class:blocked?'bad':'dim'},tr('{state} · Сессий {count}',{state:blocked?tr('Заблокирован'):tr('Активен'),count:info.sessions})));
 const field=(label,control)=>h('label',{class:'desk-two'},h('small',{class:'dim'},label),control);
 const option=(value,label)=>h('option',{value},label);
 const choices=(map)=>Object.entries(map).map(([key,label])=>option(key,label));
 const available={gift:adminActions.gift,adjust:adminActions.adjust};
 if(chosen&&account&&!chosen.demo&&chosen.plan!=='tour'&&!account.resetTo&&['active','failed','closed'].includes(chosen.status))
  available.reset=adminActions.reset;
 if(!info.protected)available.logout=adminActions.logout;
 if(blocked)available.unblock=adminActions.unblock;
 else if(!info.protected)available.block=adminActions.block;
 const action=h('select',{'aria-label':tr('Действие')},...choices(available));
 const plan=h('select',{'aria-label':tr('Тариф')},...['base','fast','turbo'].map(k=>option(k,tr(PLANS[k].name))));
 const size=h('select',{'aria-label':tr('Размер счёта')});
 const stage=h('select',{'aria-label':tr('Начать с этапа')});
 const amount=h('input',{'aria-label':tr('Сумма в USD'),placeholder:(100).toLocaleString(I18n.locale,{minimumFractionDigits:2}),inputMode:'decimal',maxLength:18});
 const sign=h('select',{'aria-label':tr('Направление')},option('+',tr('Начислить')),option('-',tr('Списать')));
 const reason=h('select',{'aria-label':tr('Причина'),required:true},option('',tr('Выберите причину')),...choices(adminReasons));
 const note=h('p',{class:'dim'}),review=h('div',{class:'access-review'});
 const check=button(tr('Проверить'),null,{type:'submit',class:'main'});
 const form=h('form',{class:'access-form'});
 const setSizes=()=>size.replaceChildren(...Object.keys(PLANS[plan.value].price).map(v=>option(v,cash(+v))));
 let saving=false;
 function configure(){
  review.replaceChildren();check.disabled=false;reason.value='';
  const fields=[field(tr('Действие'),action)];
  const op=action.value;
  if(op==='gift'){
   setSizes();fields.push(field(tr('Тариф'),plan),field(tr('Размер счёта'),size));
   note.textContent=tr('Бесплатная выдача. Баланс профиля не изменится.');
  }else if(op==='reset'){
   const levels=PLANS[chosen.plan].stages.slice(0,chosen.stage+1);
   stage.replaceChildren(...levels.map((s,i)=>option(i,tr(s.name))));stage.value=String(chosen.stage);
   fields.push(field(tr('Начать с этапа'),stage));
   check.disabled=!!(account.positions||account.orders||info.pending);
   note.textContent=tr('Счёт {id} · Открытых позиций {positions} · Заявок {orders}',{id:chosen.id.slice(0,8),positions:account.positions,orders:account.orders})+
    (check.disabled?tr(' · Сброс недоступен. Закройте позиции, отмените заявки и дождитесь обработки команд.'):
     tr('. История сохранится в прежнем счёте. Новый счёт начнётся с исходной суммы и без прогресса.'));
   note.className=check.disabled?'live-warn':'dim';
  }else if(op==='adjust'){
   fields.push(field(tr('Направление'),sign),field(tr('Сумма в USD'),amount));
   note.textContent=tr('Изменится кошелёк профиля. Капитал торговых счетов останется прежним.');
  }else{
   note.textContent=op==='unblock'?tr('Вход снова будет разрешён. Старые сессии останутся закрыты.'):
    tr('Завершатся все сессии на сайте и в Mini App. ')+(op==='block'?tr('Вход и новые команды будут запрещены. Позиции и заявки останутся в работе.'):tr('Повторный вход останется доступен.'));
  }
  if(op!=='reset')note.className='dim';
  if(info.pending&&op==='gift'){check.disabled=true;note.textContent=tr('Дождитесь обработки торговых команд.')}
  form.replaceChildren(...fields,field(tr('Причина'),reason),check);
  if(panel.open)panel.scrollIntoView({block:'nearest'});
 }
 function units(value){
  const [whole,fraction='']=value.split('.');
  return BigInt(whole+fraction.padEnd(8,'0'));
 }
 function dollars(value){
  const digits=String(value).padStart(9,'0');
  return '$'+digits.slice(0,-8)+uiDecimal+digits.slice(-8).replace(/0+$/,'').padEnd(2,'0');
 }
 function prepare(e){
  e.preventDefault();
  if(saving||check.disabled||!reason.value)return;
  const op=action.value,cmd={request_id:crypto.randomUUID(),action:op,reason:reason.value};
  let detail=note.textContent;
  if(op==='gift'){
   Object.assign(cmd,{plan:plan.value,size:+size.value});
   detail=tr('{plan} · {size} · Бесплатно',{plan:tr(PLANS[cmd.plan].name),size:cash(cmd.size)});
  }else if(op==='reset'){
   Object.assign(cmd,{account:chosen.id,stage:+stage.value,expectedStage:chosen.stage,expectedStatus:chosen.status});
   const tariff=PLANS[chosen.plan];
   detail=tr('Счёт {account} · {plan} · {size} · Заново с этапа «{stage}»',{
    account:cmd.account,plan:tr(tariff.name),size:cash(+chosen.size),stage:tr(tariff.stages[cmd.stage].name)});
  }else if(op==='adjust'){
   const value=amount.value.trim().replace(',','.');
   if(!/^\d{1,9}(\.\d{1,8})?$/.test(value)||!units(value)){
    review.replaceChildren(tr('Введите положительную сумму до 9 цифр перед запятой и до 8 после неё.'));return;
   }
   const before=units(data.balance),after=before+(sign.value==='-'?-1n:1n)*units(value);
   if(after<0n){review.replaceChildren(tr('Недостаточно средств для списания.'));return}
   Object.assign(cmd,{amount:(sign.value==='-'?'-':'')+value,expectedBalance:data.balance});
   detail=dollars(before)+' → '+dollars(after)+' ('+sign.value+dollars(units(value))+')';
  }
  const confirm=button(tr('Подтвердить'),()=>submit(cmd,confirm),{class:'main ops-confirm'});
  review.replaceChildren(h('div',{class:'desk-two'},
   h('b',{},(data.profile.name||tr('Без имени'))+' · TG ID '+tg),
   h('span',{},adminActions[op]+' · '+adminReasons[cmd.reason]),h('span',{class:'live-warn'},detail)),confirm,
   button(tr('Отмена'),()=>review.replaceChildren()));
  confirm.focus();
 }
 async function submit(cmd,confirm){
  if(saving||!confirm.isConnected||signal.aborted)return;
  saving=true;
  const lock=disabled=>panel.querySelectorAll('button,input,select').forEach(el=>el.disabled=disabled);
  lock(true);confirm.textContent=tr('Сохранение…');
  let result;
  try{
   const response=await fetch(api+'/users/'+tg+'/operations',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Peak-Profile':actor},body:JSON.stringify(cmd),
    signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
   if(signal.aborted)return;
   if(response.status===401||response.status===403)return denied();
   if(!response.ok&&![404,409,422].includes(response.status))throw Error('HTTP '+response.status);
   result=await response.json();
  }catch(error){
   if(signal.aborted)return;
   saving=false;confirm.disabled=false;confirm.textContent=tr('Повторить запрос');
   if(!review.querySelector('[role=status]'))review.append(h('span',{role:'status'},tr('Ответ не получен. Повтор с тем же номером безопасен.')));
   return;
  }
  if(signal.aborted)return;
  if(result.outcome==='ok')return complete(result);
  saving=false;lock(false);
  review.replaceChildren(h('span',{class:'live-warn'},adminErrors[result.outcome]||tr('Действие отклонено. Проверьте параметры.')),
   button(tr('Обновить карточку'),()=>complete(null)));
 }
 action.onchange=configure;plan.onchange=setSizes;
 form.oninput=()=>review.replaceChildren();form.onsubmit=prepare;
 panel.ontoggle=()=>{if(panel.open)panel.scrollIntoView({block:'nearest'})};
 configure();panel.append(summary,form,note,review);
 return panel;
}
