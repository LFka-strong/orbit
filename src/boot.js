// ═════════ ЗАПУСК ═════════
function boot(){
 if(COIN_LIST.includes(S.pair))pair.value=S.pair;
 pairLabel();initTelegram();Chart.start();go(PAGES[S.view]||S.view==='trade'?S.view:'accounts');connect();
}
// две вкладки не должны вести одни и те же счета одновременно
if(navigator.locks)navigator.locks.request('orbit',{ifAvailable:true},l=>{leader=!!l;boot();return l?new Promise(()=>{}):undefined}).catch(boot);
else boot();
