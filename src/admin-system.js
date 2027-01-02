// No host identifiers or raw error text are rendered. Each refresh revalidates the session.
function systemMonitor({api,body,denied,msk}){
 const names={pilot:tr('Весь пилот'),api:'API',engine:tr('Движок'),database:'PostgreSQL',watch:tr('Наблюдатель'),backup:tr('Копирование')};
 const date=t=>t==null?tr('Нет замера'):tr('{time} МСК',{time:msk(t)});
 const decimal=n=>n.toLocaleString(I18n.locale,{maximumFractionDigits:2});
 const age=ms=>ms<1000?Math.round(ms)+tr(' мс'):ms<60000?decimal(ms/1000)+tr(' с'):ms<3600000?Math.floor(ms/60000)+tr(' мин'):decimal(ms/3600000)+tr(' ч');
 const chip=(text,state)=>h('b',{class:'sys-state '+state},text);
 const tile=(title,value,detail)=>h('section',{class:'sys-tile'},h('span',{class:'dim'},title),value,h('small',{class:'dim'},detail));
 const pair=(label,value)=>h('div',{class:'sys-line'},h('span',{class:'dim'},label),h('span',{},value));
 const panel=(name,title,state,...rows)=>h('section',{class:'sys-box '+name},
  h('div',{class:'sys-heading'},h('h2',{},title),state),...rows);
 const unknown=()=>chip(tr('Нет замера'),'dim');
 function services(d){
  const engine=!d.engineAt?unknown():!d.engineOk?chip(tr('Цикл просрочен'),'bad'):
   !d.executionOk?chip(tr('Ошибки исполнения'),'live-warn'):chip(tr('Работает'),'ok');
  const pending=d.oldestPendingAt;
  return h('div',{class:'sys-services'},
   tile('API',chip(tr('Доступен'),d.apiOk?'ok':'live-warn'),d.apiOk?tr('Без ошибок 5xx за 2 мин'):tr('Были ошибки 5xx за 2 мин')),
   tile('PostgreSQL',chip(tr('Доступна'),'ok'),tr('Запрос к базе выполнен')),
   tile(tr('Торговый движок'),engine,d.engineAt?date(d.engineAt):tr('Ожидаем первый цикл')),
   tile(tr('Очередь команд'),!d.queueOk?chip(tr('Задержка'),'bad'):chip(pending?tr('В работе'):tr('Пуста'),'ok'),
    pending?tr('Старейшая команда ждёт {duration}',{duration:age(Math.max(0,d.checkedAt-pending))}):tr('Нет ожидающих команд')));
 }
 function market(d){
  const lag=d.quoteAt==null?null:d.checkedAt-d.quoteAt;
  const oldest=d.oldestQuoteAt==null?null:d.checkedAt-d.oldestQuoteAt;
  const failed=d.feedErrorAt!=null&&d.checkedAt-d.feedErrorAt<=60000;
  const fresh=d.engineOk&&d.quotesOk&&lag!=null&&lag>=-1000&&lag<=10000;
  const state=failed?chip(tr('Связь потеряна'),'bad'):fresh?chip(tr('Подключено'),'ok'):
   lag==null?unknown():chip(tr('Нет свежих данных'),'live-warn');
  return panel('sys-market','Bybit',state,
   pair(tr('Последняя котировка'),date(d.quoteAt)),
   pair(tr('Задержка'),lag==null?'—':lag< -1000?tr('Проверьте часы'):age(Math.max(0,lag))),
   pair(tr('Самая старая котировка'),oldest==null?'—':age(Math.max(0,oldest))),
   h('small',{class:'dim'},d.feedErrorAt?tr('Последний сбой · {time}',{time:date(d.feedErrorAt)}):tr('Порог свежести всех пар — 10 секунд.')));
 }
 function backups(b){
  const status=!b?unknown():b.overdue?chip(tr('Копия просрочена'),'bad'):
   b.result==='failed'?chip(tr('Ошибка копирования'),'bad'):chip(tr('Копия актуальна'),'ok');
  return panel('sys-backup',tr('Резервные копии'),status,
   pair(tr('Последний успех'),date(b?.successAt)),pair(tr('Последняя попытка'),date(b?.attemptAt)),
   pair(tr('Результат'),b?.result==='failed'?h('b',{class:'bad'},tr('Ошибка')):b?.result==='ok'?tr('Успешно'):tr('Нет данных')),
   h('small',{class:b?.overdue?'live-warn':'dim'},!b?tr('Отметки копирования недоступны.'):b.overdue?
    tr('Нет подтверждённой копии за 26 часов.'):tr('Предупреждение через 26 часов без успешной копии.')));
 }
 function meter(label,value,limit,format){
  const portion=value!=null&&limit>0?value/limit:null;
  const ceiling=limit==null?tr('Лимит неизвестен'):limit===0?tr('Без лимита'):format(limit);
  return h('div',{class:'sys-meter'},h('div',{class:'sys-line'},
   h('span',{},h('small',{class:'dim'},label+' · '),value==null?'—':format(value),h('span',{class:'dim'},' / '+ceiling)),
   portion!=null&&h('b',{class:portion>=1?'bad':''},decimal(portion*100)+'%')),
   h('div',{class:'sys-track'},portion!=null&&h('i',{style:'width:'+Math.min(100,portion*100)+'%'})));
 }
 function resources(d){
  const rows=d.resources.filter(row=>Object.hasOwn(names,row.service));
  return panel('sys-resources',tr('Ресурсы PeakFunded'),h('small',{class:'dim'},date(d.sampledAt)),
   ...rows.map(row=>h('div',{class:'sys-resource'},
    h('b',{},names[row.service]),meter('CPU',row.cpu,row.cpuLimit,v=>decimal(v)+'%'),
    meter(tr('Память'),row.memory,row.memoryLimit,v=>decimal(v/1048576)+tr(' МиБ')))),
   !rows.length&&h('p',{class:'dim'},tr('Нет измерений ресурсов PeakFunded.')),
   h('small',{class:'dim'},tr('100% CPU соответствует одному ядру. ')+(d.interval?tr('Среднее за {seconds} с. ',{seconds:d.interval}):tr('Для CPU нужны два замера. '))+
     tr('Для каждой службы показан её собственный лимит. Общий лимит пилота действует на все службы вместе.')));
 }
 const status=h('div',{class:'sys-heading',role:'status'}),output=h('div',{class:'sys-output'});
 let stopped=false,request,timer,last;
 body.setAttribute('aria-live','off');
 body.replaceChildren(status,output);
 status.textContent=tr('Проверяем состояние…');
 function draw(d){
  const missed=!d.watchAt||d.checkedAt-d.watchAt>180000;
  status.replaceChildren(h('b',{},tr('Проверено {time}',{time:date(d.checkedAt)})),h('small',{class:missed?'live-warn':'dim'},
   (missed?tr('Нет свежей проверки наблюдателя'):tr('Наблюдатель · {time}',{time:date(d.watchAt)}))+tr(' · Обновление каждые 5 с')));
  output.replaceChildren(services(d),h('div',{class:'sys-panels'},market(d),backups(d.backup)),resources(d));
  last=d.checkedAt;
 }
 function unavailable(database){
  status.replaceChildren(h('b',{class:'bad'},database?tr('PostgreSQL недоступна'):tr('Нет ответа от API')),
   h('small',{class:'dim'},(last?tr('Последняя проверка · {time} · ',{time:date(last)}):'')+tr('Повторяем запрос')));
  output.replaceChildren(h('div',{class:'desk-empty'},database?
   tr('API отвечает. База недоступна, проверить права и получить показатели сейчас нельзя.'):
   tr('Не удалось получить состояние системы. Проверьте соединение.')));
 }
 async function refresh(){
  if(stopped||request||document.hidden)return;
  clearTimeout(timer);
  const controller=request=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),4500);
  try{
   const response=await fetch(api+'/system',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(stopped)return;
   if([401,403].includes(response.status))return denied();
   const data=await response.json();
   if(stopped)return;
   if(!response.ok)return unavailable(response.status===503&&data.detail==='database unavailable');
   draw(data);
  }catch(error){
   if(!stopped)unavailable(false);
  }finally{
   clearTimeout(timeout);request=null;
   if(!stopped)timer=setTimeout(refresh,5000);
  }
 }
 return {refresh,stop(){stopped=true;clearTimeout(timer);request?.abort()}};
}
