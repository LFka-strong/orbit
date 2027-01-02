// Высота всей рабочей области вместе с осцилляторами и шкалой времени.
// Оставляем место для навигации и вкладок под графиком даже в узком окне.
function chartHeightLimits(width,height,panes){
 const mobile=width<=850;
 const max=Math.max(200,height-(mobile?200:164));
 const min=Math.min(max-36,Math.max(150,Math.min(220,Math.round(height*.28)))+panes*64);
 const standard=(mobile?Math.max(340,Math.round(height*.52)):Math.max(440,height-330))+panes*OSC;
 return {min,max,standard:Math.min(max,standard)};
}

const chartHeight=(()=>{
 const heightText=globalThis.tr??(key=>key);
 const work=$('work'),handle=$('chartResize'),root=document.documentElement;
 let panes=0,limits,height,gesture=null,tap=null;
 function apply(value){
  const wanted=Number.isFinite(value)?value:limits.standard;
  height=Math.max(limits.min,Math.min(limits.max,Math.round(wanted)));
  work.style.setProperty('--chart-height',height+'px');
  handle.setAttribute('aria-valuenow',height);
  handle.setAttribute('aria-valuetext',height+' '+heightText('пикс.'));
 }
 function update(count=panes){
  panes=count;
  limits=chartHeightLimits(innerWidth,innerHeight,panes);
  handle.setAttribute('aria-valuemin',limits.min);
  handle.setAttribute('aria-valuemax',limits.max);
  // Сужение окна ограничивает отображение, не перезаписывая предпочтение.
  apply(CH.height);
  return height;
 }
 function save(){
  CH.height=height;
  saveCH();
 }
 function reset(){
  delete CH.height;
  apply(null);
  saveCH();
  tap=null;
 }
 function end(commit){
  if(!gesture)return;
  const {id,height:initial}=gesture;
  gesture=null;
  root.classList.remove('sizingChart');
  if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
  if(commit&&height!==initial)save();
  else apply(CH.height);
 }
 handle.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||gesture||drag||isFull())return;
  e.preventDefault();
  handle.focus({preventScroll:true});
  handle.setPointerCapture(e.pointerId);
  gesture={id:e.pointerId,y:e.clientY,height,moved:false};
  root.classList.add('sizingChart');
 };
 handle.onpointermove=e=>{
  if(gesture?.id!==e.pointerId)return;
  const dy=e.clientY-gesture.y;
  if(!gesture.moved&&Math.abs(dy)<3)return;
  gesture.moved=true;tap=null;
  apply(gesture.height+dy);
 };
 handle.onpointerup=e=>{
  if(gesture?.id!==e.pointerId)return;
  const touched=!gesture.moved&&e.pointerType!=='mouse';
  end(true);
  if(!touched)return;
  if(tap&&e.timeStamp-tap.time<400&&Math.abs(e.clientX-tap.x)<32)reset();
  else tap={time:e.timeStamp,x:e.clientX};
 };
 handle.onpointercancel=handle.onlostpointercapture=e=>{if(gesture?.id===e.pointerId)end(false)};
 handle.ondblclick=()=>{if(!gesture&&CH.height!=null)reset()};
 handle.onkeydown=e=>{
  if(gesture){
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();end(false)}
   return;
  }
  const step=e.shiftKey?50:10;
  if(e.key==='Enter'){e.preventDefault();reset();return}
  const value={ArrowUp:height-step,ArrowDown:height+step,Home:limits.min,End:limits.max}[e.key];
  if(value==null)return;
  e.preventDefault();apply(value);save();
 };
 addEventListener('blur',()=>end(false));
 addEventListener('resize',()=>{end(false);update()});
 return {update,cancel:()=>end(false)};
})();
