import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const phase = process.argv.find(arg => arg.startsWith('--phase='))?.split('=')[1] || 'local';
const artifacts = '/tmp/nebo-tracking-audit';
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml' };
const server = createServer(async (req, res) => {
  if (req.url.startsWith('/api/contact')) {
    res.writeHead(501, { 'Content-Type': 'application/json' });
    res.end('{"success":false,"message":"Browser mock required"}');
    return;
  }
  const raw = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  let path = resolve(root, raw.replace(/^\//, '') || 'index.html');
  if (!path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
  if (!extname(path)) path += '.html';
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': (mime[extname(path)] || 'application/octet-stream') + (['.html', '.js', '.css', '.txt', '.xml'].includes(extname(path)) ? '; charset=utf-8' : '') });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const results = [];

async function fixture({ mobile = false } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1365, height: 900 }, reducedMotion: 'reduce' });
  const blocked = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push(route.request().url());
    return route.fulfill({ status: 204, body: '' });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return { context, page, errors, blocked };
}
async function scenario(name, fn, options) {
  const x = await fixture(options);
  try { await fn(x); results.push({ name, result: 'PASS', errors: x.errors, blocked: x.blocked.length }); }
  catch (error) { results.push({ name, result: 'FAIL', detail: error.message, errors: x.errors, blocked: x.blocked.length }); }
  finally { await x.context.close(); }
}
async function accept(page) { await page.getByRole('button', { name: 'Accepta tot' }).click(); }
async function decline(page) { await page.getByRole('button', { name: 'Refuza' }).click(); }
async function attribution(page) {
  return page.evaluate(() => { const data = new FormData(); window.neboAttribution.appendToFormData(data); return Object.fromEntries(data); });
}
async function leadEvents(page) { return page.evaluate(() => window.dataLayer.filter(x => x && x.event === 'generate_lead').length); }
async function fillForm(page) {
  await page.locator('[name=name]').fill('Ana Exemplu');
  await page.locator('[name=phone]').fill('0700000000');
  await page.locator('[name=email]').fill('ana@example.invalid');
  await page.locator('[name=message]').fill('Solicitare fictivă');
  await page.locator('input[type=checkbox]').check();
}

await scenario('P1: fără consimțământ, URL-ul nu intră în storage sau formular', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ&utm_source=google');
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
  assert.deepEqual(await attribution(page), {});
});
await scenario('P1: acceptare imediată, GCLID/GBRAID/WBRAID/UTM, navigare și reload', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ&gbraid=0AAAAabc&wbraid=0BBBBxyz&utm_source=google&utm_medium=cpc');
  await accept(page);
  const data = await attribution(page);
  assert.equal(data.gclid, 'EAIaIQobChMIabc123XYZ');
  assert.equal(data.gbraid, '0AAAAabc'); assert.equal(data.wbraid, '0BBBBxyz');
  assert.equal(data.utm_source, 'google'); assert.equal(data.utm_medium, 'cpc');
  await page.goto(origin + '/contact');
  assert.equal((await attribution(page)).gclid, data.gclid);
  await page.reload(); assert.equal((await attribution(page)).gclid, data.gclid);
});
await scenario('P1: reload înainte de acceptare, URL încă prezent', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ');
  await page.reload(); await accept(page);
  assert.equal((await attribution(page)).gclid, 'EAIaIQobChMIabc123XYZ');
});
await scenario('P1: acceptare întârziată în aceeași pagină', async ({ page }) => {
  await page.goto(origin + '/?gbraid=0AAAAabc&wbraid=0BBBBxyz&utm_campaign=nebo_test');
  await page.waitForTimeout(300);
  assert.deepEqual(await attribution(page), {});
  await accept(page);
  const data = await attribution(page);
  assert.equal(data.gbraid, '0AAAAabc'); assert.equal(data.wbraid, '0BBBBxyz');
  assert.equal(data.utm_campaign, 'nebo_test');
});
await scenario('P1: navigare Next.js prin banner înainte de acceptare', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ&utm_source=google');
  await page.locator('[data-cookie-banner]').getByRole('link', { name: 'Politica Cookie' }).click();
  await page.waitForURL('**/politica-cookie'); await accept(page);
  const data = await attribution(page);
  assert.equal(data.gclid, 'EAIaIQobChMIabc123XYZ'); assert.equal(data.utm_source, 'google');
});
await scenario('P1: refuzul șterge datele și nu le trimite', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ'); await decline(page);
  assert.equal((await attribution(page)).gclid, undefined);
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
});
await scenario('P1: după refuz și navigare fără parametri nu se restaurează vechiul ID', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ'); await decline(page);
  await page.goto(origin + '/contact');
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await accept(page);
  assert.equal((await attribution(page)).gclid, undefined);
});
await scenario('P1: retragerea și reacordarea pe același URL nu recapturează ID-ul vechi', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ'); await accept(page);
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await decline(page);
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await accept(page);
  assert.equal((await attribution(page)).gclid, undefined);
});
await scenario('P1: navigarea completă înainte de acceptare nu inventează atribuirea pierdută', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ');
  await page.goto(origin + '/contact'); await accept(page);
  assert.equal((await attribution(page)).gclid, undefined);
});
await scenario('P2: Cookie poate retrage consimțământul pe desktop', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ'); await accept(page);
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await decline(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('cookie-consent')), 'declined');
  assert.equal(await page.evaluate(() => localStorage.getItem('nebo-lead-attribution-v1')), null);
  assert.equal(await page.locator('html').getAttribute('data-analytics-consent'), 'denied');
  const update = await page.evaluate(() => Array.from(window.dataLayer.filter(x => x?.[0] === 'consent' && x[1] === 'update').at(-1))[2]);
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(update[key], 'denied');
});
await scenario('P2: Cookie poate retrage consimțământul pe mobil', async ({ page }) => {
  await page.goto(origin + '/'); await accept(page);
  const button = page.getByRole('button', { name: 'Cookie settings' });
  assert.equal(await button.isVisible(), true);
  await button.click(); await decline(page);
  assert.equal(await page.locator('html').getAttribute('data-analytics-consent'), 'denied');
}, { mobile: true });
await scenario('P2: acceptarea și retragerea se sincronizează între taburi', async ({ page, context }) => {
  await page.goto(origin + '/');
  const second = await context.newPage(); await second.goto(origin + '/');
  await accept(page);
  await second.waitForTimeout(500);
  assert.equal(await second.locator('html').getAttribute('data-analytics-consent'), 'granted');
  assert.equal(await second.getByRole('button', { name: 'Cookie settings' }).isVisible(), true);
  const granted = await second.evaluate(() => Array.from(window.dataLayer.filter(x => x?.[0] === 'consent' && x[1] === 'update').at(-1))[2]);
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(granted[key], 'granted');
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await decline(page);
  await second.waitForTimeout(500);
  assert.equal(await second.locator('html').getAttribute('data-analytics-consent'), 'denied');
  const denied = await second.evaluate(() => Array.from(window.dataLayer.filter(x => x?.[0] === 'consent' && x[1] === 'update').at(-1))[2]);
  for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) assert.equal(denied[key], 'denied');
});
await scenario('P3: website-ul cere o singură configurare GA4 și o singură cerere GFN', async ({ page }) => {
  await page.goto(origin + '/'); await accept(page);
  const configs = await page.evaluate(() => window.dataLayer.filter(x => x && x[0] === 'config').map(x => x[1]));
  assert.equal(configs.filter(x => x === 'G-KMQNCCCB3N').length, 1);
  assert.equal(configs.filter(x => x === 'AW-631641660/_of3CLSAl8EdELysmK0C').length, 1);
});
await scenario('P3: fallback Google tag păstrează dataLayer când scriptul e blocat', async ({ page }) => {
  await page.route('https://www.googletagmanager.com/gtag/js**', route => route.abort());
  await page.goto(origin + '/');
  await page.waitForFunction(() => window.__neboGoogleTagFailed === true);
  assert.equal(await page.evaluate(() => typeof window.gtag), 'function');
  assert.equal(await page.evaluate(() => window.dataLayer.some(x => x?.event === 'nebo_google_tag_failed')), true);
});
await scenario('P4: formular HTTP 200, atribuire și un singur lead fără PII în dataLayer', async ({ page }) => {
  await page.goto(origin + '/?gclid=EAIaIQobChMIabc123XYZ&utm_source=google'); await accept(page);
  await page.goto(origin + '/contact'); await fillForm(page);
  let posts = 0, body = '';
  await page.route('**/api/contact', async route => { posts++; body = route.request().postData() || ''; await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }); });
  await page.getByRole('button', { name: 'Trimite solicitarea' }).click();
  await page.waitForFunction(() => window.dataLayer.some(x => x?.event === 'generate_lead'));
  assert.equal(posts, 1); assert.equal(await leadEvents(page), 1);
  assert.match(body, /EAIaIQobChMIabc123XYZ/); assert.match(body, /utm_source/); assert.match(body, /google/);
  const leakage = await page.evaluate(() => ({ url: location.href, dataLayer: JSON.stringify(window.dataLayer) }));
  assert.doesNotMatch(leakage.url + leakage.dataLayer, /Ana Exemplu|ana@example\.invalid|0700000000/);
});
await scenario('P4: formular mobil HTTP 200 folosește același flux', async ({ page }) => {
  await page.goto(origin + '/?wbraid=0BBBBxyz'); await accept(page);
  await page.goto(origin + '/contact'); await fillForm(page);
  let posts = 0, body = '';
  await page.route('**/api/contact', route => { posts++; body = route.request().postData() || ''; return route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }); });
  await page.getByRole('button', { name: 'Trimite solicitarea' }).click();
  await page.waitForFunction(() => window.dataLayer.some(x => x?.event === 'generate_lead'));
  assert.equal(posts, 1); assert.equal(await leadEvents(page), 1); assert.match(body, /0BBBBxyz/);
}, { mobile: true });
await scenario('P4: formular HTTP 500 nu emite lead', async ({ page }) => {
  await page.goto(origin + '/contact'); await decline(page); await fillForm(page);
  await page.route('**/api/contact', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false}' }));
  await page.getByRole('button', { name: 'Trimite solicitarea' }).click();
  await page.waitForTimeout(500);
  assert.equal(await leadEvents(page), 0);
  assert.match(await page.locator('form').innerText(), /eroare|încearcă|trimis/i);
});
await scenario('P4: submit repetat în curs produce o singură cerere', async ({ page }) => {
  await page.goto(origin + '/contact'); await decline(page); await fillForm(page);
  let posts = 0;
  await page.route('**/api/contact', async route => { posts++; await new Promise(resolve => setTimeout(resolve, 300)); await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }); });
  await page.evaluate(() => { const form = document.querySelector('form'); form.requestSubmit(); form.requestSubmit(); });
  await page.waitForFunction(() => window.dataLayer.some(x => x?.event === 'generate_lead'));
  assert.equal(posts, 1); assert.equal(await leadEvents(page), 1);
});
await scenario('P4: telefon și WhatsApp emit fiecare un singur eveniment', async ({ page }) => {
  await page.goto(origin + '/'); await decline(page);
  await page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[href^="tel:"],a[href*="wa.me"]')) e.preventDefault(); }));
  await page.locator('a[href^="tel:"]:visible').first().click();
  await page.locator('a[href*="wa.me"]:visible').first().click();
  const counts = await page.evaluate(() => ({ phone: window.dataLayer.filter(x => x?.event === 'phone_click').length, whatsapp: window.dataLayer.filter(x => x?.event === 'whatsapp_click').length }));
  assert.deepEqual(counts, { phone: 1, whatsapp: 1 });
});
await scenario('GFN: fallback, callback valid și revenire la fallback după retragere', async ({ page }) => {
  await page.goto(origin + '/');
  assert.equal(await page.locator('a[href^="tel:"]:visible').first().getAttribute('href'), 'tel:+40738641599');
  await accept(page);
  await page.evaluate(() => { const config = window.dataLayer.find(x => x?.[0] === 'config' && x[1] === 'AW-631641660/_of3CLSAl8EdELysmK0C'); config[2].phone_conversion_callback('0740 000 111', '+40740000111'); });
  await page.waitForFunction(() => !!document.querySelector('a[href="tel:+40740000111"]'));
  await page.getByRole('button', { name: 'Cookie settings' }).click(); await decline(page);
  await page.waitForFunction(() => !!document.querySelector('a[href="tel:+40738641599"]'));
});
await scenario('Navigare Next.js nu dublează config GA4 și nu produce erori JS', async ({ page, errors }) => {
  await page.goto(origin + '/'); await accept(page);
  await page.locator('a[href="/contact"]:visible').first().click(); await page.waitForURL('**/contact');
  await page.goBack(); await page.waitForURL(origin + '/');
  const count = await page.evaluate(() => window.dataLayer.filter(x => x?.[0] === 'config' && x[1] === 'G-KMQNCCCB3N').length);
  assert.equal(count, 1); assert.deepEqual(errors, []);
});
for (const mobile of [false, true]) {
  await scenario(`Vizual ${mobile ? 'mobil' : 'desktop'}: captură după acceptare`, async ({ page, errors }) => {
    await page.goto(origin + '/'); await accept(page);
    await page.waitForTimeout(300);
    await mkdir(artifacts, { recursive: true });
    await page.screenshot({ path: join(artifacts, `${phase}-${mobile ? 'mobile' : 'desktop'}.png`), animations: 'disabled' });
    assert.deepEqual(errors, []);
  }, { mobile });
}
await mkdir(artifacts, { recursive: true });
await import('node:fs/promises').then(fs => fs.writeFile(join(artifacts, `${phase}-browser.json`), JSON.stringify({ phase, date: new Date().toISOString(), results }, null, 2)));
for (const r of results) console.log(`${r.result.padEnd(4)} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
console.log(`TOTAL ${results.filter(x => x.result === 'PASS').length}/${results.length} passed; report ${join(artifacts, `${phase}-browser.json`)}`);
await browser.close(); await new Promise(resolve => server.close(resolve));
