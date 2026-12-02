import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const phase = process.argv.find(arg => arg.startsWith('--phase='))?.split('=')[1] || 'after';
const artifacts = '/tmp/nebo-reliability-audit';
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  if (req.url.startsWith('/api/contact')) { res.writeHead(501); res.end(); return; }
  const raw = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  let path = resolve(root, raw.replace(/^\//, '') || 'index.html');
  if (!path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
  if (!extname(path)) path += '.html';
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': (mime[extname(path)] || 'application/octet-stream') + (['.html', '.js', '.css'].includes(extname(path)) ? '; charset=utf-8' : '') });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const results = [];
async function exportedPages(dir = root) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await exportedPages(path));
    else if (entry.name.endsWith('.html')) files.push(path);
  }
  return files.map(path => '/' + relative(root, path).replace(/\\/g, '/').replace(/(?:index)?\.html$/, ''));
}
const pages = await exportedPages();

async function fixture({ mobile = false, slow = false, fault = null } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1365, height: 900 }, reducedMotion: 'reduce' });
  const blocked = [], errors = [], localFailures = [];
  let faultActive = !!fault;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { blocked.push(url.hostname); return route.fulfill({ status: 204, body: '' }); }
    if (phase === 'before-replay' && url.pathname === '/contact-resilience.js') return route.fulfill({ status: 404, body: '' });
    if (url.pathname === '/_next/static/chunks/app/layout-6cf0ef588c579ca0.js' && faultActive) {
      if (fault === 'timeout') { await new Promise(resolve => setTimeout(resolve, 1200)); return route.abort('timedout'); }
      if (fault === 'abort') return route.abort('failed');
      return route.fulfill({ status: Number(fault), body: '' });
    }
    if (slow && url.pathname.startsWith('/_next/static/chunks/')) {
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => { if (new URL(request.url()).origin === origin) localFailures.push(request.url()); });
  return { context, page, blocked, errors, localFailures, clearFault: () => { faultActive = false; } };
}
async function scenario(name, options, fn) {
  const x = await fixture(options);
  try { await fn(x); results.push({ name, result: 'PASS', blockedExternal: x.blocked.length, errors: x.errors }); }
  catch (error) { results.push({ name, result: 'FAIL', detail: error.message, blockedExternal: x.blocked.length, errors: x.errors }); }
  finally { await x.context.close(); }
}
async function preventContactNavigation(page) {
  await page.evaluate(() => window.addEventListener('click', event => {
    if (event.target.closest?.('a[href^="tel:"],a[href*="wa.me/"]')) event.preventDefault();
  }));
}
async function clickEveryContactLink(page) {
  return page.evaluate(async () => {
    const links = [...document.querySelectorAll('a[href^="tel:"],a[href*="wa.me/"]')];
    const results = [];
    for (const link of links) {
      const event = link.getAttribute('href').startsWith('tel:') ? 'phone_click' : 'whatsapp_click';
      const before = window.dataLayer.filter(item => item?.event === event).length;
      link.click();
      await Promise.resolve();
      const after = window.dataLayer.filter(item => item?.event === event).length;
      results.push({ event, href: link.getAttribute('href'), delta: after - before });
    }
    return results;
  });
}

await scenario('Izolare: cererile Google sunt interceptate înainte de rețea', {}, async ({ page, blocked }) => {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  assert.ok(blocked.some(host => host === 'www.googletagmanager.com'));
});

for (const mobile of [false, true]) {
  for (const path of ['/', '/contact']) {
  await scenario(`I-01 ${mobile ? 'mobil lent' : 'desktop'} ${path}: fiecare link emite o dată înainte și după hidratare`, { mobile, slow: true }, async ({ page }) => {
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    await preventContactNavigation(page);
    const early = await clickEveryContactLink(page);
    assert.ok(early.length > 0);
    assert.ok(early.every(link => link.delta === 1), `early: ${JSON.stringify(early)}`);
    const earlyCounts = Object.fromEntries(['phone_click', 'whatsapp_click'].map(event => [event, early.filter(link => link.event === event).length]));
    await page.waitForTimeout(2500);
    await page.getByRole('button', { name: 'Accepta tot' }).click();
    await page.waitForFunction(() => localStorage.getItem('cookie-consent') === 'accepted');
    const beforeSecond = await page.evaluate(() => Object.fromEntries(['phone_click', 'whatsapp_click'].map(event => [event, window.dataLayer.filter(item => item?.event === event).length])));
    assert.deepEqual(beforeSecond, earlyCounts, 'hidratarea nu reemite clickurile vechi');
    const hydrated = await clickEveryContactLink(page);
    assert.ok(hydrated.every(link => link.delta === 1), `hydrated: ${JSON.stringify(hydrated)}`);
    const afterSecond = await page.evaluate(() => Object.fromEntries(['phone_click', 'whatsapp_click'].map(event => [event, window.dataLayer.filter(item => item?.event === event).length])));
    for (const event of ['phone_click', 'whatsapp_click']) assert.equal(afterSecond[event], earlyCounts[event] * 2);
  });
  }
}

for (const mobile of [false, true]) {
  await scenario(`I-01 ${mobile ? 'mobil lent' : 'desktop'}: toate cele ${pages.length} pagini și linkurile lor`, { mobile, slow: true }, async ({ page }) => {
    for (const path of pages) {
      await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
      await preventContactNavigation(page);
      const links = await clickEveryContactLink(page);
      assert.ok(links.length > 0, path);
      assert.ok(links.every(link => link.delta === 1), `${path}: ${JSON.stringify(links)}`);
    }
  });
}

for (const fault of ['404', '500', 'abort', 'timeout']) {
  await scenario(`I-02 ${fault}: contact și consimțământ disponibile la eșec de chunk`, { mobile: true, fault }, async ({ page }) => {
    let documentLoads = 0;
    page.on('request', request => { if (request.isNavigationRequest() && new URL(request.url()).pathname === '/') documentLoads++; });
    await page.goto(origin + '/?gclid=NEBORELIABILITY123', { waitUntil: 'domcontentloaded' });
    await page.locator('#nebo-contact-recovery').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(1300);
    assert.equal(documentLoads, 1, 'fără reload automat');
    await preventContactNavigation(page);
    const call = page.locator('#nebo-contact-recovery a[href^="tel:"]');
    const whatsapp = page.locator('#nebo-contact-recovery a[href*="wa.me/"]');
    assert.equal(await call.getAttribute('href'), 'tel:+40738641599');
    assert.equal(await whatsapp.getAttribute('href'), 'https://wa.me/40738641599');
    const clicks = await clickEveryContactLink(page);
    assert.ok(clicks.filter(link => link.href === 'tel:+40738641599').every(link => link.delta === 1));
    assert.ok(clicks.filter(link => link.href === 'https://wa.me/40738641599').every(link => link.delta === 1));
    await page.locator('#nebo-contact-recovery [data-nebo-consent="accepted"]').click();
    const state = await page.evaluate(() => ({
      consent: localStorage.getItem('cookie-consent'),
      attribution: localStorage.getItem('nebo-lead-attribution-v1'),
      signals: Array.from(window.dataLayer.filter(item => item?.[0] === 'consent' && item[1] === 'update').at(-1))[2],
    }));
    assert.equal(state.consent, 'accepted');
    assert.match(state.attribution || '', /NEBORELIABILITY123/);
    for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(state.signals[key], 'granted');
    const gfn = await page.evaluate(() => {
      const request = window.dataLayer.find(item => item?.[0] === 'config' && item[1] === 'AW-631641660/_of3CLSAl8EdELysmK0C');
      request?.[2].phone_conversion_callback('0740 000 111', '+40740000111');
      return { requests: window.dataLayer.filter(item => item?.[0] === 'config' && item[1] === 'AW-631641660/_of3CLSAl8EdELysmK0C').length };
    });
    assert.equal(gfn.requests, 1);
    assert.equal(await call.getAttribute('href'), 'tel:+40740000111');
    await page.locator('#nebo-contact-recovery [data-nebo-consent="declined"]').click();
    assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
    assert.equal(await call.getAttribute('href'), 'tel:+40738641599');
  });
}

await scenario('I-02: retry manual recuperează după un eșec tranzitoriu', { fault: '404' }, async ({ page, clearFault }) => {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await page.locator('#nebo-contact-recovery').waitFor({ state: 'visible', timeout: 5000 });
  clearFault();
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load' }),
    page.locator('#nebo-contact-recovery button[data-nebo-retry]').click(),
  ]);
  assert.equal(await page.locator('#nebo-contact-recovery').count(), 0);
  await page.getByRole('button', { name: 'Accepta tot' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('cookie-consent')), 'accepted');
});

for (const mobile of [false, true]) {
  await scenario(`Vizual ${mobile ? 'mobil' : 'desktop'}: pagină sănătoasă neschimbată`, { mobile }, async ({ page }) => {
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Accepta tot' }).click();
    await mkdir(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, `${phase}-${mobile ? 'mobile' : 'desktop'}.png`), animations: 'disabled' });
    if (phase !== 'before-replay') {
      assert.equal(await page.evaluate(() => window.__neboContactResilience), true);
      assert.equal(await page.locator('#nebo-contact-recovery').count(), 0);
    }
  });
}

await mkdir(artifacts, { recursive: true });
await writeFile(join(artifacts, `${phase}.json`), JSON.stringify({ phase, date: new Date().toISOString(), results }, null, 2));
for (const row of results) console.log(`${row.result.padEnd(4)} ${row.name}${row.detail ? ' — ' + row.detail.slice(0, 240) : ''}`);
console.log(`TOTAL ${results.filter(row => row.result === 'PASS').length}/${results.length} passed`);
await browser.close();
await new Promise(resolve => server.close(resolve));
if (!phase.startsWith('before') && results.some(row => row.result === 'FAIL')) process.exitCode = 1;
