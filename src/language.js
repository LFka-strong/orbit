// Only walk the original static markup, before data or user names are rendered.
document.documentElement.lang=I18n.lang;
if(I18n.lang!=='ru'){
 const nodes=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 while(nodes.nextNode()){
  const node=nodes.currentNode;
  if(node.parentElement.tagName!=='SCRIPT'&&node.data.trim())node.data=tr(node.data);
 }
 for(const attr of ['aria-label','title','placeholder'])
  for(const el of document.body.querySelectorAll('['+attr+']'))el.setAttribute(attr,tr(el.getAttribute(attr)));
}
// Use the same popup and dismissal behavior as the other header menus.
function initLanguageMenu(){
 const trigger=$('language'),menu=$('languageMenu');
 $('languageCode').textContent=I18n.lang.toUpperCase();
 trigger.setAttribute('aria-label',tr('Язык')+' · '+I18n.languages[I18n.lang].name);
 for(const [code,{name}] of Object.entries(I18n.languages)){
  menu.append(h('button',{type:'button',lang:code,role:'menuitemradio',tabIndex:-1,
   'aria-checked':String(code===I18n.lang),on:()=>{
    closeMenu(true);
    I18n.change(code,S.view);
   }},name));
 }
 function open(){
  toggleMenu(trigger,menu);
  if(!menu.hidden)menu.querySelector('[aria-checked=true]').focus({preventScroll:true});
 }
 trigger.onclick=open;
 trigger.onkeydown=e=>{
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
  e.preventDefault();e.stopPropagation();
  open();
 };
 menu.onkeydown=e=>{
  if(e.key==='Tab')closeMenu(true);
  if(e.key==='Home'||e.key==='End'){
   e.preventDefault();
   (e.key==='Home'?menu.firstElementChild:menu.lastElementChild).focus();
  }
 };
}
