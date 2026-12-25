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
  pair:coinOf(t.sym)+'/USDT',side:t.side>0?'Long':'Short',
  leverage:leverage?leverage.toLocaleString('ru-RU',{maximumFractionDigits:2})+'×':'—',
  manual:!recorded&&!!margin,canPercent:!!margin,art:t.net<0?'loss':'profit',
  result:value==null?'—':(value>0?'+':value<0?'−':'')+number(Math.abs(value)),
  unit:percent?'%':'USDT',entry:t.entry.toFixed(t.dec),exit:t.exit.toFixed(t.dec),date:statsWhen(t.closed)
 };
}

function tradeResult(t){
 const button=h('button',{class:'shareTrade',title:'Поделиться','aria-label':'Поделиться · '+t.sym+' · '+statsWhen(t.closed),on:()=>showTradeCard(t)});
 // Собственная иконка «Поделиться».
 button.innerHTML='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4 10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/></svg>';
 return h('span',{class:'tradeResult '+tone(t.net)},usd(t.net,true),button);
}

function paintTradeCard(canvas,art,data){
 const c=canvas.getContext('2d'),w=canvas.width,height=canvas.height;
 const scale=Math.max(w/art.naturalWidth,height/art.naturalHeight);
 const aw=art.naturalWidth*scale,ah=art.naturalHeight*scale;
 c.fillStyle='#06101c';c.fillRect(0,0,w,height);
 c.drawImage(art,(w-aw)/2,(height-ah)/2,aw,ah);
 const shade=c.createLinearGradient(0,140,0,1200);
 shade.addColorStop(0,'#03081511');shade.addColorStop(.52,'#030815ba');shade.addColorStop(1,'#030815f5');
 c.fillStyle=shade;c.fillRect(0,0,w,height);
 const left=c.createLinearGradient(0,0,w,0);
 left.addColorStop(0,'#050b19ad');left.addColorStop(.8,'#050b1900');
 c.fillStyle=left;c.fillRect(0,0,w,height);
 const white='#f2f7ff',muted='#a9bbd1',accent=data.art==='loss'?'#ff8294':'#53edbd';
 function text(s,x,y,size,color=white,weight=600,max=w-x-72){
  c.font=weight+' '+size+'px system-ui, sans-serif';c.fillStyle=color;
  c.fillText(s,x,y,max);
 }
 function line(x,y,endX,endY){
  c.beginPath();c.moveTo(x,y);c.lineTo(endX,endY);c.strokeStyle='#ffffff38';c.lineWidth=2;c.stroke();
 }
 c.fillStyle=accent;c.beginPath();c.arc(106,104,30,0,Math.PI*2);c.fill();
 c.strokeStyle=white;c.lineWidth=5;c.beginPath();c.ellipse(106,104,48,14,-.5,0,Math.PI*2);c.stroke();
 text('O R B I T',173,120,45,white,750);
 text(data.pair,72,408,92,white,750,660);
 text(data.side,76,498,48,data.side==='Long'?'#53edbd':'#ff8294');
 line(247,461,247,503);
 text(data.leverage,280,498,48);
 if(data.manual)text('вручную',470,497,32,muted);
 text('Чистый PnL',76,686,40,muted,500);
 const ratio=data.unit==='%',space=ratio?829:782;
 text(data.result,67,854,148,accent,750,space);
 const right=67+Math.min(space,c.measureText(data.result).width);
 text(data.unit,right+19,850,ratio?86:46,accent);
 line(76,980,1004,980);
 for(const [x,label,price] of [[76,'Цена входа',data.entry],[570,'Цена закрытия',data.exit]]){
  text(label,x,1064,36,muted,500);
  text(price,x,1144,54,white,650,430);
 }
 line(76,1210,1004,1210);
 text('Виртуальная сделка',76,1290,32,muted,500);
 c.textAlign='right';text(data.date,1004,1290,32,muted,500,500);c.textAlign='left';
 canvas.setAttribute('aria-label',['Orbit',data.pair,data.side,data.leverage,data.result,data.unit,'Вход '+data.entry,'Выход '+data.exit,data.date].join(' · '));
}

function showTradeCard(t){
 const d=$('dialog'),canvas=h('canvas',{width:1080,height:1350,role:'img'}),art=new Image();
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
   const png=canvas.toDataURL('image/png'),name='Orbit-'+t.sym+'-'+t.closed+'-'+unit+'.png';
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
  if(!loaded)return;
  status.textContent='';
  paintTradeCard(canvas,art,data);
  unit=asPercent?'percent':'USDT';
  save.disabled=false;
 }
 manual.oninput=()=>draw(unit==='percent');
 const close=h('button',{class:'ghost','aria-label':'Закрыть',on:()=>d.close()},'×');
 d.replaceChildren(h('section',{class:'tradeCard','aria-label':'Карточка сделки'},
  h('div',{class:'tradeCardHead'},h('h3',{},'Карточка сделки'),close),
  canvas,legacy?h('label',{},'Плечо не сохранено. Для расчёта в % укажите его только для этой карточки.',manual):null,
  h('div',{class:'seg',role:'group','aria-label':'Единицы PnL'},money,percent),status,
  h('div',{class:'btns'},save,share)));
 draw(false);d.showModal();
 art.onload=()=>{
  loaded=true;draw(percent.getAttribute('aria-pressed')==='true');
  share.hidden=!(navigator.share&&navigator.canShare?.({files:[new File([],'Orbit.png',{type:'image/png'})]}));
 };
 art.onerror=()=>{status.textContent='Не удалось загрузить фон карточки.'};
 art.src=t.net<0?cardArt.loss:cardArt.profit;
}
