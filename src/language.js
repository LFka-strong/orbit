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
const languageSelect=document.getElementById('language');
for(const [code,{name}] of Object.entries(I18n.languages)){
 const option=new Option(name,code,false,code===I18n.lang);
 option.lang=code;
 languageSelect.add(option);
}
document.getElementById('languageCode').textContent=I18n.lang.toUpperCase();
languageSelect.onchange=()=>I18n.change(languageSelect.value,S.view);
