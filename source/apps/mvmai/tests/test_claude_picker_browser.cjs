const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.MVMAI_PLAYWRIGHT_MODULE || 'playwright');

const publicDir = path.join(__dirname, '../public');
const model = 'claude-sonnet-5-5';

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.MVMAI_CHROMIUM,
    args: ['--no-sandbox'],
  });
  try {
    for (const isDesktopApp of [true, false]) {
      const page = await browser.newPage({ viewport: { width: isDesktopApp ? 1280 : 390, height: 844 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('http://mvmai.test/**', route => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/') {
          return route.fulfill({ contentType: 'text/html', body: '<div id="root" style="height:800px"></div>' });
        }
        const responses = {
          '/pub/mvmai/me': { is_admin: true, provider: 'claude-cli', model: 'sonnet', provider_label: 'Claude CLI · sonnet' },
          '/pub/mvmai/model-options': {
            provider: 'claude-cli', model: 'sonnet',
            cli_providers: [{ id: 'claude-cli', name: 'Claude CLI', models_dynamic: true, reasoning_efforts: ['low'] }],
          },
          '/pub/mvmai/model-options/cli-models': {
            models: [model], model_aliases: { sonnet: model }, reasoning_by_model: { [model]: ['low'] },
          },
        };
        return route.fulfill({ json: responses[pathname] || {} });
      });
      await page.goto('http://mvmai.test/');
      await page.evaluate(() => {
        localStorage.setItem('apphub_token', 'test');
        window.asset = url => url;
      });
      await page.addScriptTag({ path: path.join(publicDir, 'mvmai-widget.js') });
      await page.evaluate(desktop => {
        window.handle = MvmaiWidget.mount(document.querySelector('#root'), { isDesktopApp: desktop });
      }, isDesktopApp);

      if (!isDesktopApp) await page.locator('.mvmai-hist-btn').click();
      await page.locator('.mvmai-new-chat').click();
      const modelSelect = page.locator('.mvmai-model-select');
      const confirm = page.locator('.mvmai-model-confirm');
      await confirm.waitFor();
      assert.equal(await modelSelect.inputValue(), model);
      await page.locator('.mvmai-model-effort select').selectOption('low');
      await confirm.click();
      assert.equal(await page.locator('.mvmai-composer-label').innerText(), 'Claude CLI · ' + model + ' · mvmai_pub_reasoning_low');
      assert.deepEqual(errors, []);
      await page.evaluate(() => handle.destroy());
      await page.close();
      console.log('PASS Claude startup and version selection (' + (isDesktopApp ? 'desktop' : 'mobile') + ')');
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
