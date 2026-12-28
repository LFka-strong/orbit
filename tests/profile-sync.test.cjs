const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=['core','sync'].map(f=>fs.readFileSync('src/'+f+'.js','utf8')).join('\n');

function device(){
 const writes=[],sent=[],sockets=[],timers=new Map(),settings=[];
 let reloads=0;
 const ctx={URL,AbortSignal,structuredClone,crypto:require('node:crypto'),pair:{options:[],value:'BTCUSDT'},
  location:{href:'https://peak.test/',protocol:'https:',reload(){reloads++}},
  document:{body:{}},$:()=>({close(){},replaceChildren(){}}),closeMenu(){},go(){},render(){},toast(){},
  localStorage:{getItem:()=>JSON.stringify({v:1,wallet:99,name:'local'}),setItem:(k,v)=>writes.push(v)},
  Chart:{replaceSettings:data=>settings.push(data),settings:()=>({v:1,inds:[],draw:{}})},
  addEventListener(){},setInterval(){},clearTimeout:id=>timers.delete(id),
  setTimeout(fn,ms){if(ms===500&&fn.name!=='open')return queueMicrotask(fn);timers.set(fn,ms);return fn},
  WebSocket:class{
   constructor(url){assert.equal(url.href,'wss://peak.test/api/sync/live');sockets.push(this)}
   sendFrame(frame){this.onmessage({data:JSON.stringify(frame)})}
   close(){this.closed=true}
  },
  async fetch(path,options){
   sent.push({path,body:JSON.parse(options.body),headers:options.headers});
   if(sent.length===1)throw Error('response lost');
   return {ok:true,json:async()=>({result:{ok:true}})};
  }};
 vm.runInNewContext(source+`
   let showHist=false,rowsSig='',pressing=false;
   ProfileSync.enter({telegramId:'42'});
   globalThis.api={state:()=>S,profile:ProfileSync,save,clock,onPrice,submitOrder,setLevels};
 `,ctx);
 return {...ctx.api,writes,sent,sockets,settings,reloads:()=>reloads,
  reconnect:()=>[...timers.keys()].find(f=>f.name==='open')()};
}
function frame(version,extra={}){
 return {version,base:null,settingsVersion:0,preferences:{},chart:{},telegramId:'42',
  wallet:900,name:'Server',notes:[],certs:[],payouts:[],
  accounts:[{id:'a',status:'active',clock:100,positions:[{id:'p',sym:'BTCUSDT',tp:105,side:1}],
   orders:[],curve:[[50,1],[100,2]],hist:[{net:5}],balanceLog:[[50,100]]}],...extra};
}

test('repeated, late and missing frames, reconnect and profile switch',()=>{
 const d=device(),[ws]=d.sockets;
 assert.equal(d.state().wallet,0);
 ws.sendFrame(frame(5));
 const a=d.state().accounts[0],p=a.positions[0];
 ws.sendFrame(frame(5,{wallet:0}));ws.sendFrame(frame(4,{wallet:1}));
 assert.equal(d.state().wallet,900);
 ws.sendFrame(frame(10,{base:5,accounts:[{id:'a',clock:150,status:'active',orders:[],
  positions:[{id:'p',tp:115}],curve:[[100,3],[150,4]]}]}));
 assert.equal(d.state().accounts[0].positions[0],p);
 assert.equal(p.tp,115);
 assert.deepEqual([...a.curve].map(point=>point[1]),[1,3,4]);
 assert.equal(a.hist[0].net,5);
 ws.sendFrame(frame(12,{base:11,wallet:300}));
 assert.ok(ws.closed&&d.profile.status());
 d.reconnect();
 const second=d.sockets[1];
 second.sendFrame(frame(13,{wallet:230}));
 ws.sendFrame(frame(14,{wallet:400}));
 assert.equal(d.state().wallet,230);
 assert.equal(d.profile.status(),'');
 second.sendFrame(frame(15,{telegramId:'77'}));
 assert.equal(d.reloads(),1);
 assert.equal(d.state().accounts.length,0);
 assert.equal(d.writes.length,0);
});

test('server accounts do not run local stops/clock or save, lost HTTP response reuses the same id',async()=>{
 const d=device(),[ws]=d.sockets;
 ws.sendFrame(frame(1));
 const a=d.state().accounts[0],before=JSON.stringify(a);
 d.clock(90000000);d.onPrice('BTCUSDT',200);d.save();
 const order={sym:'BTCUSDT',type:'market',side:1,price:123,margin:50,lev:2};
 const first=d.submitOrder(a,order);
 assert.ok(await d.submitOrder(a,order));
 assert.equal(await first,null);
 assert.equal(d.sent.length,2);
 assert.equal(d.sent[0].body.request_id,d.sent[1].body.request_id);
 assert.equal(d.sent[0].headers['X-Peak-Profile'],'42');
 assert.equal('price' in d.sent[0].body,false);
 assert.equal(await d.setLevels(a,a.positions[0],150,0),null);
 assert.equal(d.sent[2].body.action,'levels');
 assert.equal(JSON.stringify(a),before);
 assert.equal(d.writes.length,0);
 ws.onclose({code:1006});
 assert.ok(await d.submitOrder(a,order));
 assert.equal(d.sent.length,3);
});
