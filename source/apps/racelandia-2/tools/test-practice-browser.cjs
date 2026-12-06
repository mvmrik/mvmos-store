// Run against test-ui-server.py, which uses a temporary database.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({args:['--no-sandbox','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1360,height:900}}),errors=[];let documents=0;
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.isNavigationRequest()&&r.frame()===page.mainFrame())documents++});
  await page.goto(process.env.UI_TEST_URL||'http://127.0.0.1:2187');await page.locator('.ap-app[data-screen]').waitFor();await page.locator('[data-tab="team"]').click();await page.locator('[data-open="baku"]').waitFor();await page.locator('[data-open="baku"]').click();
  await page.locator('#ap-send').waitFor();
  assert.equal(await page.locator('#ap-laps').count(),0);
  assert.equal(await page.locator('#ap-laps-v').textContent(),'8');
  assert.match(await page.locator('[data-practice-starts]').textContent(),/5 \/ 5/);
  for(const c of await page.locator('[data-mark-car]').all())if(!await c.isChecked())await c.check();
  await page.locator('#ap-send').click();
  await page.waitForFunction(()=>window.messages?.some(m=>m.type==='ap_go'));
  const start=await page.evaluate(()=>window.messages.find(m=>m.type==='ap_go'));
  assert.ok(start.other);assert.equal(start.laps,8);
  const fixture=await(await page.request.get(new URL('/test/fixture', page.url()).href)).json();
  assert.equal(fixture.practice.starts,4);
  assert.equal(documents,1);assert.deepEqual(errors,[]);
  console.log('PASS: practice uses fixed laps and one start for both cars without document reload');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
