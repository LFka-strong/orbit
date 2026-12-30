// Карточки используют итог строки истории после комиссий и фандинга.
const cardArt={profit:'@PROFIT@',loss:'@LOSS@'};
function tradeCardData(t,percent,manualLev){
 const cost=t.entry*t.qty;
 const recorded=Number.isFinite(t.margin)&&t.margin>0;
 const margin=recorded?t.margin:manualLev>=1&&Number.isFinite(manualLev)?cost/manualLev:null;
 const leverage=margin?cost/margin:null;
 const value=percent?(margin?100*t.net/margin:null):t.net;
 const number=x=>x.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:Math.abs(x)>0&&Math.abs(x)<.01?8:2});
 return {
  volume:t.qty.toLocaleString('en-US',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:12})+' '+coinOf(t.sym),
  pair:coinOf(t.sym)+'/USDT',side:t.side>0?'Long':'Short',
  leverage:leverage?leverage.toLocaleString('ru-RU',{maximumFractionDigits:2})+'×':'—',
  manual:!recorded&&!!margin,canPercent:!!margin,art:t.net<0?'loss':'profit',
  result:value==null?'—':(value>0?'+':value<0?'−':'')+number(Math.abs(value)),
  unit:percent?'%':'USDT',entry:t.entry.toFixed(t.dec),exit:t.exit.toFixed(t.dec),date:statsWhen(t.closed)
 };
}

function tradeResult(t,account){
 const button=h('button',{class:'shareTrade',title:'Поделиться','aria-label':'Поделиться · '+t.sym+' · '+statsWhen(t.closed),on:()=>showTradeCard(t,account)});
 // Собственная иконка «Поделиться».
 button.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4 10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg>';
 return h('span',{class:'tradeResult '+tone(t.net)},usd(t.net,true),button);
}

// В каждом WebP три кадра 3:2, расположенных по вертикали.
const cardThemes=['Портрет','Альпинист','Вершина'];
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
 const format=v=>v.replace(',','.');
 text(ratio?'ROI  /  %':'PnL  /  USDT',51,244,28,'#e4e6ea');
 text(format(data.result),45,360,127,accent,800,446);
 const secondary=ratio?format(other.result)+' USDT':other.canPercent?format(other.result)+'%':'—';
 c.font='800 39px Arial, sans-serif';
 const width=Math.min(333,c.measureText(secondary).width);
 c.fillStyle=accent;c.beginPath();c.roundRect(51,390,116+width,63,8);c.fill();
 text(ratio?'PnL':'ROI',67,431,25,'#070909',700);
 text(secondary,137,436,39,'#070909',800,width);
 const price=v=>Number(v).toLocaleString('en-US',{maximumFractionDigits:v.split('.')[1]?.length||0}).replaceAll(',',' ');
 for(const [i,[label,value]] of [['Вход',price(data.entry)],['Выход',price(data.exit)],['Объём',data.volume]].entries()){
  const y=494+i*60;
  line(51,y,435,y);
  text(label,51,y+39,25,'#f1f2f4',500);
  c.textAlign='right';text(value,435,y+40,32,white,700,270);c.textAlign='left';
 }
 if(data.manual)text('* Плечо указано вручную',51,697,19);
 canvas.setAttribute('aria-label',['PeakFunded',badge,pair,data.side,data.leverage,data.result,data.unit,secondary,'Вход '+data.entry,'Выход '+data.exit,'Объём '+data.volume,data.date].join(' · '));
}

function showTradeCard(t,account){
 const d=$('dialog'),canvas=h('canvas',{width:1080,height:720,role:'img'}),art=new Image();
 const logo=document.querySelector('#brand img');
 const badge=account.demo?'ДЕМО':account.tour?'ТУРНИР':'СИМУЛЯЦИЯ';
 let theme=0;
 const themes=cardThemes.map((name,i)=>h('button',{on:()=>{theme=i;draw(unit==='percent')}},name));
 const status=h('small',{role:'status'},'Готовим карточку…');
 const money=h('button',{on:()=>draw(false)},'USDT'),percent=h('button',{on:()=>draw(true)},'%');
 const legacy=!tradeCardData(t,false).canPercent;
 const manual=h('input',{type:'number',inputMode:'decimal',min:1,step:'any',placeholder:'Например, 2'});
 const save=h('button',{class:'main',disabled:true,on:()=>exportCard(false)},'Скачать PNG');
 const share=h('button',{hidden:true,on:()=>exportCard(true)},'Поделиться');
 let loaded=false,unit='USDT';
 // Кодируем только выбранный кадр по нажатию. Системное меню требует жеста пользователя.
 async function exportCard(send){
  status.textContent='';
  try{
   const png=canvas.toDataURL('image/png'),name='PeakFunded-'+t.sym+'-'+t.closed+'-'+unit+'.png';
   if(!send){h('a',{href:png,download:name}).click();return}
   const raw=atob(png.split(',')[1]),bytes=new Uint8Array(raw.length);
   for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
   await navigator.share({files:[new File([bytes],name,{type:'image/png'})]});
  }catch(e){
   if(e.name!=='AbortError')status.textContent=send?'Не удалось поделиться. Скачайте PNG и отправьте его вручную.':'Не удалось подготовить PNG.';
  }
 }
 function draw(asPercent){
  const data=tradeCardData(t,asPercent,manual.valueAsNumber);
  if(!data.canPercent&&asPercent)return draw(false);
  money.setAttribute('aria-pressed',String(!asPercent));percent.setAttribute('aria-pressed',String(asPercent));
  percent.disabled=!data.canPercent;
  themes.forEach((button,i)=>button.setAttribute('aria-pressed',String(theme===i)));
  unit=asPercent?'percent':'USDT';
  if(!loaded)return;
  status.textContent='';
  paintTradeCard(canvas,art,logo,data,tradeCardData(t,!asPercent,manual.valueAsNumber),theme,badge);
  save.disabled=false;
 }
 manual.oninput=()=>draw(unit==='percent');
 const close=h('button',{class:'ghost','aria-label':'Закрыть',on:()=>d.close()},'×');
 d.replaceChildren(h('section',{class:'tradeCard','aria-label':'Карточка сделки'},
  h('div',{class:'tradeCardHead'},h('h3',{},'Карточка сделки'),close),
  canvas,h('div',{class:'seg',role:'group','aria-label':'Фон карточки'},...themes),legacy?h('label',{},'Плечо не сохранено. Для расчёта в % укажите его только для этой карточки.',manual):null,
  h('div',{class:'seg',role:'group','aria-label':'Единицы PnL'},money,percent),status,
  h('div',{class:'btns'},save,share)));
 draw(false);d.showModal();
 art.src=t.net<0?cardArt.loss:cardArt.profit;
 Promise.all([art.decode(),logo.decode()]).then(()=>{
  loaded=true;draw(unit==='percent');
  share.hidden=!(navigator.share&&navigator.canShare?.({files:[new File([],'PeakFunded.png',{type:'image/png'})]}));
 }).catch(()=>{status.textContent='Не удалось подготовить карточку.'});
}
