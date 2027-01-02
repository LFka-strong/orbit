// ═════════ ЗАПУСК ═════════
async function boot(){
 document.body.inert=true;
 const guest=S;
 S={name:'',wallet:0,active:null,accounts:[],notes:[],certs:[],payouts:[],clock:0,view:'accounts',pending:true};
 initTelegram();
 if(!TG)await TelegramAuth.load();
 if(telegramLogin)await telegramLogin;
 if(!S.remote){
  if(TelegramAuth.allowLocal())S=guest;
  else{S.locked=true;S.view='profile'}
 }
 document.body.inert=false;
 if(COIN_LIST.includes(S.pair))pair.value=S.pair;
 if(!S.locked){pairLabel();Chart.start()}
 const {peakLocaleView,...state}=history.state||{};
 if(peakLocaleView)history.replaceState(state,'');
 const target=peakLocaleView||S.view;
 go(TelegramAuth.returning?'profile':Object.hasOwn(PAGES,target)||target==='trade'?target:'accounts');
 if(!S.locked)connect();
}
// две вкладки не должны вести одни и те же счета одновременно
if(navigator.locks)navigator.locks.request('orbit',{ifAvailable:true},l=>{leader=!!l;boot();return l?new Promise(()=>{}):undefined}).catch(boot);
else boot();
