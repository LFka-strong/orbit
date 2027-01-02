// ═════════ ЭКРАНЫ ═════════
const usd=(x,sign=false,d=2)=>x==null||!isFinite(x)?'—':(x<0?'−':sign&&x>0?'+':'')+'$'+Math.abs(x).toLocaleString(uiLocale,{minimumFractionDigits:d,maximumFractionDigits:d});
const uiText=globalThis.tr??(s=>s),uiMessage=globalThis.messageText??(s=>s);
const uiEnglish=globalThis.I18n?.lang==='en',uiLocale=globalThis.I18n?.locale??'ru-RU';
const uiDecimal=uiEnglish?'.':',';
const pct=(x,sign=false,d=2)=>x==null||!isFinite(x)?'—':(x<0?'−':sign&&x>0?'+':'')+Math.abs(x*100).toFixed(d)+'%';
const feeAmount=x=>Math.abs(x)>0&&Math.abs(x)<.01?usd(x,false,8).replace(/(\d{2})0+$/,'$1'):usd(x);
const feeRate=rate=>pct(rate,false,3).replace('.',uiDecimal);
const feeTerms=uiText('Комиссия за вход — ')+feeRate(ENTRY_FEE)+uiText(', за выход — ')+feeRate(EXIT_FEE)+'.';
const cash=x=>usd(x,false,Math.abs(x%1)<.005?0:2);
const tone=x=>x>0?'ok':x<0?'bad':'';
const when=t=>{const s=new Date(t).toISOString();return (globalThis.I18n?.date(s,0)??s.slice(8,10)+'.'+s.slice(5,7))+' '+s.slice(11,16)+' UTC'};
const dur=ms=>{const m=Math.round(ms/60000);return m<1?uiText('<1м'):m<60?m+uiText('м'):m<1440?Math.floor(m/60)+uiText('ч ')+m%60+uiText('м'):Math.floor(m/1440)+uiText('д ')+Math.floor(m%1440/60)+uiText('ч')};
function h(tag,props,...kids){                     // весь текст идёт через textContent, разметка из данных невозможна
 const e=document.createElement(tag);
 for(const [k,v] of Object.entries(props||{})){if(v==null)continue;if(k==='on')e.onclick=v;else if(k==='class')e.className=v;else if(k in e&&k!=='list')e[k]=v;else e.setAttribute(k,v)}
 for(const c of kids.flat())if(c!=null&&c!==false)e.append(c);
 return e;
}
function svg(w,hh,body,cls=''){const d=document.createElement('div');d.className=cls;d.innerHTML='<svg viewBox="0 0 '+w+' '+hh+'" width="100%" height="'+hh+'">'+body+'</svg>';return d}   // body собирается только из чисел
const card=(title,...kids)=>h('section',{class:'card'},title&&h('h3',{},title),...kids);
const kv=(k,v,cls='')=>h('div',{class:'kv'},h('span',{},k),h('b',{class:cls},v));
const chip=(text,cls='')=>h('span',{class:'chip '+cls},text);
const barWidth=part=>(100*Math.min(1,Math.max(0,part||0))).toFixed(1)+'%';
const bar=(part,cls)=>h('div',{class:'bar'},h('i',{class:cls,style:'width:'+barWidth(part)}));
const empty=(title,text,...b)=>h('div',{class:'empty'},h('h2',{},title),h('p',{},text),h('div',{class:'btns'},...b));

let toastTimer=0;
function toast(text,kind=''){const t=$('toast');t.textContent=uiMessage(text);t.className='show '+kind;if(kind==='ok'||kind==='bad')haptic(kind);clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.className='',4500)}
const act=(fn,okText)=>async()=>{let e=fn();if(e?.then)e=await e;if(e)toast(e,'bad');else if(okText)toast(okText,'ok');uiDirty=true;render()};
function ask(title,text,yes,fn){
 const d=$('dialog');d.replaceChildren(h('h3',{},title),h('p',{},text),h('div',{class:'btns'},h('button',{on:()=>d.close()},uiText('Отмена')),h('button',{class:'main',on:()=>{d.close();act(fn)()}},yes)));d.showModal();
}

// ───────── навигация ─────────
const VIEWS={accounts:uiText('Обзор'),stats:uiText('Статистика'),trade:uiText('Торговля'),tours:uiText('Турниры'),more:uiText('Ещё')};
const SUBS={new:'more',records:'more',certs:'more',rules:'more',profile:'more',accountHistory:'more',admin:'more',notes:'more'};
const NAV_ICONS={
 accounts:'<rect x="3" y="3" width="7.2" height="7.2" rx="1.7"/><rect x="13.8" y="3" width="7.2" height="7.2" rx="1.7"/><rect x="3" y="13.8" width="7.2" height="7.2" rx="1.7"/><rect x="13.8" y="13.8" width="7.2" height="7.2" rx="1.7"/>',
 trade:'<path d="M6.5 6v4m0 8v3m11-18v3m0 8v4"/><rect x="3.5" y="10" width="6" height="8" rx="1.4"/><rect x="14.5" y="6" width="6" height="8" rx="1.4"/>',
 stats:'<path d="M4.5 20v-6m7.5 6V4m7.5 16V9" stroke-width="3.2"/>',
 tours:'<path d="M6.5 3.5h11v5a5.5 5.5 0 0 1-11 0zM6.5 5H2.6C2.5 10 4 11.4 7.3 11.4M17.5 5h3.9c.1 5-1.4 6.4-4.7 6.4M12 14v3.1a3.7 3.7 0 0 0 3.7 3.7H8.3a3.7 3.7 0 0 0 3.7-3.7M7.5 20.8h9"/>',
 more:'<path d="M4.5 12h.1m7.35 0h.1m7.35 0h.1" stroke-width="3.8"/>',
 arrow:'<path d="M3.4 8 12 16.4 20.6 8" stroke-width="2.8"/>'
};
for(const box of ['topnav','botnav'])for(const [v,title] of Object.entries(VIEWS)){
 const more=v==='more',arrow=more&&box==='topnav';
 const icon=svg(24,24,NAV_ICONS[arrow?'arrow':v]).firstElementChild;
 icon.setAttribute('aria-hidden','true');
 const props=more?{'aria-haspopup':'menu','aria-expanded':'false',on:e=>toggleMenu(e.currentTarget)}:{on:()=>go(v)};
 $(box).append(h('button',{'data-go':v,...props},arrow?[title,icon]:[icon,title]));
}
// «Ещё»: выпадающее меню. На ПК раскрывается вниз от кнопки, на телефоне вверх от нижней панели
const MENU=[['new',uiText('Новый челлендж')],['records',uiText('Рекорды')],['certs',uiText('Сертификаты')],null,['rules',uiText('Правила')],['notes',uiText('Уведомления')],['profile',uiText('Профиль')]];
let menuBtn=null,menuBox=null;
initLanguageMenu();
for(const m of MENU)$('menu').append(!m?h('hr'):h('button',{role:'menuitem','data-item':m[0],on:()=>{closeMenu();go(m[0])}},m[1]));
function closeMenu(back=false){if(!menuBtn)return;menuBox.hidden=true;menuBtn.setAttribute('aria-expanded','false');if(back)menuBtn.focus();menuBtn=null}
function toggleMenu(b,m=$('menu')){
 const again=menuBtn===b;closeMenu();if(again)return;
 menuBox=m;const r=b.getBoundingClientRect(),up=r.top>innerHeight/2;menuBtn=b;m.hidden=false;b.setAttribute('aria-expanded','true');
 for(const x of m.querySelectorAll('[data-item]'))x.classList.toggle('on',x.dataset.item===S.view);
 const left=m.id==='languageMenu'?r.right-m.offsetWidth:r.left;
 m.style.left=Math.max(8,Math.min(left,document.documentElement.offsetWidth-m.offsetWidth-8))+'px';m.style.top=up?'auto':r.bottom+6+'px';m.style.bottom=up?innerHeight-r.top+8+'px':'auto';
}
addEventListener('pointerdown',e=>{if(menuBtn&&!menuBox.contains(e.target)&&!menuBtn.contains(e.target))closeMenu()},true);
// Верхняя кнопка «Ещё» уезжает со страницей, нижняя остаётся на экране.
addEventListener('scroll',()=>{if(menuBtn&&$('top').contains(menuBtn))closeMenu()},{passive:true});
let menuWidth=innerWidth;addEventListener('resize',()=>{if(innerWidth!==menuWidth){menuWidth=innerWidth;closeMenu()}});   // высота меняется и от адресной строки телефона
addEventListener('keydown',e=>{
 if(!menuBtn)return;if(e.key==='Escape')return closeMenu(true);
 const step=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;if(!step)return;
 e.preventDefault();const all=[...menuBox.querySelectorAll('[role^=menuitem]')],i=all.indexOf(document.activeElement);all[i<0?(step>0?0:all.length-1):(i+step+all.length)%all.length].focus();
});
// список монет: живая цена и изменение за сутки прямо в меню
const COINS={BTC:['Bitcoin','#f7931a'],ETH:['Ethereum','#8c9eff'],SOL:['Solana','#b07cff'],TRX:['TRON','#ff5a5f'],ZEC:['Zcash','#f4b728'],XRP:['XRP','#9fb3c8'],DOGE:['Dogecoin','#d8bd5a'],BNB:['BNB','#f3ba2f'],ADA:['Cardano','#5b8dff'],LINK:['Chainlink','#5f8bf5']};
const badge=c=>h('span',{class:'coin','aria-hidden':'true',style:'background:'+COINS[c][1]},c[0]);
const coinRows=COIN_LIST.map(s=>{
 const c=coinOf(s),price=h('b',{},'—'),chg=h('small',{},'—'),el=h('button',{role:'menuitemradio','data-item':s,on:()=>{closeMenu(true);if(pair.value!==s){pair.value=s;pair.onchange()}}},badge(c),h('span',{},h('b',{},c),h('small',{},COINS[c][0])),h('span',{class:'right'},price,chg));
 $('coins').append(el);return {s,el,price,chg};
});
function liveCoins(){
 if($('coins').hidden)return;
 for(const r of coinRows){const q=online&&PX[r.s],t=TK[r.s];setText(r.price,q?r.s===pair.value?fmt(q.last):String(t?.lastPrice||q.last):'—');setText(r.chg,q?pct(q.chg,true):'—',q?tone(q.chg):'')}
}
function pairLabel(){const c=coinOf(pair.value);$('pairBtn').replaceChildren(badge(c),h('span',{},h('b',{},c),h('small',{},COINS[c][0])));for(const r of coinRows){r.el.classList.toggle('on',r.s===pair.value);r.el.setAttribute('aria-checked',String(r.s===pair.value))}}
$('pairBtn').onclick=()=>{toggleMenu($('pairBtn'),$('coins'));for(const r of coinRows)r.el.classList.toggle('on',r.s===pair.value);liveCoins()};
function go(v){
 document.body.classList.toggle('login-only',!!S.locked);
 if(S.locked||v==='admin'&&!TelegramAuth.isAdmin())v='profile';
 if(S.view==='admin'&&v!=='admin')AdminDesk.leave();
 if(v==='profile'||v==='accountHistory'||v==='admin')$('profileBtn').setAttribute('aria-current','page');
 else $('profileBtn').removeAttribute('aria-current');
 if(v!==S.view)haptic('pick');if(!SUBS[v])lastRoot=v;
 S.view=v;$('page').hidden=v==='trade';$('trade').hidden=v!=='trade';$('newBtn').hidden=v==='new';
 for(const b of document.querySelectorAll('[data-go]')){
  const current=b.dataset.go===(SUBS[v]||v);
  b.classList.toggle('on',current);
  if(current)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
 }
 uiDirty=true;pageSig='';save();render();scrollTo(0,0);syncBack();if(v==='trade')Chart.show()
}
$('profileBtn').onclick=()=>go('profile');
$('bell').onclick=()=>go('notes');$('newBtn').onclick=()=>go('new');

let statAcc=null,statRange='all',month=null,picking={plan:'base',size:25000,boost:false,shield:false},tourTab='all',pageSig='',pageView='',pressing=false;
addEventListener('pointerdown',()=>pressing=true);addEventListener('pointerup',()=>setTimeout(()=>pressing=false,60));addEventListener('pointercancel',()=>pressing=false);
// На сенсорном экране :active может запаздывать или пропадать во время жеста.
// «Размер» управляет переходом сам, пока удерживает указатель для привязки.
function startSliderDrag(e){
 if(!e.isPrimary||e.button!==0)return;
 const control=e.target.closest('input[type=range]:not(#share),.brush');
 if(!control)return;
 control.classList.add('dragging');
 const listeners=new AbortController();
 function finish(event){
  if(event.type!=='blur'&&event.pointerId!==e.pointerId)return;
  listeners.abort();
  // Зафиксировать последнее значение до возврата анимации между кадрами.
  void control.offsetWidth;
  control.classList.remove('dragging');
 }
 for(const type of ['pointerup','pointercancel','blur'])addEventListener(type,finish,{signal:listeners.signal});
}
addEventListener('pointerdown',startSliderDrag,true);
const PAGES={accounts:pageAccounts,stats:pageStats,tours:pageTours,new:pageNew,records:pageRecords,certs:()=>pageCerts(),rules:()=>pageRules(),profile:pageProfile,accountHistory:pageAccountHistory,admin:()=>AdminDesk.page(),notes:pageNotes};
function render(){
 if(S.locked){$('page').replaceChildren(TelegramAuth.panel());uiDirty=false;return}
 const unread=S.notes.filter(n=>!n.read).length;$('bell').dataset.n=unread||'';
 if(S.remote)ProfileSync.banner();else{
 $('banner').hidden=leader&&storeOk;$('banner').textContent=!leader?uiText('Orbit открыт в другой вкладке. Здесь только просмотр.'):uiText('Браузер не сохраняет данные: после закрытия страницы счета пропадут.');}
 if(S.view==='trade'){pageView='';renderTrade();uiDirty=false;return}
 if(!PAGES[S.view])S.view='accounts';
 // В открытом списке с appearance:base-select фокус переходит с select на option.
 const focus=document.activeElement;if(focus&&$('page').contains(focus)&&/INPUT|SELECT|OPTION/.test(focus.tagName))return;
 if(S.view==='admin'&&pageView==='admin'&&$('page').querySelector('.desk-body')){uiDirty=false;return}
 const kids=[PAGES[S.view]()].flat(),box=$('page');
 if(S.view==='accounts'&&pageView==='accounts'&&box.firstChild)morph(box.firstChild,kids[0]);else box.replaceChildren(...kids);
 box.dataset.view=pageView=S.view;uiDirty=false;if(S.view==='accounts')afterAccounts();
}
setInterval(()=>{
 if(pressing||$('dialog').open)return;
 if(uiDirty||S.view==='accounts'||S.view==='tours'||S.view==='stats'&&pageSig!==Math.floor(now()/60000))render();
},1000);

// ───────── счета ─────────
function limitValues(a){
 const e=equity(a),pl=plan(a),st=stage(a),out=[];
 if(st.goal){const got=e==null?null:e-a.size-closeCost(a);out.push([uiText('Цель'),usd(got,true)+uiText(' из ')+usd(a.size*st.goal,false,0),got/(a.size*st.goal),'good'])}
 if(st.days)out.push([uiText('Прибыльные дни'),a.days+uiText(' из ')+st.days,a.days/st.days,'good']);
 if(pl.daily){const lost=e==null?null:Math.max(0,a.dayStart-e);out.push([uiText('Дневная просадка'),usd(lost)+uiText(' из ')+usd(a.size*pl.daily,false,0),lost/(a.size*pl.daily),'risk'])}
 const top=pl.trail?a.hwm:a.size,room=top-totalStop(a),lost=e==null?null:Math.max(0,top-e);
 out.push([pl.trail?uiText('Просадка от максимума'):uiText('Общая просадка'),usd(lost)+uiText(' из ')+usd(room,false,0),lost/room,'risk']);
 return out;
}
const limits=a=>limitValues(a).map(v=>kvBar(...v));
const kvBar=(k,v,p,c)=>h('div',{class:'limit'},kv(k,v),bar(p,c));
function liveLimits(a){
 const box=$('riskBox'),data=a?limitValues(a):[],layout=JSON.stringify(data.map(v=>v[0]));
 if(box.dataset.layout!==layout){box.replaceChildren(...data.map(v=>kvBar(...v)));box.dataset.layout=layout}
 data.forEach((v,i)=>{
  const row=box.children[i],fill=row.querySelector('i'),width=barWidth(v[2]);
  setText(row.querySelector('b'),v[1]);
  if(fill.style.width!==width)fill.style.width=width;
 });
 const status=$('riskStatus'),stale=a&&(!fresh()||a.positions.some(p=>!fresh(p.sym)));
 status.hidden=!stale;setText(status,!online?uiText('Нет связи — результат недоступен'):stale?uiText('Данные устарели — результат по последним котировкам'):'');
}
function table(head,rows){
 return h('div',{class:'scroll'},h('table',{},h('thead',{},h('tr',{},...head.map(x=>h('th',{},x)))),h('tbody',{},...rows.map(r=>h('tr',{},...r.map(c=>c instanceof Node?h('td',{},c):Array.isArray(c)?h('td',{class:c[1]},c[0]):h('td',{},c)))))));
}

// ───────── новый челлендж ─────────
function pageNew(){
 const p=picking,pl=PLANS[p.plan];if(!pl.price[p.size])p.size=25000;
 const opt=(on,title,sub,fn)=>h('button',{class:'opt'+(on?' on':''),'aria-pressed':String(on),on:()=>{fn();render()}},h('b',{},title),h('small',{},sub));
 const check=(key,title,text,k)=>h('label',{class:'check'},h('input',{type:'checkbox',checked:p[key],onchange:e=>{p[key]=e.target.checked;e.target.blur();render()}}),h('span',{},h('b',{},title),h('small',{},text)),h('b',{class:'blue'},'+'+cash(Math.round(pl.price[p.size]*k))));
 return [h('div',{class:'head'},h('h1',{},uiText('Новый челлендж'))),h('div',{class:'split'},h('div',{},
  card(uiText('Формат'),h('div',{class:'opts'},...['base','fast','turbo'].map(id=>opt(p.plan===id,uiText(PLANS[id].name),uiText(PLANS[id].sub),()=>p.plan=id)))),
  card(uiText('Условия'),h('p',{class:'dim'},uiText(pl.note)+uiText('. Срок не ограничен, сутки считаются по UTC.')),table([uiText('Этап'),uiText('Прибыль'),uiText('Дневная просадка'),uiText('Общая просадка'),uiText('Прибыльных дней')],pl.stages.map((s,i)=>[uiText(s.name),s.goal?'+'+s.goal*100+'%':uiText('без цели'),pl.daily?'−'+pl.daily*100+'%':uiText('нет'),'−'+100*(p.plan==='base'&&p.size===200000&&i>0?.08:pl.total)+'%'+(pl.trail?uiText(' от максимума'):''),s.days])),
   h('p',{class:'dim'},uiText('Плечо до ')+pl.lev+'×. '+feeTerms+uiText(' Прибыльный день: от +0,5% капитала за сутки, это ')+usd(p.size*WIN_DAY,false,0)+'.')),
  card(uiText('Размер счёта'),h('div',{class:'opts sizes'},...Object.entries(pl.price).map(([s,c])=>opt(p.size===+s,'$'+(+s).toLocaleString(uiLocale),cash(c),()=>p.size=+s))))),
  h('aside',{class:'card order'},h('h3',{},uiText('Ваш челлендж')),kv(uiText(pl.name)+', $'+p.size.toLocaleString(uiLocale),cash(pl.price[p.size])),
   check('boost',uiText('Доля прибыли 90%'),uiText('Вместо 80% при каждой выплате'),BOOST),pl.daily>0&&check('shield',uiText('Защита от дневной просадки'),uiText('Один раз спасает счёт: сделки закроются, торговля встанет на паузу до 00:00 UTC'),SHIELD),
   h('div',{class:'total'},kv(uiText('Итого'),cash(priceOf(p.plan,p.size,p)),'blue')),h('button',{class:'main wide',on:act(()=>{const e=buy(p.plan,p.size,p);if(!e)go('trade');return e})},uiText('Открыть счёт')),
   h('p',{class:'dim'},uiText('На балансе ')+cash(S.wallet)+uiText('. Доллары виртуальные, настоящих платежей нет.'))))];
}

// ───────── статистика ─────────
function tradeIndicators(count,wins,grossProfit,grossLoss,meanMs){
 return {winRate:count?pct(wins/count,false,1):'—',factor:grossLoss?(grossProfit/grossLoss).toFixed(2):'—',
  holding:count?dur(meanMs):'—'};
}
function pageStats(){
 const t=now();
 // Таймер экрана может опередить ближайший тик счёта на границе суток.
 if(t>=nextMskDay)recordMskOpen(t);
 pageSig=Math.floor(t/60000);
 const all=S.accounts,a=all.find(x=>x.id===statAcc)||current()||all[all.length-1];
 if(!a)return [h('h1',{},uiText('Статистика')),empty(uiText('Считать пока нечего'),uiText('Откройте счёт и закройте первую сделку.'),h('button',{class:'main',on:()=>go('new')},uiText('＋ Новый челлендж')))];
 const stats=accountStats(a,statRange,t),{history:H,daily,best}=stats;
 const curveStats=capitalCurve(a,statRange,t,stats);
 const w=H.filter(t=>t.net>0),l=H.filter(t=>t.net<=0),sum=(x,f)=>x.reduce((s,t)=>s+f(t),0),gw=sum(w,t=>t.net),gl=-sum(l,t=>t.net);
 const avgW=w.length?gw/w.length:0,avgL=l.length?gl/l.length:0;
 const {winRate,factor,holding}=tradeIndicators(H.length,w.length,gw,gl,H.length?sum(H,t=>t.closed-t.opened)/H.length:null);
 const kp=(k,v,c,tip)=>h('section',{class:'card kpi',title:tip},h('span',{},k),h('b',{class:c||''},v));
 const sel=h('select',{class:'account-picker','aria-label':uiText('Счёт'),onchange:x=>{statAcc=x.target.value;month=null;document.activeElement?.blur();render()}},...all.slice().reverse().map(x=>h('option',{value:x.id,selected:x===a},uiMessage(label(x))+' · '+(x.status==='active'?uiText(stage(x).name):x.status==='failed'?uiText('провален'):uiText('закрыт')))));
 const long=H.filter(t=>t.side>0).length;
 const ranges=h('div',{class:'seg',role:'group','aria-label':uiText('Период статистики')},...[['1h',uiText('1 час')],['1d',uiText('1 день')],['1w',uiText('1 неделя')],['all',uiText('Всё')]].map(([k,label])=>
  h('button',{class:statRange===k?'on':'','aria-pressed':String(statRange===k),on:()=>{statRange=k;month=null;render()}},label)));
 return [h('div',{class:'head'},h('div',{},h('h1',{},uiText('Статистика')),h('div',{class:'chips'},chip(uiMessage(label(a))),chip(a.status==='active'?uiText(stage(a).name):a.status==='failed'?uiText('Провален'):uiText('Закрыт'),a.status==='failed'?'red':'blue'))),sel),
  h('div',{class:'head'},ranges,h('small',{class:'dim'},statsWhen(stats.start)+' — '+statsWhen(stats.until))),
  ...stats.warnings.map(text=>h('small',{class:'dim'},text)),
  h('div',{class:'six'},kp(uiText('Средний PnL'),H.length?usd(sum(H,t=>t.net)/H.length,true):'—',H.length?tone(sum(H,t=>t.net)):'',uiText('Средний итог сделки после комиссий и фандинга')),kp(uiText('Прибыль к убытку'),avgL&&avgW?(avgW/avgL).toFixed(2):'—','',uiText('Средняя прибыльная сделка к средней убыточной')),kp(uiText('Прибыльных'),winRate),kp(uiText('Профит-фактор'),factor,'',uiText('Сумма прибылей к сумме убытков')),kp(uiText('Лучший день'),usd(best,true),tone(best)),kp(uiText('Среднее удержание'),holding)),
  h('div',{class:'split even'},curveCard(curveStats),card(uiText('Сделки'),h('p',{},uiText('Закрыто сделок: ')+H.length),h('div',{class:'grid2 tight'},gauge(long,H.length-long,uiText('Лонг'),uiText('Шорт'),String(H.length),uiText(plural(H.length,'сделка','сделки','сделок'))),gauge(w.length,l.length,uiText('Прибыльные'),uiText('Убыточные'),H.length?pct(w.length/H.length,false,1):'—',uiText('прибыльных'))))),
  calendar(a,daily,stats.until,H),
  H.length>0&&card(uiText('Закрытые сделки'),histTable(a,H.slice(0,100),statsWhen))].filter(Boolean);
}
function gauge(a,b,la,lb,mid,sub){
 const R=62,L=Math.PI*R*1.5,part=a+b?a/(a+b):0,arc='M '+(80-R*Math.SQRT1_2)+' '+(76+R*Math.SQRT1_2)+' A '+R+' '+R+' 0 1 1 '+(80+R*Math.SQRT1_2)+' '+(76+R*Math.SQRT1_2);
 const g=svg(160,136,'<path d="'+arc+'" fill="none" stroke="'+(a+b?'#4a2030':'#1c2430')+'" stroke-width="11" stroke-linecap="round"/>'+(part?'<path d="'+arc+'" fill="none" stroke="#3dd9aa" stroke-width="11" stroke-linecap="round" stroke-dasharray="'+L*part+' '+L*2+'"/>':''),'gauge');
 g.append(h('div',{class:'mid'},h('b',{},mid),h('small',{},sub)));
 return h('div',{class:'inner'},g,h('div',{class:'legend'},h('span',{class:'ok'},la+' '+a),h('span',{class:'bad'},lb+' '+b)));
}
function curveCard({start,until,points:history,capital,change,activation,utc=false,sampled=false,sampleStep=60000}){
 const uiText=globalThis.tr??(s=>s),when=utc?utcWhen:statsWhen;
 const minutes=utc||sampled?history:minuteSamples(history),points=chartSamples(minutes,640,start,until);
 const W=640,H=190,ys=points.map(p=>p[1]);if(activation)ys.push(activation[1]);
 const lo=ys.length?Math.min(...ys):0,hi=ys.length?Math.max(...ys):0,pad=(hi-lo)*.1||1;
 const X=t=>((t-start)/Math.max(1,until-start)*W).toFixed(1),Y=y=>(H-(y-lo+pad)/(hi-lo+2*pad)*H).toFixed(1);
 const col=change==null?'#76ccff':change>=0?'#3dd9aa':'#ff7189';
 const line=points.map(([t,y,source],i)=>(i&&source!=='gap'?'L':'M')+X(t)+' '+Y(y)).join('');
 const first=points[0],last=points.at(-1);
 const segments=[];for(const p of points){if(!segments.length||p[2]==='gap')segments.push([]);segments.at(-1).push(p)}
 const fill=segments.map(s=>'<path d="'+s.map(([t,y],i)=>(i?'L':'M')+X(t)+' '+Y(y)).join('')+'V'+H+'H'+X(s[0][0])+'Z" fill="url(#equityCurveFade)"/>').join('');
 const path=first?'<defs><linearGradient id="equityCurveFade" x1="0" x2="0" y1="0" y2="1"><stop stop-color="'+col+'" stop-opacity=".35"/><stop offset="1" stop-color="'+col+'" stop-opacity="0"/></linearGradient></defs>'+fill+
  '<line x1="0" x2="'+W+'" y1="'+Y(first[1])+'" y2="'+Y(first[1])+'" stroke="#849ab6" stroke-dasharray="4 3"/>'+
  (activation?'<path d="M0 '+Y(activation[1])+'H'+X(activation[0])+'" fill="none" stroke="'+col+'" stroke-width="2" vector-effect="non-scaling-stroke"/>':'')+
  '<path d="'+line+'" fill="none" stroke="'+col+'" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="'+X(last[0])+'" cy="'+Y(last[1])+'" r="3" fill="'+col+'"/>':'';
 const g=svg(W,H,path,'curve');
 g.style.position='relative';
 const tip=h('div',{class:'eqtip',hidden:true}),cross=h('i',{class:'vline',hidden:true});
 g.append(cross,tip);
 g.addEventListener('pointermove',event=>{
  const rect=g.getBoundingClientRect(),fraction=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
  const at=start+fraction*(until-start);
  const point=curveHover({points:minutes,activation,sampleStep},at);
  if(!point){tip.hidden=cross.hidden=true;return}
  const x=100*(point[0]-start)/Math.max(1,until-start);
  cross.style.left=x+'%';cross.hidden=false;
  tip.textContent=when(point[0])+' · '+usd(point[1]);
  tip.style.left=Math.max(0,Math.min(rect.width-154,rect.width*x/100+10))+'px';tip.hidden=false;
 });
 g.addEventListener('pointerleave',()=>{tip.hidden=cross.hidden=true});
 g.firstChild.setAttribute('preserveAspectRatio','none');
 if(first)g.title=when(first[0])+' · '+usd(first[1])+' → '+when(last[0])+' · '+usd(last[1]);
 const value=(label,v,sign=false)=>h('div',{},h('span',{class:'dim'},label),h('b',{class:'big '+(sign?tone(v):'')},usd(v,sign)));
 return card(null,h('div',{class:'cardhead'},value(uiText('Кривая капитала'),capital),value(uiText('За период'),change,true)),g,
  h('div',{class:'legend dim'},h('span',{},when(start)),h('span',{},when(until))),
  first&&h('div',{class:'legend dim'},h('span',{},uiText('Мин. ')+usd(lo)),h('span',{},uiText('Макс. ')+usd(hi))));
}
function daySpark(day,key){
 const {path,fill,zero,x,y}=balanceSpark({...day,points:chartSamples(day.points,160,day.start,day.stop)},day.base),id='fade-'+key;
 // В момент открытия и сразу после синхронизации линия может быть короче пикселя.
 const dot=day.points.at(-1)[0]-day.points[0][0]<(day.stop-day.start)/48?
  '<circle cx="'+x+'" cy="'+y+'" r="2" fill="currentColor" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/>':'';
 const chart=svg(160,32,'<defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1">'+
  '<stop stop-color="currentColor" stop-opacity=".55"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>'+
  '<g fill="url(#'+id+')">'+fill+'</g><path d="'+path+'" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'+
  '<line x1="0" x2="160" y1="'+zero+'" y2="'+zero+'" stroke="#9baec5" stroke-width="1.25" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>'+dot,'spark');
 chart.firstChild.setAttribute('preserveAspectRatio','none');
 chart.setAttribute('aria-hidden','true');
 return chart;
}
function balanceAmount(v){
 const n=Math.abs(v);
 return n>0&&n<.01?usd(v,true,8).replace(/0+$/,''):usd(v,true);
}
function compactPnl(v){
 const n=Math.abs(v),sign=v>0?'+':v<0?'−':'';
 if(n>0&&n<.01)return sign+'<1¢';
 if(n>=999.5)return sign+n.toLocaleString(uiLocale,{notation:'compact',maximumFractionDigits:n<10000?1:0}).replace(/\s/g,'').replace('тыс.','к').replace('млн','М');
 return sign+n.toFixed(n<10?2:n<100?1:0).replace('.',uiDecimal);
}
let selectedDay=null,calendarInterval=0,calendarDate=null;
function calendar(a,daily,until,history=[]){
 const today=dayKey(mskWall(now()));
 if(calendarDate!==today){calendarDate=today;calendarInterval=0}
 const currentMonth=dayKey(mskWall(until)).slice(0,7);
 const months=[...new Set(Object.keys(daily).map(date=>date.slice(0,7)))].sort();
 const shown=month||months.at(-1)||currentMonth;
 const [y,m]=shown.split('-').map(Number),n=new Date(Date.UTC(y,m,0)).getUTCDate(),off=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7;
 const move=d=>{month=new Date(Date.UTC(y,m-1+d,1)).toISOString().slice(0,7);render()};
 // Пока пропущенные исполнения не обработаны, баланс известен лишь до остановки часов счёта.
 const pending=(a.positions.length||a.orders.length)&&(S.remote?!!ProfileSync.status():catching||!leader||!fresh());
 const observed=pending?Math.min(until,Math.max(S.clock,a.curve?.at(-1)?.[0]??0)):until;
 const days=equityDays(a,shown,until,observed);
 const shownDays=Object.keys(daily).filter(k=>k.startsWith(shown)).map(k=>days[k]);
 const vals=shownDays.map(d=>d?.change??null);
 const total=vals.length&&!vals.includes(null)?+vals.reduce((s,v)=>s+v,0).toFixed(8):null;
 const trades={};
 for(const trade of history){
  const key=dayKey(mskWall(trade.closed)),day=trades[key]??={count:0,net:0};
  day.count++;day.net+=trade.net;
 }
 const emptyCell=()=>h('div',{class:'day none','aria-hidden':'true'});
 const cells=Array.from({length:off},emptyCell);
 const detail=h('div',{class:'dayDetail','aria-live':'polite'});
 const time=t=>new Date(mskWall(t)).toISOString().slice(11,19);
 let active=null;
 for(let i=1;i<=n;i++){
  const day=String(i).padStart(2,'0'),key=shown+'-'+day,pnl=daily[key],data=days[key],v=data?.plotChange;
  const date=(globalThis.I18n?.date(key)??day+'.'+shown.slice(-2)+'.'+y)+uiText(' МСК');
  if(pnl===undefined){
   cells.push(h('div',{class:'day outside',title:date+uiText(' · Вне периода')},h('small',{},day),'—'));
   continue;
  }
  const info=[date];
  let interval='';
  if(!data)info.push(uiText('Нет внутридневной истории капитала'));
  else{
   const first=data.points[0],last=data.points.at(-1);
   const from=time(first[0]),to=time(last[0]);
   if(data.base==null){
    interval=uiText('с ')+from.slice(0,5);
    info.push(uiText('Неполная история. База — первая доступная точка в ')+from+uiText(' МСК'));
   }else info.push(data.opened?uiText('База при активации счёта в ')+from+uiText(' МСК'):uiText('База на 00:00 МСК'));
   if(data.pending){
    interval||=uiText('до ')+to.slice(0,5);
    info.push(uiText('Ожидается синхронизация'));
   }
   if(interval)info.push(uiText('Итог дня по капиталу неизвестен'));
   const digits=v&&Math.abs(v)<.01?8:2;
   const label=interval?uiText('Капитал за фрагмент'):data.opened?uiText('Капитал с открытия'):uiText('Капитал');
   info.push(label+' '+usd(first[1],false,digits)+' → '+usd(last[1],false,digits)+' ('+balanceAmount(v)+')');
   if(last[0]<data.stop)info.push(uiText('Данные до ')+to+uiText(' МСК'));
   if(data.replay)info.push(uiText('Есть расчёты по пропущенным свечам'));
   if(data.gaps)info.push(uiText('Есть разрывы наблюдений; движение внутри них неизвестно'));
  }
  if(trades[key])info.push(uiText('Закрыто сделок за день — ')+trades[key].count+uiText(', итог сделок ')+balanceAmount(trades[key].net));
  info.push(uiText('PnL с учётом открытых позиций ')+usd(pnl,true));
  const title=info.join(' · ');
  const id=a.id+'/'+key;
  const preview=key===today&&data&&calendarInterval?balanceWindow(data,calendarInterval,until):data;
  const chart=preview?daySpark(preview,key):uiText('н/д');
  const amount=data?.change==null?h('b',{class:interval?'fragment':''},interval||'—'):
   h('b',{},h('span',{class:'fullPnl'},balanceAmount(v)),h('span',{class:'shortPnl'},compactPnl(v)));
  const cell=h('button',{class:'day '+tone(v),title,'aria-label':title,'aria-pressed':'false',on:()=>{
   const select=active!==cell;
   if(active)active.setAttribute('aria-pressed','false');
   active=select?cell:null;selectedDay=select?id:null;
   cell.setAttribute('aria-pressed',String(select));detail.textContent=select?title:'';
  }},h('small',{},day,data?.opened?' *':'',data?.replay?' ≈':''),amount,
   data?.change==null?h('div',{class:'noBalance'},chart):chart);
  if(id===selectedDay){active=cell;cell.setAttribute('aria-pressed','true');detail.textContent=title}
  if(key===today){
   const ranges=h('div',{class:'dayRanges',role:'group','data-caption':uiText('Сегодня'),'aria-label':uiText('Интервал графика за сегодня')},
    ...[[15,uiText('15м')],[60,uiText('1ч')],[240,uiText('4ч')],[0,uiText('День')]].map(([minutes,label])=>h('button',{
     class:calendarInterval===minutes?'on':'','aria-pressed':String(calendarInterval===minutes),
     'aria-label':minutes?uiText('Последние ')+minutes+uiText(' минут'):uiText('Весь день'),title:minutes?uiText('Последние ')+minutes+uiText(' минут в пределах дня'):uiText('Весь день по МСК'),
     on:()=>{calendarInterval=minutes;render()}
    },label)));
   cells.push(h('div',{class:'dayToday'},cell,ranges));
  }else cells.push(cell);
 }
 while(cells.length%7)cells.push(emptyCell());
 const name=new Date(mskMidnight(Date.UTC(y,m-1,1))).toLocaleDateString(uiLocale,{month:'long',year:'numeric',timeZone:'Europe/Moscow'});
 return card(null,h('div',{class:'head'},h('div',{},h('span',{class:'dim'},uiText('Изменение капитала по дням, МСК · выбрано дней ')+vals.length),h('b',{class:'big '+tone(total)},balanceAmount(total))),
  h('div',{class:'seg'},h('button',{'aria-label':uiText('Прошлый месяц'),on:()=>move(-1)},'‹'),h('span',{},name.charAt(0).toLocaleUpperCase(uiLocale)+name.slice(1)),h('button',{'aria-label':uiText('Следующий месяц'),on:()=>move(1)},'›'))),
  h('div',{class:'cal'},...[uiText('Пн'),uiText('Вт'),uiText('Ср'),uiText('Чт'),uiText('Пт'),uiText('Сб'),uiText('Вс')].map(d=>h('small',{class:'weekday'},d)),...cells),
  detail,h('small',{class:'calNote'},uiText('Пунктир — начальный капитал, обычно на 00:00 МСК. График включает плавающий PnL всех позиций. Старые редкие точки не восстанавливают движение внутри сделки.')+
   (shownDays.some(d=>d&&d.base==null)?uiText(' «С» указывает на первую доступную точку. Она служит базой фрагмента.'):'')+
   (shownDays.some(d=>d?.pending)?uiText(' «До» отмечает конец синхронизированной истории.'):'')+
   (shownDays.includes(undefined)?uiText(' н/д — нет истории капитала.'):'')+
   (total==null&&vals.length?uiText(' Итог за выбранные дни неизвестен.'):'')+
   (shownDays.some(d=>d?.replay)?uiText(' ≈ — есть расчёты по пропущенным свечам.'):'')+uiText(' Выберите день, чтобы увидеть подробности.')));
}
const histTable=(account,list,format=when)=>table([uiText('Пара'),uiText('Сторона'),uiText('Размер'),uiText('Вход'),uiText('Выход'),'PnL',uiText('Комиссия'),uiText('Фандинг'),uiText('Итог'),uiText('Причина'),uiText('Закрыта')],list.map(t=>[
 coinOf(t.sym),[t.side>0?uiText('Лонг'):uiText('Шорт'),t.side>0?'ok':'bad'],String(t.qty),t.entry.toFixed(t.dec),t.exit.toFixed(t.dec),
 [usd(t.pnl,true),tone(t.pnl)],feeAmount(-t.fee),usd(-t.fund),tradeResult(t,account),uiMessage(t.reason),format(t.closed)
]));

// ───────── турниры ─────────
function pageTours(){
 const w=weekStart(now()),mine=S.accounts.filter(a=>a.tour),cur=mine.find(a=>a.tour===dayKey(w)),old=mine.filter(a=>a!==cur).reverse(),left=w+604800000-now();
 const res=a=>{const e=a.status==='active'?equity(a):a.bal;return e==null?null:e-a.size};
 const tab=(k,t)=>h('button',{class:tourTab===k?'on':'',on:()=>{tourTab=k;render()}},t),out=[h('div',{class:'head'},h('h1',{},uiText('Турниры')),h('div',{class:'seg'},tab('all',uiText('Все')),tab('now',uiText('Идёт сейчас')),tab('old',uiText('Архив'))))];
 if(tourTab!=='old')out.push(h('section',{class:'hero'},h('div',{class:'rings'}),h('div',{class:'empty'},chip(uiText('Идёт сейчас'),'green'),h('h2',{},uiText('Недельный забег')),h('p',{},uiText('Бесплатный счёт на $100 000 с понедельника по воскресенье. Цель: обойти свой лучший результат. Лимиты: 5% в день и 10% всего.')),
  h('div',{class:'kpis'},kv(uiText('До финиша'),dur(left)),kv(uiText('Финиш'),when(w+604800000)),cur&&kv(uiText('Ваш результат'),usd(res(cur),true),tone(res(cur)))),
  h('div',{class:'btns'},cur?cur.status==='active'?h('button',{class:'main',on:()=>{S.active=cur.id;go('trade')}},uiText('Торговать')):chip(uiText('Забег окончен: ')+uiMessage(cur.reason),'red'):h('button',{class:'main',on:act(()=>{const e=joinTour();if(!e)go('trade');return e})},uiText('Участвовать'))))));
 if(tourTab!=='now')out.push(old.length?card(uiText('Архив'),table([uiText('Неделя с'),uiText('Результат'),(uiEnglish?uiText('Рост счёта'):'Рост'),uiText('Сделок'),uiText('Итог')],old.map(a=>[displayDay(a.tour),[usd(res(a),true),tone(res(a))],pct(res(a)/a.size,true),String(a.hist.length),uiMessage(a.reason)||'—']))):card(uiText('Архив'),h('p',{class:'dim'},uiText('Завершённых забегов пока нет.'))));
 out.push(h('p',{class:'dim'},S.remote?uiText('Результаты турниров доступны только в вашем профиле.'):uiText('Общего рейтинга игроков нет: результаты хранятся только в вашем браузере.')));
 return out;
}

// ───────── ещё ─────────
function pageRecords(){
 const r=S.accounts.map(a=>{const e=a.status==='active'?equity(a):a.bal;return {a,v:e==null?null:a.banked+e-a.size}}).filter(x=>x.a.hist.length).sort((x,y)=>(y.v/y.a.size)-(x.v/x.a.size));
 return [h('h1',{},uiText('Рекорды')),r.length?card(null,table([uiText('Место'),uiText('Счёт'),(uiEnglish?uiText('Рост счёта'):'Рост'),uiText('Результат'),uiText('Сделок'),uiText('Статус')],r.map((x,i)=>[String(i+1),uiMessage(label(x.a)),[pct(x.v/x.a.size,true),tone(x.v)],[usd(x.v,true),tone(x.v)],String(x.a.hist.length),x.a.status==='active'?uiText(stage(x.a).name):uiMessage(x.a.reason)]))):empty(uiText('Рекордов пока нет'),uiText('Счёт появится здесь после первой закрытой сделки.'))];
}
const displayDay=key=>uiEnglish&&/^\d{4}-\d{2}-\d{2}$/.test(key)?I18n.date(key):key;
const pageCerts=()=>[h('h1',{},uiText('Сертификаты')),S.certs.length?h('div',{class:'grid2'},...S.certs.map(c=>h('section',{class:'card cert'},h('small',{class:'dim'},'ORBIT · '+displayDay(dayKey(c.t))),h('b',{class:'big'},uiMessage(c.title)),h('p',{},(S.name||uiText('Трейдер'))+' · '+uiMessage(c.acc)),h('b',{class:'ok big'},c.title==='Выплата'?'+'+cash(c.sum):usd(c.sum,true)),h('small',{class:'dim'},uiText('Игровой сертификат, счёт виртуальный'))))):empty(uiText('Сертификатов пока нет'),uiText('Они появляются за пройденный этап и за выплату.'))];
function pageNotes(){const list=S.notes.map(n=>h('div',{class:'note '+n.kind},h('span',{},uiMessage(n.text)),h('small',{class:'dim'},when(n.t))));if(S.remote)ProfileSync.read();else for(const n of S.notes)n.read=true;save();$('bell').dataset.n='';return [h('h1',{},uiText('Уведомления')),list.length?card(null,...list):empty(uiText('Пока тихо'),uiText('Здесь появятся исполнения, стопы и предупреждения о лимитах.'))]}
// У истории есть собственный шаг назад в браузере. В Mini App его обрабатывает Telegram.
function openAccountHistory(){
 if(!TG&&!history.state?.peakAccountHistory)history.pushState({...history.state,peakAccountHistory:true},'');
 go('accountHistory');
}
function backToProfile(){
 if(!TG&&history.state?.peakAccountHistory)history.back();
 else go('profile');
}
addEventListener('popstate',event=>{
 if(TG||S.locked)return;
 if(S.view==='accountHistory'&&!event.state?.peakAccountHistory)go('profile');
 else if(S.view==='profile'&&event.state?.peakAccountHistory)go('accountHistory');
});
const payoutLabels={pending:uiText('На проверке'),approved:uiText('Одобрена'),queued:uiText('В очереди'),paid:uiText('Зачислено'),rejected:uiText('Отклонена'),stale:uiText('Условия изменились')};
function pageProfile(){
 const poor=!S.remote&&S.wallet<60&&!live().some(a=>!a.tour&&!a.demo);
 return [h('div',{class:'profile-heading'},h('h1',{},uiText('Профиль')),
  h('div',{class:'btns'},TelegramAuth.isAdmin()&&h('button',{class:'desk-link',on:()=>go('admin')},uiText('Админка')),
   h('button',{on:openAccountHistory},uiText('История счетов')))),
  TelegramAuth.panel(),h('div',{class:'grid2'},card(uiText('Имя'),h('input',{value:S.name,maxLength:30,placeholder:uiText('Как вас называть'),'aria-label':uiText('Имя'),onchange:e=>{if(S.remote)return ProfileSync.rename(e.target.value.trim());S.name=e.target.value.trim();save();toast(uiText('Сохранено'),'ok')}})),
  card(S.remote?uiText('Баланс профиля, USD'):uiText('Баланс в этом браузере, USD'),h('b',{class:'big'},cash(S.wallet)),h('p',{class:'dim'},uiText('Виртуальные доллары для челленджей. Выплаты с Funded зачисляются сюда. Вывести их нельзя.')),poor&&h('button',{class:'main',on:act(()=>{S.wallet=START_WALLET;changed()},uiText('Баланс пополнен'))},uiText('Получить $1 000'))),
  !S.remote&&card(uiText('Данные браузера'),h('p',{class:'dim'},uiText('Счета и сделки хранятся только в этом браузере. На другом устройстве их не будет, очистка браузера их удалит.')),h('button',{class:'danger',on:()=>ask(uiText('Стереть всё?'),uiText('Счета, сделки, баланс и сертификаты удалятся без возврата.'),uiText('Стереть всё'),()=>{S={v:1,name:'',wallet:START_WALLET,active:null,accounts:[],notes:[],certs:[],payouts:[],clock:0,view:'profile',seq:1};changed()})},uiText('Начать заново'))),
  S.payouts.length>0&&card(uiText('Выплаты'),table([uiText('Дата'),uiText('Счёт'),uiText('Сумма'),uiText('Статус')],S.payouts.map(p=>[
   when(p.t),uiMessage(p.acc),p.state&&p.state!=='paid'?cash(p.sum):['+'+cash(p.sum),'ok'],payoutLabels[p.state||'paid']]))))];
}
const pageRules=()=>[h('h1',{},uiText('Правила')),...[
 [uiText('Капитал и лимиты'),[uiText('Капитал — баланс плюс результат открытых сделок по цене немедленного закрытия.'),uiText('Дневная просадка считается от капитала на 00:00 UTC, доля берётся от стартового размера счёта.'),uiText('Общая просадка в Базовом и Быстром считается от стартового размера. В Турбо она поднимается за максимумом капитала и назад не опускается.'),uiText('При касании лимита сделки закрываются, счёт проваливается. Защита один раз спасает от дневного лимита, но не от общего.'),uiText('У Базового счёта на $200 000 со второго этапа общая просадка 8% вместо 10%.')]],
 [uiText('Этапы и выплаты'),[uiText('Прибыльный день засчитывается в 00:00 UTC, если за сутки капитал вырос хотя бы на 0,5% стартового размера.'),uiText('Этап меняется в 00:00 UTC, когда набраны и цель, и дни. Сделки закрываются, баланс возвращается к стартовому.'),uiText('На Funded после 5 прибыльных дней доступна выплата: 80% прибыли или 90% с опцией. В профиле выплата поступает на виртуальный баланс после одобрения и повторной проверки условий.'),uiText('В Турбо лучший день не должен давать больше 30% прибыли периода, иначе вывод откроется позже.')]],
 [uiText('График'),[uiText('Время на графике в UTC. Свечи строятся только по Last Price выбранного контракта. Mark Price используется для ликвидации и фандинга, Index Price только показывается.'),S.remote?uiText('Рисунки и индикаторы сохраняются в профиле.'):uiText('Рисунки и индикаторы хранятся в этом браузере и привязаны ко времени и цене.'),uiText('Long Position и Short Position только считают риск и прибыль, сделку они не открывают.')]],[uiText('Сделки'),[uiText('Все суммы в виртуальных долларах. Контракты на бирже рассчитываются в USDT, здесь 1 USDT принят за 1 USD.'),uiText('Покупка идёт по ask, продажа по bid, по данным биржи. Глубина стакана не учитывается: большой ордер исполняется по лучшей цене целиком.'),feeTerms+uiText(' До исполнения оценка входа считается от маржи с плечом. При исполнении комиссия считается от количества монет и цены сделки. При частичном закрытии оплачивается только закрытый объём.'),uiText('Заявки, тейк и стоп срабатывают по Last Price, ликвидация по Mark Price. По одной паре можно держать лонг и шорт сразу.'),uiText('Фандинг списывается в 00:00, 08:00 и 16:00 UTC с обеих сторон: ставка биржи, но не меньше 0,02% объёма. Для всех пар окна одинаковые, хотя на бирже у части монет они чаще.')]],
 [uiText('Когда страница закрыта'),[S.remote?uiText('После входа сервер продолжает вести счета, даже когда сайт и Mini App закрыты.'):uiText('Сервера у счетов нет. При следующем открытии Orbit запрашивает пропущенные свечи с биржи и по порядку проверяет стопы, тейки, заявки, фандинг и лимиты.'),uiText('Путь цены внутри свечи неизвестен, поэтому сначала берётся худшая сторона. Результат может немного отличаться от того, что было бы при открытой странице.'),uiText('Отложенные заявки не резервируют средства. Если в момент исполнения их не хватит, заявка отменится.')]]
].map(([t,l])=>card(t,h('ul',{},...l.map(x=>h('li',{},x)))))];

// ───────── торговля ─────────
const form={side:1,type:'market',lev:2,tpsl:false};
let tab='pos',rowsSig='',cells=[],refreshLevels=null;
const setText=(e,t,c)=>{if(e.textContent!==t)e.textContent=t;if(c!=null&&e.className!==c)e.className=c};
// Значение для расчётов меняется сразу. CSS сглаживает только его отображение.
function setSlider(slider,value){
 if(+slider.value!==value)slider.value=value;
 const min=+slider.min,span=+slider.max-min;
 const pos=(span>0?(+slider.value-min)*100/span:0)+'%';
 if(slider.style&&slider.style.getPropertyValue('--pos')!==pos)slider.style.setProperty('--pos',pos);
}
// Отдельная разметка вместо datalist, чтобы браузер не притягивал бегунок к делениям.
function levelScale(slider){
 return h('div',{class:'levelScale'},slider,
  h('div',{class:'levelTicks','aria-hidden':'true'},...[0,25,50,75,100].map(n=>h('span',{},n+'%'))));
}
function levelEntry(title,slider,apply){
 return h('button',{class:'link','aria-label':title+uiText(' по цене входа (0%)'),on:()=>{slider.value=0;apply()}},uiText('0% · Вход'));
}
for(const [k,t] of [['market',uiText('Рыночный')],['limit',uiText('Лимитный')],['stop',uiText('Стоп')]])$('types').append(h('button',{'data-type':k,on:()=>{form.type=k;if(k!=='market'&&PX[pair.value])$('ordPrice').value=fmt(PX[pair.value].last);uiDirty=true;render();calculate()}},t));
for(const id of ['long','short'])$(id).onclick=()=>{form.side=id==='long'?1:-1;uiDirty=true;render();calculate()};
const maxMargin=a=>a?Math.max(0,floorTo(avail(a)/(1+form.lev*ENTRY_FEE)*.999,.01)):0;
const clampShare=v=>Math.round(Math.max(0,Math.min(100,v))*10)/10;
function setShare(v){
 const value=clampShare(v),a=current();
 setSlider($('share'),value);$('sharePct').value=value;
 if(a)$('margin').value=floorTo(maxMargin(a)*value/100,.01);
 calculate();
}
// Считаем положение указателя сами: нативный range при присваивании value
// во время перетаскивания может сразу вернуть бегунок под указатель.
let shareDrag=null;
// Скорость вдоль шкалы в процентных пунктах за секунду. Для захвата
// нужно замедлиться сильнее, чем для удержания уже выбранного деления.
const SHARE_SLOW=50,SHARE_FAST=90;
function shareSpeed(samples,x,t){
 if(!Number.isFinite(t))return 0;
 // Смотрим на последние 50 мс, оставляя предыдущую точку при редких событиях.
 // Короткое окно ловит ускорение сразу, а одиночный мелкий шаг не тормозит жест.
 while(samples.length>1&&t-samples[0].t>50)samples.shift();
 let speed=0;
 for(const p of samples)speed=Math.max(speed,1000*Math.abs(x-p.x)/Math.max(12,t-p.t));
 samples.push({x,t});
 return speed;
}
function dragShare(e){
 const rect=$('share').getBoundingClientRect(),width=Math.max(1,rect.width-16);
 const raw=Math.round(Math.max(0,Math.min(100,(e.clientX-rect.left-8)/width*100))*1000)/1000;
 const d=shareDrag;
 if(raw===d.raw)return;
 d.raw=raw;
 const speed=shareSpeed(d.samples,raw,e.timeStamp);
 if(d.magnet!==null&&(speed>=SHARE_FAST||Math.abs(raw-d.magnet)>6))d.magnet=null;
 const quarter=Math.round(raw/25)*25;
 if(d.magnet===null&&speed<=SHARE_SLOW&&Math.abs(raw-quarter)<=3)d.magnet=quarter;
 d.value=d.magnet??Math.round(raw);
 setShare(d.value);
}
$('share').onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0||shareDrag)return;
 const slider=$('share');
 e.preventDefault();slider.focus();shareDrag={id:e.pointerId,magnet:null,samples:[]};
 // При перетаскивании переход на каждом шаге заставляет бегунок отставать.
 slider.style.transition='none';
 slider.setPointerCapture(e.pointerId);dragShare(e);
};
$('share').onpointermove=e=>{if(e.pointerId===shareDrag?.id){e.preventDefault();dragShare(e)}};
function endShareDrag(e){
 if(e.pointerId!==shareDrag?.id)return;
 if(e.type==='pointerup')dragShare(e);
 shareDrag=null;
 const slider=$('share');
 // Применяем последнюю координату до возврата анимации, даже при отпускании между кадрами.
 void slider.offsetWidth;
 slider.style.transition='';
 if(slider.hasPointerCapture(e.pointerId))slider.releasePointerCapture(e.pointerId);
}
$('share').onpointerup=endShareDrag;$('share').onpointercancel=endShareDrag;$('share').onlostpointercapture=endShareDrag;
$('share').oninput=()=>{
 // На сенсорном экране браузер может записать координату пальца уже после pointermove.
 if(shareDrag)$('share').value=shareDrag.value;
 else setShare(Math.round(+$('share').value));
};
$('share').onkeydown=e=>{
 const delta={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,PageUp:10,PageDown:-10}[e.key];
 if(delta!=null||e.key==='Home'||e.key==='End'){e.preventDefault();setShare(e.key==='Home'?0:e.key==='End'?100:+$('share').value+delta)}
};
$('sharePct').oninput=()=>{const input=$('sharePct');if(input.value===''||!Number.isFinite(input.valueAsNumber))return;const start=input.value;setShare(input.valueAsNumber);if(+start===+input.value)input.value=start};
$('sharePct').onchange=()=>setShare(+$('sharePct').value||0);
$('margin').oninput=()=>{const m=maxMargin(current()),v=m?clampShare(100*$('margin').value/m):0;setSlider($('share'),v);$('sharePct').value=v;calculate()};
// Перетаскивание плеча меняет только параметры заявки. График и таблицы не перестраиваем.
const setLev=v=>{
 const slider=$('lever');
 form.lev=Math.min(+slider.max,Math.max(1,Math.round(v)));
 setSlider(slider,form.lev);setText($('lev'),form.lev+'×');
 calculate();
};
$('lever').oninput=()=>setLev(+$('lever').value);$('levDown').onclick=()=>setLev(form.lev-1);$('levUp').onclick=()=>setLev(form.lev+1);
// Каждый уровень хранит только способ ввода. Исходное поле не переписываем на тиках.
function orderField(key,title){
 const tp=key==='tp',box=$('order'+key.toUpperCase()),amount=h('span'),hint=h('small');
 const input=(id,label)=>h('input',{id,type:'number',step:'any',inputMode:'decimal',placeholder:'—','aria-label':title+' · '+label});
 const price=input(key,uiText('цена')),percent=input(key+'Pct',uiText('процент от маржи'));
 const slider=h('input',{id:key+'Range',type:'range',min:0,max:100,step:1,value:0,'aria-label':title+uiText(' в процентах')});
 let byPercent=false;
 function select(pct){byPercent=pct;calculate()}
 function slide(){percent.value=slider.value;select(true)}
 slider.oninput=slide;
 slider.onclick=()=>{if(!byPercent||!percent.value)slide()};
 price.oninput=()=>select(false);percent.oninput=()=>select(true);
 price.onblur=percent.onblur=()=>calculate();
 box.className='orderLevel '+key;
 box.append(h('div',{class:'line'},h('b',{},title),amount,levelEntry(title,slider,slide)),
  h('div',{class:'orderPrices'},h('label',{},uiText('Цена · USD'),price),h('label',{},tp?uiText('Прибыль · %'):uiText('Риск · %'),percent)),
  levelScale(slider),hint);
 function read(){
  const field=byPercent?percent:price;
  if(!field.validity.badInput&&field.value==='')return {};
  const x=field.valueAsNumber;
  return byPercent?{[key+'Pct']:x}:{[key]:x>0?x:NaN};
 }
 function show(x,at,qty,meta){
  const pnl=x>0&&Number.isFinite(x)?form.side*(x-at):null;
  const ratio=byPercent?percent.valueAsNumber:pnl==null?NaN:(tp?pnl:-pnl)*form.lev*100/at;
  const derived=byPercent?price:percent;
  const value=pnl==null?'':byPercent?x.toFixed(meta.dec):String(+ratio.toFixed(4));
  if(derived!==document.activeElement&&derived.value!==value)derived.value=value;
  price.classList.toggle('source',!byPercent&&price.value!=='');
  percent.classList.toggle('source',byPercent&&percent.value!=='');
  const pos=Number.isFinite(ratio)?Math.max(0,Math.min(100,Math.round(ratio))):0;
  setSlider(slider,pos);
  const outside=(!byPercent&&ratio<0)||ratio>100+1e-9;
  setText(hint,!byPercent&&pnl!=null&&price.valueAsNumber!==x?uiText('По шагу → ')+x.toFixed(meta.dec):outside?uiText('Вне шкалы ползунка'):'');
  const usdValue=qty&&pnl!=null?pnl*qty:null;
  setText(amount,usd(usdValue,true),tone(usdValue));
  return pnl;
 }
 function reset(){byPercent=false;price.value=percent.value='';setSlider(slider,0)}
 return {read,show,reset};
}
const orderTP=orderField('tp',uiText('Тейк-профит')),orderSL=orderField('sl',uiText('Стоп-лосс'));
const selectedLevels=()=>form.tpsl?{...orderTP.read(),...orderSL.read()}:{};
function previewLevels(at,qty,meta,q){
 const market=form.type==='market';
 const levels=at>0&&meta?orderLevels({...form,...selectedLevels()},at,meta,market?q.last:at,
  liqPrice(form.side,at,at/form.lev,1),market?'текущей цены':'цены заявки'):{};
 const gain=orderTP.show(levels.tp,at,qty,meta),loss=orderSL.show(levels.sl,at,qty,meta);
 setText($('orderRR'),rewardRisk(gain,-loss).replace(',',uiDecimal));
 setText($('orderError'),uiMessage(levels.error)||'');
 $('addLevelNote').hidden=!current()?.positions.some(p=>p.sym===pair.value&&p.side===form.side);
}
$('tpsl').onchange=()=>{form.tpsl=$('tpsl').checked;$('levels').hidden=!form.tpsl;calculate()};
$('ordPrice').oninput=calculate;
$('accPick').onchange=()=>{S.active=$('accPick').value;$('accPick').blur();rowsSig='';changed();render()};
$('submit').onclick=async()=>{
 const a=current();if(!a)return go(live().length?'accounts':'new');
 let e=submitOrder(a,{sym:pair.value,side:form.side,type:form.type,margin:+$('margin').value,lev:form.lev,price:+$('ordPrice').value,...selectedLevels()});
 if(e?.then)e=await e;
 if(e)toast(e,'bad');else{toast(form.type==='market'?uiText('Позиция открыта'):uiText('Заявка поставлена'),'ok');if(form.type!=='market')tab='ord'}
 uiDirty=true;render();calculate();
};
function calculate(){                              // сводка по заявке, вызывается на каждом кадре с новой ценой
 if(S.view!=='trade')return;
 const a=current(),q=online&&PX[pair.value],m=+$('margin').value,out=$('out'),meta=META[pair.value];
 const planned=m*form.lev,at=orderEntry(form.type,form.side,+$('ordPrice').value,q,meta);
 const qty=at>0&&planned>0&&meta?floorTo(planned/at,meta.step):0,cost=qty*at;
 liveCoins();setText($('avail'),a?usd(avail(a)):'—');setText($('sizeOut'),qty?qty+' '+coinOf(pair.value):'—');
 const vals=[qty?usd(cost/form.lev)+' / '+usd(cost):'—',qty?fmt(at)+' → '+fmt(liqPrice(form.side,at,cost/form.lev,qty)):'—',
  a&&planned>0?feeAmount(planned*ENTRY_FEE):'—',a&&qty&&form.type==='market'?usd(qty*(q.ask-q.bid)/2):'—'];
 if(form.tpsl)previewLevels(at,qty,meta,q);
 [...out.querySelectorAll('b')].forEach((b,i)=>setText(b,vals[i]));
 setText($('why'),uiMessage(tradeBlock(a,pair.value))||uiText('Виртуальная сделка, на биржу ничего не отправляется'));
 liveRows(a);liveLimits(a);
}
function renderTrade(){
 const a=current(),list=live(),pick=$('accPick'),sig=list.map(x=>x.id+uiText(stage(x).name)).join()+S.active;
 if(pick.dataset.sig!==sig){pick.dataset.sig=sig;pick.replaceChildren(...(list.length?list.map(x=>h('option',{value:x.id,selected:x===a},uiMessage(label(x))+' · '+uiText(stage(x).name))):[h('option',{},uiText('Нет активных счетов'))]))}
 pick.disabled=!list.length;
 const max=a?plan(a).lev:5;$('lever').max=max;setText($('levMax'),uiText('Макс. ')+max+'×');
 for(const b of $('types').children)b.classList.toggle('on',b.dataset.type===form.type);$('priceRow').hidden=form.type==='market';
 $('long').classList.toggle('on',form.side>0);$('short').classList.toggle('on',form.side<0);
 const s=$('submit');s.className='main wide'+(a?(form.side>0?' buy':' sell'):'');s.textContent=!a?uiText('Открыть счёт'):form.type==='market'?
  uiText(form.side>0?'Открыть лонг':'Открыть шорт'):uiText(form.side>0?'Поставить лонг':'Поставить шорт');
 for(const b of $('tabs').querySelectorAll('[data-tab]')){b.classList.toggle('on',b.dataset.tab===tab)}
 setText($('nPos'),a?.positions.length?String(a.positions.length):'');setText($('nOrd'),a?.orders.length?String(a.orders.length):'');
 rows(a);setLev(form.lev);Chart.redraw();
}
for(const b of $('tabs').querySelectorAll('[data-tab]'))b.onclick=()=>{tab=b.dataset.tab;rowsSig='';render()};
$('onlyPair').onchange=()=>{rowsSig='';render()};
$('closeAll').onclick=()=>{const a=current();if(!a||!a.positions.length&&!a.orders.length)return toast(uiText('Закрывать нечего'));ask(uiText('Закрыть всё?'),uiText('Позиции закроются по рынку, заявки отменятся.'),uiText('Закрыть всё'),()=>{if(S.remote)return ProfileSync.command({action:'close_all',account_id:a.id});const w=tradeBlock(a,...a.positions.map(p=>p.sym));if(w)return w;closeAll(a,'Вручную');checkRisk(a);changed()})};
function rows(a){
 const only=$('onlyPair').checked,mine=x=>!only||x.sym===pair.value,sig=tab+only+(a?a.id+a.hist.length+JSON.stringify(a.positions.map(p=>[p.id,p.qty,p.entry,p.tp,p.sl,p.fund,p.liq]))+a.orders.map(o=>o.id).join():'')+(only?pair.value:'');
 if(sig===rowsSig)return;rowsSig=sig;cells=[];let el;
 const goPair=x=>h('button',{class:'link',on:()=>{if(pair.value!==x.sym){pair.value=x.sym;pair.onchange()}}},coinOf(x.sym)),sideCell=x=>[x.side>0?uiText('Лонг'):uiText('Шорт'),x.side>0?'ok':'bad'];
 if(!a)el=h('p',{class:'nothing'},uiText('Нет активного счёта'));
 else if(tab==='pos'){
  const list=a.positions.filter(mine);
  el=list.length?table([uiText('Пара'),uiText('Сторона'),uiText('Размер'),uiText('Вход'),uiText('Цена'),uiText('Ликвидация'),uiText('Маржа'),'PnL','TP / SL',''],list.map(p=>{
   const px=h('span'),pnl=h('b');cells.push({p,px,pnl});
   return [goPair(p),sideCell(p),String(p.qty),p.entry.toFixed(p.dec),px,p.liq.toFixed(p.dec),usd(p.margin),pnl,h('button',{class:'link',on:()=>editLevels(a,p)},(p.tp?p.tp.toFixed(p.dec):'—')+' / '+(p.sl?p.sl.toFixed(p.dec):'—')),h('button',{on:()=>closeDialog(a,p)},uiText('Закрыть'))];
  })):h('p',{class:'nothing'},uiText('Открытых позиций нет'));
 }else if(tab==='ord'){
  const list=a.orders.filter(mine);
  const level=(o,k)=>o[k+'Pct']!=null?o[k]+' ('+o[k+'Pct']+'%)':o[k]||'—';
  el=list.length?table([uiText('Пара'),uiText('Тип'),uiText('Сторона'),uiText('Цена'),uiText('Маржа'),uiText('Плечо'),'TP / SL',uiText('Создана'),''],list.map(o=>[goPair(o),o.type==='limit'?uiText('Лимит'):uiText('Стоп'),sideCell(o),o.price.toFixed(o.dec),usd(o.margin),o.lev+'×',level(o,'tp')+' / '+level(o,'sl'),when(o.created),h('button',{on:act(()=>cancelOrder(a,o),uiText('Заявка отменена'))},uiText('Отменить'))])):h('p',{class:'nothing'},uiText('Активных заявок нет'));
 }else{const list=a.hist.filter(mine).slice(0,100);el=list.length?histTable(a,list):h('p',{class:'nothing'},uiText('Закрытых сделок нет'))}
 $('rows').replaceChildren(el);
}
function liveRows(a){
 refreshLevels?.();
 for(const c of cells){const x=exitPx(c.p.sym,c.p.side),u=upnl(c.p);setText(c.px,x==null?'—':x.toFixed(c.p.dec));setText(c.pnl,u==null?'—':usd(u,true)+' ('+pct(u/c.p.margin,true)+')',tone(u))}
 const e=a?equity(a):null;setText($('eq'),usd(e));setText($('eqDay'),a?usd(e==null?null:e-a.dayStart,true):'—',tone(e==null||!a?0:e-a.dayStart));
}
function closeDialog(a,p){
 const d=$('dialog');d.replaceChildren(h('h3',{},uiText('Закрыть ')+coinOf(p.sym)+' '+(p.side>0?uiText('лонг'):uiText('шорт'))),h('p',{},uiText('Размер ')+p.qty+' '+coinOf(p.sym)+uiText(', по рынку.')),h('div',{class:'btns'},...[25,50,75,100].map(k=>h('button',{class:k===100?'main':'',on:()=>{
  d.close();act(()=>{if(S.remote)return ProfileSync.command({action:'close',account_id:a.id,position_id:p.id,percent:k});const w=tradeBlock(a,p.sym);if(w)return w;if(!a.positions.includes(p))return uiText('Позиция уже закрыта');const q=k===100?p.qty:floorTo(p.qty*k/100,p.step);if(!q||(k<100&&(q<p.min||p.qty-q<p.min)))return uiText('Часть меньше минимального размера');closePos(a,p,exitPx(p.sym,p.side),'Вручную',q);checkRisk(a);changed()},uiText('Закрыто ')+k+'%')();
 }},k+'%'))),h('div',{class:'btns'},h('button',{on:()=>d.close()},uiText('Отмена'))));d.showModal();
}
// У усреднённой позиции фактическое плечо определяется размером и маржой.
function editLevels(a,p){
 const d=$('dialog'),entry=h('b'),last=h('b'),rr=h('b'),error=h('p',{class:'bad',role:'alert'});
 const meta=()=>META[p.sym]||p,number=x=>x.toFixed(2).replace('.',uiDecimal);
 function field(key,title){
  const isTP=key==='tp',dir=isTP?p.side:-p.side;
  const price=h('input',{id:'edit-'+key,type:'number',step:'any',inputMode:'decimal',value:p[key]||'',placeholder:uiText('Не задан'),'aria-label':title});
  const slider=h('input',{type:'range',min:0,max:100,step:1,value:0,'aria-label':title+uiText(' в процентах от маржи')});
  const percent=h('b'),amount=h('span'),hint=h('small');
  function fromSlider(){
   const m=meta(),x=p.entry+dir*(+slider.value/100)*p.margin/p.qty;
   price.value=levelPrice(x,m).toFixed(m.dec);
   update();
  }
  slider.oninput=fromSlider;
  slider.onclick=()=>{if(price.value===''&&!price.validity.badInput)fromSlider()};
  price.oninput=update;
  function read(){
   if(price.validity.badInput)return NaN;
   if(price.value==='')return 0;
   const x=levelPrice(+price.value,meta());
   return Number.isFinite(x)&&x>0?x:NaN;
  }
  function sync(){
   const x=read(),pnl=x?p.side*(x-p.entry)*p.qty:0;
   const value=isTP?pnl:-pnl,ratio=value/p.margin*100;
   const prefix=ratio<0?(isTP?uiText('Убыток '):uiText('Прибыль ')):'';
   const label=x?prefix+number(Math.abs(ratio))+'%':'—';
   percent.textContent=label;
   amount.textContent=x?usd(pnl,true):'';
   amount.className=tone(pnl);
   setSlider(slider,Math.max(0,Math.min(100,Math.round(ratio))));
   slider.setAttribute('aria-valuetext',x?label:uiText('Не задан'));
   if(Number.isNaN(x))hint.textContent=uiText('Недопустимая цена');
   else if(x&&x!==+price.value)hint.textContent=uiText('По шагу → ')+x.toFixed(meta().dec);
   else hint.textContent=ratio>100+1e-9||ratio<0?uiText('Вне шкалы'):'';
   return value;
  }
  const el=h('div',{class:'levelField '+key},
   h('div',{class:'line'},h('label',{htmlFor:price.id},title),amount,percent),
   h('div',{class:'levelPrice'},price,levelEntry(title,slider,fromSlider)),
   levelScale(slider),hint);
  return {el,read,sync};
 }
 const tp=field('tp',uiText('Тейк-профит')),sl=field('sl',uiText('Стоп-лосс'));
 function update(){
  error.textContent='';
  const profit=tp.sync(),risk=sl.sync();
  rr.textContent=rewardRisk(profit,risk).replace(',',uiDecimal);
 }
 async function commit(){
  const t=tp.read(),s=sl.read();
  if(current()!==a){error.textContent=uiText('Счёт уже недоступен');return}
  if(!meta().tick){error.textContent=uiText('Нет шага цены. Откройте график инструмента и повторите попытку.');return}
  if(Number.isNaN(t)||Number.isNaN(s)){error.textContent=uiText('Введите положительную цену не меньше шага или очистите поле.');return}
  let reason=setLevels(a,p,t,s,meta());if(reason?.then)reason=await reason;
  if(reason){error.textContent=uiMessage(reason);return}
  d.close();toast(uiText('Сохранено'),'ok');render();
 }
 const title=h('h3',{tabIndex:-1,autofocus:true},'TP / SL · '+coinOf(p.sym),h('span',{class:p.side>0?'ok':'bad'},p.side>0?uiText('Лонг'):uiText('Шорт')));
 d.replaceChildren(h('section',{class:'levelEditor'},title,
  h('div',{class:'line'},h('span',{},uiText('Вход '),entry),h('span',{},uiText('Текущая цена '),last)),
  tp.el,sl.el,h('div',{class:'levelRR'},uiText('Прибыль / риск (RR)'),rr),
  h('p',{},uiText('Проценты от маржи с учётом плеча, до комиссий, спреда и фандинга. Пустое поле снимает уровень для всей позиции.')),
  error,h('div',{class:'btns'},h('button',{on:()=>d.close()},uiText('Отмена')),h('button',{class:'main',on:commit},uiText('Сохранить')))));
 // При доборе меняются вход, размер и маржа. Оставляем введённые цены на месте.
 let qty,margin,at,grid;
 refreshLevels=()=>{
  const m=meta(),q=PX[p.sym]?.last;
  setText(last,q>0&&fresh(p.sym)?q.toFixed(m.dec):'—');
  if(at===p.entry&&qty===p.qty&&margin===p.margin&&grid===m)return;
  at=p.entry;qty=p.qty;margin=p.margin;grid=m;
  entry.textContent=at.toFixed(m.dec);update();
 };
 d.addEventListener('close',()=>{refreshLevels=null},{once:true});
 refreshLevels();d.showModal();
 // Для старой позиции на другом инструменте график мог ещё не загрузить шаг.
 if(!meta().tick){
  error.textContent=uiText('Уточняем шаг цены…');
  instrumentMeta(p.sym).then(m=>{META[p.sym]??=m;refreshLevels?.()},e=>{error.textContent=uiMessage(e.message)});
 }
}
