/* ---- core.js ---- */
/* Namespace, configuration, errors and a tiny event emitter. Every other module hangs off QKit. */
var QKit = (function () {
  'use strict';

  var K = {
    version: '0.23.0',
    config: {
      app: 'app',            // short app id, used in logs
      prefix: 'app_',        // QDN identifier prefix for everything this app publishes
      storagePrefix: 'app:', // localStorage key prefix
      defaultLang: 'en',
      langs: ['en'],
      demo: true,            // fall back to the in-memory demo backend when no node is reachable
      browserLang: true      // without a choice and without a UI language, use the browser's language
    }
  };

  /* Errors carry a stable .code so UIs can react without parsing messages.
   * Codes: NO_BRIDGE, NO_API, TIMEOUT, UNCERTAIN, DECLINED, UNSUPPORTED, NO_ACCOUNT, NO_NAME, NO_APP_NAME, INVALID, HTTP, ERROR */
  function QKitError(code, message, extra) {
    var e = new Error(message || code);
    e.name = 'QKitError';
    e.code = code;
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) e[k] = extra[k];
    return e;
  }
  K.error = QKitError;

  var handlers = {};
  K.on = function (evt, fn) {
    (handlers[evt] = handlers[evt] || []).push(fn);
    return function off() {
      var list = handlers[evt] || [];
      var i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  };
  K.emit = function (evt, data) {
    (handlers[evt] || []).slice().forEach(function (fn) {
      try { fn(data); } catch (e) { if (typeof console !== 'undefined') console.error('[QKit] handler for ' + evt, e); }
    });
  };

  K.configure = function (cfg) {
    if (cfg) for (var k in cfg) if (Object.prototype.hasOwnProperty.call(cfg, k)) K.config[k] = cfg[k];
    return K.config;
  };

  /* One call to start: configure, detect the environment, wire i18n/theme if those modules are present. */
  K.init = async function (cfg) {
    K.configure(cfg);
    var mode = await K.bridge.detect();
    if (K.theme) K.theme.init();
    if (K.i18n) K.i18n.init(cfg && cfg.i18n);
    K.emit('ready', { mode: mode });
    return mode;
  };

  /* init once, on first need: for apps with a bridge of their own that use a single kit module (a mail, a report).
   * Later calls return the first result; after a failure the next call tries again. */
  var readying = null;
  K.ready = function (cfg) {
    if (!readying) readying = K.init(cfg).catch(function (e) { readying = null; throw e; });
    return readying;
  };

  return K;
})();
