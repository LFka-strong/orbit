// ═════════ РИСУНКИ И СДЕЛКИ НА ГРАФИКЕ ═════════
// Рисунок хранит точки {t: время, p: цена}, поэтому остаётся на месте при любом масштабе и интервале.
// Всё рисуется слоем внутри самой библиотеки и сдвигается вместе со свечами.
const drawText=globalThis.tr??(key=>key);
const TOOLS={
 cursor:[drawText('Перекрестие и выбор'),'M12 3v18M3 12h18'],h:[drawText('Горизонтальная линия'),'M3 12h7M14 12h7M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4'],v:[drawText('Вертикальная линия'),'M12 3v7M12 14v7M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4'],
 trend:[drawText('Трендовая линия'),'M7 17L17 7M5 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4M19 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4'],ray:[drawText('Луч'),'M7 17L21 3M5 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4'],rect:[drawText('Прямоугольник'),'M4 6h16v12H4z'],
 fib:[drawText('Уровни Фибоначчи'),'M3 5h18M3 10h18M3 14h18M3 19h18'],measure:[drawText('Измерение: проценты и цена'),'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4'],text:[drawText('Заметка'),'M5 6V4h14v2M12 4v16M9 20h6'],
 long:[drawText('Long Position: риск и прибыль'),'M4 20h16M4 14h16M12 11V3M8 7l4-4 4 4'],short:[drawText('Short Position: риск и прибыль'),'M4 4h16M4 10h16M12 13v8M8 17l4 4 4-4']
};
const COLOR={h:'#76ccff',v:'#76ccff',trend:'#76ccff',ray:'#76ccff',rect:'#b9a6ff',fib:'#ffbe72',measure:'#76ccff',text:'#edf4ff',long:green,short:red};
const FIB=[0,.236,.382,.5,.618,.786,1,1.272,1.618],FIBC=['#849ab6','#ff7189','#ffbe72','#3dd9aa','#76ccff','#8c9eff','#849ab6','#b9a6ff','#f58fd0'];
const MONO='11px ui-monospace,Consolas,monospace';
let tool='cursor',draft=null,sel=null,drag=null,held=false,hits=[],request=()=>{};
const undoOf={},view={w:0,h:0,x0:0,dx:1};
const list=()=>CH.draw[pair.value]||(CH.draw[pair.value]=[]),selected=()=>list().find(d=>d.id===sel)||null;
const isPos=d=>d.type==='long'||d.type==='short',one=t=>t==='h'||t==='v'||t==='text'||t==='long'||t==='short';

// ───────── координаты ─────────
function look(){const a=ts.logicalToCoordinate(0),b=ts.logicalToCoordinate(1),s=chart.paneSize(0);view.x0=a??0;view.dx=a!=null&&b!=null&&b>a?b-a:1;view.w=ts.width();view.h=s.height}
function toLogical(t){const n=bars.length,d=span();if(!n)return 0;const i=Math.max(0,indexAt(t));return i+(t-bars[i].t)/d}
function toTime(l){const n=bars.length,i=Math.min(n-1,Math.max(0,Math.floor(l)));return bars[i].t+(l-i)*span()}
const xOf=t=>view.x0+toLogical(t)*view.dx,yOf=p=>candles.priceToCoordinate(p)??NaN;
const grid=p=>levelPrice(p,meta);
const pointAt=q=>({t:toTime(ts.coordinateToLogical(q.x)),p:grid(candles.coordinateToPrice(q.y))});
const near=(q,[a,b,c,d])=>{const L=(c-a)**2+(d-b)**2,k=L?Math.min(1,Math.max(0,((q.x-a)*(c-a)+(q.y-b)*(d-b))/L)):0;return Math.hypot(q.x-a-k*(c-a),q.y-b-k*(d-b))};
const inside=(q,[x,y,w,hh],pad=0)=>q.x>=Math.min(x,x+w)-pad&&q.x<=Math.max(x,x+w)+pad&&q.y>=Math.min(y,y+hh)-pad&&q.y<=Math.max(y,y+hh)+pad;

// geometry: lines (за них берут мышью), area (внутренность), handles (точки правки)
function shape(d){
 const {w,h:H}=view,P=d.p.map(q=>({x:xOf(q.t),y:yOf(q.p)})),[a,b]=P,o={P,lines:[],area:null,handles:P.map((q,i)=>[q.x,q.y,i])};
 if(d.type==='h'){o.lines=[[0,a.y,w,a.y]];o.handles=[[Math.min(w-12,Math.max(12,a.x)),a.y,0]]}
 else if(d.type==='v'){o.lines=[[a.x,0,a.x,H]];o.handles=[[a.x,Math.min(H-12,Math.max(12,a.y)),0]]}
 else if(d.type==='trend')o.lines=[[a.x,a.y,b.x,b.y]];
 else if(d.type==='ray'){
  const vx=b.x-a.x,vy=b.y-a.y,k=Math.max(1,Math.min(vx?((vx>0?w+10:-10)-a.x)/vx:Infinity,1e5));
  const far=isFinite(k)&&vx?k:vy?Math.max(1,((vy>0?H+10:-10)-a.y)/vy):1;o.lines=[[a.x,a.y,a.x+vx*far,a.y+vy*far]];
 }else if(d.type==='rect'||d.type==='measure'){o.lines=[[a.x,a.y,b.x,a.y],[b.x,a.y,b.x,b.y],[b.x,b.y,a.x,b.y],[a.x,b.y,a.x,a.y]];o.area=[a.x,a.y,b.x-a.x,b.y-a.y]}
 else if(d.type==='fib'){const l=Math.min(a.x,b.x),r=Math.max(a.x,b.x);o.levels=FIB.map(k=>{const p=d.p[1].p+(d.p[0].p-d.p[1].p)*k;return {k,p,y:yOf(p)}});o.lines=[[a.x,a.y,b.x,b.y],...o.levels.map(v=>[l,v.y,r,v.y])]}
 else if(isPos(d)){const [e,t,s]=P;o.area=[e.x,Math.min(t.y,s.y),t.x-e.x,Math.abs(t.y-s.y)];o.lines=[[e.x,e.y,t.x,e.y]];o.handles=[[e.x,e.y,0],[e.x,t.y,1],[e.x,s.y,2],[t.x,e.y,3]]}
 else if(d.type==='text'){const L=(d.text||'').split('\n'),fs=11+d.w*2;o.area=[a.x,a.y,Math.max(...L.map(x=>x.length),1)*fs*.62+12,L.length*(fs+4)+8];o.handles=[]}
 return o;
}
function tag(g,x,y,text,bg,fg='#07111c'){          // подпись; возвращает ширину
 g.font=MONO;const w=g.measureText(text).width+10;g.fillStyle=bg;g.beginPath();g.roundRect?.(x,y-9,w,18,4);if(!g.roundRect)g.rect(x,y-9,w,18);g.fill();g.fillStyle=fg;g.fillText(text,x+5,y+4);return w;
}
const seg=(g,[a,b,c,d])=>{g.beginPath();g.moveTo(a,b);g.lineTo(c,d);g.stroke()};
function paintShape(g,d,on){
 const o=shape(d),{P}=o,[a,b]=P;if(P.some(q=>!isFinite(q.y)||!isFinite(q.x)))return;
 const xs=[...o.lines.flatMap(l=>[l[0],l[2]]),...(o.area?[o.area[0],o.area[0]+o.area[2]]:[])];if(Math.max(...xs)<-300||Math.min(...xs)>view.w+300)return;
 g.save();g.strokeStyle=d.color;g.lineWidth=d.w;g.font=MONO;
 if(d.type==='rect'){g.fillStyle=d.color+'22';g.fillRect(...o.area)}
 if(d.type==='measure'){
  const up=b.y<=a.y,c=up?green:red;g.fillStyle=c+'22';g.fillRect(...o.area);g.strokeStyle=c;g.lineWidth=1;
  const mx=(a.x+b.x)/2,my=(a.y+b.y)/2,k=up?5:-5;seg(g,[mx,a.y,mx,b.y]);seg(g,[mx-4,b.y+k,mx,b.y]);seg(g,[mx+4,b.y+k,mx,b.y]);seg(g,[a.x,my,b.x,my]);
  const dp=d.p[1].p-d.p[0].p,n=Math.round(toLogical(d.p[1].t)-toLogical(d.p[0].t)),t=(dp>0?'+':dp<0?'−':'')+Math.abs(dp).toFixed(meta.dec)+' ('+pct(dp/d.p[0].p,true)+')',t2=n+' '+(globalThis.I18n?.lang==='en'&&Math.abs(n)===1?drawText('бар'):drawText('бар.'))+' · '+dur(Math.abs(d.p[1].t-d.p[0].t));
  const w1=g.measureText(t).width+10,y=Math.min(view.h-34,Math.max(14,up?b.y-32:b.y+16));tag(g,mx-w1/2,y,t,c);const w2=g.measureText(t2).width+10;tag(g,mx-w2/2,y+19,t2,'#182434','#edf4ff');
 }else if(d.type==='fib'){
  g.setLineDash([4,4]);g.globalAlpha=.6;seg(g,o.lines[0]);g.setLineDash([]);g.globalAlpha=1;const l=Math.min(a.x,b.x),r=Math.max(a.x,b.x);
  o.levels.forEach((v,i)=>{const c=i===0||i===6?d.color:FIBC[i];g.strokeStyle=c;seg(g,[l,v.y,r,v.y]);if(i&&i<7){g.fillStyle=c+'12';g.fillRect(l,o.levels[i-1].y,r-l,v.y-o.levels[i-1].y)}g.fillStyle=c;g.fillText(v.k+'  '+v.p.toFixed(meta.dec),l+4,v.y-4)});
 }else if(isPos(d)){
  const [e,t,s]=P,[pe,pt,ps]=d.p.map(q=>q.p),w=t.x-e.x,gain=Math.abs(pt-pe),loss=Math.abs(pe-ps),qty=floorTo(loss?d.risk/loss:0,qtyStep),rr=loss?gain/loss:0;
  g.fillStyle=green+'26';g.fillRect(e.x,e.y,w,t.y-e.y);g.fillStyle=red+'26';g.fillRect(e.x,e.y,w,s.y-e.y);g.strokeStyle='#edf4ff';g.lineWidth=d.w;seg(g,[e.x,e.y,t.x,e.y]);
  const dir=t.y<e.y?-1:1,mid=(text,y,c,f)=>{const tw=g.measureText(text).width+10;tag(g,e.x+Math.max(0,(w-tw)/2),y,text,c,f)};
  mid(drawText('Цель')+' '+pt.toFixed(meta.dec)+' ('+pct(gain/pe)+') +'+usd(qty*gain),t.y+dir*12,green);mid(drawText('Стоп')+' '+ps.toFixed(meta.dec)+' ('+pct(loss/pe)+') −'+usd(qty*loss),s.y-dir*12,red);
  mid('R/R '+rr.toFixed(2)+' · '+qty+' '+coinOf(pair.value),e.y,'#182434','#edf4ff');
 }else if(d.type==='text'){
  const fs=11+d.w*2;g.fillStyle='#0a0f17cc';g.fillRect(...o.area);g.fillStyle=d.color;g.font=fs+'px system-ui,sans-serif';
  (d.text||'').split('\n').forEach((t,i)=>g.fillText(t,a.x+6,a.y+fs+3+i*(fs+4)));if(on){g.lineWidth=1;g.strokeStyle='#3b5573';g.strokeRect(...o.area)}
 }else for(const l of o.lines)seg(g,l);
 if(d.type==='h'){g.fillStyle=d.color;g.fillText(d.p[0].p.toFixed(meta.dec),6,a.y-5)}
 if(d.type==='v'&&a.x>=0&&a.x<=view.w){
  const text=stampOf(d.p[0].t),w=g.measureText(text).width;
  g.fillStyle=d.color;g.fillText(text,a.x+5+w<=view.w?a.x+5:Math.max(0,a.x-w-5),view.h-8);
 }
 if(on)for(const [x,y] of o.handles){g.beginPath();g.arc(x,y,5,0,7);g.fillStyle='#0a0f17';g.fill();g.strokeStyle='#edf4ff';g.lineWidth=2;g.stroke()}
 g.restore();
}

// ───────── позиции, заявки, метки сделок ─────────
function tradeLines(){                             // уровни текущего счёта на этом контракте
 const a=current(),s=pair.value,out=[];if(!a)return out;
 for(const p of a.positions)if(p.sym===s){
  const u=upnl(p),est=x=>usd(p.side*p.qty*(x-p.entry),true),moving=k=>drag?.kind==='level'&&drag.pos===p&&drag.which===k;
  const add=k=>({text:k.toUpperCase(),bg:'#223044',fg:k==='tp'?green:red,title:k,grab:{kind:'level',acc:a,pos:p,which:k}});
  out.push({price:p.entry,color:'#76ccff',parts:[{text:(p.side>0?drawText('Лонг'):drawText('Шорт'))+' '+p.qty,bg:'#76ccff'},{text:u==null?'—':usd(u,true),bg:u>=0?green:red},...(p.tp||moving('tp')?[]:[add('tp')]),...(p.sl||moving('sl')?[]:[add('sl')]),{text:'×',bg:'#223044',fg:'#edf4ff',run:()=>closeDialog(a,p)}]});
  for(const k of ['tp','sl']){
   const active=moving(k),x=active?drag.price:p[k];if(!x)continue;const c=k==='tp'?green:red;
   const note=active?(levelError(drag,x)?' · '+drawText('Недопустимо'):drag.snapped?' · '+drawText('ТВХ'):''):'';
   out.push({price:x,color:c,active,grab:{kind:'level',acc:a,pos:p,which:k},parts:[{text:k.toUpperCase()+' '+x.toFixed(meta.dec)+' '+est(x)+note,bg:c,grab:{kind:'level',acc:a,pos:p,which:k}},{text:'×',bg:'#223044',fg:'#edf4ff',run:act(()=>setLevels(a,p,k==='tp'?0:p.tp,k==='sl'?0:p.sl,meta),k==='tp'?drawText('Тейк-профит снят'):drawText('Стоп-лосс снят'))}]});
  }
  out.push({price:p.liq,color:warn,parts:[{text:drawText('Ликвидация'),bg:warn}]});
 }
 for(const o of a.orders)if(o.sym===s)out.push({price:o.price,color:'#b9a6ff',parts:[{text:(o.type==='limit'?drawText('Лимит'):drawText('Стоп'))+' '+(o.side>0?drawText('лонг'):drawText('шорт'))+' '+usd(o.margin,false,0)+' ×'+o.lev,bg:'#b9a6ff'},{text:'×',bg:'#223044',fg:'#edf4ff',run:act(()=>cancelOrder(a,o),drawText('Заявка отменена'))}]});
 return out;
}
function paintTrades(g){
 const {w,h:H}=view,items=tradeLines().map(x=>({...x,y:yOf(x.price)})).filter(x=>x.y>=0&&x.y<=H).sort((x,y)=>x.y-y.y);
 items.forEach((x,i)=>{x.cy=Math.max(11,x.y,i?items[i-1].cy+20:0)});                     // подписи близких уровней не накрывают друг друга
 for(let i=items.length-1,max=H-11;i>=0;i--){items[i].cy=Math.min(items[i].cy,max);max=items[i].cy-20}
 g.save();g.font=MONO;
 for(const x of items){
  g.strokeStyle=x.color;g.lineWidth=x.active?2:1;g.setLineDash(x.active?[]:[6,4]);seg(g,[0,x.y,w,x.y]);g.setLineDash([]);
  if(x.grab)hits.push({line:[0,x.y,w,x.y],...x.grab});
  let px=w-6-x.parts.reduce((s,p)=>s+g.measureText(p.text).width+12,0);
  for(const p of x.parts){const pw=tag(g,px,x.cy,p.text,p.bg,p.fg);if(p.run||p.grab)hits.push({box:[px,x.cy-9,pw,18],...(p.grab||{kind:'run',run:p.run})});px+=pw+2}
 }
 g.restore();
}
function marks(){                                  // открытия и закрытия по истории счёта
 const a=current(),s=pair.value,out=[],seen=new Set();if(!a||!bars.length)return out;
 const open=(p,t)=>{const k=p.side+'|'+t;if(!seen.has(k)){seen.add(k);out.push({t,p:p.entry,side:p.side,text:(p.side>0?drawText('Открыт лонг'):drawText('Открыт шорт'))+' '+p.entry.toFixed(p.dec)})}};
 for(const p of a.positions)if(p.sym===s)open(p,p.opened);
 for(const x of a.hist)if(x.sym===s){open(x,x.opened);out.push({t:x.closed,p:x.exit,win:x.net>=0,close:true,text:messageText(x.reason)+' '+x.exit.toFixed(x.dec)+' · '+usd(x.net,true)})}
 return out;
}
let markHits=[];
function paintMarks(g){
 markHits=[];const lo=toTime(-view.x0/view.dx-1),hi=toTime((view.w-view.x0)/view.dx+1);
 for(const m of marks()){
  if(m.t<lo||m.t>hi||m.t<bars[0].t)continue;const x=view.x0+indexAt(m.t)*view.dx,y=yOf(m.p);if(!isFinite(y))continue;
  g.beginPath();
  if(m.close){g.arc(x,y,4.5,0,7);g.fillStyle=m.win?green:red}
  else{const k=m.side>0?1:-1;g.moveTo(x,y+k*3);g.lineTo(x-6,y+k*13);g.lineTo(x+6,y+k*13);g.closePath();g.fillStyle=m.side>0?green:red}
  g.fill();g.strokeStyle='#edf4ff';g.lineWidth=1.2;g.stroke();markHits.push({x,y,text:m.text});
 }
}
let tip=null;
const layer={
 attached(p){request=p.requestUpdate},detached(){request=()=>{}},updateAllViews(){},
 // рисунки лежат на свечах, а уровни сделок и метки поверх всего
 paneViews:()=>[{zOrder:()=>'normal',renderer:()=>({draw:t=>t.useMediaCoordinateSpace(({context:g})=>{
  if(!bars.length)return;look();
  for(const d of list())paintShape(g,d,d.id===sel);
  if(draft)paintShape(g,draft,true);
 })})},{zOrder:()=>'top',renderer:()=>({draw:t=>t.useMediaCoordinateSpace(({context:g})=>{
  if(!bars.length)return;look();hits=[];
  paintMarks(g);paintTrades(g);
  if(tip){g.font=MONO;const w=g.measureText(tip.text).width+10;tag(g,Math.min(view.w-w-4,Math.max(4,tip.x-w/2)),Math.max(12,tip.y-20),tip.text,'#182434','#edf4ff')}
 })})}],
 priceAxisViews:()=>!bars.length?[]:tradeLines().map(x=>({coordinate:()=>yOf(x.price),text:()=>x.price.toFixed(meta.dec),textColor:()=>'#07111c',backColor:()=>x.color,visible:()=>isFinite(yOf(x.price)),tickVisible:()=>true}))
};
candles.attachPrimitive(layer);
const redraw=()=>request();

// ───────── правка с отменой ─────────
const stack=()=>undoOf[pair.value]||(undoOf[pair.value]={undo:[],redo:[]});
function commit(before){const s=stack();s.undo.push(before);if(s.undo.length>100)s.undo.shift();s.redo=[];saveCH();toolState();redraw()}
function mutate(fn){const b=JSON.stringify(list());fn();commit(b)}
function travel(from,to){const s=stack(),x=s[from].pop();if(!x)return;s[to].push(JSON.stringify(list()));CH.draw[pair.value]=JSON.parse(x);if(!selected())sel=null;saveCH();toolState();objBar();redraw()}
const undo=()=>{if(draft)return dropDraft();travel('undo','redo')},redo=()=>travel('redo','undo');
function removeSel(){if(!selected())return;mutate(()=>{CH.draw[pair.value]=list().filter(d=>d.id!==sel)});sel=null;objBar();toolState()}
function clearAll(){if(!list().length)return toast(drawText('Рисунков нет'));ask(drawText('Удалить все рисунки?'),tr('Все объекты на графике {symbol} будут удалены. Действие можно отменить.',{symbol:coinOf(pair.value)}),drawText('Удалить'),()=>{mutate(()=>{CH.draw[pair.value]=[]});sel=null;objBar();toolState()})}
function dropDraft(){draft=null;redraw()}
function setTool(t){tool=t;dropDraft();if(t!=='cursor'){sel=null;objBar()}box.classList.toggle('drawing',t!=='cursor');toolState()}
function toolState(){for(const b of $('tools').querySelectorAll('[data-tool]'))b.classList.toggle('on',b.dataset.tool===tool);const s=stack();$('undo').disabled=!s.undo.length;$('redo').disabled=!s.redo.length;$('delObj').disabled=!selected()}
function finish(){
 const d=draft;draft=null;if(!d)return;
 if(list().length>=300)return toast(drawText('Не больше 300 рисунков на контракт'),'bad');
 if(d.type==='text')return textDialog('',t=>{d.text=t;put(d)});
 put(d);
}
function put(d){mutate(()=>list().push(d));sel=d.id;setToolKeep();objBar();toolState()}
function setToolKeep(){tool='cursor';box.classList.remove('drawing')}
function textDialog(value,done){
 const d=$('dialog'),i=h('textarea',{rows:3,maxLength:300,value,'aria-label':drawText('Текст заметки')});
 d.replaceChildren(h('h3',{},drawText('Заметка')),i,h('div',{class:'btns'},h('button',{on:()=>{d.close();setTool('cursor')}},drawText('Отмена')),h('button',{class:'main',on:()=>{const t=i.value.trim();if(!t)return toast(drawText('Введите текст'),'bad');d.close();done(t)}},drawText('Сохранить'))));d.showModal();i.focus();
}
function create(q){
 const a=pointAt(q),d={id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),type:tool,p:[a],color:COLOR[tool],w:tool==='text'?1:2};
 if(tool==='long'||tool==='short'){
  const k=tool==='long'?1:-1,dist=Math.max(meta.tick*2,Math.abs(candles.coordinateToPrice(q.y)-candles.coordinateToPrice(q.y+view.h*.1))),t2=toTime(Math.round((q.x-view.x0)/view.dx)+Math.max(5,Math.round(view.w*.22/view.dx)));
  d.p.push({t:t2,p:grid(a.p+k*2*dist)},{t:t2,p:grid(Math.max(meta.tick,a.p-k*dist))});d.risk=100;
 }else if(!one(tool))d.p.push({...a});
 return d;
}
function moveHandle(d,i,q){
 const n=pointAt(q);
 if(!isPos(d)){d.p[i]=n;return}
 const k=d.type==='long'?1:-1,[e,t,s]=d.p,step=meta.tick;
 if(i===0){e.t=Math.min(n.t,t.t-span());e.p=k>0?Math.min(t.p-step,Math.max(s.p+step,n.p)):Math.max(t.p+step,Math.min(s.p-step,n.p))}
 else if(i===1)t.p=k>0?Math.max(e.p+step,n.p):Math.min(e.p-step,n.p);
 else if(i===2)s.p=k>0?Math.min(e.p-step,n.p):Math.max(e.p+step,n.p);
 else t.t=s.t=Math.max(e.t+span(),n.t);
 for(const x of d.p)x.p=grid(x.p);
}
function hitTest(q,pad){
 // Уровни сделки поверх рисунков; широкая зона захвата для пальца.
 for(let k=hits.length-1;k>=0;k--)if(hits[k].box&&inside(q,hits[k].box,pad>8?5:1))return hits[k];
 const level=hits.filter(x=>x.line).map(x=>({x,d:near(q,x.line)})).sort((a,b)=>a.d-b.d)[0];
 if(level&&level.d<=(pad>8?12:5))return level.x;
 const d0=selected();
 if(d0)for(const [x,y,i] of shape(d0).handles)if(Math.hypot(q.x-x,q.y-y)<=pad+5)return {kind:'handle',d:d0,i};
 for(let k=list().length-1;k>=0;k--){
  const d=list()[k],o=shape(d);
  if(o.lines.some(l=>near(q,l)<=pad)||o.area&&(isPos(d)||d.type==='text'||d.type==='measure'||d.id===sel)&&inside(q,o.area))return {kind:'body',d};
 }
 return null;
}
function levelError(d,price){
 if(current()!==d.acc||pair.value!==d.pos.sym||!d.acc.positions.includes(d.pos))return drawText('Позиция уже недоступна');
 const last=PX[d.pos.sym]?.last;
 if(!(last>0)||!Number.isFinite(price)||!(price>0))return drawText('Нет допустимой цены');
 return checkLevels(d.pos.side,last,d.which==='tp'?price:0,d.which==='sl'?price:0,d.pos.liq);
}
function moveLevel(d,y){
 const entry=grid(d.pos.entry),entryY=yOf(entry),distance=Math.abs(y-entryY);
 const radius=d.touch?18:10;
 // Гистерезис: удерживаем ТВХ чуть дольше, чем захватываем её.
 d.snapped=!levelError(d,entry)&&distance<=(d.snapped?radius+8:radius);
 d.price=d.snapped?entry:grid(candles.coordinateToPrice(y));
}
function cancelTradeDrag(){
 if(drag?.kind!=='level')return;
 const id=drag.id;drag=null;held=false;box.classList.remove('ns','hot');
 if(box.hasPointerCapture(id))box.releasePointerCapture(id);
 redraw();
}
const spot=e=>{const r=box.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}};
const inMain=q=>q.x>=0&&q.x<view.w&&q.y>=0&&q.y<view.h;
box.addEventListener('pointerdown',e=>{
 if(e.button>0||!bars.length)return;
 if(drag){return}
 look();const q=spot(e);if(!inMain(q))return;
 const grab=()=>{held=true;try{box.setPointerCapture(e.pointerId)}catch{}};
 if(tool!=='cursor'){
  grab();if(draft){draft.p[draft.p.length-1]=pointAt(q);drag={kind:'draft',id:e.pointerId,from:q,second:true}}
  else{draft=create(q);drag={kind:'draft',id:e.pointerId,from:q}}
  return redraw();
 }
 const x=hitTest(q,e.pointerType==='mouse'?6:13);
 if(!x){if(sel){sel=null;objBar();toolState();redraw()}return}
 grab();
 if(x.kind==='run'){drag={kind:'run',id:e.pointerId,run:x.run,box:x.box};return}
 if(x.kind==='level'){
  const price=x.pos[x.which]||grid(candles.coordinateToPrice(q.y));
  drag={...x,id:e.pointerId,from:q,price,moved:false,snapped:false,touch:e.pointerType!=='mouse',offset:q.y-yOf(price)};
  box.classList.add('ns');return redraw();
 }
 sel=x.d.id;drag={kind:x.kind,id:e.pointerId,d:x.d,i:x.i,from:q,at:JSON.parse(JSON.stringify(x.d.p)),before:JSON.stringify(list())};objBar();toolState();redraw();
},true);
box.addEventListener('pointermove',e=>{
 const q=spot(e);
 if(!drag){
  if(draft&&draft.p.length>1&&!isPos(draft)&&e.pointerType==='mouse'){draft.p[1]=pointAt(q);redraw();return}
  if(e.pointerType==='mouse'&&tool==='cursor'&&bars.length){
   const x=inMain(q)?hitTest(q,6):null;box.classList.toggle('hot',!!x);box.classList.toggle('ns',x?.kind==='level');
   const m=markHits.find(m=>Math.hypot(m.x-q.x,m.y-q.y)<9)||null;if(m?.text!==tip?.text){tip=m;redraw()}
  }
  return;
 }
 if(e.pointerId!==drag.id)return;
 q.y=Math.min(view.h-1,Math.max(0,q.y));q.x=Math.min(view.w-1,Math.max(0,q.x));
 const far=Math.hypot(q.x-drag.from?.x,q.y-drag.from?.y)>4;if(far)drag.moved=true;
 if(drag.kind==='draft'){if(isPos(draft)||draft.p.length===1){if(!isPos(draft))draft.p[0]=pointAt(q)}else draft.p[1]=pointAt(q)}
 else if(drag.kind==='handle')moveHandle(drag.d,drag.i,q);
 else if(drag.kind==='body'&&drag.moved){
  const dl=Math.round((q.x-drag.from.x)/view.dx),dp=candles.coordinateToPrice(q.y)-candles.coordinateToPrice(drag.from.y);
  drag.d.p=drag.at.map(o=>({t:toTime(toLogical(o.t)+dl),p:grid(Math.max(meta.tick,o.p+dp))}));
 }else if(drag.kind==='level'&&drag.moved)moveLevel(drag,q.y-drag.offset);
 redraw();
});
function release(e){
 if(!drag||e.pointerId!==drag.id)return;const x=drag;drag=null;held=false;
 box.classList.remove('ns','hot');if(box.hasPointerCapture(e.pointerId))box.releasePointerCapture(e.pointerId);
 if(e.type==='pointercancel'||e.type==='lostpointercapture'){if(x.at)x.d.p=x.at;if(x.kind==='draft')draft=null;return redraw()}
 if(x.kind==='draft'){if(draft&&(one(draft.type)||x.second||x.moved)){if(draft.p.length>1&&!isPos(draft)&&draft.p[0].t===draft.p[1].t&&draft.p[0].p===draft.p[1].p)return redraw();finish()}}
 else if(x.kind==='run'){if(inside(spot(e),x.box,6))x.run()}
 else if(x.kind==='level'){
  if(current()!==x.acc||pair.value!==x.pos.sym||!x.acc.positions.includes(x.pos))return redraw();
  if(!x.moved)editLevels(x.acc,x.pos);
  else act(()=>levelError(x,x.price)||setLevels(x.acc,x.pos,x.which==='tp'?x.price:x.pos.tp,x.which==='sl'?x.price:x.pos.sl,meta),(x.which==='tp'?drawText('Тейк-профит'):drawText('Стоп-лосс'))+' '+x.price.toFixed(meta.dec))();
 }else if(JSON.stringify(list())!==x.before)commit(x.before);
 redraw();
}
for(const n of ['pointerup','pointercancel','lostpointercapture'])box.addEventListener(n,release);
addEventListener('blur',cancelTradeDrag);
document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelTradeDrag()});
// пока тянем объект, библиотека не должна двигать график, а телефон листать страницу
for(const n of ['mousedown','touchstart','touchmove'])box.addEventListener(n,e=>{if(held||tool!=='cursor'&&n==='touchstart'&&inMain(spot(e.touches[0]))){if(e.cancelable)e.preventDefault();e.stopImmediatePropagation()}},{capture:true,passive:false});
addEventListener('keydown',e=>{
 if(e.key==='Escape'&&drag?.kind==='level'){e.preventDefault();cancelTradeDrag();return}
 if(S.view!=='trade'||$('dialog').open||/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)||menuBtn)return;
 const ctrl=e.ctrlKey||e.metaKey,z=e.code==='KeyZ',y=e.code==='KeyY';
 if(ctrl&&z&&!e.shiftKey){e.preventDefault();undo()}else if(ctrl&&(y||z)){e.preventDefault();redo()}
 else if((e.key==='Delete'||e.key==='Backspace')&&sel){e.preventDefault();removeSel()}
 else if(e.key==='Escape'){if(draft||tool!=='cursor')setTool('cursor');else if(sel){sel=null;objBar();toolState();redraw()}else if(isFull())setFull(false)}
});

// ───────── панель инструментов и свойства объекта ─────────
$('tools').append(...Object.entries(TOOLS).map(([t,[title,d]])=>h('button',{'data-tool':t,title,'aria-label':title,on:()=>setTool(tool===t?'cursor':t)},icon(d))),h('hr'),
 h('button',{id:'undo',title:drawText('Отменить (Ctrl+Z)'),'aria-label':drawText('Отменить (Ctrl+Z)'),on:undo},icon('M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-3')),h('button',{id:'redo',title:drawText('Повторить (Ctrl+Y)'),'aria-label':drawText('Повторить (Ctrl+Y)'),on:redo},icon('M15 6l5 5-5 5M20 11H10a5 5 0 0 0 0 10h3')),
 h('button',{id:'delObj',title:drawText('Удалить выбранный объект (Delete)'),'aria-label':drawText('Удалить выбранный объект'),on:removeSel},icon(I.trash)),h('button',{id:'clearObj',title:drawText('Удалить все рисунки'),'aria-label':drawText('Удалить все рисунки'),on:clearAll},icon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11l4 5M14 11l-4 5')));
function objBar(){
 const d=selected(),b=$('objbar');b.hidden=!d;if(!d)return;
 b.replaceChildren(h('input',{type:'color',value:d.color,'aria-label':drawText('Цвет'),hidden:isPos(d)||d.type==='measure',onchange:e=>mutate(()=>{selected().color=e.target.value})}),widths(d.w,w=>mutate(()=>{selected().w=w})),tool2(drawText('Точные значения'),I.gear,()=>editObj(selected())),tool2(drawText('Удалить'),I.trash,removeSel));
}
function editObj(d){
 if(!d)return;const dl=$('dialog'),names=isPos(d)?[drawText('Вход'),drawText('Цель'),drawText('Стоп')]:d.type==='fib'?[drawText('Уровень 1'),drawText('Уровень 0')]:d.p.length>1?[drawText('Цена 1'),drawText('Цена 2')]:[drawText('Цена')],v=d.p.map(q=>q.p);let risk=d.risk,text=d.text;
 dl.replaceChildren(h('h3',{},TOOLS[d.type][0]),
  ...(d.type==='v'?[]:names.map((n,i)=>h('label',{},n,h('input',{type:'number',step:'any',inputMode:'decimal',value:v[i],oninput:e=>v[i]=+e.target.value})))),
  isPos(d)?h('label',{},drawText('Риск на сделку, $'),h('input',{type:'number',step:'any',inputMode:'decimal',value:risk,oninput:e=>risk=+e.target.value})):null,
  d.type==='text'?h('label',{},drawText('Текст'),h('textarea',{rows:3,maxLength:300,value:text,oninput:e=>text=e.target.value})):null,d.type==='v'?h('p',{},tr('Время: {time} UTC. Линию можно перетащить.',{time:stampOf(d.p[0].t)})):null,
  h('div',{class:'btns'},h('button',{on:()=>dl.close()},drawText('Отмена')),h('button',{class:'main',on:()=>{
   if(v.some(x=>!(x>0)))return toast(drawText('Цена должна быть больше нуля'),'bad');
   if(isPos(d)){const k=d.type==='long'?1:-1;if(k*(v[1]-v[0])<=0||k*(v[0]-v[2])<=0)return toast(k>0?drawText('Для лонга цель выше входа, стоп ниже'):drawText('Для шорта цель ниже входа, стоп выше'),'bad');if(!(risk>0))return toast(drawText('Введите риск'),'bad')}
   if(d.type==='text'&&!text.trim())return toast(drawText('Введите текст'),'bad');
   mutate(()=>{d.p.forEach((q,i)=>q.p=grid(v[i]));if(isPos(d))d.risk=risk;if(d.type==='text')d.text=text.trim()});dl.close();
  }},drawText('Применить'))));dl.showModal();
}
