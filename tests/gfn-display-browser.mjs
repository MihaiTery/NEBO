import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const baselineScript = process.argv.includes('--baseline')
  ? execFileSync('git', ['show', 'HEAD:public/contact-resilience.js'], { cwd: resolve(root, '..') })
  : null;
const mime = { '.html': 'text/html', '.txt': 'text/x-component', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) { res.writeHead(501); res.end(); return; }
  const url = new URL(req.url, 'http://127.0.0.1');
  const raw = decodeURIComponent(url.pathname);
  if (baselineScript && raw === '/contact-resilience.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(baselineScript);
    return;
  }
  let path = resolve(root, raw.replace(/^\//, '') || 'index.html');
  if (!path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
  if ((url.searchParams.has('_rsc') || req.headers.rsc === '1') && extname(path) !== '.txt') path = path.replace(/\.html$/, '') + '.txt';
  else if (!extname(path)) path += '.html';
  try { const body = await readFile(path); if (!res.destroyed) { res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }); res.end(body); } }
  catch { if (!res.destroyed) { res.writeHead(404); res.end(); } }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const results = [];

async function fixture({ mobile = false, chunks = 'normal', consent = null } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1365, height: 900 }, serviceWorkers: 'block' });
  if (consent) await context.addInitScript(value => localStorage.setItem('cookie-consent', value), consent);
  const blocked = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { blocked.push(url.hostname); return route.fulfill({ status: 204, body: '' }); }
    if (url.pathname.startsWith('/_next/static/chunks/')) {
      if (chunks === 'slow') await new Promise(done => setTimeout(done, 1800));
      if (chunks === 'missing') return route.fulfill({ status: 404, body: '' });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  const requests = [];
  page.on('request', request => { if (request.url().startsWith(origin)) requests.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, blocked, errors, requests };
}
async function scenario(name, options, run) {
  const x = await fixture(options);
  try { await run(x); results.push({ name, result: 'PASS', blocked: x.blocked.length, errors: x.errors }); }
  catch (error) { results.push({ name, result: 'FAIL', detail: error.message, blocked: x.blocked.length, errors: x.errors }); }
  finally { await x.context.close(); }
}
async function callback(page, formatted = '0740 000 111', mobile = '+40740000111') {
  return page.evaluate(([display, dial]) => {
    const config = window.dataLayer.find(x => x?.[0] === 'config' && x[1] === 'AW-631641660/_of3CLSAl8EdELysmK0C');
    assertConfig(config);
    config[2].phone_conversion_callback(display, dial);
    function assertConfig(value) { if (!value) throw new Error('GFN config absent'); }
  }, [formatted, mobile]);
}
async function phones(page) {
  return page.locator('a[href^="tel:"]').evaluateAll(links => links.map(link => ({
    href: link.getAttribute('href'),
    text: [...link.querySelectorAll('[data-nebo-phone]')].map(node => node.textContent.trim()),
    aria: link.getAttribute('aria-label'),
  })));
}
async function expectPhones(page, href, text) {
  const values = await phones(page);
  assert.ok(values.length > 0);
  assert.ok(values.every(x => x.href === href), JSON.stringify(values));
  assert.ok(values.some(x => x.text.length));
  assert.ok(values.every(x => x.text.every(value => value === text)), JSON.stringify(values));
  assert.ok(values.every(x => !x.aria || !/\d/.test(x.aria) || x.aria.includes(text)), JSON.stringify(values));
}

await scenario('izolare: cererile Google primesc numai răspuns local', {}, async ({ page, blocked }) => {
  await page.goto(origin + '/');
  assert.ok(blocked.includes('www.googletagmanager.com'));
});

for (const mobile of [false, true]) {
  const label = mobile ? 'mobil' : 'desktop';
  await scenario(`${label}: fără consimțământ sau callback`, { mobile }, async ({ page }) => {
    await page.goto(origin + '/contact');
    await expectPhones(page, 'tel:+40738641599', '0738 641 599');
    assert.equal(await page.evaluate(() => window.dataLayer.filter(x => x?.[0] === 'config' && String(x[1]).startsWith('AW-')).length), 0);
  });
  await scenario(`${label}: consimțământ acceptat, callback absent`, { mobile, consent: 'accepted' }, async ({ page }) => {
    await page.goto(origin + '/contact');
    assert.equal(await page.evaluate(() => window.dataLayer.filter(x => x?.[0] === 'config' && x[1] === 'AW-631641660/_of3CLSAl8EdELysmK0C').length), 1);
    await expectPhones(page, 'tel:+40738641599', '0738 641 599');
  });
  await scenario(`${label}: callback valid, text și tel sincronizate`, { mobile }, async ({ page, errors }) => {
    await page.goto(origin + '/contact');
    await page.getByRole('button', { name: 'Accepta tot' }).click();
    await callback(page);
    await expectPhones(page, 'tel:+40740000111', '0740 000 111');
    assert.deepEqual(errors, []);
  });
  await scenario(`${label}: callback invalid păstrează fallback`, { mobile, consent: 'accepted' }, async ({ page }) => {
    await page.goto(origin + '/contact');
    await callback(page, '<script>', 'javascript:alert(1)');
    await expectPhones(page, 'tel:+40738641599', '0738 641 599');
  });
  await scenario(`${label}: retragere și callback întârziat`, { mobile, consent: 'accepted' }, async ({ page }) => {
    await page.goto(origin + '/contact');
    await callback(page);
    await expectPhones(page, 'tel:+40740000111', '0740 000 111');
    await page.getByRole('button', { name: 'Cookie settings' }).click();
    await page.getByRole('button', { name: 'Refuza' }).click();
    await callback(page);
    await expectPhones(page, 'tel:+40738641599', '0738 641 599');
  });
}

await scenario('SPA păstrează GFN și restaurează fallback', { consent: 'accepted' }, async ({ page, errors, requests }) => {
  await page.goto(origin + '/');
  await page.waitForFunction(() => {
    const link = document.querySelector('footer a[href="/contact"]');
    return !!link && Object.keys(link).some(key => key.startsWith('__reactFiber$'));
  });
  await callback(page);
  await expectPhones(page, 'tel:+40740000111', '0740 000 111');
  await page.evaluate(() => { window.__gfnDocumentMarker = 'same-document'; });
  await page.locator('footer a[href="/contact"]').click();
  await page.waitForURL('**/contact');
  assert.equal(await page.evaluate(() => window.__gfnDocumentMarker), 'same-document', JSON.stringify(requests.filter(url => url.includes('/contact') || url.includes('_rsc'))));
  await page.waitForFunction(() => [...document.querySelectorAll('a[href^="tel:"]')].every(x => x.getAttribute('href') === 'tel:+40740000111'));
  await expectPhones(page, 'tel:+40740000111', '0740 000 111');
  await page.goBack();
  assert.equal(await page.evaluate(() => window.__gfnDocumentMarker), 'same-document');
  await page.waitForFunction(() => [...document.querySelectorAll('a[href^="tel:"]')].every(x => x.getAttribute('href') === 'tel:+40740000111'));
  await expectPhones(page, 'tel:+40740000111', '0740 000 111');
  assert.deepEqual(errors, []);
});

await scenario('chunk indisponibil: fallback rămâne funcțional', { consent: 'accepted', chunks: 'missing' }, async ({ page }) => {
  await page.goto(origin + '/contact', { waitUntil: 'domcontentloaded' });
  await callback(page);
  await expectPhones(page, 'tel:+40740000111', '0740 000 111');
});

await scenario('mobil lent: callback înainte de hidratare', { mobile: true, consent: 'accepted', chunks: 'slow' }, async ({ page, errors }) => {
  await page.goto(origin + '/contact', { waitUntil: 'commit' });
  await page.locator('a[href^="tel:"]').first().waitFor({ state: 'attached' });
  assert.equal(await page.evaluate(() => {
    const link = document.querySelector('a[href^="tel:"]');
    return Object.keys(link).some(key => key.startsWith('__reactFiber$'));
  }), false);
  await callback(page);
  await expectPhones(page, 'tel:+40738641599', '0738 641 599');
  await page.waitForFunction(() => [...document.querySelectorAll('a[href^="tel:"]')].every(link => link.getAttribute('href') === 'tel:+40740000111'));
  await expectPhones(page, 'tel:+40740000111', '0740 000 111');
  assert.deepEqual(errors, []);
});

await scenario('phone_click după GFN se emite o dată', { consent: 'accepted' }, async ({ page }) => {
  await page.goto(origin + '/contact');
  await callback(page);
  await page.evaluate(() => document.addEventListener('click', event => { if (event.target.closest('a[href^="tel:"]')) event.preventDefault(); }, true));
  const before = await page.evaluate(() => window.dataLayer.filter(x => x?.event === 'phone_click').length);
  await page.locator('a[href^="tel:"]:visible').first().click();
  await page.waitForTimeout(20);
  const after = await page.evaluate(() => window.dataLayer.filter(x => x?.event === 'phone_click').length);
  assert.equal(after - before, 1);
});

console.log(JSON.stringify({ origin, results, passed: results.filter(x => x.result === 'PASS').length, failed: results.filter(x => x.result === 'FAIL').length }, null, 2));
await browser.close();
await new Promise(done => server.close(done));
if (results.some(x => x.result === 'FAIL')) process.exitCode = 1;
