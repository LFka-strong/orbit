'use strict';
// ═════════ ДАННЫЕ БИРЖИ ═════════
// Две независимые части:
//   связь  (link)     один сокет, тикеры всех контрактов. На ней держится торговый движок.
//   график (chartGen) свечи и сделки выбранного контракта. Смена интервала или пары не рвёт связь.
const REST='https://api.bybit.com/v5/market/',STREAM='wss://stream.bybit.com/v5/public/linear';
const LIMIT=1000,MAX_BARS=20000,SETTLE=1500,STALE=10000;   // SETTLE: сколько ждём после закрытия бара, прежде чем считать REST окончательным. STALE: старше этого котировка не годится для сделок
const $=id=>document.getElementById(id),last=a=>a[a.length-1];
const pair=$('pair'),green='#3dd9aa',red='#ff7189',warn='#ffbe72';
for(const coin of 'BTC ETH SOL ZEC TRX XRP BNB DOGE ADA LINK'.split(' '))pair.add(new Option(coin+'/USDT',coin+'USDT'));
const FRAMES=[['1','1м'],['3','3м'],['5','5м'],['15','15м'],['30','30м'],['60','1ч'],['120','2ч'],['240','4ч'],['D','1Д'],['W','1Н']];

let frame='1',precision=2,qtyStep=0,minQty=0;
let link=0,socket=null,aborter=null,retryTimer=0,loadTimer=0,attempt=0,online=false,connecting=false,subscribed=false,hiddenAt=0,dataAt=0;
let chartGen=0,ready=false,chartAborter=null,chartTimer=0,chartTries=0,topics=[],queue=[],full=true;   // full: график нужно отдать целиком, а не только хвост
const TK={};                                      // полные данные tickers по всем парам
let bars=[],lastTrade=0,seen=new Set(),seenOld=new Set(),gapless=true,staleAt=0;
const newAudit=()=>({at:0,next:0,deep:false,busy:false,checked:0,fixed:0,restored:0,error:''});
let built=new Map(),audit=newAudit(),older={busy:false,done:false,wait:0};   // built: каким был закрытый бар на графике до сверки
let queued=0,painted=0;                           // queued: показ уже назначен

const span=()=>frame==='W'?604800000:frame==='D'?86400000:+frame*60000;
const candleStart=t=>frame==='W'?weekStart(t):Math.floor(t/span())*span();
const fmt=x=>Number(x).toFixed(precision),decimals=s=>(String(s).split('.')[1]||'').replace(/0+$/,'').length;
const utc=(t,a=11,b=19)=>new Date(t).toISOString().slice(a,b);
const ohlcv=b=>({t:b.t,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v,approx:!!b.approx});
const row=([t,o,h,l,c,v])=>({t:+t,o:+o,h:+h,l:+l,c:+c,v:+v});
const same=(a,b)=>['o','h','l','c'].every(k=>a[k]===b[k])&&Math.abs(a.v-b.v)<=Math.max(1e-9,b.v*1e-9);
const fresh=sym=>online&&performance.now()-(sym?PX[sym]?.at??-Infinity:dataAt)<STALE;

// ───────── часы биржи ─────────
// До первой синхронизации календарю счетов нужно локальное время. На графике его не показываем.
const SYNC_INTERVAL=60000,SYNC_TIMEOUT=3000;
const exchange={offset:null,until:0,request:null,retry:0,timer:0,next:0,waiting:false};
const now=()=>exchange.offset==null?Date.now():Math.floor(exchange.offset+performance.now());
let chartFreshUntil=0;
function clockStatus(t){
 if(!online)return 'Подключение…';
 if(!ready||!bars.length)return 'Загрузка свечей';
 if(!fresh()||!fresh(pair.value)||t>=chartFreshUntil)return 'Задержка данных';
 const expected=candleStart(t);
 if(last(bars).t<expected)return t-last(bars).t-span()>=3000?'Задержка свечей':'Ждём свечу';
 return '';
}
function showClock(t=now()){
 const synced=performance.now()<exchange.until;
 const note=synced?clockStatus(t):exchange.request?'Синхронизация…':'Нет синхронизации';
 const value=synced?utc(t):'--:--:--',digits=$('exchangeTime'),status=$('clockStatus');
 exchange.next=t+1000-t%1000;
 exchange.waiting=synced&&!!note;
 if(digits.textContent!==value)digits.textContent=value;
 if(status.textContent!==(note||'Время биржи')){
  status.textContent=note||'Время биржи';
  $('exchangeClock').classList.toggle('waiting',!!note);
 }
}
function tickClock(){
 clearTimeout(exchange.timer);
 const t=now();showClock(t);
 // Даже после паузы вкладки следующая перерисовка привязана к границе секунды.
 if(performance.now()<exchange.until)exchange.timer=setTimeout(tickClock,Math.max(1,exchange.next-now()));
}
function stopSync(){
 clearTimeout(exchange.retry);clearTimeout(exchange.timer);
 exchange.request?.abort();exchange.request=null;exchange.until=0;
}
async function syncTime(reset=false){
 if(reset)stopSync();
 const ctl=exchange.request=new AbortController();
 if(reset)showClock();
 const timeout=setTimeout(()=>ctl.abort(),SYNC_TIMEOUT);
 let best=null;
 try{
  // Первый запрос может включать установку соединения. При большой задержке
  // повторяем замер и берём середину самого короткого запроса.
  for(let i=0;i<2;i++){
   const sent=performance.now(),j=await get('time',ctl,true),received=performance.now();
   if(exchange.request!==ctl)return;
   const server=+j.time,rtt=received-sent;
   if(ctl.signal.aborted||rtt>SYNC_TIMEOUT)throw Error('Биржа слишком долго отвечает');
   if(!Number.isSafeInteger(server)||server<1e12||server>=1e13)throw Error('Биржа не вернула время в миллисекундах');
   if(!best||rtt<best.rtt)best={rtt,offset:server-(sent+received)/2,at:received};
   if(rtt<=200)break;
  }
 }catch(e){
  if(exchange.request!==ctl)return;
  if(!best&&connecting&&!socket){fail(e.name==='AbortError'?'Не удалось сверить время биржи':e.message);return}
 }finally{clearTimeout(timeout)}
 if(best)exchange.offset=best.offset;
 exchange.until=best?best.at+SYNC_INTERVAL+30000:0;
 exchange.request=null;tickClock();
 exchange.retry=setTimeout(syncTime,best?SYNC_INTERVAL:10000);
}

// ───────── свечи ─────────
// Незакрытый бар = снимок биржи (base) + только те сделки, которых в снимке нет (tape).
// base.ts из потока kline: время последней сделки, вошедшей в снимок. Это точная граница, объём не удваивается.
// До первого такого снимка есть лишь REST, где граница неизвестна: цена верна, объём помечается «≈».
function fold(b,prev){
 if(b.final)return;
 const s=b.base,exact=!!s&&s.ts!=null,edge=!s?-1:exact?s.ts:s.asked;
 let o,h,l,c,v;
 if(s)({o,h,l,c,v}=s);
 else{
  if(!b.tape.length)return;
  const first=b.tape[0].p;
  o=gapless&&prev&&prev.t+span()===b.t?prev.c:first;h=Math.max(o,first);l=Math.min(o,first);c=first;v=0;
 }
 for(const x of b.tape){
  h=Math.max(h,x.p);l=Math.min(l,x.p);
  if(!exact||x.T>edge)c=x.p;
  if(x.T>edge)v+=x.v;
 }
 b.o=o;b.h=h;b.l=l;b.c=c;b.v=v;b.approx=!!s&&!exact;
}
function refold(){for(let i=Math.max(0,bars.length-3);i<bars.length;i++)fold(bars[i],bars[i-1])}
function indexAt(t){                               // последний бар, открытый не позже t; -1, если такого нет
 let a=0,z=bars.length-1,r=-1;while(a<=z){const m=(a+z)>>1;if(bars[m].t<=t){r=m;a=m+1}else z=m-1}return r;
}
function place(t){                                 // найти бар или вставить новый на своё место
 const i=indexAt(t);if(i>=0&&bars[i].t===t)return bars[i];
 const b={t,base:null,tape:[],final:false};if(i<bars.length-1)full=true;bars.splice(i+1,0,b);return b;
}
function askDeep(){audit.deep=true;audit.next=0}
function onTrades(list){
 for(const x of list){
  const p=+x.p,T=+x.T,v=+x.v;
  if(!(p>0)||x.BT||seen.has(x.i)||seenOld.has(x.i))continue;   // BT: блочная сделка, не из обычной ленты
  seen.add(x.i);if(seen.size>20000){seenOld=seen;seen=new Set()}
  if(T>=lastTrade)readTrade(pair.value,p,T);
  const d=span(),end=last(bars),t=candleStart(T);
  if(t>end.t+d)askDeep();                          // бары пропущены: не выдумываем, запрашиваем у биржи
  if(t<end.t&&!bars.slice(-3).some(b=>b.t===t))continue;
  const b=place(t);if(b.final)continue;
  b.tape.push({T,p,v});lastTrade=Math.max(lastTrade,T);
 }
 refold();
}
function onKline(list){
 for(const k of list){
  const t=+k.start,ts=+k.timestamp;
  if(String(k.interval)!==frame||t<bars[0].t)continue;
  if(t>last(bars).t+span())askDeep();
  const b=place(t);if(b.final||(b.base&&b.base.ts>ts))continue;
  b.base={o:+k.open,h:+k.high,l:+k.low,c:+k.close,v:+k.volume,ts};
  b.tape=k.confirm?[]:b.tape.filter(x=>x.T>=ts);
  fold(b);if(k.confirm)b.final=true;
  lastTrade=Math.max(lastTrade,ts);
 }
 refold();
}
// Сверка: закрытые бары приводим к REST, пропущенные вставляем, текущий бар не трогаем
function merge(j){
 const d=span(),asked=+j.time;
 for(const r of j.result.list.map(row).reverse()){
  const closed=r.t+d+SETTLE<=asked,i=indexAt(r.t);
  let b=i>=0&&bars[i].t===r.t?bars[i]:null;
  if(!b){
   if(bars.length&&r.t<bars[0].t)continue;
   b=place(r.t);b.base={...r,asked};fold(b);
   if(closed&&ready)audit.restored++;
  }
  if(!closed)continue;
  if(!b.audited){
   if(b.live){built.set(r.t,ohlcv(b));if(built.size>500)built.delete(built.keys().next().value);audit.checked++;if(!same(b,r))audit.fixed++}
   b.audited=true;
  }
  if(i>=0&&i<bars.length-4&&!same(b,r))full=true;   // исправлен давний бар: хвоста мало
  Object.assign(b,r,{final:true,approx:false,base:null,tape:[]});
 }
 refold();
}
const kline=(sym,iv,more)=>'kline?category=linear&symbol='+sym+'&interval='+iv+more;
async function reconcile(){
 if(audit.busy||!ready)return;
 const id=chartGen,deep=audit.deep;audit.busy=true;audit.deep=false;
 try{
  const j=await get(kline(pair.value,frame,'&limit='+(deep?LIMIT:12)),chartAborter);
  if(id!==chartGen)return;
  merge(j);audit.at=+j.time;audit.error='';
  if(!audit.deep)audit.next=nextAudit();
  refresh();
 }catch(e){if(id===chartGen){audit.error=e.message;audit.deep=audit.deep||deep;audit.next=now()+10000}}
 finally{if(id===chartGen)audit.busy=false}
}
// следующая сверка: через 3 с после закрытия бара, но не реже раза в минуту
function nextAudit(){const t=now();return Math.min(t+60000,Math.max(t+3000,last(bars).t+span()+3000))}
// Более ранняя история того же контракта, порциями по 1000 баров
async function loadOlder(){
 if(older.busy||older.done||!ready||bars.length>=MAX_BARS||now()<older.wait)return;
 const id=chartGen,first=bars[0].t;older.busy=true;Chart.loading(true);
 try{
  const j=await get(kline(pair.value,frame,'&end='+(first-1)+'&limit='+LIMIT),chartAborter,true);
  if(id!==chartGen)return;
  const list=j.result.list.map(row).filter(r=>r.t<bars[0].t).reverse();
  if(j.result.list.length<LIMIT)older.done=true;    // дошли до начала торгов контракта
  // порция обязана примыкать к тому, что уже на графике, иначе в ней дыра
  if(list.length&&last(list).t+span()!==bars[0].t)throw Error('дыра в истории');
  if(list.length){bars=list.map(r=>({...r,final:true,approx:false,base:null,tape:[],audited:true})).concat(bars);full=true;paint()}
 }catch(e){if(id===chartGen)older.wait=now()+5000}
 finally{if(id===chartGen){older.busy=false;Chart.loading(false)}}
}

// ───────── сеть ─────────
async function get(path,ctl=aborter,mayBeEmpty=false){
 let r;
 try{r=await fetch(REST+path,{signal:ctl.signal,cache:'no-store'})}
 catch(e){
  if(e.name==='AbortError')throw e;
  throw Error(navigator.onLine===false?'Нет подключения к сети':'Биржа не отвечает: нет сети, либо она не обслуживает вашу страну или сеть');
 }
 if(r.status===403)throw Error('Биржа отклонила запрос (403): доступ закрыт для вашей страны или сети');
 if(!r.ok)throw Error('Биржа ответила HTTP '+r.status);
 const j=await r.json();
 if(j.retCode!==0||!mayBeEmpty&&!j.result?.list?.length)throw Error(j.retMsg&&j.retMsg!=='OK'?j.retMsg:'Биржа не вернула данных');
 return j;
}
const send=m=>{if(socket?.readyState===1)socket.send(JSON.stringify(m))};
function drop(){                                  // разорвать связь: без неё цен нет и сделки невозможны
 stopSync();
 link++;chartGen++;online=ready=connecting=subscribed=false;topics=[];queue=[];
 for(const t of [retryTimer,loadTimer,chartTimer])clearTimeout(t);
 aborter?.abort();chartAborter?.abort();
 for(const k in PX)delete PX[k];for(const k in TK)delete TK[k];
 const s=socket;socket=null;try{s?.close()}catch{}
}
const FIELDS=['fund','timer','change','vol'];
function showStatus(){
 showClock();
 const [text,color]=online&&!fresh()?['● Данные устарели',warn]:online&&ready?['● Онлайн',green]:online||connecting?['Подключение…',warn]:['Нет связи',red];
 if($('status').textContent!==text){$('status').textContent=text;$('status').style.color=color;uiDirty=true}
 $('price').classList.toggle('stale',!ready||!fresh());
}
function info(text){$('info').textContent=text;$('info').className=text?'alert':''}
function fail(reason){
 drop();staleAt=staleAt||(bars.length?now():0);
 for(const x of FIELDS)$(x).textContent='—';
 const wait=Math.min(30000,2000*2**Math.min(4,attempt++));
 showStatus();uiDirty=true;
 info(reason+'. Повтор через '+Math.round(wait/1000)+' с.'+(bars.length?' На графике последние полученные данные, они не обновляются.':''));
 calculate();Chart.stale();
 retryTimer=setTimeout(connect,wait);
}
async function connect(){
 drop();connecting=true;
 const id=link,guard=fn=>(...a)=>{if(id===link)return fn(...a)};
 aborter=new AbortController();dataAt=performance.now();showStatus();calculate();
 loadTimer=setTimeout(guard(()=>fail('Биржа не ответила за 15 секунд')),15000);
 await syncTime(true);
 if(id!==link)return;
 let ws;try{ws=socket=new WebSocket(STREAM)}catch{return fail('WebSocket недоступен')}
 ws.onopen=guard(()=>send({req_id:'feed',op:'subscribe',args:COIN_LIST.map(c=>'tickers.'+c)}));
 ws.onclose=guard(()=>fail('Соединение с биржей прервано'));
 ws.onmessage=guard(e=>{
  const m=JSON.parse(e.data);
  if(m.topic){
   // вкладка спала и получила старую очередь: по таким ценам торговать нельзя, пропуск досчитаем по свечам
   // смотрим только тикеры: первый снимок свечи у тихого контракта законно несёт старую отметку
   if(m.topic.startsWith('tickers.')&&+m.ts&&now()-m.ts>STALE)return fail('Данные пришли с опозданием');
   dataAt=performance.now();
   if(m.topic.startsWith('tickers.')){              // delta: отсутствующее поле значит «не изменилось»
    const c=m.topic.slice(8),d=TK[c]||(TK[c]={});
    if(m.type==='snapshot')for(const k in d)delete d[k];
    Object.assign(d,m.data);readTicker(c,d,+m.ts||now());
    if(!online&&subscribed&&needed().every(s=>PX[s]))goOnline();
    refresh();
   }else if(topics.includes(m.topic)){if(ready){route(m);refresh()}else queue.push(m)}
   return;
  }
  if(m.op!=='subscribe')return;
  if(m.req_id==='feed'){
   if(!m.success)return fail('Подписка отклонена: '+(m.ret_msg||'без причины'));
   subscribed=true;openChart();setTimeout(guard(()=>{if(!online)goOnline()}),5000);
  }else if(m.req_id==='c'+chartGen){if(m.success)loadChart();else chartFail('Подписка на свечи отклонена: '+(m.ret_msg||'без причины'))}
 });
}
const needed=()=>[...new Set(live().flatMap(a=>[...a.positions,...a.orders].map(x=>x.sym)))];
function goOnline(){online=true;connecting=false;attempt=0;clearTimeout(loadTimer);showStatus();onReady()}
function route(m){
 // kline может приходить раз в минуту. ts — отправка пакета, timestamp — последняя сделка.
 const sent=+m.ts||now();
 chartFreshUntil=now()-sent>STALE?0:sent+60000+STALE;
 if(m.topic.startsWith('publicTrade.'))onTrades(m.data);else onKline(m.data);
 for(const b of bars.slice(-3))if(!b.audited)b.live=true;
}

// ───────── график: контракт и интервал ─────────
async function instrumentMeta(s,ctl){
 const m=(await get('instruments-info?category=linear&symbol='+s,ctl)).result.list[0];
 if(m.symbol!==s||m.contractType!=='LinearPerpetual'||m.settleCoin!=='USDT'||m.status!=='Trading')throw Error('Бессрочный контракт '+s+' сейчас не торгуется');
 if(!(+m.priceFilter.tickSize>0))throw Error('Нет шага цены для '+s);
 return {dec:decimals(m.priceFilter.tickSize),tick:+m.priceFilter.tickSize,step:+m.lotSizeFilter?.qtyStep||0,min:+m.lotSizeFilter?.minOrderQty||0,at:Date.now()};
}
// reset: сменили контракт или интервал. Без него (обрыв, возврат из фона) масштаб и загруженная история сохраняются
async function openChart(reset=false){
 const id=++chartGen,s=pair.value,f=frame;ready=false;clearTimeout(chartTimer);chartAborter?.abort();chartAborter=new AbortController();
 if(reset){
  bars=[];lastTrade=0;staleAt=0;chartTries=0;full=true;built=new Map();audit=newAudit();older={busy:false,done:false,wait:0};
  for(const x of [...FIELDS,'price','stamp'])$(x).textContent='—';
  $('report').textContent='';$('audit').textContent='Сверка с биржей: —';$('price').style.color='';
  Chart.reset();
 }
 older.busy=false;
 if(META[s])useMeta(META[s]);
 showStatus();calculate();
 if(!subscribed)return;                            // продолжит connect
 info('');
 if(topics.length)send({op:'unsubscribe',args:topics});topics=[];queue=[];
 chartTimer=setTimeout(()=>{if(id===chartGen)chartFail('Биржа не прислала свечи за 15 секунд')},15000);
 try{
  if(!META[s]||Date.now()-META[s].at>600000){
   const m=await instrumentMeta(s,chartAborter);
   if(id!==chartGen)return;
   META[s]=m;
  }
 }catch(e){if(id===chartGen)chartFail(e.message);return}
 useMeta(META[s]);topics=['publicTrade.'+s,'kline.'+f+'.'+s];
 send({req_id:'c'+id,op:'subscribe',args:topics});
}
function useMeta(m){precision=m.dec;qtyStep=m.step;minQty=m.min;Chart.precision(m)}
async function loadChart(){                        // историю берём после подписки, чтобы между ними не было дыры
 const id=chartGen;
 try{
  const j=await get(kline(pair.value,frame,'&limit='+LIMIT),chartAborter);
  if(id!==chartGen)return;
  const old=bars;bars=[];seen=new Set();seenOld=new Set();lastTrade=0;
  // бар на бирже может открываться ценой закрытия прошлого: определяем по самой истории
  const recent=j.result.list.slice(0,60).map(row);
  gapless=recent.every((b,i)=>!i||recent[i-1].o===b.c);
  merge(j);for(const b of bars)b.audited=b.final;
  const head=old.filter(b=>b.t<bars[0].t&&b.final);   // ранее загруженная история остаётся, если примыкает без дыры
  if(head.length&&last(head).t+span()===bars[0].t)bars=head.concat(bars);else older.done=j.result.list.length<LIMIT;
  chartFreshUntil=+j.time+60000+STALE;queue.forEach(route);queue=[];
  ready=true;full=true;staleAt=0;chartTries=0;clearTimeout(chartTimer);
  audit.at=+j.time;audit.busy=false;audit.error='';if(!audit.deep)audit.next=nextAudit();
  info('');showStatus();paint();
 }catch(e){if(id===chartGen)chartFail(e.message)}
}
function chartFail(reason){                        // свечи не пришли, но цены и движок продолжают работать
 clearTimeout(chartTimer);ready=false;chartGen++;const wait=Math.min(30000,2000*2**Math.min(4,chartTries++));
 info(reason+'. Повтор через '+Math.round(wait/1000)+' с.');showStatus();Chart.stale();
 chartTimer=setTimeout(()=>openChart(),wait);
}

// цифра и свеча обновляются из одного снимка сразу по приходу данных, но не чаще 60 раз в секунду; без данных раз в секунду
function refresh(){
 if(queued)return;
 const wait=16-(performance.now()-painted);
 if(wait<=0)paint();else queued=setTimeout(()=>{queued=0;paint()},wait);
}
setInterval(()=>{if(performance.now()-painted>=1000)paint()},250);
setInterval(()=>{
 if(!online)return;
 if(performance.now()-dataAt>22000)return fail('Биржа молчит больше 20 секунд');
 showStatus();
 if(ready&&now()>=audit.next)reconcile();
},1000);
setInterval(()=>send({op:'ping'}),10000);
function wake(){
 if(document.hidden){hiddenAt=performance.now();return}
 calculate();
 const away=hiddenAt?performance.now()-hiddenAt:0;hiddenAt=0;
 if(connecting&&performance.now()-dataAt<12000)return;
 if(!online||socket?.readyState!==1||performance.now()-dataAt>12000)return connect();
 syncTime(true);
 if(away>3000){askDeep();reconcile()}
}
document.addEventListener('visibilitychange',wake);
addEventListener('pageshow',e=>{if(e.persisted)connect()});
addEventListener('offline',()=>fail('Нет подключения к сети'));
addEventListener('online',()=>connect());

function paint(){
 painted=performance.now();calculate();if(!ready||!bars.length)return;
 // Кадр с новой свечой может опередить таймер часов.
 if(now()>=exchange.next||exchange.waiting||!chartFreshUntil)showClock();
 const b=last(bars),t=TK[pair.value]||{},put=(id,text,color)=>{const e=$(id);if(e.textContent!==text)e.textContent=text;if(color)e.style.color=color};
 put('price',fmt(b.c),b.c>=b.o?green:red);
 if(t.price24hPcnt!=null)put('change',(+t.price24hPcnt>0?'+':'')+(100*t.price24hPcnt).toFixed(2)+'%',+t.price24hPcnt>=0?green:red);
 if(t.turnover24h)put('vol',Number(t.turnover24h).toLocaleString('ru',{notation:'compact',maximumFractionDigits:2}));
 if(t.fundingRate)put('fund',(100*t.fundingRate).toFixed(4)+'%');
 if(+t.nextFundingTime)put('timer',utc(Math.max(0,t.nextFundingTime-now())));
 put('stamp','Last '+fmt(b.c)+' · Mark '+(t.markPrice||'—')+' · Index '+(t.indexPrice||'—')+' · '+(lastTrade?'сделка '+utc(lastTrade,11,23)+' UTC':'ждём сделок'));
 put('audit','Сверка с биржей: '+(audit.error?'не удалась, повторяем':utc(audit.at)+' UTC · баров из потока '+audit.checked+', исправлено '+audit.fixed+', восстановлено '+audit.restored)+' · в памяти '+bars.length+' баров');
 Chart.sync();
}

// Сравнение 10 закрытых баров: ответ биржи против того, что стояло на графике до сверки
$('check').onclick=async()=>{
 const box=$('report');if(!ready){box.textContent='Нет связи с биржей, сверять не с чем.';return}
 const id=chartGen;box.textContent='Запрашиваем у биржи…';
 try{
  const j=await get(kline(pair.value,frame,'&limit=13'),chartAborter);if(id!==chartGen)return;
  const list=j.result.list.map(row).filter(r=>r.t+span()+SETTLE<=+j.time).slice(0,10);let bad=0,live=0;
  const table=document.createElement('table'),body=table.createTBody();
  const add=(cells,tag='td')=>{const r=body.insertRow();for(const [text,cls] of cells){const c=document.createElement(tag);c.textContent=text;if(cls)c.className=cls;r.append(c)}};
  const four=b=>[b.o,b.h,b.l,b.c].map(fmt).join(' / ');
  add([['UTC'],['Биржа O / H / L / C'],['Объём'],['График O / H / L / C'],['Объём'],['Источник'],['Итог']],'th');
  for(const r of list){
   const local=bars.find(b=>b.t===r.t),mine=built.get(r.t)||(local&&ohlcv(local)),stream=built.has(r.t)||!!(local?.live&&!local.audited),ok=!!mine&&same(mine,r);
   if(!ok)bad++;if(stream)live++;
   add([[utc(r.t,0,16).replace('T',' ')],[four(r)],[String(r.v)],[mine?four(mine):'нет бара'],[mine?String(+mine.v.toFixed(8)):'—'],[stream?'поток':'история'],[ok?'✓':'расхождение',ok?'ok':'bad']]);
  }
  table.createCaption().textContent=pair.value+', Last Price: совпало '+(list.length-bad)+' из '+list.length+'. Собрано из потока: '+live+'. Строки «история» загружены из того же REST, показательны только строки «поток».';
  box.replaceChildren(table);merge(j);
 }catch(e){if(id===chartGen)box.textContent='Сверка не удалась: '+e.message}
};
pair.onchange=()=>{$('ordPrice').value='';orderTP.reset();orderSL.reset();uiDirty=true;S.pair=pair.value;pairLabel();rowsSig='';openChart(true)};
$('retry').onclick=()=>{attempt=0;connect()};
