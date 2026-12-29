// Run with Node 20+, Chrome and playwright-core. Only synthetic, local data.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const root = path.resolve(__dirname, '..');
const mime = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};
const server = http.createServer((req, res) => {
  const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  const target = file === root ? path.join(root, 'index.html') : file;
  if (!target.startsWith(root + path.sep) || !mime[path.extname(target)] || !fs.existsSync(target))
    return res.writeHead(404).end();
  res.setHeader('Content-Type', mime[path.extname(target)]);
  res.end(fs.readFileSync(target));
});

async function run(browser, width) {
  const c = await browser.newContext({ viewport: { width, height: 840 } });
  await c.route('https://**', (r) => r.abort());
  const p = await c.newPage(),
    errors = [];
  if (width === 390) await p.clock.setFixedTime(new Date('2026-03-01T07:00:00Z'));
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '80' : undefined));
  p.setDefaultTimeout(5000);
  const click = (s) => p.locator(s).first().click();
  const field = (kind, name) => p.locator('[data-form="' + kind + '"] [name="' + name + '"]').first();
  async function submit(kind, values = {}) {
    for (const [name, value] of Object.entries(values)) {
      const input = field(kind, name);
      if (await input.evaluate((x) => x.tagName === 'SELECT')) await input.selectOption(value);
      else await input.fill(value);
    }
    await click('[data-form="' + kind + '"] button:not([type])');
    await p.waitForTimeout(90);
    assert.equal(
      await p
        .locator('#planner [role=alert]')
        .textContent({ timeout: 250 })
        .catch(() => ''),
      ''
    );
  }
  const tab = (id) => click('#planner nav [data-id="' + id + '"]');
  const action = (id) => click('#planner [data-action="' + id + '"]');
  const launch = (id) => click('#page-today [data-plan="' + id + '"]');
  const visible = (s) => p.waitForSelector(s);
  try {
    await p.goto('http://127.0.0.1:' + server.address().port + '/');
    await visible('#view-login');
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const S = FinanceStore;
      await S.applyRemoteRows('finance_accounts', [
        { id: 'cash', kind: 'cash', name: 'Pocket', opening_balance_paise: 100000 },
        { id: 'card', kind: 'credit', name: 'Visa', opening_balance_paise: -20000 }
      ]);
      await S.applyRemoteRows('finance_tags', [{ id: 'food', name: 'Food' }]);
      localStorage.setItem(
        'finance.session',
        JSON.stringify({
          access_token: 'test',
          expires_at: 2000000000,
          user: { id: 'test', email: 'test@example.org' }
        })
      );
    });
    await c.setOffline(true);
    await p.reload();
    await visible('#app-shell');
    if (width === 390) {
      await click('#inapp-banner-report');
      await p.getByText('2026-02-01 — 2026-02-28').waitFor();
      const [monthly] = await Promise.all([p.waitForEvent('download'), action('pdf')]);
      assert.equal(monthly.suggestedFilename(), 'paisawise-2026-02-01-2026-02-28.pdf');
      await action('close');
    }
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await p.fill('#quick-entry input', 'Coffee 120 cash #Food');
    await click('#quick-entry button');
    await visible('#tx-drawer');
    assert.equal(Number(await p.inputValue('#tx-amount')), 120);
    assert.equal(await p.inputValue('#tx-desc'), 'Coffee');
    assert.equal(await p.inputValue('#tx-account'), 'cash');
    await click('#tx-drawer-close');
    await launch('overview');
    await visible('#planner main');
    if (process.env.PLANNER_PREVIEW)
      await p.screenshot({ path: process.env.PLANNER_PREVIEW + width + '.png' });
    for (const id of [
      'overview',
      'goals',
      'shared',
      'debts',
      'calendar',
      'worth',
      'reports',
      'templates',
      'bank',
      'tools'
    ]) {
      await tab(id);
      assert.equal(
        await p.locator('#planner').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        true,
        'Overflow on ' + id
      );
    }
    await tab('goals');
    await submit('goal', { name: 'Trip', amount: '10000', paid: '400', monthly: '500' });
    await submit('update', { paid: '800' });
    await tab('shared');
    await submit('split', { name: 'Lunch', amount: '100', names: 'Asha, Dev' });
    await submit('person', { name: 'Jay', amount: '45', kind: 'owe' });
    await tab('debts');
    await submit('card', { amount: '5000', cycle: '5', day: '10' });
    await submit('loan', { name: 'Bike', amount: '800', monthly: '100', remaining: '10' });
    await action('emi');
    await p.getByText('9 ×', { exact: false }).first().waitFor();
    await tab('calendar');
    await action('next');
    await action('prev');
    await tab('worth');
    await submit('manual', { name: 'Bond', amount: '1000' });
    await action('snapshot');
    await tab('templates');
    await submit('template', { name: 'Taxi', amount: '225', account: 'cash', tag: 'food' });
    await action('use');
    await visible('#tx-drawer');
    assert.equal(await p.inputValue('#tx-desc'), 'Taxi');
    await click('#tx-drawer-close');
    await launch('overview');
    await tab('bank');
    const csv =
      'Date,Description,Debit,Credit\n01/02/2026,"Lunch, tea",100,\n01/02/2026,Lunch,100,\n2026-02-30,Invalid,5,\n2026-02-01,Deposit,,500';
    await field('statement', 'file').setInputFiles({
      name: 'bank.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv)
    });
    await submit('statement', { account: 'cash' });
    assert.equal(await p.locator('[name=row]:checked').count(), 2);
    await field('import', 'tag0').selectOption('food');
    await submit('import');
    await p.waitForSelector('#planner', { state: 'hidden' });
    assert.deepEqual(
      await p.evaluate(() => [
        FinanceStore.getPendingCount(),
        FinanceLedger.computeAccountBalance(FinanceStore, 'cash')
      ]),
      [3, 140000]
    );
    await launch('reports');
    await submit('period', { from: '2026-02-01', to: '2026-02-28' });
    const [pdf] = await Promise.all([p.waitForEvent('download'), action('pdf')]);
    assert.equal((await fs.promises.readFile(await pdf.path())).subarray(0, 4).toString(), '%PDF');
    if (process.env.PDF_TEST_PATH) await pdf.saveAs(process.env.PDF_TEST_PATH);
    await tab('tools');
    const [backup] = await Promise.all([p.waitForEvent('download'), action('backup')]);
    const json = JSON.parse(await fs.promises.readFile(await backup.path(), 'utf8'));
    assert.equal(json.localPrefs.planner.length, 9);
    assert.equal(json.localPrefs.planner[0].paid, 80000);
    assert.equal(
      json.localPrefs.planner.filter((x) => x.kind === 'owed').reduce((n, x) => n + x.amount, 0),
      6666
    );
    assert.equal(json.localPrefs.planner.find((x) => x.kind === 'loan').remaining, 9);
    await launch('overview');
    await tab('tools');
    await field('verify', 'file').setInputFiles(await backup.path());
    await submit('verify');
    assert.ok(await p.evaluate(() => FinanceStore.getMeta('checked:test', '')));
    await submit('reminder', { interval: '7' });
    await p.evaluate(() => FinanceStore.setMeta('export:test', '2020-01-01'));
    await p.keyboard.press('1');
    await visible('#backup-due');
    await p.evaluate(() => FinanceStore.setMeta('planner:test', []));
    await p.setInputFiles('#import-json-input', await backup.path());
    await p.waitForFunction(() => FinanceStore.getMeta('planner:test', []).length === 9);
    await launch('overview');
    await tab('tools');
    await submit('pin', { next: '561273', confirm: '561273' });
    await p.waitForFunction(() => window.PaisaGate.enabled() && !document.querySelector('#planner').open);
    await p.reload();
    await visible('#pin-gate');
    await p.keyboard.press('Escape');
    await visible('#pin-gate');
    await p.fill('#pin-gate input', '111111');
    await click('#pin-gate button');
    await p.getByText('Incorrect PIN.').waitFor();
    await p.fill('#pin-gate input', '561273');
    await click('#pin-gate button');
    await p.waitForSelector('#pin-gate', { state: 'hidden' });
    await visible('#app-shell');
    assert.deepEqual(errors, []);
    console.log('Planner checks passed at ' + width + 'px');
  } catch (err) {
    console.error(
      await p.evaluate(() => [
        document.querySelector('#toast')?.innerText,
        document.querySelector('#planner')?.innerText.slice(0, 400)
      ])
    );
    throw err;
  } finally {
    await c.close();
  }
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    for (const width of [1280, 390]) await run(browser, width);
  } finally {
    server.close();
    await browser.close();
  }
})();
