// The site bundle, API, database, WebSockets and engine are real. Only Telegram and prices are fixtures.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const [origin,initData,adminData,ownerData]=process.argv.slice(2);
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
async function device(browser,mini,launchData=initData){
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:mini?390:1440,height:900},
    isMobile:mini,hasTouch:mini});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  page.on('request',req=>requests.push(req.url()+' '+(req.postData()||'')));
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  await page.routeWebSocket('wss://stream.bybit.com/**',ws=>ws.close());
  await page.addInitScript(({legacy,mini,initData})=>{
    if(mini)window.Telegram={WebApp:{platform:'android',isVersionAtLeast:v=>v==='6.1',initData,
      BackButton:{isVisible:false,show(){this.isVisible=true},hide(){this.isVisible=false}},
      HapticFeedback:{selectionChanged(){},notificationOccurred(){}},
      onEvent(name,fn){if(name==='backButtonClicked')window.telegramBack=fn}
    }};
    else if(!sessionStorage.seeded){
      Object.entries(legacy).forEach(([key,value])=>localStorage.setItem(key,value));
      sessionStorage.seeded='1';
    }
  },{legacy,mini,initData:launchData});
  return page;
}

async function headerNavigation(page,mini){
  const nav=page.locator(mini?'#botnav':'#topnav');
  assert.equal(await page.locator('#top #status,#top #retry').count(),0);
  assert.equal(await page.locator('#top').getByRole('button',{name:'Обновить'}).count(),0);
  await nav.locator('[data-go="stats"]').click();
  await nav.locator('[data-go="stats"][aria-current="page"]').waitFor();
  for(const width of mini?[320,390,850]:[851,1024,1201,1440,1920]){
    await page.setViewportSize({width,height:900});
    const layout=await nav.evaluate(menu=>{
      const rect=selector=>document.querySelector(selector).getBoundingClientRect();
      const brand=rect('#brand'),actions=rect('.top-actions'),bar=menu.getBoundingClientRect();
      const screen=window.innerWidth;
      return {
        offset:Math.abs((bar.left+bar.right-screen)/2),
        fits:brand.left>=0&&brand.right<=actions.left&&actions.right<=screen&&
          menu.scrollWidth<=menu.clientWidth&&[...menu.children].every(b=>b.scrollWidth<=b.clientWidth),
        between:brand.right<=bar.left&&bar.right<=actions.left
      };
    });
    assert.ok(layout.offset<=1&&layout.fits&&(mini||layout.between),width+'px '+JSON.stringify(layout));
  }
  await nav.locator('[data-go="more"]').click();
  await page.locator('#menu').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#menu').waitFor({state:'hidden'});
  await page.setViewportSize({width:mini?390:1440,height:900});
}

async function profileNavigation(page,mini){
  const nav=page.locator(mini?'#botnav':'#topnav');
  const top=page.locator('#top');
  const profile=top.getByRole('button',{name:'Профиль',exact:true});
  const bell=top.getByRole('button',{name:'Уведомления',exact:true});
  const history=page.getByRole('button',{name:'История счетов',exact:true});
  if(mini)await page.setViewportSize({width:320,height:780});
  await nav.locator('[data-go="accounts"]').click();
  await page.getByText('Ваш путь к Funded',{exact:true}).waitFor();
  assert.equal(await page.locator('.overview').getByText(/История счетов|Профиль/).count(),0);
  const unread=await bell.getAttribute('data-n');
  const left=await bell.boundingBox(),right=await profile.boundingBox();
  assert.ok(left.x+left.width<=right.x&&right.x<=left.x+left.width+16);
  await profile.click();
  await history.waitFor();
  assert.equal(await page.locator('.desk-link').count(),0);
  await history.click();
  await page.getByText('Закрытых счетов пока нет.').waitFor();
  assert.equal(await bell.getAttribute('data-n'),unread);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
  if(mini){
    assert.ok(await page.evaluate(()=>Telegram.WebApp.BackButton.isVisible));
    await page.evaluate(()=>window.telegramBack());
  }else await page.goBack();
  await history.click();
  await page.getByRole('button',{name:'← В профиль'}).click();
  await page.getByRole('heading',{name:'Профиль',exact:true}).waitFor();
  await bell.click();
  await page.getByRole('heading',{name:'Уведомления',exact:true}).waitFor();
  await profile.click();
  await history.waitFor();
  if(mini)await page.setViewportSize({width:390,height:900});
  await nav.locator('[data-go="accounts"]').click();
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
    await headerNavigation(web,false);
    await headerNavigation(mini,true);
    console.log('HEADER_OK centered menu, actions and mobile navigation');
    await profileNavigation(web,false);
    await profileNavigation(mini,true);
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
    const inspector=await device(browser,true,adminData);
    await inspector.goto(origin);
    await inspector.getByText('Активных счетов нет').waitFor();
    await inspector.locator('#profileBtn').click();
    await inspector.getByRole('button',{name:'Админка'}).click();
    const commandCount=()=>requests.filter(url=>url.includes('/trading/commands')).length;
    const beforeMonitor=commandCount();
    await inspector.locator('.dash-positions').click();
    const group=inspector.locator('.live-account').filter({hasText:'TG ID 61001'});
    const row=group.locator('tbody tr');
    await row.waitFor();
    assert.match(await row.innerText(),/BTC\/USDT/);
    assert.equal(await row.locator('[data-label="Плечо"]').textContent(),'2×');
    assert.equal(await row.locator('[data-label="TP"]').textContent(),'110');
    assert.match(await row.locator('[data-label="Маржа"]').textContent(),/500,00/);
    assert.match((await group.innerText()).replace(/\s/g,''),/1249,45/);
    for(const width of [1440,320]){
      await inspector.setViewportSize({width,height:820});
      assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await row.locator('.live-pair').click();
    const chosen=inspector.locator('.person-list [aria-pressed=true]');
    assert.ok((await chosen.innerText()).includes(account.id.slice(0,8)));
    await inspector.evaluate(()=>window.telegramBack());
    await row.waitFor();
    const endpoint='**/api/trading/admin/positions';
    await inspector.route(endpoint,r=>r.fulfill({status:503}));
    await inspector.getByText(/Нет связи · повторяем/).waitFor();
    assert.ok(await row.isVisible());
    cycle(105);
    await inspector.unroute(endpoint);
    await inspector.getByText('Данные актуальны').waitFor();
    await row.locator('[data-label="Плавающий PnL"]').filter({hasText:'+$50,00'}).waitFor();
    assert.equal(commandCount(),beforeMonitor);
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
    await group.waitFor({state:'detached'});
    assert.equal(commandCount(),beforeMonitor);
    await inspector.evaluate(()=>window.telegramBack());
    console.log('POSITIONS_OK marks, risk, account, widths, offline, recovery, TP, read-only');
    const dashboard=inspector.locator('.dash-counts');
    await dashboard.waitFor();
    assert.match(await dashboard.innerText(),/Сейчас онлайн/);
    const systemApi='**/api/trading/admin/system';
    cycle(100);
    await inspector.locator('.dash-system').click();
    const services=inspector.locator('.sys-services');
    await services.waitFor();
    assert.match(await services.innerText(),/PostgreSQL/);
    await inspector.locator('.sys-market').getByText('Подключено',{exact:true}).waitFor();
    await inspector.locator('.sys-backup').waitFor();
    await inspector.locator('.sys-resources').waitFor();
    for(const width of [1440,320]){
      await inspector.setViewportSize({width,height:820});
      assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await inspector.route(systemApi,route=>route.fulfill({status:503,json:{detail:'database unavailable'}}));
    await inspector.locator('.desk-refresh').click();
    await inspector.getByText('PostgreSQL недоступна',{exact:true}).waitFor();
    assert.equal(await services.count(),0);
    await inspector.unroute(systemApi);
    await services.waitFor();
    await inspector.evaluate(()=>window.telegramBack());
    await dashboard.waitFor();
    assert.equal(commandCount(),beforeMonitor);
    console.log('SYSTEM_OK admin read-only, narrow viewport, DB failure and auto-recovery');
    await inspector.locator('.dash-reviews').click();
    await inspector.locator('.review-list tr').filter({hasText:'61515'}).first().getByRole('button').click();
    await inspector.locator('.review-compare').waitFor();
    assert.equal(await inspector.locator('.review-edit').count(),0);
    assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    await inspector.locator('.review-source').click();
    await inspector.locator('.desk-trades').getByText('ETH/USDT').waitFor();
    await inspector.evaluate(()=>window.telegramBack());
    await dashboard.waitFor();
    assert.equal(commandCount(),beforeMonitor);
    console.log('REVIEW_OK read-only admin, narrow viewport, journal source');
    const controls=inspector.locator('.dash-controls');
    for(const period of ['День','Неделя','Месяц']){
      await controls.getByRole('button',{name:period,exact:true}).click();
      await controls.getByRole('button',{name:period,pressed:true}).waitFor();
      assert.match(await controls.innerText(),/МСК/);
      for(const width of [1440,320]){
        await inspector.setViewportSize({width,height:820});
        assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
      }
    }
    await inspector.getByRole('button',{name:'Регистрации',exact:true}).click();
    await inspector.getByRole('button',{name:'Закрытия',exact:true}).click();
    await controls.getByRole('button',{name:'Предыдущий период'}).click();
    await controls.getByRole('button',{name:'Следующий период',disabled:false}).click();
    await dashboard.waitFor();
    await inspector.locator('.dash-users').click();
    const search=inspector.getByRole('searchbox');
    await search.fill('61001');
    await search.press('Enter');
    await inspector.waitForFunction(()=>document.querySelectorAll('.desk-user').length===1);
    await inspector.locator('.desk-user').click();
    const summary=inspector.locator('.person-summary');
    await summary.waitFor();
    assert.equal(await inspector.locator('.admin-ops').count(),0);
    assert.match(await summary.innerText(),/780,00/);
    assert.doesNotMatch(await summary.innerText(),/Нет данных/);
    const cardTabs=inspector.locator('.person-tabs');
    const metrics=inspector.locator('.person-metrics');
    await inspector.locator('.person-report .curve').waitFor();
    await again.locator('#topnav [data-go="stats"]').click();
    const traderStats=again.locator('.six .kpi b');
    await traderStats.first().waitFor();
    const personal=await traderStats.allTextContents();
    assert.equal(personal.length,6);
    const adminValues=await metrics.locator('.desk-two').evaluateAll(nodes=>nodes.map(el=>el.firstChild.textContent));
    assert.deepEqual(adminValues.slice(1),[personal[2],personal[3],personal[5]]);
    assert.equal(adminValues[1],'100.0%');
    assert.equal(adminValues[2],'—');
    for(const width of [1440,320]){
      await inspector.setViewportSize({width,height:820});
      assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await cardTabs.getByText('Баланс',{exact:true}).click();
    const wallet=inspector.locator('.person-wallet');
    await wallet.waitFor();
    assert.match(await wallet.innerText(),/Покупка челленджа/);
    assert.match(await wallet.innerText(),/Стартовый баланс/);
    await cardTabs.getByText('Счета',{exact:true}).click();
    await inspector.getByRole('button',{name:'1 неделя',exact:true}).click();
    await inspector.getByRole('button',{name:'1 неделя',pressed:true}).waitFor();
    await inspector.getByRole('button',{name:'Сделки счёта →'}).click();
    console.log('PROFILE_OK account, wallet, trader metrics, responsive, journal');
    const trade=inspector.locator('.desk-trades tbody tr');
    await trade.waitFor();
    assert.match(await trade.innerText(),/BTC\/USDT/);
    assert.match(await trade.locator('[data-label="При открытии"]').textContent(),/^10 BTC/);
    assert.equal(await trade.locator('[data-label="Вход, ср."]').textContent(),'100');
    assert.equal(await trade.locator('[data-label="Выход"]').textContent(),'110');
    assert.match(await trade.locator('[data-label="Чистый PnL"]').textContent(),/99,23/);
    for(const width of [1440,320]){
      await inspector.setViewportSize({width,height:820});
      assert.ok(await inspector.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await inspector.evaluate(()=>window.telegramBack());
    assert.equal(await search.inputValue(),'61001');
    await inspector.evaluate(()=>window.telegramBack());
    await dashboard.waitFor();
    console.log('DASHBOARD_OK periods, activity, responsive layout, directory and back');
    assert.equal(await inspector.locator('.dash-access').count(),0);
    const owner=await device(browser,true,ownerData);
    await owner.goto(origin);
    await owner.getByText('Активных счетов нет').waitFor();
    await owner.locator('#profileBtn').click();
    await owner.locator('.desk-link').click();
    assert.equal(await inspector.locator('.dash-finance').count(),0);
    await owner.locator('.dash-finance').click();
    await owner.getByRole('button',{name:'Покупки',exact:true}).click();
    await owner.locator('.fin-list tr').filter({hasText:'61001'}).first().waitFor();
    for(const width of [1440,320]){
      await owner.setViewportSize({width,height:820});
      assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await owner.evaluate(()=>window.telegramBack());
    await owner.setViewportSize({width:1440,height:900});
    console.log('FINANCE_OK owner purchases, narrow viewport, admin excluded');
    await owner.locator('.dash-access').click();
    const staff=owner.locator('.access-table tbody tr').filter({hasText:'61002'});
    const setRole=async role=>{
      await staff.locator('.access-edit').click();
      await owner.getByLabel('Новая роль').selectOption(role);
      await owner.getByLabel('Причина').selectOption('review');
      await owner.getByRole('button',{name:'Проверить',exact:true}).click();
      await owner.locator('.access-confirm').click();
      await owner.getByText(/Доступ обновлён/).waitFor();
    };
    await inspector.locator('.dash-positions').click();
    await inspector.locator('.live-bar').waitFor();
    await setRole('support');
    await inspector.locator('.live-bar').waitFor({state:'detached'});
    await inspector.locator('.desk-link').click();
    await inspector.getByLabel('Telegram ID пользователя').fill('61001');
    await inspector.getByRole('button',{name:'Найти',exact:true}).click();
    const support=inspector.locator('.access-table');
    assert.ok((await support.innerText()).includes(account.id.slice(0,8)));
    assert.doesNotMatch(await support.innerText(),/Баланс|PnL|\$/);
    await setRole('none');
    await inspector.getByRole('heading',{name:'Профиль',exact:true}).waitFor();
    assert.equal(await inspector.locator('.desk-link,.access-table').count(),0);
    await owner.getByRole('button',{name:'Журнал действий'}).click();
    await owner.getByLabel('Пользователь',{exact:true}).fill('61002');
    await owner.getByRole('button',{name:'Применить'}).click();
    await owner.locator('.access-table tbody tr').filter({hasText:'Отзыв'}).waitFor();
    for(const width of [1440,320]){
      await owner.setViewportSize({width,height:820});
      assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await owner.evaluate(()=>window.telegramBack());
    await owner.locator('.dash-users').click();
    await owner.locator('.desk-user').filter({hasText:'61002'}).click();
    const operations=owner.locator('.admin-ops');
    await operations.locator('summary').click();
    await operations.getByLabel('Действие').selectOption('adjust');
    await operations.getByLabel('Сумма в USD').fill('12,50');
    await operations.getByLabel('Причина').selectOption('testing');
    await operations.getByRole('button',{name:'Проверить',exact:true}).click();
    const review=operations.locator('.access-review');
    assert.match(await review.innerText(),/61002/);
    assert.ok((await review.innerText()).includes('$1000,00 → $1012,50'));
    const changes=()=>requests.filter(r=>r.includes('/61002/operations')).length;
    assert.equal(changes(),0);
    for(const width of [1440,320]){
      await owner.setViewportSize({width,height:820});
      assert.ok(await owner.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
    }
    await review.locator('.ops-confirm').evaluate(b=>{b.click();b.click()});
    await owner.locator('.person-summary').filter({hasText:/1\s?012,50/}).waitFor();
    assert.equal(changes(),1);
    await owner.locator('.person-tabs').getByText('Баланс',{exact:true}).click();
    await owner.locator('.person-wallet').getByText('Коррекция владельцем').waitFor();
    console.log('OPERATIONS_OK owner confirmation, double click, wallet, responsive form');
    await owner.close();
    console.log('ROLES_OK owner, admin, support, revocation during live monitoring, audit');
    await inspector.close();
    console.log('ADMIN_BROWSER_OK role, search, offline trade, PnL, widths, Mini App back');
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
