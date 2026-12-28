// Профиль Telegram хранится только на сервере. Локальное состояние S не отправляем.
const TelegramAuth=(()=>{
 const api='/api/auth/';
 let profile=null,enabled=false,busy=false,message='',generation=0;
 const url=new URL(location.href),result=url.searchParams.get('login');
 const returning=['ok','failed','cancelled'].includes(result);
 if(returning){
  url.searchParams.delete('login');
  history.replaceState(history.state,'',url);
  if(result==='cancelled')message='Вход отменён.';
  if(result==='failed')message='Не удалось подтвердить вход. Попробуйте ещё раз.';
 }
 function refresh(){if(S.view==='profile'){uiDirty=true;render()}}
 async function request(path,data){
  const res=await fetch(api+path,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000),
   ...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  if(!res.ok)throw new Error('Telegram login unavailable',{cause:res.status});
  return res.json();
 }
 async function load(initData=''){
  const id=++generation;
  busy=true;
  if(initData)profile=null;
  refresh();
  try{
   if(initData)await request('telegram/mini',{initData});
   const info=await request('session');
   if(id!==generation)return;
   enabled=info.enabled;
   if(!enabled)message='Вход через Telegram пока не настроен.';
   profile=info.profile;
   if(profile){message='';ProfileSync.enter(profile)}
   else if(S.remote)ProfileSync.leave();
   else if(initData||result==='ok')message='Сессия не создана. Проверьте разрешение на cookie и повторите вход.';
  }catch(error){
   if(id!==generation)return;
   if(S.remote){
    if(error.cause===401)ProfileSync.leave();
    else message='Не удалось проверить сессию.';
    return;
   }
   profile=null;
   enabled=false;
   message=error.cause===401?'Срок входа истёк. Откройте приложение заново.':'Вход через Telegram временно недоступен.';
  }finally{
   if(id===generation){busy=false;refresh()}
  }
 }
 async function logout(everywhere){
  if(busy)return;
  ++generation;
  busy=true;refresh();
  try{
   await request(everywhere?'logout?everywhere=true':'logout',{});
   profile=null;
   ProfileSync.leave();
   message=everywhere?'Вы вышли на всех устройствах.':'Вы вышли из профиля.';
  }catch{
   message='Не удалось выйти. Проверьте подключение и повторите попытку.';
  }finally{busy=false;refresh()}
 }
 function panel(){
  const button=(label,on)=>h('button',{on,disabled:busy},label);
  const controls=profile?h('div',{class:'btns'},button('Выйти',()=>logout(false)),button('Выйти на всех устройствах',()=>logout(true))):
   enabled&&!TG?h('form',{method:'post',action:api+'telegram/start'},h('button',{type:'submit',class:'main',disabled:busy},'Войти через Telegram')):
   !busy&&button('Повторить проверку',()=>load(TG?.initData));
  return h('section',{class:'card auth-panel'},
   h('div',{},h('h2',{},profile?profile.name||'Профиль Telegram':'Telegram'),
    profile?h('p',{class:'dim'},'ID '+profile.telegramId+' · Баланс на сервере '+cash(S.remote?S.wallet:Number(profile.balance))):
     h('p',{class:'dim'},'Один профиль для сайта и Telegram. После входа счета и настройки синхронизируются. Локальные данные останутся в браузере отдельно.'),
    (busy||message)&&h('p',{role:'status',class:'dim'},busy?'Проверяем сессию…':message)),
   controls);
 }
 addEventListener('pageshow',e=>{if(e.persisted&&!busy)load()});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&profile)load()});
 return {load,panel,returning};
})();
