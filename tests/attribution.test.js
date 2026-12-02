import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { handleContact, parseAttribution } from '../api/contact.js';

const source = readFileSync(new URL('../public/attribution.js', import.meta.url), 'utf8');
function browser(search = '', accepted = true, saved = new Map(), now = 1_800_000_000_000) {
  const listeners = {};
  const clock = { now };
  const localStorage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key),
  };
  if (accepted) saved.set('cookie-consent', 'accepted');
  const window = { location: { search }, localStorage, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext(source, { window, URLSearchParams, Date: class extends Date { static now() { return clock.now; } } });
  return { window, saved, listeners, now, advance: ms => { clock.now += ms; } };
}
function payload(browserState) { const data = new FormData(); browserState.window.neboAttribution.appendToFormData(data); return data; }
const ID = 'EAIaIQobChMIabc123XYZ';

test('gclid valid intră în payload după consimțământ', () => {
  const b = browser(`?gclid=${ID}`); assert.equal(payload(b).get('gclid'), ID);
});
test('gbraid și wbraid sunt păstrate împreună', () => {
  const b = browser('?gbraid=0AAAAabc&wbraid=0BBBBxyz'); const p = payload(b);
  assert.equal(p.get('gbraid'), '0AAAAabc'); assert.equal(p.get('wbraid'), '0BBBBxyz');
});
test('UTM sunt decodate prin URLSearchParams', () => {
  const b = browser('?utm_source=google&utm_medium=cpc&utm_campaign=oferta%20SSM&utm_term=protectia+muncii'); const p = payload(b);
  assert.equal(p.get('utm_campaign'), 'oferta SSM'); assert.equal(p.get('utm_term'), 'protectia muncii');
});
test('navigare, refresh și vizită fără parametri păstrează atribuirea curentă', () => {
  const b = browser(`?gclid=${ID}`); const next = browser('', true, b.saved, b.now + 1000);
  assert.equal(payload(next).get('gclid'), ID);
  const refresh = browser('', true, b.saved, b.now + 2000);
  assert.equal(payload(refresh).get('gclid'), ID);
});
test('fără consimțământ nu stochează; acceptarea captează URL-ul curent', () => {
  const b = browser(`?gclid=${ID}`, false); assert.equal(payload(b).get('gclid'), null);
  b.saved.set('cookie-consent', 'accepted'); b.window.neboAttribution.consentChanged('accepted');
  assert.equal(payload(b).get('gclid'), ID);
});
test('navigarea SPA înainte de acceptare păstrează ID-ul numai în memoria paginii', () => {
  const b = browser(`?gclid=${ID}&utm_source=google`, false);
  assert.equal(b.saved.get('nebo-lead-attribution-v1'), undefined);
  b.window.location.search = '';
  b.saved.set('cookie-consent', 'accepted'); b.window.neboAttribution.consentChanged('accepted');
  assert.equal(payload(b).get('gclid'), ID);
  assert.equal(payload(b).get('utm_source'), 'google');
});
test('refuzul elimină ID-ul temporar înainte de o acceptare ulterioară', () => {
  const b = browser(`?gclid=${ID}`, false);
  b.saved.set('cookie-consent', 'declined'); b.window.neboAttribution.consentChanged('declined');
  b.window.location.search = '';
  b.saved.set('cookie-consent', 'accepted'); b.window.neboAttribution.consentChanged('accepted');
  assert.equal(payload(b).get('gclid'), null);
});
test('retragerea nu recapturează ID-ul rămas în URL în aceeași pagină', () => {
  const b = browser(`?gclid=${ID}`);
  b.saved.set('cookie-consent', 'declined'); b.window.neboAttribution.consentChanged('declined');
  b.saved.set('cookie-consent', 'accepted'); b.window.neboAttribution.consentChanged('accepted');
  assert.equal(payload(b).get('gclid'), null);
});
test('ID-ul păstrat numai în memorie expiră după 30 minute', () => {
  const b = browser(`?gclid=${ID}`, false);
  b.window.location.search = '';
  b.advance(30 * 60 * 1000);
  b.saved.set('cookie-consent', 'accepted'); b.window.neboAttribution.consentChanged('accepted');
  assert.equal(payload(b).get('gclid'), null);
});
test('retragerea și schimbarea în alt tab șterg atribuirea', () => {
  const b = browser(`?gclid=${ID}`); b.saved.set('cookie-consent', 'declined');
  b.window.neboAttribution.consentChanged('declined'); assert.equal(payload(b).get('gclid'), null);
  const c = browser(`?gclid=${ID}`); c.saved.set('cookie-consent', 'declined');
  c.listeners.storage({ key: 'cookie-consent', newValue: 'declined' }); assert.equal(payload(c).get('gclid'), null);
});
test('valori invalide și de test sunt ignorate', () => {
  const b = browser('?gclid=test-click&utm_source=%3Cscript%3E&wbraid=bad%0Avalue');
  assert.equal([...payload(b).keys()].length, 0);
});
test('atribuirea expiră după 30 zile și nu este reînnoită la refresh', () => {
  const b = browser(`?gclid=${ID}`);
  const later = browser('', true, b.saved, b.now + 30 * 86400000);
  assert.equal(payload(later).get('gclid'), null);
});
test('serverul validează consimțământul, vârsta și sintaxa', () => {
  const f = new FormData(); f.set('gclid', ID); f.set('attribution_captured_at', '1800000000000');
  assert.equal(parseAttribution(f, 1800000000000), null);
  f.set('attribution_consent', 'accepted'); assert.equal(parseAttribution(f, 1800000000000).gclid, ID);
  f.set('gclid', 'bad\nvalue'); assert.equal(parseAttribution(f, 1800000000000), null);
  f.set('gclid', ID); assert.equal(parseAttribution(f, 1800000000000 + 30 * 86400000), null);
});
test('formularul trimite payloadul validat în email intern, SMTP este simulat', async () => {
  const old = { ...process.env };
  Object.assign(process.env, { SMTP_HOST: 'mail.example.com', SMTP_USER: 'office@nebo.ro', SMTP_PASSWORD: 'mock', CONTACT_TO: 'office@nebo.ro' });
  const f = new FormData();
  for (const [k,v] of Object.entries({ name:'Test', phone:'0712345678', email:'lead@example.com', message:'Salut', gdprConsent:'true', attribution_consent:'accepted', attribution_captured_at:String(Date.now()), gclid:ID, utm_source:'google' })) f.set(k,v);
  let sent;
  try {
    const request = new Request('https://nebo.ro/api/contact', { method:'POST', body:f, headers:{ origin:'https://nebo.ro' } });
    const response = await handleContact(request, async (_, message) => { sent = message; });
    assert.equal(response.status, 200);
    assert.match(sent.text, new RegExp('gclid: '+ID));
    assert.match(sent.text, /utm_source: google/);
    assert.equal(sent.to, 'office@nebo.ro');
  } finally { process.env = old; }
});
test('emailul intern include GBRAID, WBRAID și UTM valide prin SMTP simulat', async () => {
  const old = { ...process.env };
  Object.assign(process.env, { SMTP_HOST: 'mail.example.com', SMTP_USER: 'office@nebo.ro', SMTP_PASSWORD: 'mock', CONTACT_TO: 'office@nebo.ro' });
  const f = new FormData();
  for (const [k, v] of Object.entries({ name: 'Test', phone: '0700000000', email: 'lead@example.invalid', message: 'Test local', gdprConsent: 'true', attribution_consent: 'accepted', attribution_captured_at: String(Date.now()), gbraid: '0AAAAabc', wbraid: '0BBBBxyz', utm_campaign: 'nebo_test' })) f.set(k, v);
  let sent;
  try {
    const request = new Request('https://nebo.ro/api/contact', { method: 'POST', body: f, headers: { origin: 'https://nebo.ro' } });
    const response = await handleContact(request, async (_, message) => { sent = message; });
    assert.equal(response.status, 200);
    assert.match(sent.text, /gbraid: 0AAAAabc/);
    assert.match(sent.text, /wbraid: 0BBBBxyz/);
    assert.match(sent.text, /utm_campaign: nebo_test/);
  } finally { process.env = old; }
});
test('codul formularului emite generate_lead o singură dată după succes', () => {
  const chunk = readFileSync(new URL('../public/_next/static/chunks/12-f3f819638ecad17a.js', import.meta.url), 'utf8');
  assert.equal((chunk.match(/event:"generate_lead"/g) || []).length, 1);
  assert.ok(chunk.indexOf('response did not confirm success') < chunk.indexOf('event:"generate_lead"'));
  assert.ok(chunk.includes('appendToFormData(n)'));
});
test('emailul fără consimțământ nu conține secțiune de atribuire', async () => {
  const old = { ...process.env };
  Object.assign(process.env, { SMTP_HOST: 'mail.example.com', SMTP_USER: 'office@nebo.ro', SMTP_PASSWORD: 'mock', CONTACT_TO: 'office@nebo.ro' });
  const f = new FormData();
  for (const [k,v] of Object.entries({ name:'Test', phone:'0712345678', email:'lead@example.com', message:'Salut', gdprConsent:'true', gclid:ID })) f.set(k,v);
  let sent;
  try {
    const request = new Request('https://nebo.ro/api/contact', { method:'POST', body:f });
    const response = await handleContact(request, async (_, message) => { sent = message; });
    assert.equal(response.status, 200);
    assert.doesNotMatch(sent.text, /Atribuire tehnică|gclid:/);
  } finally { process.env = old; }
});
test('serverul acceptă gbraid și wbraid valide, dar omite valorile malițioase', () => {
  const f = new FormData(); f.set('attribution_consent','accepted'); f.set('attribution_captured_at','1800000000000');
  f.set('gbraid','0AAAAabc'); f.set('wbraid','0BBBBxyz'); f.set('utm_campaign','<script>');
  const result = parseAttribution(f,1800000000000);
  assert.equal(result.gbraid,'0AAAAabc'); assert.equal(result.wbraid,'0BBBBxyz');
  assert.equal(result.utm_campaign,undefined);
});
