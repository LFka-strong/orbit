// Один и тот же протокол для браузера и Mini App. Локальное хранилище сюда не входит.
const ProfileSync=(()=>{
 const syncText=globalThis.tr??(s=>s);
 let owner=null,ws=null,ready=false,version=-1,delay=500,retry,watchdog;
 let busy=false,selectId=null,reading=false;
 let revision=-1,saving=false,queued=null,saveTimer,deferred;
 const status=()=>ready?'':version<0?syncText('Загружаем профиль…'):syncText('Связь с профилем потеряна. Только просмотр. Переподключаемся…');
 function banner(){
  $('banner').textContent=status();
  $('banner').hidden=ready;
 }
 function block(a){
  return status()||(busy?syncText('Ждём ответ сервера'):!a?syncText('Сначала откройте счёт'):a.paused?syncText('Торговля на паузе до 00:00 UTC'):null);
 }
 function enter(profile){
  if(owner===profile.telegramId)return;
  if(owner)return leave();
  const fromLogin=S.locked;
  owner=profile.telegramId;
  S={remote:true,name:'',wallet:0,active:null,accounts:[],notes:[],certs:[],payouts:[],clock:0,view:'accounts'};
  catching=false;rowsSig='';
  $('dialog').close();closeMenu();$('page').replaceChildren();
  Chart.replaceSettings({},null);
  go('accounts');open();
  if(fromLogin){Chart.start();connect()}
 }
 function leave(){
  if(!owner)return;
  owner=null;ready=false;
  clearTimeout(retry);clearTimeout(watchdog);clearTimeout(saveTimer);
  const old=ws;ws=null;old?.close();
  document.body.hidden=true;
  S={remote:true,accounts:[],notes:[],certs:[],payouts:[],view:'accounts'};
  location.reload();
 }
 function reconnect(){
  if(!owner)return;
  const old=ws;ws=null;old?.close();
  clearTimeout(watchdog);clearTimeout(retry);
  ready=false;banner();
  retry=setTimeout(open,delay);delay=Math.min(15000,delay*2);
 }
 function touch(){
  clearTimeout(watchdog);watchdog=setTimeout(reconnect,25000);
 }
 function open(){
  if(!owner||ws)return;
  const url=new URL('/api/sync/live',location.href);
  url.protocol=location.protocol==='https:'?'wss:':'ws:';
  const channel=ws=new WebSocket(url);
  touch();
  channel.onclose=e=>{
   if(ws!==channel)return;
   if(e.code===4401)return leave();
   reconnect();
  };
  channel.onmessage=e=>{
   if(ws!==channel)return;
   touch();
   const data=JSON.parse(e.data);
   if(!data.ping&&data.telegramId!==owner)return leave();
   if('adminRole' in data)TelegramAuth.updateRole(data.adminRole);
   if(data.ping)return;
   if(ready&&data.version<=version)return;
   if(data.version<version||data.base!=null&&(!ready||data.base!==version))return reconnect();
   apply(data);
   version=data.version;ready=true;delay=500;banner();
   uiDirty=true;
   if(!$('dialog').open&&!pressing)render();
   flush();
  };
 }
 function mergeAccount(a){
  a.remote=true;
  const old=S.accounts.find(x=>x.id===a.id);
  if(!old)return a;
  // Окна TP/SL и перетаскивание на графике держат ссылки на объекты.
  for(const key of ['positions','orders']){
   a[key]=a[key].map(item=>Object.assign(old[key].find(x=>x.id===item.id)||{},item));
  }
  if(!a.hist){
   const start=a.curve[0]?.[0];
   a.curve=start==null?old.curve:old.curve.filter(p=>p[0]<start).concat(a.curve).slice(-16000);
  }
  return Object.assign(old,a);
 }
 function apply(data){
  S.accounts=data.accounts.map(mergeAccount);
  S.clock=S.accounts.reduce((t,a)=>Math.max(t,a.clock),0);
  S.active=current()?.id||live()[0]?.id||null;
  S.wallet=data.wallet;S.notes=data.notes;
  for(const k of ['certs','payouts'])S[k]=data[k].map(item=>{
   const a=S.accounts.find(x=>x.id===item.accountId);
   return {...item,acc:a?label(a):'—'};
  });
  if(data.chart&&saving)deferred=data;
  if(data.chart&&data.settingsVersion>=revision){
   if(data.settingsVersion>revision&&queued&&!saving){
    queued=null;toast(syncText('Настройки изменились на другом устройстве. Загружена версия сервера.'));
   }
   if(!queued&&!saving){
    S.name=data.name;
    if(data.settingsVersion>revision||!ready)Chart.replaceSettings(data.chart,data.preferences.pair);
    revision=data.settingsVersion;
   }
  }
  if(selectId&&live().some(a=>a.id===selectId)){
   S.active=selectId;selectId=null;go('trade');
  }
 }
 async function api(path,body,method=body?'POST':'GET'){
  const res=await fetch('/api/'+path,{method,credentials:'same-origin',cache:'no-store',
   signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json','X-Peak-Profile':owner},
   body:JSON.stringify(body)});
  if(res.status===401||res.status===403)leave();
  if(!res.ok){
   const error=new Error('API '+res.status,{cause:res.status});
   if(res.status===503&&res.headers?.get('content-type')?.includes('application/json')){
    try{error.tradingUnavailable=(await res.json())?.detail==='trading unavailable'}
    catch(parseError){console.warn('Invalid 503 response',parseError.name)}
   }
   throw error;
  }
  return res.json();
 }
 async function command(payload,select=false){
  if(!ready||busy)return status()||syncText('Операция уже отправлена');
  if(Object.values(payload).some(x=>typeof x==='number'&&!Number.isFinite(x)))return syncText('Проверьте параметры операции');
  busy=true;
  const request_id=crypto.randomUUID();
  try{
   let submitted=false;
   for(let i=0;i<30&&owner;i++){
    if(i)await new Promise(resolve=>setTimeout(resolve,500));
    if(!owner)break;
    try{
     // Повтор после потери HTTP-ответа всегда имеет тот же ключ.
     const {result}=await (submitted?api('trading/commands/'+request_id):api('trading/commands',{...payload,request_id}));
     submitted=true;
     if(!result)continue;
     if(result.error)return result.error;
     if(select){
      if(live().some(a=>a.id===result.account_id)){S.active=result.account_id;go('trade')}
      else selectId=result.account_id;
     }
     return null;
    }catch(error){
     if(error.cause===423)return syncText('Приём операций приостановлен. Доступен просмотр.');
     if(error.cause===503){
      // Only a refusal on the first POST proves that nothing was queued.
      // A retry or a failed status check can follow an accepted command.
      if(i===0&&error.tradingUnavailable&&payload.action==='create')
       return syncText('Челлендж не открыт. Торговый движок или котировки недоступны. Дождитесь восстановления сервиса.');
      return syncText('Сервис временно недоступен. Проверьте состояние счёта перед повтором.');
     }
     if(error.cause===422)return syncText('Проверьте параметры операции');
     if(error.cause===404)return syncText('Счёт или операция недоступны');
     if(error.cause||i>=2)break;
    }
   }
   reconnect();
   return syncText('Нет подтверждения операции. Проверьте состояние счёта после подключения.');
  }finally{busy=false}
 }
 function preferences(name=S.name){
  if(!ready){toast(syncText('Нет связи. Настройки не сохранены.'),'bad');return}
  queued={name,pair:pair.value,chart:structuredClone(Chart.settings())};
  clearTimeout(saveTimer);saveTimer=setTimeout(flush,150);
 }
 function rename(name){S.name=name;preferences(name)}
 async function flush(){
  if(!ready||!queued||saving)return;
  const update=queued;queued=null;saving=true;
  try{
   const ack=await api('sync/settings',{...update,revision},'PUT');
   revision=ack.revision;
   if(deferred&&deferred.settingsVersion>revision){
    queued=null;reconnect();
   }
  }catch(error){
   queued=null;
   toast(error.cause===409?syncText('Настройки изменились на другом устройстве. Загружаем версию сервера.'):syncText('Настройки не сохранены. Сверяемся с сервером.'),'bad');
   reconnect();
  }finally{deferred=null;saving=false;if(queued)flush()}
 }
 async function read(){
  const ids=S.notes.filter(n=>!n.read).map(n=>n.id);
  if(!ready||reading||!ids.length)return;
  reading=true;
  try{await api('sync/read',{ids})}
  catch(error){toast(syncText('Не удалось отметить уведомления прочитанными'),'bad')}
  finally{reading=false}
 }
 addEventListener('offline',reconnect);
 addEventListener('online',()=>{if(owner&&!ready){clearTimeout(retry);open()}});
 addEventListener('pageshow',e=>{if(e.persisted)reconnect()});
 return {enter,leave,status,block,banner,command,preferences,rename,read};
})();
