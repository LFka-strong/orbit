// РџСЂРѕС„РёР»СЊ Telegram С…СЂР°РЅРёС‚СЃСЏ С‚РѕР»СЊРєРѕ РЅР° СЃРµСЂРІРµСЂРµ. Р›РѕРєР°Р»СЊРЅРѕРµ СЃРѕСЃС‚РѕСЏРЅРёРµ S РЅРµ РѕС‚РїСЂР°РІР»СЏРµРј.
const TelegramAuth=(()=>{
 const api='/api/auth/';
 let profile=null,enabled=false,busy=false,message='',generation=0;
 const url=new URL(location.href),result=url.searchParams.get('login');
 const returning=['ok','failed','cancelled'].includes(result);
 if(returning){
  url.searchParams.delete('login');
  history.replaceState(history.state,'',url);
  if(result==='cancelled')message='Р’С…РѕРґ РѕС‚РјРµРЅС‘РЅ.';
  if(result==='failed')message='РќРµ СѓРґР°Р»РѕСЃСЊ РїРѕРґС‚РІРµСЂРґРёС‚СЊ РІС…РѕРґ. РџРѕРїСЂРѕР±СѓР№С‚Рµ РµС‰С‘ СЂР°Р·.';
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
   if(profile)message='';
   else if(initData||result==='ok')message='РЎРµСЃСЃРёСЏ РЅРµ СЃРѕР·РґР°РЅР°. РџСЂРѕРІРµСЂСЊС‚Рµ СЂР°Р·СЂРµС€РµРЅРёРµ РЅР° cookie Рё РїРѕРІС‚РѕСЂРёС‚Рµ РІС…РѕРґ.';
  }catch(error){
   if(id!==generation)return;
   profile=null;
   enabled=false;
   message=error.cause===401?'РЎСЂРѕРє РІС…РѕРґР° РёСЃС‚С‘Рє. РћС‚РєСЂРѕР№С‚Рµ РїСЂРёР»РѕР¶РµРЅРёРµ Р·Р°РЅРѕРІРѕ.':'Р’С…РѕРґ С‡РµСЂРµР· Telegram РІСЂРµРјРµРЅРЅРѕ РЅРµРґРѕСЃС‚СѓРїРµРЅ.';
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
   message=everywhere?'Р’С‹ РІС‹С€Р»Рё РЅР° РІСЃРµС… СѓСЃС‚СЂРѕР№СЃС‚РІР°С….':'Р’С‹ РІС‹С€Р»Рё РёР· РїСЂРѕС„РёР»СЏ.';
  }catch{
   message='РќРµ СѓРґР°Р»РѕСЃСЊ РІС‹Р№С‚Рё. РџСЂРѕРІРµСЂСЊС‚Рµ РїРѕРґРєР»СЋС‡РµРЅРёРµ Рё РїРѕРІС‚РѕСЂРёС‚Рµ РїРѕРїС‹С‚РєСѓ.';
  }finally{busy=false;refresh()}
 }
 function panel(){
  const button=(label,on)=>h('button',{on,disabled:busy},label);
  const controls=profile?h('div',{class:'btns'},button('Р’С‹Р№С‚Рё',()=>logout(false)),button('Р’С‹Р№С‚Рё РЅР° РІСЃРµС… СѓСЃС‚СЂРѕР№СЃС‚РІР°С…',()=>logout(true))):
   enabled&&!TG?h('form',{method:'post',action:api+'telegram/start'},h('button',{type:'submit',class:'main',disabled:busy},'Р’РѕР№С‚Рё С‡РµСЂРµР· Telegram')):
   !busy&&button('РџРѕРІС‚РѕСЂРёС‚СЊ РїСЂРѕРІРµСЂРєСѓ',()=>load(TG?.initData));
  return h('section',{class:'card auth-panel'},
   h('div',{},h('h2',{},profile?profile.name||'РџСЂРѕС„РёР»СЊ Telegram':'Telegram'),
    profile?h('p',{class:'dim'},'ID '+profile.telegramId+' В· Р‘Р°Р»Р°РЅСЃ РЅР° СЃРµСЂРІРµСЂРµ '+cash(Number(profile.balance))):
     h('p',{class:'dim'},'РћРґРёРЅ РїСЂРѕС„РёР»СЊ РґР»СЏ СЃР°Р№С‚Р° Рё Telegram. РЎС‡РµС‚Р° Рё СЃРґРµР»РєРё РїРѕРєР° РѕСЃС‚Р°СЋС‚СЃСЏ РІ СЌС‚РѕРј Р±СЂР°СѓР·РµСЂРµ.'),
    (busy||message)&&h('p',{role:'status',class:'dim'},busy?'РџСЂРѕРІРµСЂСЏРµРј СЃРµСЃСЃРёСЋвЂ¦':message)),
   controls);
 }
 addEventListener('pageshow',e=>{if(e.persisted&&!busy)load()});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&profile)load()});
 return {load,panel,returning};
})();
