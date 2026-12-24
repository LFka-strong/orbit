const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ui=fs.readFileSync('src/ui.js','utf8'),core=fs.readFileSync('src/core.js','utf8');
const part=(start,end)=>ui.slice(ui.indexOf(start),ui.indexOf(end,ui.indexOf(start)));

// Build both TP/SL forms with the real input handlers and price calculations.
function setup(){
 const nodes=new Map();
 function h(tag,props,...kids){
  const el={tag,kids,value:'',...props,validity:{badInput:false},classList:{toggle(){}},
   get valueAsNumber(){return +this.value},setAttribute(k,v){this[k]=v},
   append(...children){kids.push(...children)},replaceChildren(...children){this.kids=children},
   addEventListener(){},showModal(){}};
  if(el.id)nodes.set(el.id,el);
  return el;
 }
 const $=id=>nodes.get(id)||h('div',{id});
 const ctx={pair:{options:[],value:'BTCUSDT'},$,h,document:{},fresh:()=>true,
  addEventListener(){},setInterval(){},localStorage:{getItem:()=>null}};
 vm.runInNewContext(core+part('const usd=','function h(')+part('const form=','for(const [k,t]')+
  part('function orderField(',"$('tpsl').onchange")+ui.slice(ui.indexOf('function editLevels('))+`
  const meta=META[pair.value]={dec:2,tick:0.05};
  const q=PX[pair.value]={last:100};
  form.tpsl=true;
  function calculate(){previewLevels(100,2,meta,q)}
  editLevels({}, {sym:pair.value,side:1,entry:100,qty:2,margin:100});`,ctx);
 return $;
}

function find(node,match){
 if(match(node))return node;
 for(const child of node.kids)if(typeof child==='object'){
  const result=find(child,match);if(result)return result;
 }
}

for(const editing of [false,true])for(const key of ['tp','sl']){
 test((editing?'position':'order')+' '+key+' shows five visual ticks and keeps every intermediate step',()=>{
  const $=setup(),field=editing?find($('dialog'),e=>e.class==='levelField '+key):$('order'+key.toUpperCase());
  const scale=find(field,e=>e.class==='levelScale'),slider=find(scale,e=>e.type==='range');
  const ticks=find(scale,e=>e.class==='levelTicks'),price=$(editing?'edit-'+key:key);
  assert.deepEqual(ticks.kids.map(e=>e.kids[0]),['0%','25%','50%','75%','100%']);
  assert.ok(ticks.kids.every(e=>e.tag==='span'&&!e.on));
  assert.equal(ticks['aria-hidden'],'true');assert.equal(slider.list,undefined);
  assert.deepEqual([slider.min,slider.max,slider.step],[0,100,1]);
  for(let n=0;n<=100;n++){
   slider.value=String(n);slider.oninput();
   assert.equal(+slider.value,n);
   assert.equal(+price.value,100+(key==='tp'?1:-1)*n/2);
  }
  find(field,e=>e.class==='link').on();
  assert.equal(+price.value,100);assert.equal(+slider.value,0);
 });
}
