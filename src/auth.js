// Профиль Telegram хранится только на сервере. Локальное состояние S не отправляем.
const TelegramAuth=(()=>{
 const api='/api/auth/';
 let profile=null,enabled=false,busy=false,message='',generation=0;
 const marker='peak_server_v1';
 let local=false,seen=false;
 try{seen=localStorage.getItem(marker)==='1'}catch{seen=false}
 function serverOnly(){
  if(seen)return;
  seen=true;
  try{localStorage.setItem(marker,'1')}catch{console.warn(tr('Не удалось запомнить режим профиля'))}
 }
 const url=new URL(location.href),result=url.searchParams.get('login');
 const returning=['ok','failed','cancelled','paused'].includes(result);
 if(returning){
  url.searchParams.delete('login');
  history.replaceState(history.state,'',url);
  if(result==='paused')message=tr('Вход временно ограничен. Повторите попытку позже.');
  if(result==='cancelled')message=tr('Вход отменён.');
  if(result==='failed')message=tr('Не удалось подтвердить вход. Попробуйте ещё раз.');
 }
 function isAdmin(){return !!S.remote&&!busy&&profile?.admin===true}
 function updateRole(role){
  if(!profile||busy||(profile.adminRole??null)===role)return;
  profile.adminRole=role;
  profile.admin=!!role;
  if(S.view==='admin')go('profile');
  refresh();
 }
 function refresh(){
  if(S.view==='admin'){
   if(busy)return AdminDesk.suspend();
   if(!isAdmin())return go('profile');
  }
  if(S.view==='profile'||S.view==='admin'){uiDirty=true;render()}
 }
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
   let info=await request('session');
   if(id!==generation)return;
   if(initData&&info.enabled){
    serverOnly();
    await request('telegram/mini',{initData});
    info=await request('session');
   }
   if(id!==generation)return;
   enabled=info.enabled;
   if(enabled)serverOnly();
   local=!enabled&&!seen;
   if(!enabled)message=tr('Вход через Telegram пока не настроен.');
   if(S.view==='admin'&&profile?.adminRole!==info.profile?.adminRole)AdminDesk.leave();
   profile=info.profile;
   if(profile){message='';ProfileSync.enter(profile)}
   else if(S.remote)ProfileSync.leave();
   else if(initData||result==='ok')message=tr('Сессия не создана. Проверьте разрешение на cookie и повторите вход.');
  }catch(error){
   if(id!==generation)return;
   if(S.remote){
    if(error.cause===401)ProfileSync.leave();
    else{
     if(profile)delete profile.admin;
     message=tr('Не удалось проверить сессию.');
    }
    return;
   }
   local=error.cause===404&&!seen;
   profile=null;
   enabled=false;
   message=error.cause===423?tr('Вход временно ограничен. Повторите попытку позже.'):error.cause===401?tr('Срок входа истёк. Откройте приложение заново.'):tr('Вход через Telegram временно недоступен.');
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
   message=everywhere?tr('Вы вышли на всех устройствах.'):tr('Вы вышли из профиля.');
  }catch{
   message=tr('Не удалось выйти. Проверьте подключение и повторите попытку.');
  }finally{busy=false;refresh()}
 }
 function panel(){
  const button=(label,on)=>h('button',{on,disabled:busy},label);
  const controls=profile?h('div',{class:'btns'},button(tr('Выйти'),()=>logout(false)),button(tr('Выйти на всех устройствах'),()=>logout(true))):
   enabled&&!TG?h('form',{method:'post',action:api+'telegram/start'},h('button',{type:'submit',class:'main',disabled:busy},tr('Войти через Telegram'))):
   !busy&&button(tr('Повторить проверку'),()=>location.reload());
  return h('section',{class:'card auth-panel'},
   h('div',{},h('h2',{},profile?profile.name||tr('Профиль Telegram'):'Telegram'),
    profile?h('p',{class:'dim'},'ID '+profile.telegramId+tr(' · Баланс на сервере ')+cash(S.remote?S.wallet:Number(profile.balance))):
     h('p',{class:'dim'},tr('Сайт и Mini App используют один профиль. При первом входе вы начнёте с нуля. Старые счета и настройки останутся в этом браузере и не появятся в профиле.')),
    (busy||message)&&h('p',{role:'status',class:'dim'},busy?tr('Проверяем сессию…'):message)),
   controls);
 }
 addEventListener('pageshow',e=>{if(e.persisted&&!busy)load()});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&profile)load()});
 addEventListener('storage',e=>{if(e.key===marker&&e.newValue==='1'&&local)location.reload()});
 return {load,panel,returning,isAdmin,updateRole,role:()=>isAdmin()?profile.adminRole:null,actor:()=>profile?.telegramId,allowLocal:()=>local&&!seen};
})();
