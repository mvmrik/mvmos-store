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
        const incidents = [[3, 1, 'spin']];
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
      localStorage.setItem('racelandia-2:replay', 'off'); window.tvTags = [];
      new MutationObserver(() => { const t = document.querySelector('.ap-tvtag')?.textContent; if (t && t !== window.tvTags.at(-1)) window.tvTags.push(t); }).observe(document, { subtree: true, childList: true, characterData: true });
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
    // the television camera: the team's cars are shown in turn, with the name of the one on the screen
    await page.locator('[data-cam="tv"]').click();
    await page.waitForSelector('.ap-tvtag', { timeout: 30000 });
    await page.waitForFunction(() => new Set(window.tvTags).size >= 2, null, { timeout: 90000 });
    const tags = await page.evaluate(() => [...new Set(window.tvTags)]);
    assert.ok(tags.every(x => x.startsWith('📺 ')), 'every tag names a car: ' + tags);
    // another camera takes the tag away
    await page.locator('[data-cam="chase"]').click();
    await page.waitForFunction(() => !document.querySelector('.ap-tvtag'), null, { timeout: 5000 });

    assert.deepEqual(errors, []);
    console.log('PASS: the television camera shows the cars of the team in turn with a name tag and gives way to the other cameras');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
