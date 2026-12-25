// Шкала цены использует vertTouchDrag даже для собственного масштабирования.
// Включаем его на время касания оси, сохраняя прокрутку страницы на свечах.
(()=>{
 let previous=null;
 const finish=()=>{
  if(previous===null)return;
  chart.applyOptions({handleScroll:{vertTouchDrag:previous}});previous=null;
 };
 box.addEventListener('touchstart',event=>{
  if(event.touches.length!==1){finish();return}
  if(previous!==null)return;
  const touch=event.touches[0],rect=box.getBoundingClientRect();
  const width=chart.priceScale('right',0).width(),bottom=rect.bottom-chart.timeScale().height();
  if(width<=0||touch.clientX<rect.right-width||touch.clientX>rect.right||touch.clientY<rect.top||touch.clientY>=bottom)return;
  previous=chart.options().handleScroll.vertTouchDrag;
  chart.applyOptions({handleScroll:{vertTouchDrag:true}});
 },{capture:true,passive:true});
 box.addEventListener('touchend',event=>{if(!event.touches.length)finish()},{capture:true,passive:true});
 box.addEventListener('touchcancel',finish,{capture:true,passive:true});
 addEventListener('blur',finish);
})();
