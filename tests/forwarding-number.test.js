import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8');
const bridge = html.match(/<script id="nebo-forwarding-number-bridge">([\s\S]*?)<\/script>/)?.[1];
assert.ok(bridge);

function page(store = new Map()) {
  const callbacks = [];
  const listeners = {};
  const events = [];
  let time = 1_800_000_000_000;
  const window = {
    location: { hostname: 'nebo.ro' },
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key),
    },
    gtag: (command, destination, options) => {
      assert.equal(command, 'config');
      assert.equal(destination, 'AW-631641660/_of3CLSAl8EdELysmK0C');
      callbacks.push(options.phone_conversion_callback);
    },
    dispatchEvent: event => events.push(event.type),
    addEventListener: (name, fn) => { listeners[name] = fn; },
  };
  const document = { cookie: '', addEventListener: (name, fn) => { listeners[name] = fn; } };
  vm.runInNewContext(bridge, {
    window, document, Event, Date: class extends Date { static now() { return time; } },
    setTimeout: () => 1, clearTimeout: () => {},
  });
  return { window, callbacks, listeners, events, store, advance: ms => { time += ms; } };
}

test('acceptarea inițială solicită o singură înlocuire', () => {
  const p = page(new Map([['cookie-consent', 'accepted']]));
  assert.equal(p.window.neboPhone.requestForwardingNumber(), true);
  assert.equal(p.window.neboPhone.requestForwardingNumber(), false);
  p.window.neboPhone.consentChanged('accepted');
  assert.equal(p.callbacks.length, 1);
  p.callbacks[0]('0740 000 111', '+40740000111');
  assert.equal(p.window.__neboForwardingNumber.telHref, 'tel:+40740000111');
});

test('fără consimțământ nu cere număr de redirecționare', () => {
  const p = page();
  assert.equal(p.window.neboPhone.requestForwardingNumber(), false);
  assert.equal(p.callbacks.length, 0);
  p.store.set('cookie-consent', 'accepted');
  p.window.neboPhone.consentChanged('accepted');
  assert.equal(p.callbacks.length, 1);
});

test('retragerea revine la fallback și reacordarea solicită din nou', () => {
  const p = page(new Map([['cookie-consent', 'accepted']]));
  p.window.neboPhone.requestForwardingNumber();
  p.callbacks[0]('0740 000 111', '+40740000111');
  p.store.set('cookie-consent', 'declined');
  p.window.neboPhone.consentChanged('declined');
  assert.equal(p.window.__neboForwardingNumber, null);
  assert.equal(p.window.neboPhone.requestForwardingNumber(), false);
  p.store.set('cookie-consent', 'accepted');
  p.window.neboPhone.consentChanged('accepted');
  p.window.neboPhone.consentChanged('accepted');
  assert.equal(p.callbacks.length, 2);
  p.callbacks[0]('0740 000 111', '+40740000111');
  assert.equal(p.window.__neboForwardingNumber, null, 'răspunsul vechi este ignorat');
  p.callbacks[1]('0740 000 222', '+40740000222');
  assert.equal(p.window.__neboForwardingNumber.telHref, 'tel:+40740000222');
});

test('retragerea în alt tab invalidează răspunsul în curs', () => {
  const p = page(new Map([['cookie-consent', 'accepted']]));
  p.window.neboPhone.requestForwardingNumber();
  p.store.set('cookie-consent', 'declined');
  p.listeners.storage({ key: 'cookie-consent', newValue: 'declined' });
  p.callbacks[0]('0740 000 111', '+40740000111');
  assert.equal(p.window.__neboForwardingNumber, undefined);
  p.store.set('cookie-consent', 'accepted');
  assert.equal(p.window.neboPhone.requestForwardingNumber(), true);
  assert.equal(p.callbacks.length, 2);
});

test('navigarea inițializează o singură solicitare pe pagina nouă', () => {
  const store = new Map([['cookie-consent', 'accepted']]);
  const first = page(store);
  first.window.neboPhone.requestForwardingNumber();
  const next = page(store);
  next.window.neboPhone.requestForwardingNumber();
  next.window.neboPhone.requestForwardingNumber();
  assert.equal(first.callbacks.length, 1);
  assert.equal(next.callbacks.length, 1);
});

test('puntea rămâne identică în exportul static', () => {
  function pages(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? pages(path) : entry.name.endsWith('.html') ? [path] : [];
    });
  }
  for (const path of pages(root)) {
    const source = readFileSync(path, 'utf8');
    assert.equal(source.match(/<script id="nebo-forwarding-number-bridge">([\s\S]*?)<\/script>/)?.[1], bridge, path);
  }
});

test('toate linkurile telefonice exportate au marcajul necesar sincronizării', () => {
  function pages(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? pages(path) : entry.name.endsWith('.html') ? [path] : [];
    });
  }
  for (const path of pages(root)) {
    const source = readFileSync(path, 'utf8');
    const links = [...source.matchAll(/<a\b(?=[^>]*href="tel:)[^>]*>[\s\S]*?<\/a>/g)].map(match => match[0]);
    assert.ok(links.length > 0, path);
    for (const link of links) {
      assert.match(link, /data-phone-source="default"/, path);
      if (link.slice(link.indexOf('>') + 1).includes('0738 641 599')) {
        assert.match(link, /<span data-nebo-phone="">0738 641 599<\/span>/, path);
      }
    }
  }
});
