import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  if (req.url.startsWith('/api/contact')) { res.writeHead(501, { 'Content-Type': 'application/json' }); res.end('{"success":false}'); return; }
  const raw = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  let path = resolve(root, raw.replace(/^\//, '') || 'index.html');
  if (!path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
  if (!extname(path)) path += '.html';
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': (mime[extname(path)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const results = [];

// Valid JavaScript returned locally for Google's script URLs. It observes
// dataLayer.push like a tag manager, including an override installed later.
const gtmMock = `(function(){
  var layer = window.dataLayer = Array.isArray(window.dataLayer) ? window.dataLayer : [];
  var mock = window.__neboGtmMock = { events: [], loaded: true };
  function record(item) { if (item && (item.event === 'phone_click' || item.event === 'whatsapp_click')) mock.events.push(item.event); }
  layer.forEach(record);
  var previous = layer.push;
  layer.push = function() {
    for (var i = 0; i < arguments.length; i++) record(arguments[i]);
    return previous.apply(this, arguments);
  };
})();`;

async function fixture({ mobile = false, chunks = null, resilience = 'ok', slow = false, gtmDelay = 0 } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1365, height: 900 }, reducedMotion: 'reduce' });
  const external = [], errors = [], sent = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.href);
      if (url.hostname === 'www.googletagmanager.com' && url.pathname === '/gtm.js') {
        if (gtmDelay) await new Promise(resolve => setTimeout(resolve, gtmDelay));
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: gtmMock });
      }
      if (url.hostname === 'www.googletagmanager.com' && url.pathname === '/gtag/js') {
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.__neboGtagMockLoaded = true;' });
      }
      sent.push(url.href);
      return route.abort('blockedbyclient');
    }
    if (url.pathname === '/contact-resilience.js' && resilience !== 'ok') {
      return route.fulfill({ status: resilience === '404' ? 404 : 200, contentType: 'application/javascript', body: '' });
    }
    if (url.pathname === '/_next/static/chunks/app/layout-6cf0ef588c579ca0.js' && chunks) {
      return route.fulfill({ status: chunks, contentType: 'application/javascript', body: '' });
    }
    if (slow && url.pathname.startsWith('/_next/static/chunks/')) await new Promise(resolve => setTimeout(resolve, 900));
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, external, errors, sent };
}
async function scenario(name, options, fn) {
  const x = await fixture(options);
  try {
    await fn(x);
    assert.ok(x.external.some(url => url.includes('/gtm.js')), 'mock GTM neîncărcat');
    assert.deepEqual(x.sent, [], 'cerere externă neprevăzută blocată');
    results.push({ name, result: 'PASS', errors: x.errors });
  } catch (error) { results.push({ name, result: 'FAIL', detail: error.message, errors: x.errors }); }
  finally { await x.context.close(); }
}
async function preventContactNavigation(page) {
  await page.evaluate(() => window.addEventListener('click', event => {
    if (event.target.closest?.('a[href^="tel:"],a[href*="wa.me/"]')) event.preventDefault();
  }));
}
async function counts(page) {
  return page.evaluate(() => ({
    dataLayer: { phone: window.dataLayer.filter(x => x?.event === 'phone_click').length, whatsapp: window.dataLayer.filter(x => x?.event === 'whatsapp_click').length },
    mockGtm: { phone: window.__neboGtmMock.events.filter(x => x === 'phone_click').length, whatsapp: window.__neboGtmMock.events.filter(x => x === 'whatsapp_click').length }
  }));
}
function exactCounts(actual, phone, whatsapp) {
  assert.deepEqual(actual.dataLayer, { phone, whatsapp });
  assert.deepEqual(actual.mockGtm, { phone, whatsapp });
}
async function accept(page) { await page.getByRole('button', { name: 'Accepta tot' }).click(); }

await scenario('Două clickuri legitime consecutive pe același buton, după hidratare', {}, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'load' });
  await accept(page);
  await page.waitForFunction(() => window.__neboGtmMock?.loaded);
  await preventContactNavigation(page);
  const phone = page.locator('a[href^="tel:"]:visible').first();
  const whatsapp = page.locator('a[href*="wa.me/"]:visible').first();
  await phone.click(); await phone.click();
  await whatsapp.click(); await whatsapp.click();
  exactCounts(await counts(page), 2, 2);
});

await scenario('Clickuri rapide alternative telefon/WhatsApp și dataLayer.push suprascris de GTM', {}, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'load' }); await accept(page); await preventContactNavigation(page);
  await page.evaluate(async () => {
    const phone = document.querySelector('a[href^="tel:"]');
    const whatsapp = document.querySelector('a[href*="wa.me/"]');
    for (const link of [phone, whatsapp, phone, whatsapp, phone, whatsapp]) { link.click(); await Promise.resolve(); }
  });
  exactCounts(await counts(page), 3, 3);
});

await scenario('dataLayer.push păstrează evenimentele fără legătură și valoarea returnată', {}, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'load' }); await accept(page); await preventContactNavigation(page);
  const result = await page.evaluate(async () => {
    document.querySelector('a[href^="tel:"]').click();
    await Promise.resolve();
    const before = window.dataLayer.length;
    const returned = window.dataLayer.push({ event: 'nebo_local_unrelated' }, { event: 'phone_click', source: 'phone_cta' });
    return { before, after: window.dataLayer.length, returned, unrelated: window.dataLayer.filter(x => x?.event === 'nebo_local_unrelated').length };
  });
  assert.equal(result.after, result.before + 1);
  assert.equal(result.returned, result.after);
  assert.equal(result.unrelated, 1);
  exactCounts(await counts(page), 1, 0);
});

await scenario('Reluarea aceluiași click de React este filtrată, următorul click rămâne valid', { slow: true, gtmDelay: 1000 }, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await preventContactNavigation(page);
  await page.evaluate(async () => {
    const phone = document.querySelector('a[href^="tel:"]');
    phone.click(); await Promise.resolve();
    // Aceeași intrare publicată ulterior de onClick după event replay.
    window.dataLayer.push({ event: 'phone_click', source: 'phone_cta', cta_location: 'footer' });
  });
  await page.waitForFunction(() => window.__neboGtmMock?.loaded);
  await page.waitForTimeout(1100);
  exactCounts(await counts(page), 1, 0);
  await accept(page);
  await page.locator('a[href^="tel:"]:visible').first().click();
  exactCounts(await counts(page), 2, 0);
});

await scenario('Acceptare și retragere: semnale V2, GFN și clickuri fără dubluri', {}, async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ', { waitUntil: 'load' });
  await preventContactNavigation(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
  await accept(page);
  assert.match(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), /EAIaIQobChMIabc123XYZ/);
  await page.locator('a[href^="tel:"]:visible').first().click();
  exactCounts(await counts(page), 1, 0);
  await page.locator('a[href*="wa.me/"]:visible').first().click();
  exactCounts(await counts(page), 1, 1);
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await page.getByRole('button', { name: 'Refuza' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
  assert.equal(await page.locator('a[href^="tel:"]:visible').first().getAttribute('href'), 'tel:+40738641599');
  const consent = await page.evaluate(() => Array.from(window.dataLayer.filter(x => x?.[0] === 'consent' && x[1] === 'update').at(-1))[2]);
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(consent[key], 'denied');
  await page.locator('a[href^="tel:"]:visible').first().click();
  exactCounts(await counts(page), 2, 1);
});

await scenario('Refuz inițial: fără atribuirea GCLID, dar clickurile rămân unice în dataLayer', {}, async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ', { waitUntil: 'load' });
  await preventContactNavigation(page);
  await page.getByRole('button', { name: 'Refuza' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
  await page.locator('a[href^="tel:"]:visible').first().click();
  await page.locator('a[href*="wa.me/"]:visible').first().click();
  exactCounts(await counts(page), 1, 1);
  const consent = await page.evaluate(() => Array.from(window.dataLayer.filter(x => x?.[0] === 'consent' && x[1] === 'update').at(-1))[2]);
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(consent[key], 'denied');
});

await scenario('Eșec de chunk: panou accesibil, tastatură, fallback și consimțământ', { chunks: 404, mobile: true }, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  const panel = page.getByRole('alert', { name: 'Opțiuni de recuperare a paginii' });
  await panel.waitFor({ state: 'visible' });
  assert.equal(await panel.locator('a[href="tel:+40738641599"]').count(), 1);
  assert.equal(await panel.locator('a[href="https://wa.me/40738641599"]').count(), 1);
  assert.equal(await panel.getByRole('button', { name: 'Reîncarcă pagina' }).count(), 1);
  const snapshot = await panel.ariaSnapshot();
  assert.match(snapshot, /Sună: 0738 641 599/);
  assert.match(snapshot, /WhatsApp/);
  const targets = await panel.locator('a,button').evaluateAll(nodes => nodes.map(node => ({
    label: node.textContent.trim(),
    width: node.getBoundingClientRect().width,
    height: node.getBoundingClientRect().height
  })));
  assert.ok(targets.every(target => target.width >= 44 && target.height >= 44), JSON.stringify(targets));
  const button = panel.getByRole('button', { name: 'Acceptă cookie-urile' });
  await button.focus(); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => localStorage.getItem('cookie-consent')), 'accepted');
  await panel.getByRole('button', { name: 'Refuză cookie-urile' }).focus(); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => localStorage.getItem('cookie-consent')), 'declined');
});

await scenario('Fără contact-resilience.js: pagina sănătoasă păstrează React; eșecul simultan rămâne limită', { resilience: '404' }, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'load' });
  assert.equal(await page.evaluate(() => window.__neboContactResilience), undefined);
  await accept(page); await preventContactNavigation(page);
  await page.locator('a[href^="tel:"]:visible').first().click();
  exactCounts(await counts(page), 1, 0);
  assert.equal(await page.locator('#nebo-contact-recovery').count(), 0);
});

await scenario('Fără script și fără chunk: HTML static rămâne, panoul nu poate apărea', { resilience: '404', chunks: 404 }, async ({ page }) => {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  assert.ok(await page.locator('a[href^="tel:"]').count() > 0);
  assert.equal(await page.locator('#nebo-contact-recovery').count(), 0);
});

const script = await readFile(resolve(root, 'contact-resilience.js'));
const size = (await stat(resolve(root, 'contact-resilience.js'))).size;
const compressed = gzipSync(script).length;
assert.ok(compressed < 4096, `script prea mare: ${compressed} bytes gzip`);
results.push({ name: 'Performanță: mărimea scriptului', result: 'PASS', bytes: size, gzipBytes: compressed });

async function timing(resilience) {
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const x = await fixture({ resilience });
    try {
      await x.page.goto(origin + '/', { waitUntil: 'load' });
      samples.push(await x.page.evaluate(() => performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd));
      assert.deepEqual(x.sent, []);
    } finally { await x.context.close(); }
  }
  return samples.sort((a, b) => a - b)[3];
}
const baselineMs = await timing('empty');
const patchMs = await timing('ok');
const deltaMs = patchMs - baselineMs;
results.push({ name: 'Performanță: DCL median local 7+7 rulări', result: deltaMs < 100 ? 'PASS' : 'FAIL', baselineMs, patchMs, deltaMs });

const output = '/tmp/nebo-reliability-predeploy.json';
await writeFile(output, JSON.stringify({ origin: 'localhost', mockedGoogleScripts: true, results }, null, 2));
for (const item of results) console.log(`${item.result.padEnd(4)} ${item.name}${item.detail ? ': ' + item.detail.slice(0, 250) : ''}`);
console.log(`TOTAL ${results.filter(x => x.result === 'PASS').length}/${results.length} passed; ${output}`);
await browser.close();
await new Promise(resolve => server.close(resolve));
if (results.some(x => x.result === 'FAIL')) process.exitCode = 1;
