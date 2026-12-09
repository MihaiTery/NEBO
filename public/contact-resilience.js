(function (window, document) {
  'use strict';
  if (window.__neboContactResilience) return;
  window.__neboContactResilience = true;

  var PHONE = 'tel:+40738641599';
  var WHATSAPP = 'https://wa.me/40738641599';
  var PANEL_ID = 'nebo-contact-recovery';
  var clicks = new WeakMap();
  var serial = { phone_click: 0, whatsapp_click: 0 };
  var emitted = { phone_click: 0, whatsapp_click: 0 };
  var pushing = false;
  var faulted = false;
  var panel = null;
  var phoneLink = null;
  var observer = null;
  var phoneObserver = null;
  var phonePoll = null;
  var phonePollStarted = 0;
  var originalPhoneAria = new WeakMap();

  function guardLayer() {
    var layer = Array.isArray(window.dataLayer) ? window.dataLayer : (window.dataLayer = []);
    if (layer.push.__neboContactGuard) return layer;
    var previous = layer.push;
    var guarded = function () {
      if (pushing) return previous.apply(this, arguments);
      var allowed = [];
      for (var i = 0; i < arguments.length; i++) {
        var item = arguments[i];
        var type = item && item.event;
        if (type !== 'phone_click' && type !== 'whatsapp_click') { allowed.push(item); continue; }
        if (serial[type] && emitted[type] === serial[type]) continue;
        if (serial[type]) emitted[type] = serial[type];
        allowed.push(item);
      }
      if (!allowed.length) return layer.length;
      pushing = true;
      try { return previous.apply(this, allowed); }
      finally { pushing = false; }
    };
    guarded.__neboContactGuard = true;
    layer.push = guarded;
    return layer;
  }

  function contact(target) {
    var element = target && target.closest ? target : target && target.parentElement;
    var link = element && element.closest && element.closest('a[href]');
    if (!link) return null;
    var href = link.getAttribute('href') || '';
    if (/^tel:/i.test(href)) return { link: link, event: 'phone_click', source: 'phone_cta' };
    if (/^https:\/\/wa\.me\/40738641599(?:[/?#]|$)/i.test(href)) {
      return { link: link, event: 'whatsapp_click', source: 'whatsapp_cta' };
    }
    return null;
  }

  function emitIfMissing(event, start) {
    if (!start || event.defaultPrevented) return;
    var layer = guardLayer();
    var added = start.layer === layer ? layer.slice(start.index) : layer;
    if (added.some(function (entry) { return entry && entry.event === start.item.event; })) return;
    layer.push({
      event: start.item.event,
      source: start.item.source,
      cta_location: start.item.link.getAttribute('data-nebo-contact-location') || 'pre_hydration'
    });
  }

  window.addEventListener('click', function (event) {
    if (event.defaultPrevented) return;
    var item = contact(event.target);
    if (!item) return;
    serial[item.event]++;
    var layer = guardLayer();
    var start = { item: item, layer: layer, index: layer.length };
    clicks.set(event, start);
    // React may stop propagation while a chunk is missing. The microtask
    // checks after its handler had a chance to publish the same event.
    Promise.resolve().then(function () { emitIfMissing(event, start); });
  }, true);

  guardLayer();

  window.addEventListener('click', function (event) {
    emitIfMissing(event, clicks.get(event));
  });

  function button(label, attribute) {
    var node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.setAttribute(attribute, '');
    node.style.cssText = 'min-height:44px;padding:8px 12px;border:1px solid #fff;border-radius:6px;background:#fff;color:#0A1628;font:inherit;cursor:pointer';
    return node;
  }

  function applyConsent(value) {
    try { window.localStorage.setItem('cookie-consent', value); } catch (_) {}
    var state = value === 'accepted' ? 'granted' : 'denied';
    document.documentElement.setAttribute('data-analytics-consent', state);
    document.documentElement.setAttribute('data-cookie-banner-state', 'hidden');
    if (typeof window.gtag === 'function') {
      try {
        window.gtag('consent', 'update', {
          ad_storage: state,
          analytics_storage: state,
          ad_user_data: state,
          ad_personalization: state
        });
      } catch (_) {}
    }
    try { if (window.neboPhone) window.neboPhone.consentChanged(value); } catch (_) {}
    try { if (window.neboAttribution) window.neboAttribution.consentChanged(value); } catch (_) {}
    updatePhone();
  }

  function updatePhone() {
    if (!phoneLink) return;
    var active = false;
    try { active = !!(window.neboPhone && window.neboPhone.checkExpiry()); } catch (_) {}
    var current = active && window.__neboForwardingNumber;
    phoneLink.href = current ? current.telHref : PHONE;
    phoneLink.textContent = current ? current.display : 'Sună: 0738 641 599';
  }

  function syncPhoneLinks() {
    var active = false;
    try { active = !!(window.neboPhone && window.neboPhone.checkExpiry()); } catch (_) {}
    var current = active && window.__neboForwardingNumber;
    var href = current ? current.telHref : PHONE;
    var display = current ? current.display : '0738 641 599';
    var links = Array.from(document.querySelectorAll('a[href^="tel:"]')).filter(function (link) { return link !== phoneLink; });
    if (current && !phoneObserver && document.body) {
      phoneObserver = new MutationObserver(syncPhoneLinks);
      phoneObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'data-phone-source'] });
    }
    // React sets this existing marker after hydration; leave SSR text intact until then.
    if (current && !faulted && links.some(function (link) {
      return link.getAttribute('data-phone-source') !== 'forwarding';
    })) {
      if (!phonePollStarted) phonePollStarted = Date.now();
      if (!phonePoll && Date.now() - phonePollStarted < 10000) {
        phonePoll = setTimeout(function () { phonePoll = null; syncPhoneLinks(); }, 50);
      }
      return;
    }
    phonePollStarted = 0;
    if (phonePoll) { clearTimeout(phonePoll); phonePoll = null; }
    links.forEach(function (link) {
      if (link.getAttribute('href') !== href) link.setAttribute('href', href);
      var aria = link.getAttribute('aria-label');
      if (aria && aria.indexOf('0738 641 599') !== -1 && !originalPhoneAria.has(link)) originalPhoneAria.set(link, aria);
      if (originalPhoneAria.has(link)) {
        var wantedAria = originalPhoneAria.get(link).replace('0738 641 599', display);
        if (aria !== wantedAria) link.setAttribute('aria-label', wantedAria);
      }
      link.querySelectorAll('[data-nebo-phone]').forEach(function (label) {
        if (label.textContent !== display) label.textContent = display;
      });
    });
    if (!current && phoneObserver) {
      phoneObserver.disconnect();
      phoneObserver = null;
    }
  }

  function makePanel() {
    panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.setAttribute('role', 'alert');
    panel.setAttribute('aria-label', 'Opțiuni de recuperare a paginii');
    panel.style.cssText = 'position:fixed;z-index:2147483647;bottom:0;left:0;right:0;max-height:70vh;overflow:auto;display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:14px;background:#0A1628;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 -4px 18px #0005';
    var message = document.createElement('span');
    message.textContent = 'Pagina nu s-a încărcat complet. Poți contacta NEBO sau reîncărca pagina.';
    panel.appendChild(message);
    phoneLink = document.createElement('a');
    phoneLink.href = PHONE;
    phoneLink.setAttribute('data-nebo-contact-location', 'recovery');
    phoneLink.style.cssText = 'min-height:44px;display:inline-flex;align-items:center;padding:8px 12px;border-radius:6px;background:#fff;color:#0A1628;font-weight:700';
    panel.appendChild(phoneLink);
    updatePhone();
    var whatsapp = document.createElement('a');
    whatsapp.href = WHATSAPP;
    whatsapp.target = '_blank';
    whatsapp.rel = 'noopener noreferrer';
    whatsapp.textContent = 'WhatsApp';
    whatsapp.setAttribute('data-nebo-contact-location', 'recovery');
    whatsapp.style.cssText = 'min-height:44px;display:inline-flex;align-items:center;padding:8px 12px;border-radius:6px;background:#25D366;color:#0A1628;font-weight:700';
    panel.appendChild(whatsapp);
    panel.appendChild(button('Reîncarcă pagina', 'data-nebo-retry'));
    for (var i = 0; i < 2; i++) {
      (function (value, label) {
        var choice = button(label, 'data-nebo-consent');
        choice.setAttribute('data-nebo-consent', value);
        panel.appendChild(choice);
      })(i ? 'declined' : 'accepted', i ? 'Refuză cookie-urile' : 'Acceptă cookie-urile');
    }
  }

  function ensurePanel() {
    if (!faulted || !document.body) return;
    if (!panel) makePanel();
    if (!panel.isConnected) document.body.appendChild(panel);
  }

  function markFault() {
    if (faulted) return;
    faulted = true;
    ensurePanel();
    syncPhoneLinks();
    if (!observer && window.MutationObserver) {
      observer = new MutationObserver(ensurePanel);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  function isChunkScript(target) {
    if (!target || target.tagName !== 'SCRIPT' || target.hasAttribute('data-webpack')) return false;
    try {
      var url = new URL(target.src, window.location.href);
      return url.origin === window.location.origin && url.pathname.indexOf('/_next/static/chunks/') === 0;
    } catch (_) { return false; }
  }

  window.addEventListener('error', function (event) {
    if (isChunkScript(event.target) || (event.error && event.error.name === 'ChunkLoadError')) markFault();
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    if (reason && (reason.name === 'ChunkLoadError' || /Loading chunk \d+ failed/.test(String(reason.message || '')))) markFault();
  });
  // React can stop a click during document capture when hydration fails.
  // Handle recovery controls earlier, while preserving user activation.
  window.addEventListener('click', function (event) {
    var target = event.target && event.target.closest && event.target.closest('#' + PANEL_ID + ' button');
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    if (target.hasAttribute('data-nebo-retry')) window.location.reload();
    else if (target.hasAttribute('data-nebo-consent')) applyConsent(target.getAttribute('data-nebo-consent'));
  }, true);
  document.addEventListener('DOMContentLoaded', ensurePanel);
  window.addEventListener('nebo:forwarding-number', updatePhone);
  document.addEventListener('DOMContentLoaded', syncPhoneLinks);
  window.addEventListener('nebo:forwarding-number', function () { phonePollStarted = 0; syncPhoneLinks(); });
})(window, document);
