const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const playwright = require(process.env.MVMAI_PLAYWRIGHT_MODULE || 'playwright');

const source = readFileSync(join(__dirname, '../extension/background.js'), 'utf8');
const pageFunctions = source.slice(source.indexOf('function pageSnapshot('), source.indexOf('async function handleCall('));

async function checkBrowser(browserType) {
  const browser = await browserType.launch({executablePath: process.env.MVMAI_BROWSER_EXECUTABLE});
  try {
    const page = await browser.newPage();
    await page.route('https://fixture.test/', route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><style>
        nav { position: absolute; width: 250px; overflow: hidden }
        main { margin-left: 260px }
      </style>
      <nav>${'<button>Sidebar</button>'.repeat(55)}</nav>
      <main>
        <div><a href="/profile/with-replies">Replies</a></div>
        <article><button data-testid="post-menu">Post menu</button></article>
        <input type="password" aria-label="Password">
        <button style="visibility:hidden">Hidden</button>
      </main>
      <div id="layers" hidden><div role="menu">
        <div role="menuitem">Delete post</div>
      </div></div>`,
    }));
    await page.goto('https://fixture.test/');
    await page.addScriptTag({content: pageFunctions});

    await page.evaluate(() => {
      const menu = document.querySelector('#layers');
      document.querySelector('article button').onclick = () => { menu.hidden = false; };
      document.querySelector('[role=menuitem]').onclick = () => { menu.dataset.selected = 'true'; };
    });
    const before = await page.evaluate(() => pageSnapshot(location.origin));
    const postMenu = before.controls.find(control => control.label === 'Post menu');
    const replies = before.controls.find(control => control.label === 'Replies');
    assert.ok(postMenu);
    assert.ok(replies);
    assert.equal(before.controls.length, 45);
    assert.ok(!before.controls.some(control => ['Password', 'Hidden', 'Delete post'].includes(control.label)));

    const matches = await page.evaluate(selector => {
      const link = document.querySelector('main a');
      link.parentElement.before(link.parentElement.cloneNode(false));
      return document.querySelector(selector) === link;
    }, replies.selector);
    assert.ok(matches);

    const open = await page.evaluate(selector => pageAction('click', selector, '', location.origin, true), postMenu.selector);
    assert.deepEqual(open, {ok: true});

    const menuState = await page.evaluate(() => {
      const snapshot = pageSnapshot(location.origin);
      return {
        controls: snapshot.controls,
        allUnique: snapshot.controls.every(({selector}) => selector.length <= 500 && document.querySelectorAll(selector).length === 1),
      };
    });
    assert.equal(menuState.controls[0].label, 'Delete post');
    assert.ok(menuState.allUnique);

    const review = await page.evaluate(selector => {
      const request = pageAction('click', selector, '', location.origin, false);
      return {request, selected: document.querySelector('#layers').dataset.selected};
    }, menuState.controls[0].selector);
    assert.equal(review.request.reference.label, 'Delete post');
    assert.equal(review.selected, undefined);

    const action = await page.evaluate(({selector, approval}) => {
      const result = pageAction('click', selector, '', location.origin, approval);
      return {result, selected: document.querySelector('#layers').dataset.selected};
    }, {selector: menuState.controls[0].selector, approval: review.request.reference});
    assert.deepEqual(action, {result: {ok: true}, selected: 'true'});

    await page.route('https://fixture.test/profile/with-replies', route => route.fulfill({body: 'Replies page'}));
    await page.evaluate(selector => pageAction('click', selector, '', location.origin, true), replies.selector);
    await page.waitForURL('https://fixture.test/profile/with-replies');
    console.log(`PASS ${browserType.name()}: visible controls, resilient navigation selector, menu discovery and approval`);
  } finally {
    await browser.close();
  }
}

checkBrowser(playwright[process.argv[2] || 'chromium']).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
