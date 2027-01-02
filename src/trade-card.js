// Карточки используют итог строки истории после комиссий и фандинга.
const cardText=globalThis.tr??((key,values)=>values?key.replace(/\{(\w+)\}/g,(_,name)=>values[name]):key);
const cardArt={profit:'@PROFIT@',loss:'@LOSS@'};
function tradeCardData(t,percent,manualLev){
 const cost=t.entry*t.qty;
 const recorded=Number.isFinite(t.margin)&&t.margin>0;
 const margin=recorded?t.margin:manualLev>=1&&Number.isFinite(manualLev)?cost/manualLev:null;
 const leverage=margin?cost/margin:null;
 const value=percent?(margin?100*t.net/margin:null):t.net;
 const number=x=>x.toLocaleString(globalThis.I18n?.locale??'ru-RU',{minimumFractionDigits:2,maximumFractionDigits:Math.abs(x)>0&&Math.abs(x)<.01?8:2});
 return {
  volume:t.qty.toLocaleString('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:12})+' '+coinOf(t.sym),
  pair:coinOf(t.sym)+'/USDT',side:t.side>0?'Long':'Short',
  leverage:leverage?leverage.toLocaleString(globalThis.I18n?.locale??'ru-RU',{maximumFractionDigits:2})+'×':'—',
  manual:!recorded&&!!margin,canPercent:!!margin,art:t.net<0?'loss':'profit',
  result:value==null?'—':(value>0?'+':value<0?'−':'')+number(Math.abs(value)),
  unit:percent?'%':'USDT',entry:t.entry.toFixed(t.dec),exit:t.exit.toFixed(t.dec),date:statsWhen(t.closed)
 };
}

function tradeResult(t,account){
 const button=h('button',{class:'shareTrade',title:cardText('Поделиться'),'aria-label':cardText('Поделиться')+' · '+t.sym+' · '+statsWhen(t.closed),on:()=>showTradeCard(t,account)});
 // Собственная иконка «Поделиться».
 button.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4 10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg>';
 return h('span',{class:'tradeResult '+tone(t.net)},usd(t.net,true),button);
}

// В каждом WebP три кадра 3:2, расположенных по вертикали.
const cardThemes=[cardText('Портрет'),cardText('Альпинист'),cardText('Вершина')];
function paintTradeCard(canvas,art,logo,data,other,theme,badge){
 const c=canvas.getContext('2d'),w=canvas.width,height=canvas.height;
 const frame=art.naturalHeight/cardThemes.length;
 c.drawImage(art,0,theme*frame,art.naturalWidth,frame,0,0,w,height);
 const shade=c.createLinearGradient(0,0,650,0);
 shade.addColorStop(0,'#030509aa');shade.addColorStop(.66,'#030509b8');shade.addColorStop(1,'#03050900');
 c.fillStyle=shade;c.fillRect(0,0,w,height);
 const white='#fafafa',accent=data.art==='loss'?'#ff5157':'#dfff00';
 function text(s,x,y,size,color=white,weight=600,max=500){
  c.font=weight+' '+size+'px Arial, sans-serif';c.fillStyle=color;
  c.fillText(s,x,y,max);
 }
 function line(x,y,endX,endY){
  c.beginPath();c.moveTo(x,y);c.lineTo(endX,endY);c.strokeStyle='#ffffff35';c.lineWidth=2;c.stroke();
 }
 c.globalCompositeOperation='lighten';
 c.drawImage(logo,0,logo.naturalHeight*.32,logo.naturalWidth,logo.naturalHeight*.32,29,38,300,32);
 c.globalCompositeOperation='source-over';
 c.font='700 18px Arial, sans-serif';
 const bw=c.measureText(badge).width+36;
 c.beginPath();c.roundRect(339,35,bw,36,18);c.strokeStyle='#ffffff80';c.lineWidth=2;c.stroke();
 text(badge,357,59,18,white,700);
 const pair=data.pair.replace('/','');
 text(pair,50,172,44,white,800,285);
 const divider=50+Math.min(285,c.measureText(pair).width)+22;
 line(divider,139,divider,175);
 text(data.side.toUpperCase()+'  '+data.leverage+(data.manual?' *':''),divider+22,170,34,white,700,535-divider);
 const ratio=data.unit==='%';
 const format=v=>globalThis.I18n?.lang==='en'?v:v.replace(',','.');
 text(ratio?'ROI  /  %':'PnL  /  USDT',51,244,28,'#e4e6ea');
 text(format(data.result),45,360,127,accent,800,446);
 const secondary=ratio?format(other.result)+' USDT':other.canPercent?format(other.result)+'%':'—';
 c.font='800 39px Arial, sans-serif';
 const width=Math.min(333,c.measureText(secondary).width);
 c.fillStyle=accent;c.beginPath();c.roundRect(51,390,116+width,63,8);c.fill();
 text(ratio?'PnL':'ROI',67,431,25,'#070909',700);
 text(secondary,137,436,39,'#070909',800,width);
 const price=v=>{
  const digits=v.split('.')[1]?.length||0;
  if(globalThis.I18n?.lang==='en')return Number(v).toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits});
  return Number(v).toLocaleString('en-US',{maximumFractionDigits:digits}).replaceAll(',',' ');
 };
 for(const [i,[label,value]] of [[cardText('Вход'),price(data.entry)],[cardText('Выход'),price(data.exit)],[cardText('Объём'),data.volume]].entries()){
  const y=494+i*60;
  line(51,y,435,y);
  text(label,51,y+39,25,'#f1f2f4',500);
  c.textAlign='right';text(value,435,y+40,32,white,700,270);c.textAlign='left';
 }
 if(data.manual)text(cardText('* Плечо указано вручную'),51,697,19);
 canvas.setAttribute('aria-label',['PeakFunded',badge,pair,data.side,data.leverage,data.result,data.unit,secondary,cardText('Вход')+' '+data.entry,cardText('Выход')+' '+data.exit,cardText('Объём')+' '+data.volume,data.date].join(' · '));
}

function showTradeCard(t,account){
 const d=$('dialog'),canvas=h('canvas',{width:1080,height:720,role:'img'}),art=new Image();
 const logo=document.querySelector('#brand img');
 const badge=account.demo?cardText('ДЕМО'):account.tour?cardText('ТУРНИР'):cardText('СИМУЛЯЦИЯ');
 let theme=0;
 function select(index){
  theme=(index+cardThemes.length)%cardThemes.length;
  draw(unit==='percent');
 }
 const dots=cardThemes.map((name,i)=>h('button',{'aria-label':cardText('{name}, {index} из {total}',{name,index:i+1,total:cardThemes.length}),on:()=>select(i)}));
 const arrow=step=>h('button',{class:'cardArrow','aria-label':step<0?cardText('Предыдущий фон'):cardText('Следующий фон'),on:()=>select(theme+step)},step<0?'‹':'›');
 const preview=h('div',{class:'cardPreview'},arrow(-1),canvas,arrow(1));
 const status=h('small',{role:'status'},cardText('Готовим карточку…'));
 const money=h('button',{on:()=>draw(false)},cardText('Прибыль')),percent=h('button',{on:()=>draw(true)},cardText('Доходность'));
 const legacy=!tradeCardData(t,false).canPercent;
 const manual=h('input',{type:'number',inputMode:'decimal',min:1,step:'any',placeholder:cardText('Например, 2')});
 let loaded=false,unit='USDT';
 function action(id,label,path){
  const icon=h('span',{'aria-hidden':'true'});
  icon.innerHTML='<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
  return h('button',{disabled:true,on:()=>exportCard(id)},icon,label);
 }
 const actions=[
  action('download',cardText('Скачать'),'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'),
  action('telegram','Telegram','M21 3 2 11l7 3 3 7 9-18ZM9 14l6-6'),
  action('copy',cardText('Копировать'),'M10 9h9q2 0 2 2v8q0 2-2 2h-9q-2 0-2-2v-8q0-2 2-2ZM5 15H4q-1 0-1-2V5q0-2 2-2h8q2 0 2 2v1')
 ];
 async function exportCard(id){
  status.textContent='';
  const name='PeakFunded-'+t.sym+'-'+t.closed+'-'+unit+'.png';
  try{
   // В Safari разрешение на запись нужно запросить до завершения кодирования.
   const png=new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error()),'image/png'));
   if(id==='telegram'&&navigator.share&&navigator.canShare?.({files:[new File([],name,{type:'image/png'})]})){
    const file=new File([await png],name,{type:'image/png'});
    status.textContent=cardText('Выберите Telegram и чат в меню отправки.');
    await navigator.share({files:[file]});
    status.textContent='';
    return;
   }
   if(id==='download'||!navigator.clipboard?.write||typeof ClipboardItem==='undefined'){
    const url=URL.createObjectURL(await png);
    h('a',{href:url,download:name}).click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    if(id!=='download')status.textContent=id==='telegram'?cardText('Прикрепите скачанный PNG в Telegram.'):cardText('Копирование недоступно. Скачиваем PNG.');
    return;
   }
   await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
   status.textContent=cardText('Картинка скопирована.');
   if(id==='telegram')status.append(' '+cardText('Вставьте её в чат.')+' ',h('a',{href:'https://web.telegram.org/',target:'_blank',rel:'noopener noreferrer'},cardText('Открыть Telegram Web')));
  }catch(e){
   status.textContent=e.name==='AbortError'?'':id==='download'?cardText('Не удалось скачать PNG.'):id==='copy'?cardText('Не удалось скопировать. Проверьте доступ к буферу обмена.'):cardText('Не удалось отправить. Скачайте PNG и прикрепите его в Telegram.');
  }
 }
 function draw(asPercent){
  const data=tradeCardData(t,asPercent,manual.valueAsNumber);
  if(!data.canPercent&&asPercent)return draw(false);
  money.setAttribute('aria-pressed',String(!asPercent));percent.setAttribute('aria-pressed',String(asPercent));
  percent.disabled=!data.canPercent;
  dots.forEach((button,i)=>button.setAttribute('aria-pressed',String(theme===i)));
  unit=asPercent?'percent':'USDT';
  if(!loaded)return;
  status.textContent='';
  paintTradeCard(canvas,art,logo,data,tradeCardData(t,!asPercent,manual.valueAsNumber),theme,badge);
  actions.forEach(button=>button.disabled=false);
 }
 manual.oninput=()=>draw(unit==='percent');
 const close=h('button',{class:'ghost','aria-label':cardText('Закрыть'),on:()=>d.close()},'×');
 function navigate(e){
  if(e.target===manual||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault();select(theme+(e.key==='ArrowLeft'?-1:1));
   if(dots.includes(e.target))dots[theme].focus();
  }
 }
 d.replaceChildren(h('section',{class:'tradeCard','aria-label':cardText('Карточка сделки'),onkeydown:navigate},
  h('div',{class:'tradeCardHead'},h('h3',{},cardText('Карточка сделки')),close),
  preview,h('div',{class:'cardDots',role:'group','aria-label':cardText('Фон карточки')},...dots),legacy?h('label',{},cardText('Плечо не сохранено. Для расчёта в % укажите его только для этой карточки.'),manual):null,
  h('div',{class:'seg',role:'group','aria-label':cardText('Единицы PnL')},percent,money),
  h('div',{class:'cardActions'},...actions),status));
 draw(false);d.showModal();
 art.src=t.net<0?cardArt.loss:cardArt.profit;
 Promise.all([art.decode(),logo.decode()]).then(()=>{
  loaded=true;draw(unit==='percent');
 }).catch(()=>{status.textContent=cardText('Не удалось подготовить карточку.')});
}
