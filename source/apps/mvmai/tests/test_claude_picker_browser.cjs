const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require(process.env.MVMAI_PLAYWRIGHT_MODULE || 'playwright');

const publicDir = path.join(__dirname, '../public');
const model = 'claude-sonnet-5-5';
const frontendDir = path.resolve(__dirname, '../../../frontend');
const desktopSource = readFileSync(path.join(frontendDir, 'desktop.js'), 'utf8');
const sidebarSource = [
  desktopSource.slice(desktopSource.indexOf('  function _initMobileSidebar('), desktopSource.indexOf('  function _initFullscreenTaskbar(')),
  desktopSource.slice(desktopSource.indexOf('  function _openSidebar('), desktopSource.indexOf('\n  init();', desktopSource.indexOf('  function _openSidebar('))),
].join('\n');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.MVMAI_CHROMIUM,
    args: ['--no-sandbox'],
  });
  try {
    for (const mode of ['desktop', 'mobile desktop', 'mobile fullscreen', 'public']) {
      const isDesktopApp = mode !== 'public';
      const fullscreen = mode === 'mobile fullscreen';
      const mobile = mode !== 'desktop';
      const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1280, height: 844 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('http://mvmai.test/**', route => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/') {
          const root = '<div id="root" style="height:100%"></div>';
          const body = isDesktopApp
            ? '<div class="window' + (mobile ? ' window-mobile' : '') + (fullscreen ? ' window-mobile-fullscreen' : '') +
              '" style="width:100%;height:800px;left:0;top:0"><div class="window-titlebar"><div class="window-controls"></div></div><div class="window-body" style="padding:0">' + root + '</div></div>'
            : '<main style="height:800px">' + root + '</main>';
          return route.fulfill({ contentType: 'text/html', body });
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
      if (isDesktopApp) {
        await page.addStyleTag({ path: path.join(frontendDir, 'style.css') });
        await page.addStyleTag({ path: path.join(publicDir, 'style.css') });
        await page.addScriptTag({ content: '(() => { const isMobile = () => innerWidth < 768; ' +
          sidebarSource + ';window.mvmOS = { initMobileSidebar: _initMobileSidebar }; })();' });
      }
      await page.addScriptTag({ path: path.join(publicDir, 'mvmai-widget.js') });
      await page.evaluate(desktop => {
        window.handle = MvmaiWidget.mount(document.querySelector('#root'), { isDesktopApp: desktop });
      }, isDesktopApp);

      if (mode === 'desktop') {
        await page.locator('.mvmai-sidebar.as-sidebar').waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        const menu = page.locator('.window-titlebar .as-mobile-menu-btn');
        await menu.click();
        await page.locator('.as-sidebar-overlay').waitFor();
        await page.setViewportSize({ width: 1280, height: 844 });
        await menu.waitFor({ state: 'hidden' });
        await page.locator('.as-sidebar-overlay').waitFor({ state: 'detached' });
      }
      if (!isDesktopApp) await page.locator('.mvmai-hist-btn').click();
      if (isDesktopApp && mobile) {
        const sidebar = page.locator('.mvmai-sidebar.as-sidebar');
        await sidebar.waitFor({state: 'attached'});
        await page.waitForFunction(() => document.querySelector('.mvmai-sidebar').getBoundingClientRect().right <= 1);
        assert(await page.locator('.mvmai-chat-col').evaluate(el => el.clientWidth === el.parentElement.clientWidth));
        if (fullscreen) {
          await page.locator('.window-body').evaluate(body => {
            const touch = clientX => new Touch({ identifier: 1, target: body, clientX });
            body.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(10)] }));
            body.dispatchEvent(new TouchEvent('touchend', { changedTouches: [touch(65)] }));
          });
        } else {
          await page.locator('.window-titlebar .as-mobile-menu-btn').click();
        }
        await page.waitForFunction(() => Math.abs(document.querySelector('.mvmai-sidebar').getBoundingClientRect().left) <= 2);
        assert.equal(await page.locator('.as-sidebar-overlay').count(), 1);
      }
      await page.locator('.mvmai-new-chat').click();
      assert.equal(await page.locator('.as-sidebar-overlay').count(), 0);
      const modelSelect = page.locator('.mvmai-model-select');
      const confirm = page.locator('.mvmai-model-confirm');
      await confirm.waitFor();
      assert.equal(await modelSelect.inputValue(), model);
      await page.locator('.mvmai-model-effort select').selectOption('low');
      await confirm.click();
      assert.equal(await page.locator('.mvmai-composer-label').innerText(), 'Claude CLI · ' + model + ' · mvmai_pub_reasoning_low');

      // A failed background metadata request must not surface as an unhandled rejection.
      let metadataRequests = 0;
      await page.route('**/pub/mvmai/me', route => {
        metadataRequests += 1;
        return metadataRequests === 1 ? route.abort('failed') : route.fallback();
      });
      await page.waitForResponse(response => response.url().endsWith('/pub/mvmai/me') && response.ok());
      assert(metadataRequests >= 2);
      assert.deepEqual(errors, []);
      await page.evaluate(() => handle.destroy());
      await page.close();
      console.log('PASS Claude startup and version selection (' + mode + ')');
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
