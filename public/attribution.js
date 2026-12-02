(function (window) {
  'use strict';
  var KEY = 'nebo-lead-attribution-v1';
  var CONSENT_KEY = 'cookie-consent';
  var MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  var PENDING_MAX_AGE = 30 * 60 * 1000;
  var IDS = ['gclid', 'gbraid', 'wbraid'];
  var UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_term', 'utm_content'];
  var FIELDS = IDS.concat(UTMS);
  function consentValue() {
    try { return window.localStorage.getItem(CONSENT_KEY); } catch (_) { return null; }
  }
  function consented() {
    return consentValue() === 'accepted';
  }
  function clear() {
    try { window.localStorage.removeItem(KEY); } catch (_) {}
  }
  function valid(key, value) {
    if (typeof value !== 'string' || !value || value.length > (IDS.includes(key) ? 256 : 200)) return false;
    if (IDS.includes(key)) return /^[A-Za-z0-9._~-]+$/.test(value) && !/^(?:test|demo|fake)(?:[._~-]|$)/i.test(value);
    return !/[\x00-\x1f\x7f<>]/.test(value);
  }
  function queryValues() {
    var params = new URLSearchParams(window.location.search);
    var values = {};
    FIELDS.forEach(function (key) {
      var value = params.get(key);
      if (valid(key, value)) values[key] = value;
    });
    return values;
  }
  // Only RAM until the visitor chooses. A refusal discards these values.
  var pendingValues = consentValue() === null ? queryValues() : {};
  var pending = Object.keys(pendingValues).length ? { at: Date.now(), values: pendingValues } : null;
  var refusedInDocument = false;
  function read() {
    if (!consented()) { clear(); return null; }
    try {
      var item = JSON.parse(window.localStorage.getItem(KEY) || 'null');
      var now = Date.now();
      if (!item || !Number.isFinite(item.at) || item.at > now + 300000 || now - item.at >= MAX_AGE || !item.values || typeof item.values !== 'object') { clear(); return null; }
      var values = {};
      FIELDS.forEach(function (key) { if (valid(key, item.values[key])) values[key] = item.values[key]; });
      if (!Object.keys(values).length) { clear(); return null; }
      return { at: item.at, values: values };
    } catch (_) { clear(); return null; }
  }
  function capture() {
    if (!consented()) { clear(); return; }
    if (refusedInDocument) return;
    var now = Date.now();
    var values = queryValues();
    var at = now;
    if (!Object.keys(values).length && pending && pending.at <= now && now - pending.at < PENDING_MAX_AGE) {
      values = pending.values;
      at = pending.at;
    }
    pending = null;
    if (!Object.keys(values).length) return;
    try { window.localStorage.setItem(KEY, JSON.stringify({ at: at, values: values })); } catch (_) {}
  }
  function appendToFormData(formData) {
    capture();
    var item = read();
    if (!item) return;
    formData.set('attribution_consent', 'accepted');
    formData.set('attribution_captured_at', String(item.at));
    FIELDS.forEach(function (key) { if (item.values[key]) formData.set(key, item.values[key]); });
  }
  window.neboAttribution = {
    appendToFormData: appendToFormData,
    consentChanged: function (value) {
      if (value === 'accepted') capture();
      else { refusedInDocument = true; pending = null; clear(); }
    }
  };
  window.addEventListener('storage', function (event) {
    if (event.key !== CONSENT_KEY) return;
    var accepted = event.newValue === 'accepted';
    if (accepted) capture();
    else { refusedInDocument = true; pending = null; clear(); }
    var state = accepted ? 'granted' : 'denied';
    if (window.document && window.document.documentElement) {
      window.document.documentElement.setAttribute('data-analytics-consent', state);
      window.document.documentElement.setAttribute('data-cookie-banner-state', 'hidden');
    }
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
    // The exported React banner has no storage listener. A tab with an open
    // first-visit banner must reload to show its existing Cookie button.
    if (event.oldValue !== 'accepted' && event.oldValue !== 'declined' && typeof window.location.reload === 'function') {
      window.location.reload();
      return;
    }
    try { if (window.neboPhone) window.neboPhone.consentChanged(accepted ? 'accepted' : 'declined'); } catch (_) {}
  });
  capture();
  read();
})(window);
