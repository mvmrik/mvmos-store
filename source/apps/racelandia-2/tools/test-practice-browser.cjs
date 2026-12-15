// Run against test-ui-server.py, which uses a temporary database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--enable-unsafe-swiftshader']});
 try{
  const url=process.env.UI_TEST_URL||'http://127.0.0.1:2187';
  async function openPractice(page) {
   await page.goto(url);
   await page.locator('.ap-app[data-screen]').waitFor();
   await page.locator('[data-tab="team"]').click();
   await page.locator('[data-open="baku"]').click();
   await page.locator('#ap-send').waitFor();
  }
  for (const width of [1360,390]) {
   const page=await browser.newPage({viewport:{width,height:900}});
   await page.clock.install();
   await page.route('**/pub/racelandia-2/state',async route=>{
    const response=await route.fetch();
    const state=await response.json();
    Object.assign(state.practice,{starts:0,next_start:state.practice.server_time+15});
    await route.fulfill({response,json:state});
   });
   await openPractice(page);
   const meter=page.locator('[data-start-meter="practice"]');
   assert.deepEqual(await meter.evaluate(el=>({
    aboveCars:!!(el.compareDocumentPosition(el.parentElement.querySelector('.ap-trackcars')) & Node.DOCUMENT_POSITION_FOLLOWING),
    aboveRecord:!!(el.compareDocumentPosition(el.parentElement.querySelector('.ap-track-sum')) & Node.DOCUMENT_POSITION_FOLLOWING),
    fitsWidth:el.scrollWidth<=el.clientWidth
   })),{aboveCars:true,aboveRecord:true,fitsWidth:true},`Practice meter at ${width}px`);
   assert.equal(await meter.locator('[data-start-count]').textContent(),'0 / 5');
   assert.equal(await meter.locator('[data-start-slots] i').count(),5);
   assert.equal(await meter.locator('.filling').count(),1);
   assert.match(await meter.locator('.filling').evaluate(el=>getComputedStyle(el).backgroundImage),/^linear-gradient/);
   assert.equal(await meter.locator('.used').count(),4);
   assert.match(await meter.getByRole('timer').getAttribute('aria-label'),/^Next start in 0:00:/);
   assert(await page.locator('#ap-send').isDisabled());
   await page.clock.fastForward(16000);
   assert.equal(await meter.locator('[data-start-count]').textContent(),'1 / 5');
   assert.equal(await meter.locator('.available').count(),1);
   assert.match(await meter.getByRole('timer').textContent(),/^23:59:/);
   assert(await page.locator('#ap-send').isEnabled());
   await page.locator('[data-tab="driver"]').click();
   await page.locator('[data-staff-tab="academy"]').click();
   const kart=page.locator('[data-start-meter="kart"]');
   const kartCount=kart.locator('[data-start-count]');
   await kartCount.waitFor();
   assert.equal(await kartCount.textContent(),'5 / 5');
   assert.equal(await kart.locator('.available').count(),5);
   await page.close();
  }
  const page=await browser.newPage({viewport:{width:390,height:900}}),errors=[];let documents=0;
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.isNavigationRequest()&&r.frame()===page.mainFrame())documents++});
  await openPractice(page);
  assert.equal(await page.locator('#ap-laps').count(),0);
  assert.equal(await page.locator('#ap-laps-v').textContent(),'8');
  const meter=page.locator('[data-start-meter="practice"]');
  assert.equal(await meter.locator('[data-start-count]').textContent(),'5 / 5');
  assert.equal(await meter.locator('.available').count(),5);
  assert(await meter.getByRole('timer',{includeHidden:true}).isHidden());
  for(const c of await page.locator('[data-mark-car]').all())if(!await c.isChecked())await c.check();
  await page.locator('#ap-send').click();
  await page.waitForFunction(()=>window.messages?.some(m=>m.type==='ap_go'));
  const start=await page.evaluate(()=>window.messages.find(m=>m.type==='ap_go'));
  assert.ok(start.other);assert.equal(start.laps,8);
  assert.equal(start.ers_version,3);
  const ers=page.locator('#h-ers .ap-ers-reading');
  await ers.waitFor();
  assert.match(await ers.textContent(),/\d+%/);
  const fixture=await(await page.request.get(new URL('/test/fixture', page.url()).href)).json();
  assert.equal(fixture.practice.starts,4);
  assert.equal(documents,1);assert.deepEqual(errors,[]);
  console.log('PASS: practice and kart start meters on desktop and phone, automatic refill, and one start for both cars');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
