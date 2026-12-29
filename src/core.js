// ═════════ СЧЕТА, СДЕЛКИ И ПРАВИЛА ═════════
// Гостевые счета исполняются здесь. Для профиля команды обрабатывает сервер.
const H8=28800000,DAY=86400000,KEY='orbit_v1';
// В симуляторе ставку определяет этап сделки для всех тарифов и типов заявок.
const ENTRY_FEE=.00055,EXIT_FEE=.00020;
const PLANS={
 base:{name:'Базовый',sub:'2 этапа',note:'Больше запаса по просадке',stages:[{name:'Этап 1',goal:.05,days:3},{name:'Этап 2',goal:.08,days:5},{name:'Funded',days:5}],daily:.05,total:.10,lev:5,price:{5000:60,10000:100,25000:220,50000:350,100000:700,200000:1200}},
 fast:{name:'Быстрый',sub:'1 этап',note:'Короче путь, жёстче лимиты',stages:[{name:'Этап 1',goal:.10,days:3},{name:'Funded',days:5}],daily:.03,total:.06,lev:5,price:{5000:70,10000:115,25000:230,50000:400,100000:800,200000:1300}},
 turbo:{name:'Турбо',sub:'Без этапов',note:'Funded сразу, лимит идёт за максимумом',stages:[{name:'Funded',days:5}],daily:0,total:.06,trail:true,lev:2,price:{5000:200,10000:400,25000:800}},
 tour:{name:'Турнир',sub:'Неделя',stages:[{name:'Турнир'}],daily:.05,total:.10,lev:5}
};
const BOOST=.13,SHIELD=.15,WIN_DAY=.005,MIN_FUND=.0002,MAX_ACTIVE=4,MAX_SUM=400000,TOUR_SIZE=100000,START_WALLET=1000;
const COIN_LIST=[...pair.options].map(o=>o.value),coinOf=s=>s.slice(0,-4);
const PX={},META={};                              // PX: последние цены по контрактам, META: шаги цены и размера
let replayT=0;const tm=()=>replayT||now();
let S=loadState(),catching=false,leader=true,storeOk=true,uiDirty=true;

function loadState(){
 const fresh={v:1,name:'',wallet:START_WALLET,active:null,accounts:[],notes:[],certs:[],payouts:[],clock:0,view:'accounts',seq:1};
 try{const s=JSON.parse(localStorage.getItem(KEY));return s&&s.v===1?Object.assign(fresh,s,{remote:false}):fresh}catch{return fresh}
}
function save(){if(S.remote||S.pending||!leader)return;try{localStorage.setItem(KEY,JSON.stringify(S));storeOk=true}catch{storeOk=false}}
const changed=()=>{uiDirty=true;save()};
const plan=a=>PLANS[a.plan],stage=a=>plan(a).stages[a.stage],isFunded=a=>stage(a).name==='Funded';
const totalPct=a=>a.plan==='base'&&a.size===200000&&a.stage>0?.08:plan(a).total;
const live=()=>S.accounts.filter(a=>a.status==='active');
const current=()=>S.accounts.find(a=>a.id===S.active&&a.status==='active')||null;
const floorTo=(x,step)=>step?+(Math.floor(x/step+1e-9)*step).toFixed(decimals(step)):x;
const dayKey=t=>new Date(t).toISOString().slice(0,10);
const add=(o,k,v)=>{if(v)o[k]=(o[k]||0)+v};

// цена, по которой позицию можно закрыть прямо сейчас: лонг по bid, шорт по ask
const exitPx=(sym,side)=>{const q=PX[sym];return q?(side>0?q.bid:q.ask):null};
const upnl=p=>{const x=exitPx(p.sym,p.side);return x==null?null:p.side*p.qty*(x-p.entry)};
const used=a=>a.positions.reduce((s,p)=>s+p.margin,0);
const avail=a=>a.bal-used(a);
function equity(a){if(S.remote)return a.equity;let e=a.bal;for(const p of a.positions){const u=upnl(p);if(u==null)return null;e+=u}return e}
const closeCost=a=>a.positions.reduce((s,p)=>s+p.qty*(exitPx(p.sym,p.side)||p.entry)*EXIT_FEE,0);
const totalStop=a=>plan(a).trail?a.hwm*(1-plan(a).total):a.size*(1-totalPct(a));
const dayStop=a=>plan(a).daily?a.dayStart-a.size*plan(a).daily:-Infinity;
// при плече 1 запас ограничен 95 %, чтобы уровень оставался выше нуля
const liqPrice=(side,entry,margin,qty)=>entry*(1-side*Math.min(.95,margin/(qty*entry)));

function note(text,kind='info'){S.notes.unshift({t:tm(),text,kind,read:false});S.notes.length=Math.min(S.notes.length,60);toast(text,kind);uiDirty=true}
const label=a=>(a.demo?'Демо':plan(a).name)+' · $'+(a.size/1000)+'K';
function curve(a){
 if(S.remote)return;
 const e=equity(a);if(e==null)return;
 const t=Math.round(tm()),value=+(a.banked+e-a.size).toFixed(8);
 if(!replayT&&(!leader||!online||catching||a.positions.some(p=>!fresh(p.sym))))return;
 const points=a.curve??=[],prev=points.at(-1);
 // Восстановленные свечи не являются наблюдениями внутрисделочного PnL.
 if(replayT){if(prev?.[2]==='replay')points[points.length-1]=[t,value,'replay'];else points.push([t,value,'replay']);return}
 a.equitySince??=t;
 const gap=prev&&(prev[2]==='replay'||t-prev[0]>5000)&&a.positions.length>0;
 const point=[Math.max(t,prev?.[0]??t),value,...(gap?['gap']:[])];
 // На спокойном участке достаточно начала и конца горизонтальной линии.
 // Обновление последней точки не удаляет поворотные точки движения.
 if(!gap&&prev?.[1]===value&&points.length>1&&points.at(-2)[1]===value&&!prev[2])points[points.length-1]=point;
 else points.push(point);
 // Ограничиваем localStorage: старую половину прореживаем по экстремумам,
 // недавние тики сохраняем полностью. Разрывы остаются границами сегментов.
 if(points.length>16000){
  const old=points.splice(0,8000).filter(p=>p[2]!=='replay'),kept=[];
  for(let i=0;i<old.length;i+=8){
   const group=old.slice(i,i+8),indices=new Set([0,group.length-1]);
   let min=0,max=0;
   group.forEach((p,j)=>{if(p[1]<group[min][1])min=j;if(p[1]>group[max][1])max=j});
   indices.add(min);indices.add(max);
   let previous=-1;
   for(const j of [...indices].sort((a,b)=>a-b)){
    const p=[...group[j]];
    if(group.slice(previous+1,j+1).some(q=>q[2]==='gap'))p[2]='gap';
    kept.push(p);previous=j;
   }
  }
  points.unshift(...kept);
 }
}

// Отдельный журнал расчётов баланса; графики статистики используют капитал.
function recordBalance(a,t=tm()){
 const log=a.balanceLog??=[],prev=log.at(-1);
 if(prev?.[1]===a.bal)return;
 // Сверка часов или запоздалый фандинг не должны менять порядок проводок.
 const point=[Math.max(t,a.created,prev?.[0]??0),a.bal];
 if(replayT)point.push('replay');
 log.push(point);
 if(log.length>4096)log.splice(0,512);
}

// Только для статистики. Календарные поля МСК храним отдельно от времени событий.
const mskFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function mskWall(t){
 const p={};
 for(const {type,value} of mskFormat.formatToParts(t))if(type!=='literal')p[type]=Number(value);
 return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
}
// Обратное преобразование календарной даты в метку начала суток.
function mskMidnight(date){
 const t=date-(mskWall(date)-date);
 return t+(date-mskWall(t));
}
let nextMskDay=0,lastLiveTick=0;
function recordMskOpen(t){
 if(S.remote)return;
 if(!leader||!online||catching){lastLiveTick=0;return}
 const prev=lastLiveTick;lastLiveTick=t;
 if(t<nextMskDay)return;
 const date=Math.floor(mskWall(t)/DAY)*DAY,start=mskMidnight(date);
 nextMskDay=mskMidnight(date+DAY);
 // Берём последние доступные bid/ask перед первым изменением новых суток.
 // После разрыва связи свечи не заменяют историческую котировку.
 if(!prev||prev>=start||t-prev>=5000)return;
 for(const a of live()){
  if(a.created>=start||a.positions.some(p=>!fresh(p.sym)))continue;
  const e=equity(a);
  if(e!=null)(a.mskOpen??={})[start]=a.banked+e;
 }
 uiDirty=true;
}

function createAccount(planId,size,opt={}){
 const t=now(),a={id:'A'+S.seq++,plan:planId,size,stage:0,status:'active',bal:size,dayStart:size,hwm:size,days:0,banked:0,paused:false,warned:'',shield:!!opt.shield,shieldUsed:false,boost:!!opt.boost,demo:!!opt.demo,tour:opt.tour||null,ends:opt.ends||0,positions:[],orders:[],hist:[],curve:[[Math.round(t),0]],equitySince:t,daily:{},period:{},created:t};
 recordBalance(a,t);
 S.accounts.push(a);S.active=a.id;if(!S.clock)S.clock=t;changed();return a;
}
const priceOf=(id,size,o)=>{const p=PLANS[id].price[size];return Math.round(p*(1+(o.boost?BOOST:0)+(o.shield&&PLANS[id].daily?SHIELD:0)))};
function buy(id,size,o){
 if(S.remote)return ProfileSync.command({action:'create',plan:id,size,shield:!!(o.shield&&PLANS[id].daily),boost:!!o.boost},true);
 const cost=priceOf(id,size,o),act=live().filter(a=>!a.tour);
 if(!online)return 'Дождитесь связи с биржей';
 if(act.length>=MAX_ACTIVE)return 'Можно держать не больше '+MAX_ACTIVE+' активных счетов';
 if(act.reduce((s,a)=>s+a.size,0)+size>MAX_SUM)return 'Сумма активных счетов не может превышать $400 000';
 if(S.wallet<cost)return 'Не хватает средств на балансе: нужно '+cash(cost)+', есть '+cash(S.wallet);
 S.wallet-=cost;const a=createAccount(id,size,{boost:o.boost,shield:o.shield&&PLANS[id].daily});note('Счёт '+label(a)+' открыт');save();return null;
}

// ───────── исполнение ─────────
function orderEntry(type,side,price,q,meta){
 if(type==='market')return (side>0?q?.ask:q?.bid)||0;
 return meta&&price>0?levelPrice(price,meta):0;
}
// tpPct и slPct независимы. Ноль процентов задаёт вход, отсутствие процента оставляет цену.
function orderLevels(o,entry,meta,trigger,liq,reference){
 function resolve(key,dir){
  const percent=o[key+'Pct'],price=o[key];
  if(percent==null&&(price==null||price===0))return 0;
  if(percent!=null&&(!Number.isFinite(percent)||percent<0))return NaN;
  const raw=percent==null?price:entry+dir*(percent/100)*entry/o.lev;
  if(!Number.isFinite(raw)||raw<=0)return NaN;
  return levelPrice(raw,meta)||NaN;
 }
 const tp=resolve('tp',o.side),sl=resolve('sl',-o.side);
 for(const key of ['tp','sl']){
  if(Number.isFinite(key==='tp'?tp:sl))continue;
  const name=key==='tp'?'Тейк-профит':'Стоп-лосс',pct=o[key+'Pct'];
  const reason=pct==null?'введите положительную цену или очистите поле':
   !Number.isFinite(pct)||pct<0?'процент должен быть числом от нуля':'при таком проценте цена выходит за допустимые границы';
  return {tp,sl,error:name+' — '+reason};
 }
 return {tp,sl,error:checkLevels(o.side,trigger,tp,sl,liq,reference)};
}
const rewardRisk=(profit,risk)=>profit>0&&risk>0&&Number.isFinite(profit/risk)?(profit/risk).toFixed(2).replace('.',','):'—';

function openPos(a,o,price,trigger=PX[o.sym]?.last){
 if(!Number.isFinite(price)||price<=0||!Number.isFinite(trigger)||trigger<=0)return 'Нет цены исполнения';
 const qty=floorTo(o.margin*o.lev/price,o.step);
 if(!qty||qty<o.min-1e-12)return 'Меньше минимального размера: '+o.min+' '+coinOf(o.sym);
 const cost=qty*price,margin=cost/o.lev,charge=cost*ENTRY_FEE;
 if(margin+charge>avail(a)+1e-6)return 'Не хватает свободных средств';
 const p=a.positions.find(x=>x.sym===o.sym&&x.side===o.side);
 const size=p?+(p.qty+qty).toFixed(decimals(o.step)):qty;
 const entry=p?(p.entry*p.qty+cost)/(p.qty+qty):price;
 const liq=liqPrice(o.side,entry,(p?.margin||0)+margin,size);
 // Сначала проверяем фактическое исполнение, затем списываем комиссию и меняем позицию.
 const meta=META[o.sym]||o;
 const {tp,sl,error}=orderLevels(o,price,meta,trigger,liq,'текущей цены');
 if(error)return error;
 if(o.type==='limit'||o.type==='stop'){
  if((o.tpPct==null&&tp!==(o.tp||0))||(o.slPct==null&&sl!==(o.sl||0)))return 'Изменился шаг цены TP / SL';
  const bad=checkLevels(o.side,price,tp,sl,liq,'цены исполнения');if(bad)return bad;
 }
 if(p?.sl&&!sl&&o.side*(p.sl-liq)<=0)return 'После добора стоп-лосс окажется за ценой ликвидации';
 recordMskOpen(tm());curve(a);
 a.bal-=charge;recordBalance(a);
 if(p){                                            // добор: объём складывается, цена входа усредняется
  p.entry=entry;p.qty=size;p.margin+=margin;p.fee+=charge;p.liq=liq;p.tick=meta.tick;p.dec=meta.dec;
  if(tp)p.tp=tp;if(sl)p.sl=sl;
 }else a.positions.push({id:S.seq++,sym:o.sym,side:o.side,qty,entry,initialQty:qty,initialEntry:entry,margin,fee:charge,fund:0,tp,sl,dec:meta.dec,tick:meta.tick,step:o.step,min:o.min,liq,opened:tm()});
 curve(a);
 return null;
}
function closePos(a,p,price,reason,qty=p.qty){
 if(!(price>0))throw Error('Нет цены для закрытия '+p.sym);   // без настоящей цены сделка не исполняется
 recordMskOpen(tm());curve(a);
 const part=qty/p.qty,pnl=p.side*qty*(price-p.entry),charge=qty*price*EXIT_FEE,openFee=p.fee*part,fund=p.fund*part;
 a.bal+=pnl-charge;
 // Маржа закрытой доли позволяет восстановить доходность и плечо после доборов.
 a.hist.unshift({sym:p.sym,side:p.side,qty,initialQty:p.initialQty,initialEntry:p.initialEntry,margin:p.margin*part,entry:p.entry,exit:price,dec:p.dec,step:p.step,pnl,fee:openFee+charge,fund,net:pnl-openFee-charge-fund,opened:p.opened,closed:tm(),reason});
 recordBalance(a,a.hist[0].closed);
 a.hist.length=Math.min(a.hist.length,1000);
 if(part>=1-1e-9)a.positions=a.positions.filter(x=>x!==p);
 else{p.qty=+(p.qty-qty).toFixed(decimals(p.step));p.margin*=1-part;p.fee-=openFee;p.fund-=fund}
 curve(a);
}
function closeAll(a,reason){
 if(a.positions.some(p=>!(exitPx(p.sym,p.side)>0)))throw Error('Нет цены для закрытия позиций');
 for(const p of [...a.positions])closePos(a,p,exitPx(p.sym,p.side),reason);a.orders=[]}
// syms: контракты, по которым пойдёт сделка. На устаревшей котировке не исполняем ничего
const tradeBlock=(a,...syms)=>S.remote?ProfileSync.block(a):!leader?'Orbit открыт в другой вкладке, торгуйте там':!online?'Нет связи с биржей, живой цены нет':catching?'Досчитываем пропущенное время':!fresh()||syms.some(s=>!fresh(s))?'Котировка устарела, сделка по ней невозможна':!a?'Сначала откройте счёт':a.paused?'Торговля на паузе до 00:00 UTC':null;

function submitOrder(a,o){
 if(a?.remote)return ProfileSync.command({action:'order',account_id:a.id,...o,price:o.type==='market'?undefined:o.price});
 // o.type: market | limit | stop
 const why=tradeBlock(a,o.sym);if(why)return why;
 const q=PX[o.sym],m=META[o.sym];if(!q||!m)return 'Нет живой цены';
 if(!Number.isFinite(o.margin)||o.margin<=0)return 'Введите маржу';
 if(!(o.lev>=1&&o.lev<=plan(a).lev))return 'Плечо от 1 до '+plan(a).lev;
 const at=orderEntry(o.type,o.side,o.price,q,m);
 if(!Number.isFinite(at)||at<=0)return 'Введите цену заявки';
 if(o.type==='limit'&&o.side*(q.last-at)<=0)return 'Лимит ставится '+(o.side>0?'ниже':'выше')+' текущей цены';
 if(o.type==='stop'&&o.side*(at-q.last)<=0)return 'Стоп-заявка ставится '+(o.side>0?'выше':'ниже')+' текущей цены';
 if(o.type==='market'){const e=openPos(a,{...o,step:m.step,min:m.min},at);if(e)return e;curve(a);checkRisk(a)}
 else{
  const {tp,sl,error}=orderLevels(o,at,m,at,liqPrice(o.side,at,at/o.lev,1),'цены заявки');
  if(error)return error;
  const qty=floorTo(o.margin*o.lev/at,m.step);
  if(!qty||qty<m.min-1e-12)return 'Меньше минимального размера: '+m.min+' '+coinOf(o.sym);
  if(o.margin*(1+o.lev*ENTRY_FEE)>avail(a)+1e-6)return 'Не хватает свободных средств';
  if(a.orders.length>=30)return 'Не больше 30 активных заявок';
  a.orders.push({...o,tp,sl,dec:m.dec,tick:m.tick,step:m.step,min:m.min,id:S.seq++,price:at,created:now()});
 }
 changed();return null;
}
function checkLevels(side,base,tp,sl,liq,reference='цены'){
 if(tp&&side*(tp-base)<=0)return 'Тейк-профит должен быть '+(side>0?'выше ':'ниже ')+reference;
 if(sl&&side*(base-sl)<=0)return 'Стоп-лосс должен быть '+(side>0?'ниже ':'выше ')+reference;
 if(sl&&side*(sl-liq)<=0)return 'Стоп-лосс стоит за ценой ликвидации';
 return null;
}

// Шаг цены может быть, например, 0.05. У старых позиций хранится только точность.
function levelPrice(price,meta){
 const tick=meta.tick||10**-meta.dec,n=price/tick;
 return +(Math.round(n+Number.EPSILON*n)*tick).toFixed(meta.dec);
}
function setLevels(a,p,tp,sl,meta=p){
 if(a?.remote)return ProfileSync.command({action:'levels',account_id:a.id,position_id:p.id,tp,sl});
 // только явный 0 снимает уровень
 const w=tradeBlock(a,p.sym);if(w)return w;if(!a.positions.includes(p))return 'Позиция уже закрыта';
 const last=PX[p.sym]?.last;
 if(!Number.isFinite(last)||last<=0)return 'Нет актуальной котировки';
 const valid=x=>x===0||Number.isFinite(x)&&x>0&&levelPrice(x,meta)===x;
 if(!valid(tp)||!valid(sl))return 'Проверьте цену и шаг инструмента';
 const e=checkLevels(p.side,last,tp,sl,p.liq,'текущей цены');if(e)return e;
 p.tp=tp;p.sl=sl;p.tick=meta.tick;p.dec=meta.dec;changed();return null;
}
function cancelOrder(a,o){
 if(a?.remote)return ProfileSync.command({action:'cancel',account_id:a.id,order_id:o.id});
 // без связи нельзя: заявка могла уже исполниться
 const w=tradeBlock(a);if(w&&!a?.paused)return w;if(!a.orders.includes(o))return 'Заявки уже нет';
 a.orders=a.orders.filter(x=>x!==o);changed();return null;
}

// Новая цена. path=true: цена прошла весь путь от from (так досчитываются пропущенные бары), уровни исполняются по порядку
function onPrice(sym,price,path=false,from=price){
 if(S.remote)return;
 for(const a of S.accounts){
  if(a.status!=='active'||!a.positions.some(p=>p.sym===sym)&&!a.orders.some(o=>o.sym===sym))continue;
  if(path){
   const dir=Math.sign(price-from);let at=from;
   for(let n=0;dir&&n<100&&a.status==='active';n++){
    const lv=[];
    for(const p of a.positions)if(p.sym===sym)lv.push(p.side*dir>0?p.tp:p.sl||p.liq);
    for(const o of a.orders)if(o.sym===sym&&(o.type==='limit'?-o.side:o.side)===dir)lv.push(o.price);
    const next=lv.filter(x=>x>0&&(x-at)*dir>=0&&(price-x)*dir>=0).sort((x,y)=>(x-y)*dir)[0];
    if(next==null)break;
    at=next;setFlat(sym,next);if(!step(a,sym,next))break;
   }
   setFlat(sym,price);
  }
  if(a.status==='active')step(a,sym,price);
 }
}
const setFlat=(sym,p)=>PX[sym]={last:p,mark:p,bid:p,ask:p,rate:PX[sym]?.rate||0};
function step(a,sym,price){                        // true, если что-то исполнилось
 const q=PX[sym],half=Math.max(0,(q.ask-q.bid)/2);let hit=false;
 for(const p of a.positions.filter(p=>p.sym===sym)){
  let at=0,why='';
  if(p.side*(q.mark-p.liq)<=0){at=exitPx(sym,p.side);why='Ликвидация'}      // ликвидация по Mark, остальные уровни по Last
  else if(p.sl&&p.side*(price-p.sl)<=0){at=price-p.side*half;why='Стоп-лосс'}
  else if(p.tp&&p.side*(price-p.tp)>=0){at=p.tp;why='Тейк-профит'}
  if(!why)continue;
  closePos(a,p,at,why);hit=true;note(why+': '+coinOf(sym)+' '+(p.side>0?'лонг':'шорт')+', '+usd(a.hist[0].net,true),a.hist[0].net>=0?'ok':'bad');
 }
 for(const o of a.orders.filter(o=>o.sym===sym)){
  const cross=o.type==='limit'?o.side*(price-o.price)<=0:o.side*(price-o.price)>=0;
  if(!cross)continue;
  a.orders=a.orders.filter(x=>x!==o);hit=true;
  const e=a.paused?'торговля на паузе':openPos(a,o,o.type==='limit'?o.price:price+o.side*half,price);
  note(e?'Заявка '+coinOf(sym)+' отменена: '+e:'Заявка исполнена: '+coinOf(sym)+' '+(o.side>0?'лонг':'шорт'),e?'bad':'ok');
 }
 checkRisk(a);if(hit)changed();return hit;
}
function checkRisk(a){
 const e=equity(a);if(e==null||a.status!=='active')return;
 if(e>a.hwm)a.hwm=e;
 const total=totalStop(a),day=dayStop(a);
 if(e<=total)return finish(a,'failed','Общая просадка');
 if(e<=day&&!a.paused){
  if(a.shield&&!a.shieldUsed){closeAll(a,'Защита счёта');a.shieldUsed=true;a.paused=true;note('Сработала защита: '+label(a)+'. Торговля откроется в 00:00 UTC','bad');changed();
   if(a.bal<=total)finish(a,'failed','Общая просадка');return}
  return finish(a,'failed','Дневная просадка');
 }
 const usedDay=plan(a).daily?(a.dayStart-e)/(a.size*plan(a).daily):0,room=plan(a).trail?a.hwm*plan(a).total:a.size*totalPct(a),usedAll=((plan(a).trail?a.hwm:a.size)-e)/room,key=dayKey(tm());
 if(Math.max(usedDay,usedAll)>=.9&&a.warned!==key){a.warned=key;note('Лимит просадки почти достигнут: '+label(a),'bad')}
}
function finish(a,status,reason){
 closeAll(a,reason);add(a.daily,dayKey(tm()),a.bal-a.dayStart);
 a.status=status;a.reason=reason;a.closed=tm();if(S.active===a.id)S.active=live()[0]?.id||null;
 note(status==='failed'?'Счёт '+label(a)+' провален: '+reason.toLowerCase():'Счёт '+label(a)+' закрыт',status==='failed'?'bad':'info');changed();
}

// ───────── время: фандинг и полночь UTC ─────────
function clock(t){
 if(S.remote)return;
 recordMskOpen(t);
 if(!S.clock)S.clock=t;
 for(let b=(Math.floor(S.clock/H8)+1)*H8;b<=t;b+=H8){
  if(live().some(a=>equity(a)==null))return false;  // без цены полночь не считаем, ждём
  for(const a of live()){funding(a,b);if(a.status==='active'&&b%DAY===0)midnight(a,b)}
  S.clock=b;changed();
 }
 // Для старых счетов начинаем с первого известного баланса после сверки.
 if(!catching)for(const a of live())if(!a.balanceLog?.length){recordBalance(a,t);uiDirty=true}
 if(t>S.clock)S.clock=t;return true;
}
function funding(a,t){
 for(const p of a.positions){                      // платящая сторона платит ставку биржи, но не меньше минимума; вторая только минимум
  const r=PX[p.sym].rate||0,rate=r*p.side>0?Math.max(Math.abs(r),MIN_FUND):MIN_FUND,sum=p.qty*PX[p.sym].mark*rate;
  a.bal-=sum;p.fund+=sum;
 }
 if(a.positions.length)recordBalance(a,t);
 checkRisk(a);
}
function midnight(a,b){
 const pl=plan(a),st=stage(a),key=dayKey(b-1),e=equity(a),res=e-a.dayStart;
 add(a.daily,key,res);add(a.period,key,res);curve(a);a.paused=false;
 if(a.tour){if(b>=a.ends){a.dayStart=e;finish(a,'finished','Турнир завершён');return}a.dayStart=e;return}
 if(res>=a.size*WIN_DAY-1e-6)a.days++;
 if(st.goal&&a.days>=st.days&&e-a.size-closeCost(a)>=a.size*st.goal-1e-6){
  closeAll(a,'Переход этапа');a.banked+=a.bal-a.size;S.certs.unshift({accountId:a.id,t:b,title:st.name+' пройден',acc:label(a),sum:a.bal-a.size});
  a.stage++;a.bal=a.hwm=a.size;recordBalance(a,b);a.days=0;a.period={};note(label(a)+': '+st.name+' пройден, открыт '+stage(a).name,'ok');
 }
 a.dayStart=equity(a);
}
function payoutState(a){                           // null, если вывод доступен
 const profit=a.bal-a.size;
 if(a.demo)return 'На демо-счёте вывода нет';
 if(a.positions.length||a.orders.length)return 'Закройте позиции и заявки';
 if(a.days<stage(a).days)return 'Прибыльных дней: '+a.days+' из '+stage(a).days;
 if(profit<=0)return 'Нет прибыли для вывода';
 if(plan(a).trail){const today=a.bal-a.dayStart,best=Math.max(today,...Object.values(a.period));if(best>profit*.3+1e-6)return 'Лучший день больше 30 % прибыли, нужно набрать $'+Math.ceil(best/.3)}
 return null;
}
function payoutTerms(a){
 const profit=a.bal-a.size,share=a.boost?90:80;
 return {profit,share,days:a.days,amount:+(profit*(share/100)).toFixed(2)};
}
function payout(a){
 if(a?.remote)return ProfileSync.command({action:'payout',account_id:a.id});

 const why=tradeBlock(a)||payoutState(a);if(why)return why;
 const {profit,amount:sum}=payoutTerms(a);
 add(a.daily,dayKey(now()),a.bal-a.dayStart);curve(a);a.banked+=profit;a.bal=a.dayStart=a.hwm=a.size;a.days=0;a.period={};
 recordBalance(a);
 S.wallet+=sum;S.payouts.unshift({t:now(),sum,acc:label(a)});S.certs.unshift({accountId:a.id,t:now(),title:'Выплата',acc:label(a),sum});note('Выплата '+cash(sum)+' зачислена на баланс','ok');changed();return null;
}

// ───────── турнир ─────────
const weekStart=t=>Math.floor((t-345600000)/604800000)*604800000+345600000;   // понедельник 00:00 UTC
function joinTour(){
 if(S.remote)return ProfileSync.command({action:'join_tour'},true);
 const w=weekStart(now());if(!online)return 'Дождитесь связи с биржей';
 if(S.previousTours?.includes(dayKey(w))||S.accounts.some(a=>a.tour===dayKey(w)))return 'Вы уже участвуете в этом забеге';
 const a=createAccount('tour',TOUR_SIZE,{tour:dayKey(w),ends:w+604800000});note('Турнирный счёт открыт','ok');save();return null;
}

// ───────── живые цены и пропущенное время ─────────
function readTicker(sym,t,ts){
 const last=+t.lastPrice;if(!(last>0))return;
 recordMskOpen(now());
 const old=PX[sym],trade=sym===pair.value&&old?.tradeAt&&ts-old.tradeAt<1000;   // лента точнее тикера, пока она идёт
 PX[sym]={last:trade?old.last:last,mark:+t.markPrice||last,bid:+t.bid1Price||last,ask:+t.ask1Price||last,rate:+t.fundingRate||0,chg:+t.price24hPcnt||0,at:performance.now(),tradeAt:old?.tradeAt||0};
 if(!S.remote&&online&&!catching&&leader){onPrice(sym,PX[sym].last);for(const a of live())if(a.positions.some(p=>p.sym===sym))curve(a)}
}
function readTrade(sym,price,T){
 const q=PX[sym];if(!q||now()-T>3000)return;        // давняя сделка из снимка не должна исполнять уровни
 q.last=price;q.tradeAt=T;q.at=performance.now();if(!S.remote&&online&&!catching&&leader)onPrice(sym,price);
}
// Страница была закрыта или без связи: проходим пропущенные бары биржи по порядку, при споре внутри бара сначала худшая цена
async function catchUp(minGap=5000){
 if(S.remote)return;
 catching=false;const id=link,from=S.clock,to=now(),syms=[...new Set(live().flatMap(a=>[...a.positions,...a.orders].map(x=>x.sym)))];
 if(!leader||!from||to-from<minGap||!syms.length)return;
 replayT=0;catching=true;uiDirty=true;const real={};for(const s of syms)real[s]=PX[s];
 try{
  const mins=(to-from)/60000,iv=mins<990?1:mins<4900?5:mins<14800?15:mins<59000?60:240,step=iv*60000,rows=new Map();
  await Promise.all(syms.map(async s=>{
   const j=await get('kline?category=linear&symbol='+s+'&interval='+iv+'&start='+Math.floor(from/step)*step+'&limit=1000');
   for(const r of j.result.list.map(row)){if(!rows.has(r.t))rows.set(r.t,{});rows.get(r.t)[s]=r}
  }));
  if(S.remote||id!==link)return;
  const order=[...rows.keys()].sort((a,b)=>a-b);
  for(const s of syms){const first=order.map(t=>rows.get(t)[s]).find(Boolean);if(first){const rate=real[s]?.rate||0;setFlat(s,first.t<from?first.c:first.o);PX[s].rate=rate}}
  for(const t of order){
   replayT=Math.min(to,Math.max(from,t));clock(replayT);
   for(const [s,r] of Object.entries(rows.get(t))){
    if(t<from){setFlat(s,r.c);onPrice(s,r.c);continue}                // бар начался до ухода: его тень могла быть раньше
    setFlat(s,r.o);onPrice(s,r.o);let at=r.o;
    const long=live().some(a=>a.positions.some(p=>p.sym===s&&p.side>0));
    for(const p of long?[r.l,r.h,r.c]:[r.h,r.l,r.c]){onPrice(s,p,true,at);at=p}
   }
  }
  for(const s of syms)if(TK[s]?.lastPrice){delete PX[s];readTicker(s,TK[s],now())}else if(real[s])PX[s]=real[s];
  replayT=0;catching=false;clock(now());changed();
 }catch(e){
  replayT=0;catching=false;
  for(const s of syms)if(real[s])PX[s]=real[s];
  if(id===link)fail('Не удалось досчитать пропущенное время: '+e.message);
 }finally{replayT=0;if(id===link)catching=false}
}
function onReady(){
 if(S.remote)return;
 if(S.clock>now()+60000)S.clock=now();               // время счёта ушло вперёд биржи: иначе пропуски никогда бы не досчитались
 catchUp().then(()=>{if(!S.remote&&online&&!catching&&leader)clock(now());uiDirty=true})}
setInterval(()=>{
 if(S.remote||!online||catching||!leader||!fresh())return;   // на устаревших данных время счёта стоит, пропуск досчитает catchUp
 clock(now());
 for(const a of live())curve(a);
 save();
},1000);
addEventListener('pagehide',save);

