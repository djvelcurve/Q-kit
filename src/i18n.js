/* ---- i18n.js ---- */
/* Translations. Language order: the user's own choice > the Qortal UI's language > the browser (off with
 * configure({ browserLang: false })) > default.
 * Markup: <span data-i18n="key"></span>, <input data-i18n-attr="placeholder:key;title:key2">. */
(function (K) {
  'use strict';
  var U = K.util;
  var dicts = {};
  var lang = null;
  var userChose = false;

  function pick(candidate) {
    if (!candidate) return null;
    var c = String(candidate).toLowerCase();
    var langs = K.config.langs || [];
    if (langs.indexOf(c) >= 0) return c;
    var short = c.split(/[-_]/)[0];
    return langs.indexOf(short) >= 0 ? short : null;
  }

  var hostLang = null;

  /* Language without the user's own choice: the Qortal UI's, then (unless browserLang: false) the browser's, then default. */
  function automatic() {
    var nav = K.config.browserLang !== false && typeof navigator !== 'undefined' ? navigator.language : null;
    return pick(hostLang || K.bridge.ctx().lang) || pick(nav) || K.config.defaultLang;
  }

  function init(dictionaries) {
    if (dictionaries) load(dictionaries);
    var stored = U.store.get('lang', null);
    userChose = !!pick(stored);
    lang = pick(stored) || automatic();
    apply();
    return lang;
  }

  function applyAutomatic() {
    var next = automatic();
    if (next !== lang) { lang = next; apply(); K.emit('lang', lang); }
    return lang;
  }

  /* Drop the user's own choice and follow the Qortal UI again. */
  function follow() {
    userChose = false;
    U.store.remove('lang');
    return applyAutomatic();
  }

  /* load({ en: { key: 'Text' }, de: { ... } }) — can be called repeatedly to add keys. */
  function load(dictionaries) {
    Object.keys(dictionaries).forEach(function (l) { dicts[l] = Object.assign(dicts[l] || {}, dictionaries[l]); });
  }

  /* t('greet', { name }) with "Hello {name}". Falls back to the default language, then to the key itself. */
  function t(key, vars) {
    var s = (dicts[lang] && dicts[lang][key]);
    if (s == null) s = dicts[K.config.defaultLang] && dicts[K.config.defaultLang][key];
    if (s == null) return key;
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? String(vars[k]) : m; });
  }

  function setLang(l, fromHost) {
    var p = pick(l);
    if (!p) return lang;
    if (!fromHost) { userChose = true; U.store.set('lang', p); }
    if (p === lang) return lang;
    lang = p;
    apply();
    K.emit('lang', lang);
    return lang;
  }

  function apply(root) {
    if (typeof document === 'undefined') return;
    var r = root || document;
    if (!root && document.documentElement) document.documentElement.lang = lang || K.config.defaultLang;
    r.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    r.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      el.getAttribute('data-i18n-attr').split(';').forEach(function (pair) {
        var i = pair.indexOf(':');
        if (i > 0) el.setAttribute(pair.slice(0, i).trim(), t(pair.slice(i + 1).trim()));
      });
    });
  }

  /* Follow the UI's language unless the user picked one inside the app. */
  K.on('host:LANGUAGE_CHANGED', function (d) {
    if (!d || !d.language) return;
    hostLang = d.language;
    if (!userChose) applyAutomatic();   // an unsupported UI language falls back like at start
  });

  K.i18n = { init: init, load: load, t: t, setLang: setLang, follow: follow, apply: apply,
    get lang() { return lang; }, get following() { return !userChose; } };
  K.t = t;
})(QKit);
