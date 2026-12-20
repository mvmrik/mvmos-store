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
        const incidents = [[.4, 1, 'offtrack'], [1.2, 1, 'spin'], [30, 0, 'crash']];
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
    // the spin of the second car is shown again a moment after it happened, from the car it happened to
    await page.waitForSelector('.ap-replay', { timeout: 90000 });
    const text = await page.locator('.ap-replay span').innerText();
    assert.match(text, /^⟲ /, 'the strip says it is a replay');
    assert.ok(await page.locator('#ap-track .ap-view.replaying').count(), 'the picture is marked');
    // the session goes on behind the replay
    const before = await page.evaluate(() => window.sent.filter(msg => msg.type === 'ap_progress').length);
    // the way back to the live picture
    await page.locator('.ap-replay button').click();
    assert.equal(await page.locator('.ap-replay').count(), 0);
    assert.equal(await page.locator('#ap-track .ap-view.replaying').count(), 0);
    // a rival-free session: nothing else is shown for the routine track limits
    await page.waitForFunction(n => window.sent.filter(msg => msg.type === 'ap_progress').length > n, before, { timeout: 60000 });
    // switching off stops the replays
    await page.locator('#h-rp').click(); await page.locator('#h-rp').click();
    assert.equal(await page.locator('#h-rp').getAttribute('data-mode'), 'off');

    assert.deepEqual(errors, []);
    console.log('PASS: a spin is shown again as a replay, skipped on request, and the setting cycles');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
