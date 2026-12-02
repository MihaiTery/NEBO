import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicRoot = join(root, 'public');
const chunks = [
  '12-f3f819638ecad17a.js',
  'app/layout-6cf0ef588c579ca0.js',
].map(name => readFileSync(join(publicRoot, '_next/static/chunks', name), 'utf8'));
function htmlFiles(dir = publicRoot) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? htmlFiles(path) : entry.name.endsWith('.html') ? [path] : [];
  });
}
const pages = htmlFiles();

test('WhatsApp: număr unic, câte un singur emitent per componentă, fără cod experimental', () => {
  assert.equal(pages.length, 27);
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    assert.doesNotMatch(html, /whatsapp-request\.js|NB-[A-HJ-NP-Z2-9]{8}/);
    for (const href of html.matchAll(/href="(https:\/\/wa\.me\/[^\"]+)"/g)) {
      assert.equal(href[1], 'https://wa.me/40738641599', relative(publicRoot, page));
    }
  }
  for (const chunk of chunks) {
    assert.equal((chunk.match(/event:"whatsapp_click"/g) || []).length, 1);
    assert.equal((chunk.match(/event:"phone_click"/g) || []).length, 1);
    assert.doesNotMatch(chunk, /neboWhatsApp|prepareLink\(e\.currentTarget\)/);
  }
  assert.equal(existsSync(join(root, 'api/whatsapp-attribution.js')), false);
  assert.equal(existsSync(join(publicRoot, 'whatsapp-request.js')), false);
});

test('telefon: linkurile rămân la numărul NEBO, GFN cere consimțământ', () => {
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    for (const href of html.matchAll(/href="(tel:[^\"]+)"/g)) {
      assert.equal(href[1], 'tel:+40738641599', relative(publicRoot, page));
    }
    assert.match(html, /AW-631641660\/_of3CLSAl8EdELysmK0C/);
    assert.match(html, /function hasAdConsent\(\)/);
  }
});

test('exportul static referă scripturi existente și păstrează atribuirea formularului', () => {
  const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  assert.equal(config.outputDirectory, 'public');
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    assert.equal((html.match(/<script src="\/attribution\.js"/g) || []).length, 1);
    assert.equal((html.match(/<script src="\/contact-resilience\.js"/g) || []).length, 1);
    assert.ok(html.indexOf('<script src="/contact-resilience.js"') < html.indexOf('<body'), relative(publicRoot, page));
    for (const match of html.matchAll(/<script[^>]+src="(\/_next\/static\/[^\"]+|\/attribution\.js|\/contact-resilience\.js)"/g)) {
      assert.ok(existsSync(join(publicRoot, decodeURIComponent(match[1]).slice(1))), `${relative(publicRoot, page)}: ${match[1]}`);
    }
  }
  assert.match(chunks[0], /appendToFormData\(n\)/);
  assert.equal((chunks[0].match(/event:"generate_lead"/g) || []).length, 1);
});
