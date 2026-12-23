
// ═════════ TELEGRAM MINI APP ═════════
// Скрипт Telegram грузится отдельно. Если он недоступен или страница открыта в браузере, всё работает как обычный сайт.
let telegramDone=false,TG=null,lastRoot='accounts';
function haptic(kind){                             // ok, bad: итог действия; pick: переключение
 if(!TG?.isVersionAtLeast('6.1'))return;const f=TG.HapticFeedback;
 try{kind==='pick'?f.selectionChanged():f.notificationOccurred(kind==='bad'?'error':'success')}catch{}
}
// «Назад» в шапке Telegram закрывает верхний слой: окно, меню, полный экран, вложенную страницу
const backStep=()=>$('dialog').open?()=>$('dialog').close():menuBtn?()=>closeMenu():document.body.classList.contains('full')?()=>Chart.leaveFull():SUBS[S.view]?()=>go(lastRoot):null;
function syncBack(){if(!TG?.isVersionAtLeast('6.1'))return;const on=!!backStep();if(TG.BackButton.isVisible!==on)on?TG.BackButton.show():TG.BackButton.hide()}
// t.me/бот?startapp=BTC открывает монету, startapp=new, tours, rules и другие названия открывают раздел
function openStart(p){
 p=String(p||'').toUpperCase();const sym=COIN_LIST.find(s=>coinOf(s)===p),view=p.toLowerCase();
 if(sym){if(pair.value!==sym){pair.value=sym;pair.onchange()}go('trade')}
 else if(view==='trade'||Object.hasOwn(PAGES,view))go(view);
}
function initTelegram(){
 const tg=window.Telegram?.WebApp;if(telegramDone||!tg?.platform||tg.platform==='unknown')return;
 telegramDone=true;TG=tg;document.body.classList.add('tg');if(!S.name)S.name=String(tg.initDataUnsafe?.user?.first_name||'').slice(0,30);
 const call=(name,...a)=>{try{tg[name]?.(...a)}catch{}};
 call('ready');call('expand');call('disableVerticalSwipes');call('setHeaderColor','#0a0f17');call('setBackgroundColor','#04070c');call('setBottomBarColor','#0a0f17');
 call('onEvent','activated',wake);call('onEvent','deactivated',save);call('onEvent','fullscreenChanged',()=>{if(!tg.isFullscreen)Chart.leaveFull()});
 call('onEvent','backButtonClicked',()=>{backStep()?.();syncBack()});
 const see=new MutationObserver(syncBack);see.observe($('dialog'),{attributeFilter:['open']});see.observe(document.body,{attributeFilter:['class']});for(const id of ['menu','coins','accMenu'])see.observe($(id),{attributeFilter:['hidden']});
 document.addEventListener('click',e=>{const a=e.target.closest?.('a[target=_blank]');if(a){e.preventDefault();call('openLink',a.href)}});
 setTimeout(()=>{openStart(tg.initDataUnsafe?.start_param);syncBack()});   // после запуска страницы
}
// на телефоне нижняя панель не должна вставать над клавиатурой
addEventListener('focusin',e=>document.body.classList.toggle('typing',e.target.matches?.('input[type=number],input[type=text],input:not([type]),textarea')||false));
addEventListener('focusout',()=>document.body.classList.remove('typing'));
