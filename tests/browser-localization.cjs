// Run after npm run build with playwright-core and Google Chrome installed.
// All HTML and assets come from dist. No traffic is sent to Bybit or Telegram.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const origin='https://peak.test';
async function device(browser,width,mini=false,login=false){
 const page=await browser.newPage({viewport:{width,height:900},isMobile:width<850,hasTouch:width<850});
 const errors=[];
 page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
 page.setDefaultTimeout(6000);
 if(mini)await page.addInitScript(()=>{
  window.Telegram={WebApp:{platform:'android',initData:'',isVersionAtLeast:v=>v==='6.1',
   BackButton:{isVisible:false,show(){this.isVisible=true},hide(){this.isVisible=false}},
   HapticFeedback:{selectionChanged(){},notificationOccurred(){}},
   onEvent(name,fn){if(name==='backButtonClicked')window.telegramBack=fn}}};
 });
 await page.route('**/*',route=>{
  const u=new URL(route.request().url()),symbol=u.searchParams.get('symbol'),time=Date.now();
  if(u.origin===origin){
   if(u.pathname==='/api/auth/session')return route.fulfill({json:{enabled:login,profile:null}});
   if(u.pathname==='/'||u.pathname.startsWith('/assets/'))
    return route.fulfill({path:path.join('dist',u.pathname==='/'?'index.html':u.pathname)});
  }
  if(u.host==='api.bybit.com'){
   const instrument={symbol,status:'Trading',contractType:'LinearPerpetual',settleCoin:'USDT',
    priceFilter:{tickSize:'0.01'},lotSizeFilter:{qtyStep:'0.001',minOrderQty:'0.001'}};
   const candles=Array.from({length:200},(_,i)=>[Math.floor(time/60000)*60000-i*60000,100,101,99,100,50]);
   const list=u.pathname.endsWith('/instruments-info')?[instrument]:candles;
   return route.fulfill({json:{retCode:0,time,result:{symbol,list}},headers:{'Access-Control-Allow-Origin':'*'}});
  }
  return route.abort();
 });
 await page.routeWebSocket('**/*',ws=>ws.onMessage(raw=>{
  const {op,req_id,args}=JSON.parse(raw);
  if(op!=='subscribe')return;
  ws.send(JSON.stringify({op,req_id,success:true}));
  if(req_id==='feed'){
   const tick=()=>args.forEach(topic=>ws.send(JSON.stringify({topic,type:'snapshot',ts:Date.now(),
    data:{lastPrice:'100.00',bid1Price:'99.99',ask1Price:'100.01',turnover24h:'110000',price24hPcnt:'0.014',fundingRate:'0.0001'}})));
   tick();
   const timer=setInterval(tick,2000).unref();
   ws.onClose(()=>clearInterval(timer));
  }
 }));
 await page.goto(origin);
 await page.locator('#page').waitFor();
 return {page,errors};
}
async function setLanguage(page,lang){
 await page.locator('#language').click();
 await Promise.all([page.waitForEvent('load'),page.locator('#languageMenu [lang="'+lang+'"]').click()]);
 await page.waitForFunction(l=>document.documentElement.lang===l&&!document.body.inert&&document.querySelector('#page:not([hidden]),#trade:not([hidden])'),lang);
 assert.equal(await page.locator('#languageMenu [aria-checked=true]').getAttribute('lang'),lang);
 assert.equal(await page.textContent('#languageCode'),lang.toUpperCase());
 assert.equal(await page.evaluate(()=>localStorage.getItem('peak_language')),lang);
}
async function inspect(page,section){
 const result=await page.evaluate(()=>{
  const words=[];
  function scan(root){
   for(const e of root.querySelectorAll('*')){
    if(e.matches('script,style,#languageMenu [lang=ru]'))continue;
    for(const n of e.childNodes)if(n.nodeType===3)words.push(n.data);
    for(const attr of ['aria-label','title','placeholder','aria-valuetext','alt'])words.push(e.getAttribute(attr));
    if(e.shadowRoot)scan(e.shadowRoot);
   }
  }
  scan(document.body);
  return {russian:[...new Set(words.filter(w=>/[а-яё]/i.test(w)))],
   overflow:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)};
 });
 assert.deepEqual(result.russian,[],section+' '+JSON.stringify(result.russian));
 assert.equal(result.overflow,0,section+' horizontal overflow');
}
async function header(page,widths){
 for(const width of widths){
  await page.setViewportSize({width,height:900});
  const fits=await page.evaluate(()=>{
   const rect=selector=>document.querySelector(selector).getBoundingClientRect();
   const brand=rect('#brand'),actions=rect('.top-actions'),nav=document.querySelector(innerWidth<=850?'#botnav':'#topnav');
   const bar=nav.getBoundingClientRect();
   return brand.left>=0&&brand.right<=actions.left&&actions.right<=innerWidth&&
    nav.scrollWidth<=nav.clientWidth&&[...nav.children].every(b=>b.scrollWidth<=b.clientWidth)&&
    (innerWidth<=850||brand.right<=bar.left&&bar.right<=actions.left);
  });
  assert.ok(fits,'header overflow at '+width);
  const trigger=page.locator('#language');
  await trigger.click();
  const box=await page.locator('#languageMenu').boundingBox();
  assert.ok(box&&box.x>=0&&box.x+box.width<=width&&box.y+box.height<=900,'language menu at '+width);
  const checked=page.locator('#languageMenu [aria-checked=true]');
  assert.equal(await checked.count(),1);
  assert.equal(await checked.evaluate(e=>document.activeElement===e),true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#languageMenu :focus').getAttribute('aria-checked'),'false');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  assert.equal(await trigger.evaluate(e=>document.activeElement===e),true);
 }
}
async function journey(browser,width,mini){
 const {page:p,errors}=await device(browser,width,mini);
 const nav=selector=>p.locator((width<=850?'#botnav':'#topnav')+' [data-go="'+selector+'"]');
 const menu=async item=>{await nav('more').click();await p.locator('#menu [data-item="'+item+'"]').click()};
 await p.getByText('Активных счетов нет').waitFor();
 const widths=width<=850?[320,360,375,390,430,850,width]:[851,900,960,1024,1200,1201,1440,1920,width];
 await header(p,widths);
 await setLanguage(p,'en');
 await p.getByText('No active accounts').waitFor();
 await header(p,widths);
 await inspect(p,'Overview');
 if(mini){
  await p.locator('#language').click();
  await p.waitForFunction(()=>Telegram.WebApp.BackButton.isVisible);
  await p.evaluate(()=>window.telegramBack());
  await p.locator('#languageMenu').waitFor({state:'hidden'});
  await p.waitForFunction(()=>!Telegram.WebApp.BackButton.isVisible);
 }
 await menu('new');
 await inspect(p,'New challenge');
 await p.reload();
 await p.getByRole('button',{name:'Open account',exact:true}).waitFor();
 assert.equal(await p.getAttribute('html','lang'),'en');
 if(mini)assert.ok(await p.evaluate(()=>document.body.classList.contains('tg')));
 await p.waitForFunction(()=>document.querySelector('#price').textContent!=='—');
 await p.getByRole('button',{name:'Open account',exact:true}).click();
 await p.locator('#trade').waitFor();
 await p.waitForFunction(()=>document.querySelector('#sizeOut').textContent.includes('BTC'));
 await inspect(p,'Trade');
 await p.locator('#tpsl').check();
 await p.locator('#tp').fill('90');
 await p.locator('#orderError').getByText(/Take profit/).waitFor();
 await inspect(p,'Invalid TP');
 await p.locator('#tpsl').uncheck();
 await p.locator('#submit').click();
 await p.locator('#rows').getByRole('button',{name:'Close',exact:true}).waitFor();
 await inspect(p,'Positions');
 await p.locator('#rows').getByRole('button',{name:'Close',exact:true}).click();
 await inspect(p,'Close');
 await p.getByRole('button',{name:'100%',exact:true}).click();
 await p.locator('[data-tab=hist]').click();
 await p.locator('.shareTrade').click();
 await inspect(p,'History and trade card');
 const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#dialog .cardActions button').first().click()]);
 assert.match(download.suggestedFilename(),/\.png$/);
 const png=fs.readFileSync(await download.path());
 assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
 await p.keyboard.press('Escape');
 for(const view of ['accounts','stats','tours']){
  await nav(view).click();
  await inspect(p,view);
  if(view==='stats'){
   await p.locator('.gauge').getByText('trade',{exact:true}).waitFor();
   assert.ok(await p.locator('.dayRanges button').evaluateAll(buttons=>
    buttons.length===4&&buttons.every(b=>b.scrollWidth<=b.clientWidth)));
  }
 }
 for(const item of ['certs','rules','records','notes','profile']){
  await menu(item);
  await inspect(p,item);
 }
 await p.getByRole('button',{name:'Account history'}).click();
 await inspect(p,'Account history');
 await setLanguage(p,'ru');
 await p.getByText('Закрытых счетов пока нет.').waitFor();
 await nav('trade').click();
 await p.locator('[data-tab=hist]').click();
 await p.getByText('Вручную',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Passed',width,mini?'Mini App':'browser',png.length,'bytes');
 await p.close();
}
async function serverProfile(browser){
 const {page:p,errors}=await device(browser,390,true,true);
 const profile={telegramId:'42',name:'Обзор',balance:1000};
 await p.route(origin+'/api/auth/session',route=>route.fulfill({json:{enabled:true,profile}}));
 let live;
 const snapshot={telegramId:'42',accounts:[],wallet:1000,certs:[],payouts:[],name:profile.name,
  chart:{v:1,inds:[],draw:{}},settingsVersion:1,preferences:{pair:'BTCUSDT'}};
 const update=(version,text)=>live.send(JSON.stringify({...snapshot,version,notes:[
  {id:version,kind:'info',t:Date.now(),text,read:true}
 ]}));
 await p.routeWebSocket('wss://peak.test/api/sync/live',ws=>{
  live=ws;
  update(1,'Счёт Базовый · $25K открыт');
 });
 await setLanguage(p,'en');
 await p.locator('#banner').waitFor({state:'hidden'});
 await p.locator('#profileBtn').click();
 await p.getByRole('heading',{name:profile.name,exact:true}).waitFor();
 assert.equal(await p.locator('#page input').inputValue(),profile.name);
 await p.locator('#bell').click();
 await p.getByText('Account opened — Basic · $25K').waitFor();
 update(2,'Заявка исполнена: BTC лонг');
 await p.getByText('Order filled — BTC long').waitFor();
 await inspect(p,'Live update');
 // Exercise both a rejected purchase and a lost acknowledgment. All requests
 // stay inside this mock profile. An accepted POST must never be resubmitted.
 let accepted=false;
 const requests=[];
 await p.route(origin+'/api/trading/commands**',route=>{
  const method=route.request().method();
  requests.push(method);
  if(accepted&&method==='POST')return route.fulfill({status:202,json:{result:null}});
  return route.fulfill({status:503,json:{detail:'trading unavailable'}});
 });
 await p.locator('#botnav [data-go=more]').click();
 await p.locator('#menu [data-item=new]').click();
 const open=p.getByRole('button',{name:'Open account',exact:true});
 await open.click();
 await p.locator('#toast').getByText(/Challenge not opened/).waitFor();
 assert.deepEqual(requests,['POST']);
 accepted=true;
 await open.click();
 await p.locator('#toast').getByText(/Check your account before trying again/).waitFor();
 assert.deepEqual(requests,['POST','POST','GET']);
 await p.locator('#bell').click();
 await setLanguage(p,'ru');
 await p.getByText('Счёт Базовый · $25K открыт').waitFor();
 assert.deepEqual(errors,[]);
 await p.close();
}
async function run(){
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const {page,errors}=await device(browser,320,false,true);
  await page.getByText('Войти через Telegram').waitFor();
  await setLanguage(page,'en');
  await page.getByText('Sign in with Telegram').waitFor();
  await inspect(page,'Sign in');
  assert.deepEqual(errors,[]);
  await page.close();
  await serverProfile(browser);
  for(const [width,mini] of [[1440,false],[320,false],[390,true]])await journey(browser,width,mini);
 }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1});
