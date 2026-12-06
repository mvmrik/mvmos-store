// Run against test-ui-server.py with PLAYWRIGHT_MODULE and optional CHROMIUM_PATH.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');
const base = process.env.UI_TEST_URL || 'http://127.0.0.1:2187';

(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try {
 for (const width of [1360,390]) {
  const page = await browser.newPage({viewport:{width,height:900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.locator('#ap-home h1').waitFor();
  const tab = name => page.locator('[data-tab="' + name + '"]').click();
  const openTeam = async () => {
    await tab('driver');
    await page.locator('[data-staff-tab="team"]').click();
  };
  const name = page.locator('#ap-team-name');
  await page.evaluate(width => {
    const colors = width > 400
      ? {'--surface1':'#fff','--surface2':'#f1f3f5','--bg':'#f9fafb','--fg':'#181b20','--fg2':'#454b53','--border':'#c6cbd2'}
      : {'--surface1':'#182232','--surface2':'#243044','--fg2':'#a8b5c8'};
    for (const [key, value] of Object.entries(colors)) document.body.style.setProperty(key, value);
  }, width);
  const seed = await page.request.post(base+'/test/transfer', {data:{}});
  assert.equal(seed.status(), 200);
  const {id} = await seed.json();
  // Reload the state in the app through a successful existing action.
  await openTeam();
  await name.fill('Test team '+width);
  await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/team/name') && r.ok()),
    page.locator('[data-team-name-form] button').click(),
  ]);
  await tab('driver');
  await page.locator('[data-staff-tab="transfers"]').click();
  const listing = page.locator(`[data-listing="${id}"]`);
  assert.equal(await listing.locator('input').getAttribute('min'), '110000');
  const bid = page.waitForResponse(r=>r.url().endsWith('/transfers/bid'));
  await listing.locator('button').click();
  assert.equal((await bid).status(), 200);
  await listing.locator('.ap-transfer-tracked-label').waitFor();
  const trackedFirst = await page.locator('.ap-transfer-offer').evaluateAll(cards=>
    cards.map(card=>card.classList.contains('ap-transfer-tracked')));
  assert(trackedFirst.includes(true) && trackedFirst.every((tracked, index)=>!tracked || trackedFirst.slice(0,index).every(Boolean)));
  assert.equal((await page.request.post(base+'/test/transfer', {data:{id}})).status(), 200);
  await openTeam();
  await name.fill('Renamed test team '+width);
  await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/team/name') && r.ok()),
    page.locator('[data-team-name-form] button').click(),
  ]);
  await tab('driver');
  await page.locator('[data-staff-tab="transfers"]').click();
  await listing.locator('input[min="130000"]').waitFor();
  assert.equal(await listing.locator('.ap-transfer-tracked-label').count(), 1);
  const menu = page.locator('#ap-header-menu summary');
  const badge = menu.locator('[data-activity-badge]');
  await badge.waitFor();
  const botCount = Number(await badge.textContent());
  assert(botCount > 0);
  await menu.click();
  assert.equal(await page.locator('#ap-leave').textContent(), 'Exit');
  await page.screenshot({path:'/tmp/racelandia-activity-menu-'+width+'.png'});
  await page.locator('[data-open-activity]').click();
  const unread = page.locator('.ap-activity-unread');
  await unread.first().waitFor();
  const own = page.locator('.ap-activity-own').first();
  assert.equal((await own.textContent()).includes('Renamed test team '+width), true);
  assert.equal(await own.locator('.ap-activity-unread').count(), 0);
  assert.equal(await unread.count(), botCount);
  await badge.waitFor({state:'hidden'});
  const dates = await page.locator('.ap-activity-entry time').evaluateAll(elements=>elements.map(e=>Date.parse(e.dateTime)));
  assert(dates.every((date, index)=>!index || dates[index-1] >= date));
  await page.screenshot({path:'/tmp/racelandia-activity-'+width+'.png'});
  await menu.click();
  await page.locator('[data-open-activity]').click();
  await page.locator('.ap-activity-entry').first().waitFor();
  assert.equal(await unread.count(), 0);
  assert(await own.isVisible());
  assert.deepEqual(errors, []);
  console.log('PASS', width, 'tracked auctions, minimum bid, notifications, unread badge and persistent read state');
  await page.close();
 }
 } finally {
  await browser.close();
 }
})().catch(error => { console.error(error); process.exitCode = 1; });
