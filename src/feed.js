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
const feedText=globalThis.tr??((key,values)=>values?key.replace(/\{(\w+)\}/g,(_,name)=>values[name]):key);
const FRAMES=[['1','1м'],['3','3м'],['5','5м'],['15','15м'],['30','30м'],['60','1ч'],['120','2ч'],['240','4ч'],['D','1Д'],['W','1Н']].map(([value,label])=>[value,globalThis.tr?.(label)??label]);

let frame='1',precision=2,qtyStep=0,minQty=0;
let link=0,socket=null,aborter=null,retryTimer=0,loadTimer=0,attempt=0,online=false,connecting=false,subscribed=false,hiddenAt=0,dataAt=0;
let chartGen=0,ready=false,chartAborter=null,chartTimer=0,chartTries=0,topics=[],queue=[],full=true;   // full: график нужно отдать целиком, а не только хвост
const TK={};                                      // полные данные tickers по всем парам
let bars=[],lastTrade=0,seen=new Set(),seenOld=new Set(),gapless=true,staleAt=0;
const newAudit=()=>({at:0,next:0,deep:false,busy:false,checked:0,fixed:0,restored:0,error:''});
let built=new Map(),audit=newAudit(),older={busy:false,done:false,wait:0};   // built: каким был закрытый бар на графике до сверки
let queued=0,painted=0;                           // queued: показ уже назначен

// В кэше только проверенные графики, без ленты сделок и расчётов индикаторов.
const chartCache=new Map(),CACHE_TTL=300000,CACHE_BARS=24000,CACHE_KEYS=6,PREVIEW=250;
let chartKey='',preview=false,chartLoad=null;
function cacheChart(){
 if(!ready||!chartKey||!bars.length||!chartFreshUntil||now()>=chartFreshUntil)return;
 chartCache.delete(chartKey);
 const data=bars.slice(-MAX_BARS).map(b=>({...ohlcv(b),final:b.final}));
 chartCache.set(chartKey,{data,at:now(),done:older.done});
 let count=0;for(const entry of chartCache.values())count+=entry.data.length;
 while(chartCache.size>CACHE_KEYS||count>CACHE_BARS){
  const key=chartCache.keys().next().value;
  count-=chartCache.get(key).data.length;chartCache.delete(key);
 }
}
function cachedChart(key){
 const entry=chartCache.get(key);
 if(!entry)return;
 const age=now()-entry.at;
 if(age<0||age>CACHE_TTL){chartCache.delete(key);return}
 chartCache.delete(key);chartCache.set(key,entry);
 return entry;
}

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
 if(!online)return feedText('Подключение…');
 if(!ready||!bars.length)return bars.length?feedText('Обновление свечей'):feedText('Загрузка свечей');
 if(!fresh()||!fresh(pair.value)||t>=chartFreshUntil)return feedText('Задержка данных');
 const expected=candleStart(t);
 if(last(bars).t<expected)return t-last(bars).t-span()>=3000?feedText('Задержка свечей'):feedText('Ждём свечу');
 return '';
}
function showClock(t=now()){
 const synced=performance.now()<exchange.until;
 const note=synced?clockStatus(t):exchange.request?feedText('Синхронизация…'):feedText('Нет синхронизации');
 const value=synced?utc(t):'--:--:--',digits=$('exchangeTime'),status=$('clockStatus');
 exchange.next=t+1000-t%1000;
 exchange.waiting=synced&&!!note;
 if(digits.textContent!==value)digits.textContent=value;
 if(status.textContent!==(note||feedText('Время биржи'))){
  status.textContent=note||feedText('Время биржи');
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
   if(ctl.signal.aborted||rtt>SYNC_TIMEOUT)throw Error(feedText('Биржа слишком долго отвечает'));
   if(!Number.isSafeInteger(server)||server<1e12||server>=1e13)throw Error(feedText('Биржа не вернула время в миллисекундах'));
   if(!best||rtt<best.rtt)best={rtt,offset:server-(sent+received)/2,at:received};
   if(rtt<=200)break;
  }
 }catch(e){
  if(exchange.request!==ctl)return;
  if(!best&&connecting&&!socket){fail(e.name==='AbortError'?feedText('Не удалось сверить время биржи'):e.message);return}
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
  if(x.T>edge)c=x.p;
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
function onTrades(list,buffered=false){
 for(const x of list){
  const p=+x.p,T=+x.T,v=+x.v;
  if(!(p>0)||x.BT||seen.has(x.i)||seenOld.has(x.i))continue;   // BT: блочная сделка, не из обычной ленты
  seen.add(x.i);if(seen.size>20000){seenOld=seen;seen=new Set()}
  if(!buffered&&T>=lastTrade)readTrade(pair.value,p,T);
  const d=span(),end=last(bars),t=candleStart(T);
  if(t>end.t+d)askDeep();                          // бары пропущены: не выдумываем, запрашиваем у биржи
  if(t<end.t&&!bars.slice(-3).some(b=>b.t===t))continue;
  const b=place(t);if(b.final)continue;
  const late=b.tape.length&&last(b.tape).T>T;
  b.tape.push({T,p,v});if(late)b.tape.sort((a,b)=>a.T-b.T);
  lastTrade=Math.max(lastTrade,T);
 }
 refold();
}
function onKline(list,sent){
 for(const k of list){
  const t=+k.start,ts=+k.timestamp;
  if(String(k.interval)!==frame||t<bars[0].t)continue;
  if(t>last(bars).t+span())askDeep();
  const b=place(t);if(b.final||(b.base&&b.base.ts>ts))continue;
  if(!k.confirm&&sent<b.base?.asked&&+k.volume<b.base.v)continue;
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
  const list=historyRows(j,pair.value,true).filter(r=>r.t<bars[0].t);
  if(j.result.list.length<LIMIT)older.done=true;    // дошли до начала торгов контракта
  // порция обязана примыкать к тому, что уже на графике, иначе в ней дыра
  if(list.length&&last(list).t+span()!==bars[0].t)throw Error(feedText('дыра в истории'));
  if(list.length){bars=list.map(r=>({...r,final:true,approx:false,base:null,tape:[],audited:true})).concat(bars);full=true;paint()}
 }catch(e){if(id===chartGen){older.wait=now()+5000;audit.error=e.message}}
 finally{if(id===chartGen){older.busy=false;Chart.loading(false)}}
}

// ───────── сеть ─────────
async function get(path,ctl=aborter,mayBeEmpty=false){
 let r;
 try{r=await fetch(REST+path,{signal:ctl.signal,cache:'no-store'})}
 catch(e){
  if(e.name==='AbortError')throw e;
  throw Error(navigator.onLine===false?feedText('Нет подключения к сети'):feedText('Биржа не отвечает: нет сети, либо она не обслуживает вашу страну или сеть'));
 }
 if(r.status===403)throw Error(feedText('Биржа отклонила запрос (403): доступ закрыт для вашей страны или сети'));
 if(!r.ok)throw Error(feedText('Биржа ответила HTTP {status}',{status:r.status}));
 const j=await r.json();
 if(j.retCode!==0||!mayBeEmpty&&!j.result?.list?.length)throw Error(j.retMsg&&j.retMsg!=='OK'?j.retMsg:feedText('Биржа не вернула данных'));
 return j;
}
const send=m=>{if(socket?.readyState===1)socket.send(JSON.stringify(m))};
function drop(){                                  // разорвать связь: без неё цен нет и сделки невозможны
 cacheChart();chartLoad=null;
 stopSync();
 link++;chartGen++;online=ready=connecting=subscribed=false;topics=[];queue=[];
 for(const t of [retryTimer,loadTimer,chartTimer])clearTimeout(t);
 aborter?.abort();chartAborter?.abort();
 for(const k in PX)delete PX[k];for(const k in TK)delete TK[k];
 const s=socket;socket=null;try{s?.close()}catch{}
}
const FIELDS=['fund','timer','change','vol'];
let feedFresh=false;
function showStatus(){
 showClock();
 const current=fresh();
 if(feedFresh!==current){feedFresh=current;uiDirty=true}
 $('price').classList.toggle('stale',!fresh(pair.value));
}
function info(text){$('info').textContent=text;$('info').className=text?'alert':''}
function retryMessage(reason,wait){
 return feedText('{reason}. Повтор через {seconds} с.',{reason:typeof messageText==='function'?messageText(reason):reason,seconds:Math.round(wait/1000)});
}
function fail(reason){
 drop();staleAt=staleAt||(bars.length?now():0);
 for(const x of FIELDS)$(x).textContent='—';
 const wait=Math.min(30000,2000*2**Math.min(4,attempt++));
 showStatus();uiDirty=true;
 info(retryMessage(reason,wait)+(bars.length?' '+feedText('На графике последние полученные данные, они не обновляются.'):''));
 calculate();Chart.stale();
 retryTimer=setTimeout(connect,wait);
}
async function connect(){
 drop();connecting=true;
 const id=link,guard=fn=>(...a)=>{if(id===link)return fn(...a)};
 aborter=new AbortController();dataAt=performance.now();showStatus();calculate();
 loadTimer=setTimeout(guard(()=>fail(feedText('Биржа не ответила за 15 секунд'))),15000);
 await syncTime(true);
 if(id!==link)return;
 let ws;try{ws=socket=new WebSocket(STREAM)}catch{return fail(feedText('WebSocket недоступен'))}
 ws.onopen=guard(()=>send({req_id:'feed',op:'subscribe',args:COIN_LIST.map(c=>'tickers.'+c)}));
 ws.onclose=guard(()=>fail(feedText('Соединение с биржей прервано')));
 ws.onmessage=guard(e=>{
  const m=JSON.parse(e.data);
  if(m.topic){
   // вкладка спала и получила старую очередь: по таким ценам торговать нельзя, пропуск досчитаем по свечам
   // смотрим только тикеры: первый снимок свечи у тихого контракта законно несёт старую отметку
   if(m.topic.startsWith('tickers.')&&+m.ts&&now()-m.ts>STALE)return fail(feedText('Данные пришли с опозданием'));
   dataAt=performance.now();
   if(m.topic.startsWith('tickers.')){              // delta: отсутствующее поле значит «не изменилось»
    const c=m.topic.slice(8),d=TK[c]||(TK[c]={});
    if(m.type==='snapshot')for(const k in d)delete d[k];
    Object.assign(d,m.data);readTicker(c,d,+m.ts||now());
    if(!online&&subscribed&&needed().every(s=>PX[s]))goOnline();
    if(!ready&&c===pair.value)showQuote();
    refresh();
   }else if(topics.includes(m.topic)){
    if(ready){route(m);refresh()}
    else if(chartLoad){
     if(queue.length>=4096)return chartFail(feedText('Переполнен буфер графика'));
     queue.push(m);
    }
   }
   return;
  }
  if(m.op!=='subscribe')return;
  if(m.req_id==='feed'){
   if(!m.success)return fail(feedText('Подписка отклонена: {reason}',{reason:m.ret_msg||feedText('без причины')}));
   subscribed=true;openChart();setTimeout(guard(()=>{if(!online)goOnline()}),5000);
  }else if(m.req_id==='c'+chartGen&&chartLoad){
   if(m.success)loadChart(chartLoad);else chartFail(feedText('Подписка на свечи отклонена: {reason}',{reason:m.ret_msg||feedText('без причины')}));
  }
 });
}
const needed=()=>[...new Set(live().flatMap(a=>[...a.positions,...a.orders].map(x=>x.sym)))];
function goOnline(){online=true;connecting=false;attempt=0;clearTimeout(loadTimer);showStatus();onReady()}
function route(m,buffered=false){
 // kline может приходить раз в минуту. ts — отправка пакета, timestamp — последняя сделка.
 const sent=+m.ts||now();
 chartFreshUntil=now()-sent>STALE?0:sent+60000+STALE;
 if(m.topic.startsWith('publicTrade.'))onTrades(m.data,buffered);else onKline(m.data,sent);
 for(const b of bars.slice(-3))if(!b.audited)b.live=true;
}

// ───────── график: контракт и интервал ─────────
async function instrumentMeta(s,ctl){
 const m=(await get('instruments-info?category=linear&symbol='+s,ctl)).result.list[0];
 if(m.symbol!==s||m.contractType!=='LinearPerpetual'||m.settleCoin!=='USDT'||m.status!=='Trading')throw Error(feedText('Бессрочный контракт {symbol} сейчас не торгуется',{symbol:s}));
 if(!(+m.priceFilter.tickSize>0))throw Error(feedText('Нет шага цены для {symbol}',{symbol:s}));
 return {dec:decimals(m.priceFilter.tickSize),tick:+m.priceFilter.tickSize,step:+m.lotSizeFilter?.qtyStep||0,min:+m.lotSizeFilter?.minOrderQty||0,at:Date.now()};
}
// reset: сменили контракт или интервал. Без него (обрыв, возврат из фона) масштаб и загруженная история сохраняются
async function openChart(reset=false){
 if(reset)cacheChart();
 const id=++chartGen,s=pair.value,f=frame;
 ready=false;chartLoad=null;clearTimeout(chartTimer);chartAborter?.abort();
 chartAborter=new AbortController();queue=[];chartKey=s+':'+f;
 const cached=reset&&cachedChart(chartKey);
 if(reset){
  bars=[];lastTrade=0;staleAt=0;chartTries=0;full=true;preview=false;built=new Map();audit=newAudit();older={busy:false,done:false,wait:0};
  for(const x of [...FIELDS,'price','stamp'])$(x).textContent='—';
  $('report').textContent='';$('audit').textContent=feedText('Сверка с биржей: —');$('price').style.color='';
  Chart.reset(true);
 }
 older.busy=false;Chart.loading(false);
 if(META[s])useMeta(META[s]);
 if(cached){
  staleAt=cached.at;older.done=cached.done;
  bars=cached.data.map(b=>({...b,base:null,tape:[]}));
  Chart.sync();
 }
 if(bars.length)Chart.stale();
 showStatus();showQuote();paint();
 if(!subscribed)return;                            // продолжит connect
 info('');
 if(topics.length)send({op:'unsubscribe',args:topics});
 topics=['publicTrade.'+s,'kline.'+f+'.'+s];
 const ctl=chartAborter,job=chartLoad={id,s,f,ctl,cached,confirmed:false};
 chartTimer=setTimeout(()=>{if(id===chartGen)chartFail(feedText('Биржа не прислала свечи за 15 секунд'))},15000);
 send({req_id:'c'+id,op:'subscribe',args:topics});
 // Параметры, первые свечи и подписка не ждут друг друга.
 job.meta=!META[s]||Date.now()-META[s].at>600000?instrumentMeta(s,ctl).then(m=>{
  if(id===chartGen){META[s]=m;useMeta(m);calculate()}
 }):Promise.resolve();
 job.meta.catch(e=>{if(id===chartGen)chartFail(e.message)});
 if(bars.length)return;
 try{
  const [j]=await Promise.all([get(kline(s,f,'&limit='+PREVIEW),ctl),job.meta]);
  if(chartLoad!==job)return;
  bars=historyRows(j,s).map(b=>({...b,final:false,approx:true}));
  preview=true;full=true;staleAt=+j.time;
  Chart.sync();
 }catch(e){
  // Промежуточный экран необязателен. Полный запрос после подписки независим.
  if(chartLoad===job)info(feedText('Первый снимок недоступен. Ждём историю: {error}',{error:e.message}));
 }
}
function useMeta(m){precision=m.dec;qtyStep=m.step;minQty=m.min;Chart.precision(m)}
function historyRows(j,s,earlier=false){
 if(j.result.symbol&&j.result.symbol!==s)throw Error(feedText('Получена история другого контракта'));
 const rows=[],d=span();
 for(const r of j.result.list.map(row).reverse()){
  if(!Object.values(r).every(Number.isFinite)||r.t!==candleStart(r.t))throw Error(feedText('Некорректная свеча'));
  const prev=last(rows);
  if(prev&&prev.t===r.t&&same(prev,r))continue;
  if(prev&&prev.t+d!==r.t)throw Error(feedText('Пропуск в истории свечей'));
  rows.push(r);
 }
 if(!earlier&&(!rows.length||!Number.isFinite(+j.time)||+j.time-last(rows).t>d+STALE||
  last(rows).t>+j.time||exchange.offset!=null&&now()-j.time>STALE))throw Error(feedText('Устаревший снимок свечей'));
 return rows;
}
async function loadChart(job){
 if(job.confirmed)return;
 job.confirmed=true;
 const {id,s,f,ctl,cached}=job;
 try{
  // Только запрос, отправленный ПОСЛЕ подтверждения, перекрывает окно до подписки.
  // За 5 минут кэш отстаёт максимум на 5 минутных баров. Проверяем хвост с запасом.
  const snapshot=n=>get(kline(s,f,'&limit='+n),ctl);
  let [j]=await Promise.all([snapshot(cached?12:LIMIT),job.meta]);
  if(id!==chartGen)return;
  let rows=historyRows(j,s);
  const old=preview?[]:bars;
  let head=old.filter(b=>b.t<rows[0].t&&b.final);
  const joins=()=>head.length&&last(head).t+span()===rows[0].t;
  if(cached&&(!joins()||rows[0].t>last(old).t)){
   j=await snapshot(LIMIT);
   if(id!==chartGen)return;
   rows=historyRows(j,s);head=[];
  }
  if(!joins()){head=[];older.done=rows.length<LIMIT}
  gapless=rows.slice(-60).every((b,i,a)=>!i||a[i-1].c===b.o);
  const asked=+j.time;
  const previous=bars;
  bars=head.concat(rows.map(r=>{
   const final=r.t+span()+SETTLE<=asked;
   return {...r,final,audited:final,approx:!final,base:final?null:{...r,asked},tape:[]};
  }));
  seen=new Set();seenOld=new Set();lastTrade=0;chartFreshUntil=asked+60000+STALE;
  try{
   for(const m of queue)route(m,true);
   if(bars.some((b,i)=>i&&b.t!==bars[i-1].t+span()))throw Error(feedText('Пропуск в потоке свечей'));
  }catch(e){bars=previous;throw e}
  queue=[];chartLoad=null;preview=false;
  ready=true;full=true;staleAt=0;chartTries=0;clearTimeout(chartTimer);
  audit.at=asked;audit.busy=false;audit.error='';if(!audit.deep)audit.next=nextAudit();
  info('');showStatus();paint();
 }catch(e){if(id===chartGen)chartFail(e.message)}
}
function chartFail(reason){                        // свечи не пришли, но цены и движок продолжают работать
 clearTimeout(chartTimer);ready=false;chartGen++;chartAborter?.abort();chartLoad=null;queue=[];
 Chart.loading(false);staleAt=staleAt||(bars.length?now():0);
 const wait=Math.min(30000,2000*2**Math.min(4,chartTries++));
 info(retryMessage(reason,wait));showStatus();Chart.stale();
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
 if(performance.now()-dataAt>22000)return fail(feedText('Биржа молчит больше 20 секунд'));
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
addEventListener('offline',()=>fail(feedText('Нет подключения к сети')));
addEventListener('online',()=>connect());

const put=(id,text,color)=>{const e=$(id);if(e.textContent!==text)e.textContent=text;if(color)e.style.color=color};
function showQuote(b){
 const t=TK[pair.value]||{},q=PX[pair.value];
 if(!b&&!q)return;
 const price=b?fmt(b.c):t.lastPrice||String(q.last);
 put('price',price,(b?b.c>=b.o:q.chg>=0)?green:red);
 if(t.price24hPcnt!=null)put('change',(+t.price24hPcnt>0?'+':'')+(100*t.price24hPcnt).toFixed(2)+'%',+t.price24hPcnt>=0?green:red);
 if(t.turnover24h)put('vol',Number(t.turnover24h).toLocaleString(globalThis.I18n?.locale??'ru-RU',{notation:'compact',maximumFractionDigits:2}));
 if(t.fundingRate)put('fund',(100*t.fundingRate).toFixed(4)+'%');
 if(+t.nextFundingTime)put('timer',utc(Math.max(0,t.nextFundingTime-now())));
 put('stamp','Last '+price+' · Mark '+(t.markPrice||'—')+' · Index '+(t.indexPrice||'—')+(b&&lastTrade?' · '+feedText('сделка')+' '+utc(lastTrade,11,23)+' UTC':''));
}
function paint(){
 painted=performance.now();calculate();if(!ready||!bars.length)return;
 // Кадр с новой свечой может опередить таймер часов.
 if(now()>=exchange.next||exchange.waiting||!chartFreshUntil)showClock();
 showQuote(last(bars));
 const result=audit.error?feedText('не удалась, повторяем'):feedText('{time} UTC · баров из потока {checked}, исправлено {fixed}, восстановлено {restored}',{
  time:utc(audit.at),checked:audit.checked,fixed:audit.fixed,restored:audit.restored
 });
 put('audit',feedText('Сверка с биржей: {result} · в памяти {count} баров',{result,count:bars.length}));
 Chart.sync();
}

// Сравнение 10 закрытых баров: ответ биржи против того, что стояло на графике до сверки
$('check').onclick=async()=>{
 const box=$('report');if(!ready){box.textContent=feedText('Нет связи с биржей, сверять не с чем.');return}
 const id=chartGen;box.textContent=feedText('Запрашиваем у биржи…');
 try{
  const j=await get(kline(pair.value,frame,'&limit=13'),chartAborter);if(id!==chartGen)return;
  const list=j.result.list.map(row).filter(r=>r.t+span()+SETTLE<=+j.time).slice(0,10);let bad=0,live=0;
  const table=document.createElement('table'),body=table.createTBody();
  const add=(cells,tag='td')=>{const r=body.insertRow();for(const [text,cls] of cells){const c=document.createElement(tag);c.textContent=text;if(cls)c.className=cls;r.append(c)}};
  const four=b=>[b.o,b.h,b.l,b.c].map(fmt).join(' / ');
  add([['UTC'],[feedText('Биржа O / H / L / C')],[feedText('Объём')],[feedText('График O / H / L / C')],[feedText('Объём')],[feedText('Источник')],[feedText('Итог')]],'th');
  for(const r of list){
   const local=bars.find(b=>b.t===r.t),mine=built.get(r.t)||(local&&ohlcv(local)),stream=built.has(r.t)||!!(local?.live&&!local.audited),ok=!!mine&&same(mine,r);
   if(!ok)bad++;if(stream)live++;
   add([[utc(r.t,0,16).replace('T',' ')],[four(r)],[String(r.v)],[mine?four(mine):feedText('нет бара')],[mine?String(+mine.v.toFixed(8)):'—'],[stream?feedText('поток'):feedText('история')],[ok?'✓':feedText('расхождение'),ok?'ok':'bad']]);
  }
  table.createCaption().textContent=feedText('{symbol}, Last Price: совпало {matched} из {total}. Собрано из потока: {live}. Строки «история» загружены из того же REST, показательны только строки «поток».',{
   symbol:pair.value,matched:list.length-bad,total:list.length,live
  });
  box.replaceChildren(table);merge(j);
 }catch(e){if(id===chartGen)box.textContent=feedText('Сверка не удалась: {error}',{error:e.message})}
};
pair.onchange=()=>{$('ordPrice').value='';orderTP.reset();orderSL.reset();uiDirty=true;S.pair=pair.value;if(S.remote)Chart.saveCH();pairLabel();rowsSig='';openChart(true)};
