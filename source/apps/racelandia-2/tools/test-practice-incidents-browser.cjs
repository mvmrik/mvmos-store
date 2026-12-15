// Run against test-ui-server.py, which uses a temporary database.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/apps/racelandia-2/sim.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()) + `
        const incidents = [[.4, 1, 'offtrack'], [.8, 0, 'slide'], [1.2, 1, 'spin'],
                           [1.6, 0, 'contact'], [2, 1, 'crash'], [2.4, 0, 'limits']];
        const step = RunGroup.prototype.step;
        RunGroup.prototype.step = function () {
          const result = step.call(this);
          if (this.runs.length === 2) {
            while (incidents.length && this.runs[0].t >= incidents[0][0]) {
              const [t, car, type] = incidents.shift();
              this.runs[car].events.push({ t, type, lap: 0 });
            }
          }
          return result;
        };
      ` });
    });
    await page.addInitScript(() => {
      window.cameraCars = [];
      new MutationObserver(() => {
        const car = document.querySelector('#h-cars .on')?.dataset.car;
        if (car !== undefined && car !== window.cameraCars.at(-1)) window.cameraCars.push(car);
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    });

    await page.goto(process.env.UI_TEST_URL || 'http://127.0.0.1:2187');
    // Keep the camera and playback loop active without drawing the circuit in software WebGL.
    await page.addStyleTag({ content: '#ap-3d { display: none; }' });
    await page.locator('.ap-app[data-screen]').waitFor();
    await page.locator('[data-tab="team"]').click();
    await page.locator('[data-open="baku"]').click();
    for (const car of await page.locator('[data-mark-car]').all()) {
      if (!await car.isChecked()) await car.check();
    }
    await page.locator('#ap-send').click();
    await page.waitForFunction(() => window.messages?.some(msg => msg.type === 'ap_go' && msg.other));
    await page.locator('#h-cars').waitFor();
    await page.waitForFunction(() => window.sent.some(msg => msg.type === 'ap_progress' && msg.progress.pbt > 2.5),
      null, { timeout: 90000 });
    assert.deepEqual(await page.evaluate(() => window.cameraCars), ['0', '1', '0', '1', '0', '1']);
    await page.locator('#h-cars [data-car="0"]').click();
    const checkpoints = await page.evaluate(() => window.sent.filter(msg => msg.type === 'ap_progress').length);
    await page.waitForFunction(n => window.sent.filter(msg => msg.type === 'ap_progress').length > n, checkpoints);
    assert.equal(await page.locator('#h-cars .on').getAttribute('data-car'), '0',
      'Past incidents must not override a manual switch');

    assert.deepEqual(errors, []);
    console.log('PASS: camera follows major incidents, ignores routine track limits and honors manual camera switches');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
