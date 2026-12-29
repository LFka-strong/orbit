// The same receipt ID is retained when a response is lost. No command is sent before review.
const adminActions={gift:'Выдать челлендж',reset:'Сбросить этап',adjust:'Изменить баланс',
 logout:'Завершить все сессии',block:'Заблокировать',unblock:'Разблокировать'};
const adminReasons={request:'Запрос пользователя',rules:'Нарушение правил',security:'Безопасность',
 correction:'Исправление ошибки',compensation:'Компенсация',promotion:'Акция',testing:'Тестирование'};
const adminErrors={protected:'Профиль владельца защищён',exposure:'Есть позиции или заявки',
 pending:'Есть необработанные команды',conflict:'Данные изменились',insufficient:'Недостаточно средств',
 limit:'Превышен лимит активных счетов или их суммы',invalid:'Проверьте параметры',missing:'Профиль или счёт не найден'};

function adminOperations({api,data,chosen,button,denied,signal,complete}){
 const info=data.management,tg=data.profile.telegramId,actor=TelegramAuth.actor();
 const account=chosen&&info.accounts[chosen.id];
 const panel=h('details',{class:'admin-ops'});
 const blocked=info.blocked;
 const summary=h('summary',{},h('b',{},'Управление профилем'),
  h('span',{class:blocked?'bad':'dim'},(blocked?'Заблокирован':'Активен')+' · Сессий '+info.sessions));
 const field=(label,control)=>h('label',{class:'desk-two'},h('small',{class:'dim'},label),control);
 const option=(value,label)=>h('option',{value},label);
 const choices=(map)=>Object.entries(map).map(([key,label])=>option(key,label));
 const available={gift:adminActions.gift,adjust:adminActions.adjust};
 if(chosen&&account&&!chosen.demo&&chosen.plan!=='tour'&&!account.resetTo&&['active','failed','closed'].includes(chosen.status))
  available.reset=adminActions.reset;
 if(!info.protected)available.logout=adminActions.logout;
 if(blocked)available.unblock=adminActions.unblock;
 else if(!info.protected)available.block=adminActions.block;
 const action=h('select',{'aria-label':'Действие'},...choices(available));
 const plan=h('select',{'aria-label':'Тариф'},...['base','fast','turbo'].map(k=>option(k,PLANS[k].name)));
 const size=h('select',{'aria-label':'Размер счёта'});
 const stage=h('select',{'aria-label':'Начать с этапа'});
 const amount=h('input',{'aria-label':'Сумма в USD',placeholder:'100,00',inputMode:'decimal',maxLength:18});
 const sign=h('select',{'aria-label':'Направление'},option('+','Начислить'),option('-','Списать'));
 const reason=h('select',{'aria-label':'Причина',required:true},option('','Выберите причину'),...choices(adminReasons));
 const note=h('p',{class:'dim'}),review=h('div',{class:'access-review'});
 const check=button('Проверить',null,{type:'submit',class:'main'});
 const form=h('form',{class:'access-form'});
 const setSizes=()=>size.replaceChildren(...Object.keys(PLANS[plan.value].price).map(v=>option(v,cash(+v))));
 let saving=false;
 function configure(){
  review.replaceChildren();check.disabled=false;reason.value='';
  const fields=[field('Действие',action)];
  const op=action.value;
  if(op==='gift'){
   setSizes();fields.push(field('Тариф',plan),field('Размер счёта',size));
   note.textContent='Бесплатная выдача. Баланс профиля не изменится.';
  }else if(op==='reset'){
   const levels=PLANS[chosen.plan].stages.slice(0,chosen.stage+1);
   stage.replaceChildren(...levels.map((s,i)=>option(i,s.name)));stage.value=String(chosen.stage);
   fields.push(field('Начать с этапа',stage));
   check.disabled=!!(account.positions||account.orders||info.pending);
   note.textContent='Счёт '+chosen.id.slice(0,8)+' · Открытых позиций '+account.positions+' · Заявок '+account.orders+
    (check.disabled?' · Сброс недоступен. Закройте позиции, отмените заявки и дождитесь обработки команд.':
     '. История сохранится в прежнем счёте. Новый счёт начнётся с исходной суммы и без прогресса.');
   note.className=check.disabled?'live-warn':'dim';
  }else if(op==='adjust'){
   fields.push(field('Направление',sign),field('Сумма в USD',amount));
   note.textContent='Изменится кошелёк профиля. Капитал торговых счетов останется прежним.';
  }else{
   note.textContent=op==='unblock'?'Вход снова будет разрешён. Старые сессии останутся закрыты.':
    'Завершатся все сессии на сайте и в Mini App. '+(op==='block'?'Вход и новые команды будут запрещены. Позиции и заявки останутся в работе.':'Повторный вход останется доступен.');
  }
  if(op!=='reset')note.className='dim';
  if(info.pending&&op==='gift'){check.disabled=true;note.textContent='Дождитесь обработки торговых команд.'}
  form.replaceChildren(...fields,field('Причина',reason),check);
  if(panel.open)panel.scrollIntoView({block:'nearest'});
 }
 function units(value){
  const [whole,fraction='']=value.split('.');
  return BigInt(whole+fraction.padEnd(8,'0'));
 }
 function dollars(value){
  const digits=String(value).padStart(9,'0');
  return '$'+digits.slice(0,-8)+','+digits.slice(-8).replace(/0+$/,'').padEnd(2,'0');
 }
 function prepare(e){
  e.preventDefault();
  if(saving||check.disabled||!reason.value)return;
  const op=action.value,cmd={request_id:crypto.randomUUID(),action:op,reason:reason.value};
  let detail=note.textContent;
  if(op==='gift'){
   Object.assign(cmd,{plan:plan.value,size:+size.value});
   detail=PLANS[cmd.plan].name+' · '+cash(cmd.size)+' · Бесплатно';
  }else if(op==='reset'){
   Object.assign(cmd,{account:chosen.id,stage:+stage.value,expectedStage:chosen.stage,expectedStatus:chosen.status});
   const tariff=PLANS[chosen.plan];
   detail='Счёт '+cmd.account+' · '+tariff.name+' · '+cash(+chosen.size)+' · '+'Заново с этапа «'+tariff.stages[cmd.stage].name+'»';
  }else if(op==='adjust'){
   const value=amount.value.trim().replace(',','.');
   if(!/^\d{1,9}(\.\d{1,8})?$/.test(value)||!units(value)){
    review.replaceChildren('Введите положительную сумму до 9 цифр перед запятой и до 8 после неё.');return;
   }
   const before=units(data.balance),after=before+(sign.value==='-'?-1n:1n)*units(value);
   if(after<0n){review.replaceChildren('Недостаточно средств для списания.');return}
   Object.assign(cmd,{amount:(sign.value==='-'?'-':'')+value,expectedBalance:data.balance});
   detail=dollars(before)+' → '+dollars(after)+' ('+sign.value+dollars(units(value))+')';
  }
  const confirm=button('Подтвердить',()=>submit(cmd,confirm),{class:'main ops-confirm'});
  review.replaceChildren(h('div',{class:'desk-two'},
   h('b',{},(data.profile.name||'Без имени')+' · TG ID '+tg),
   h('span',{},adminActions[op]+' · '+adminReasons[cmd.reason]),h('span',{class:'live-warn'},detail)),confirm,
   button('Отмена',()=>review.replaceChildren()));
  confirm.focus();
 }
 async function submit(cmd,confirm){
  if(saving||!confirm.isConnected||signal.aborted)return;
  saving=true;
  const lock=disabled=>panel.querySelectorAll('button,input,select').forEach(el=>el.disabled=disabled);
  lock(true);confirm.textContent='Сохранение…';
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
   saving=false;confirm.disabled=false;confirm.textContent='Повторить запрос';
   if(!review.querySelector('[role=status]'))review.append(h('span',{role:'status'},'Ответ не получен. Повтор с тем же номером безопасен.'));
   return;
  }
  if(signal.aborted)return;
  if(result.outcome==='ok')return complete(result);
  saving=false;lock(false);
  review.replaceChildren(h('span',{class:'live-warn'},adminErrors[result.outcome]||'Действие отклонено. Проверьте параметры.'),
   button('Обновить карточку',()=>complete(null)));
 }
 action.onchange=configure;plan.onchange=setSizes;
 form.oninput=()=>review.replaceChildren();form.onsubmit=prepare;
 panel.ontoggle=()=>{if(panel.open)panel.scrollIntoView({block:'nearest'})};
 configure();panel.append(summary,form,note,review);
 return panel;
}
