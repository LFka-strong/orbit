// The site bundle, API, database, WebSockets and engine are real. Only Telegram and prices are fixtures.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const [origin,initData]=process.argv.slice(2);
assert.match(origin,/^https:\/\/127\.0\.0\.1:\d+$/);
const cycle=price=>execFileSync(process.execPath,['backend/engine/test-cycle.cjs',String(price)],{stdio:'inherit'});
const legacy={
  orbit_v1:JSON.stringify({v:1,view:'accounts',name:'OLD_USER_91',active:'OLD_ID_91',wallet:77777,
    accounts:[{id:'OLD_ID_91',plan:'base',size:50000,status:'active',stage:0,bal:50123,positions:[],orders:[]}]}),
  orbit_chart_v1:JSON.stringify({v:1,frame:'60',inds:[],draw:{BTCUSDT:[{type:'text',id:'legacy',text:'OLD_DRAW_91',p:[{t:0,p:1}]}]}})
};
const unchanged=async page=>assert.deepEqual(await page.evaluate(keys=>
  Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)])),Object.keys(legacy)),legacy);
const accounts=page=>page.evaluate(async()=> {
  const res=await fetch('/api/trading/accounts');
  if(!res.ok)throw Error('accounts HTTP '+res.status);
  return res.json();
});
const errors=[],requests=[];
async function device(browser,mini){
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:mini?390:1440,height:900},
    isMobile:mini,hasTouch:mini});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.on('request',req=>requests.push(req.url()+' '+(req.postData()||'')));
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  await page.routeWebSocket('wss://stream.bybit.com/**',ws=>ws.close());
  await page.addInitScript(({legacy,mini,initData})=>{
    if(mini)window.Telegram={WebApp:{platform:'android',isVersionAtLeast:()=>false,initData}};
    else if(!sessionStorage.seeded){
      Object.entries(legacy).forEach(([key,value])=>localStorage.setItem(key,value));
      sessionStorage.seeded='1';
    }
  },{legacy,mini,initData});
  return page;
}

async function drill(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const web=await device(browser,false);
    await web.goto(origin);
    await web.getByText(/Старые счета и настройки/).waitFor();
    await unchanged(web);
    await web.getByRole('button',{name:'Войти через Telegram'}).click();
    await web.getByText(/ID 61001/).waitFor();
    await web.locator('#banner').waitFor({state:'hidden'});
    assert.deepEqual(await accounts(web),[]);
    await unchanged(web);
    const mini=await device(browser,true);
    await mini.goto(origin);
    await mini.getByText('Активных счетов нет').waitFor();
    await mini.locator('#banner').waitFor({state:'hidden'});
    cycle(100);
    await web.locator('#topnav [data-go="accounts"]').click();
    await web.locator('#page').getByRole('button',{name:/Новый челлендж/}).click();
    const accepted=web.waitForResponse(r=>r.url().endsWith('/trading/commands'));
    await web.getByRole('button',{name:'Открыть счёт',exact:true}).click();
    assert.equal((await accepted).status(),202);
    cycle(100);
    await mini.locator('.overview-balance').waitFor();
    const [account]=await accounts(mini);
    assert.equal(account.size,25000);
    assert.deepEqual(await accounts(web),[account]);
    await web.locator('#trade').waitFor();
    const order=await web.evaluate(async id=>{
      const response=await fetch('/api/trading/commands',{method:'POST',
        headers:{'Content-Type':'application/json','X-Peak-Profile':'61001'},
        body:JSON.stringify({request_id:crypto.randomUUID(),action:'order',account_id:id,
          sym:'BTCUSDT',type:'market',side:1,margin:500,lev:2,tp:110})});
      return response.status;
    },account.id);
    assert.equal(order,202);
    cycle(100);
    await web.waitForFunction(()=>document.querySelector('#nPos').textContent==='1');
    assert.equal((await accounts(mini))[0].positions.length,1);
    await unchanged(web);
    await web.close();await mini.close();
    cycle(111);
    const again=await device(browser,false);
    await again.goto(origin);
    await again.getByRole('button',{name:'Войти через Telegram'}).click();
    await again.getByText(/ID 61001/).waitFor();
    await again.locator('#banner').waitFor({state:'hidden'});
    const restored=await accounts(again);
    assert.equal(restored.length,1);
    assert.equal(restored[0].id,account.id);
    assert.equal(restored[0].positions.length,0);
    assert.equal(restored[0].bal.toFixed(2),'25099.23');
    await again.route('**/api/auth/session',route=>route.fulfill({status:503}));
    await again.reload();
    await again.getByRole('button',{name:'Повторить проверку'}).waitFor();
    assert.equal(await again.locator('#trade').isVisible(),false);
    await unchanged(again);
    assert.doesNotMatch(requests.join('\n'),/OLD_(ID|USER|DRAW)_91|77777/);
    assert.deepEqual(errors,[]);
    console.log('CUTOVER_BROWSER_OK web + Mini App, legacy isolated, offline TP, re-login, API outage');
  } finally {await browser.close()}
}
drill().catch(error=>{console.error(error);process.exitCode=1});
