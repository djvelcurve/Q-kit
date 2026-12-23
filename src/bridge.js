/* ---- bridge.js ---- */
/* Environment detection and the two ways to reach Qortal:
 *   - reads:  the node's Core API by RELATIVE path (works in the Hub, on gateways, for visitors without an account)
 *   - writes: qortalRequest (only inside a Qortal UI)
 * Modes: 'hub' (bridge present), 'web' (no bridge, node API reachable), 'demo' (neither; in-memory backend),
 *        'offline' (neither, and the demo module is not bundled or disabled).
 * Never hard-code a host, not even a Qortal one: the CSP differs per environment and only relative paths are safe everywhere. */
(function (K) {
  'use strict';

  var mode = 'unknown';
  var qrFn = null;
  var apiOk = false;
  var demo = null;
  var actions = null;      // Set of action names reported by SHOW_ACTIONS, or null if unknown
  var envCache = null;

  /* qortalRequest is injected by the node as a top-level const, so window.qortalRequest is undefined in the Hub.
   * Check the bare identifier first, then global eval, then window (older UIs). */
  function findQR() {
    try { if (typeof qortalRequest === 'function') return qortalRequest; } catch (e) { /* not declared */ }
    try {
      var f = (0, eval)('typeof qortalRequest !== "undefined" ? qortalRequest : undefined');
      if (typeof f === 'function') return f;
    } catch (e) { /* eval blocked by CSP */ }
    if (typeof window !== 'undefined' && typeof window.qortalRequest === 'function') return window.qortalRequest;
    return null;
  }

  /* Values the node sets for the app before it runs. An app knows its own identity without any request. */
  function ctx() {
    return {
      name: typeof _qdnName !== 'undefined' ? _qdnName : null,
      service: typeof _qdnService !== 'undefined' ? _qdnService : null,
      identifier: typeof _qdnIdentifier !== 'undefined' ? _qdnIdentifier : null,
      path: typeof _qdnPath !== 'undefined' ? _qdnPath : null,
      base: typeof _qdnBase !== 'undefined' ? _qdnBase : null,
      theme: typeof _qdnTheme !== 'undefined' ? _qdnTheme : null,
      lang: typeof _qdnLang !== 'undefined' ? _qdnLang : null,
      context: typeof _qdnContext !== 'undefined' ? _qdnContext : null
    };
  }

  function fetchTimeout(path, ms, init) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    var opts = Object.assign({ headers: { Accept: 'application/json, text/plain, */*' } }, init || {});
    if (ctl) opts.signal = ctl.signal;
    return fetch(path, opts).finally(function () { clearTimeout(t); });
  }

  async function probe() {
    if (typeof fetch !== 'function') return false;
    try {
      var r = await fetchTimeout('/blocks/height', 5000);
      if (!r.ok) return false;
      return /^\d+$/.test((await r.text()).trim());
    } catch (e) { return false; }
  }
  /* Gateways may expose fewer endpoints; a search answer is enough to read. */
  async function probeSearch() {
    if (typeof fetch !== 'function') return false;
    try {
      var r = await fetchTimeout('/arbitrary/resources/search?service=APP&limit=1', 5000);
      return r.ok && Array.isArray(JSON.parse(await r.text()));
    } catch (e) { return false; }
  }

  async function detect() {
    var loc = typeof location !== 'undefined' ? location : null;
    var forceDemo = !!loc && (/[?&#]demo=1\b/.test(loc.href) || loc.protocol === 'file:');
    // A public gateway (qortal.link/app/...) injects qortalRequest too, but there is no UI behind it. Core's
    // q-apps-gateway.js answers account, publish and payment requests with an error AND covers the page with its own
    // English notice; other UI actions are never answered. So: a plain visitor with a readable node, no requests.
    var gateway = !forceDemo && ctx().context === 'gateway';
    qrFn = forceDemo || gateway ? null : findQR();
    apiOk = forceDemo ? false : (await probe()) || (gateway && await probeSearch());
    actions = null; envCache = null; demo = null;
    if (qrFn) mode = 'hub';
    else if (apiOk || gateway) mode = 'web';
    else if (K.demo && K.config.demo !== false) { mode = 'demo'; demo = K.demo.create(); }
    else mode = 'offline';
    return mode;
  }

  /* Bridge without any probing, for pages that must draw at once (Home widgets): 'hub' when a Qortal UI is behind the
   * page, otherwise unchanged. Reads through api() still need detect(). */
  function attach() {
    var loc = typeof location !== 'undefined' ? location : null;
    if (mode !== 'unknown' || (loc && /[?&#]demo=1\b/.test(loc.href)) || ctx().context === 'gateway') return mode;
    qrFn = findQR();
    if (qrFn) mode = 'hub';
    return mode;
  }

  /* Read from the Core API. Returns parsed JSON when possible, otherwise text. */
  async function api(path, timeout) {
    if (mode === 'demo') return demo.get(path);
    if (!apiOk) throw K.error('NO_API', 'Core API not reachable: ' + path);
    var r;
    try { r = await fetchTimeout(path, timeout || 25000); }
    catch (e) { throw K.error(e && e.name === 'AbortError' ? 'TIMEOUT' : 'HTTP', 'Request failed: ' + path); }
    var txt = await r.text();
    if (!r.ok) throw K.error('HTTP', 'HTTP ' + r.status + ' ' + path, { status: r.status, body: txt });
    try { return JSON.parse(txt); } catch (e) { return txt; }
  }

  /* Declined, in the languages the Hub offers. Newer Hubs send a code (USER_DECLINED) for most actions, older ones and
   * foreign coin payments only a sentence in the user's language. */
  var DECLINED = /declin|denied|reject|not allowed|cancel|abgelehnt|rechaz|refus[ée]|rifiutat|recus(?:ou|ado)|отклон|拒否|拒绝|keeldu|tagasi lükatud/i;
  /* .code is one of the kit's codes, .host the code the UI sent (if any), .cause the original error. */
  function normalizeError(err) {
    if (err && err.name === 'QKitError') return err;
    var host = err && typeof err === 'object' && typeof err.code === 'string' ? err.code : '';
    var msg = typeof err === 'string' ? err : (err && (err.error || err.message)) || 'ERROR';
    if (typeof msg !== 'string') msg = 'ERROR';
    if (!host && /^(USER_DECLINED|PAYMENT_OUTCOME_UNKNOWN|HUB_LOCKED)$/.test(msg)) host = msg;
    // A coded error repeats the code in .error; the sentence for people is in .message.
    if (host && msg === host && typeof err === 'object' && typeof err.message === 'string' && err.message && host !== 'USER_DECLINED') msg = err.message;
    var code = 'ERROR';
    if (host === 'PAYMENT_OUTCOME_UNKNOWN') code = 'UNCERTAIN';
    else if (host === 'HUB_LOCKED') code = 'ERROR';
    else if (host === 'USER_DECLINED' || DECLINED.test(msg)) code = 'DECLINED';
    // The host's own time limit: q-apps.js gives up on a payment after 5 minutes, on most reads after 30 seconds.
    else if (/timed out|timeout/i.test(msg)) code = 'TIMEOUT';
    else if (/public node/i.test(msg)) code = 'PUBLIC_NODE';
    else if (/missing fields?/i.test(msg)) code = 'INVALID';
    return K.error(code, msg, { cause: err, host: host });
  }

  /* qortalRequest with a timeout. Unknown actions are never answered by the Hub, so silence must not hang the UI.
   * Default is long because many actions wait for the user to approve a dialog; pass a short timeout for plain reads. */
  async function request(payload, timeout) {
    if (mode === 'demo') {
      try { return await demo.request(payload); } catch (e) { throw normalizeError(e); }
    }
    if (mode !== 'hub' || !qrFn) throw K.error('NO_BRIDGE', 'qortalRequest is not available here');
    var timer;
    var res;
    try {
      res = await Promise.race([
        qrFn(payload),
        new Promise(function (_, rej) {
          timer = setTimeout(function () { rej(K.error('TIMEOUT', 'No answer for ' + (payload && payload.action))); }, timeout || 10 * 60 * 1000);
        })
      ]);
    } catch (e) { throw normalizeError(e); }
    finally { clearTimeout(timer); }
    if (res && typeof res === 'object' && res.error) throw normalizeError(res);
    return res;
  }

  /* Which actions does this UI really offer? SHOW_ACTIONS is the only reliable source:
   * docs lag behind, and a timeout proves neither existence nor absence. */
  async function capabilities(force) {
    if (actions && !force) return actions;
    if (mode !== 'hub' && mode !== 'demo') return null;
    try {
      var list = await request({ action: 'SHOW_ACTIONS' }, 8000);
      if (Array.isArray(list)) actions = new Set(list);
    } catch (e) { actions = null; }
    return actions;
  }
  /* true / false once capabilities() has answered, null while unknown. */
  function supports(action) { return actions ? actions.has(action) : null; }
  /* Throws UNSUPPORTED if the UI is known not to offer the action; lets it through while unknown. */
  async function need(action) {
    await capabilities();
    if (supports(action) === false) throw K.error('UNSUPPORTED', action + ' is not available in this Qortal UI');
  }

  /* Two classes of users exist: own node vs. public node. Node-bound actions fail on a public node. */
  async function env(force) {
    if (envCache && !force) return envCache;
    var e = { mode: mode, apiOk: apiOk, ui: null, publicNode: null, ctx: ctx() };
    if (mode === 'hub' || mode === 'demo') {
      try { e.ui = await request({ action: 'WHICH_UI' }, 8000); } catch (x) { /* unknown */ }
      try { e.publicNode = !!(await request({ action: 'IS_USING_PUBLIC_NODE' }, 8000)); } catch (x) { /* unknown */ }
    }
    envCache = e;
    return e;
  }

  /* Messages the host posts to the app. They are hints, not authority: never act on their content without checks.
   * Re-emitted as 'host:<ACTION>', e.g. K.on('host:THEME_CHANGED', fn). */
  var HOST_EVENTS = ['THEME_CHANGED', 'LANGUAGE_CHANGED', 'NAVIGATE_TO_PATH', 'PUBLISH_STATUS', 'QDN_RESOURCE_DISPLAYED',
    'RNS_MESSAGE', 'RNS_CONNECTION_STATE', 'PRIVATE_CHANNEL_MESSAGE', 'MOQ_OBJECT', 'MOQ_ERROR'];
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || typeof d !== 'object' || typeof d.action !== 'string') return;
      if (HOST_EVENTS.indexOf(d.action) < 0) return;
      K.emit('host:' + d.action, d);
      K.emit('host', d);
    });
  }

  K.bridge = {
    detect: detect, attach: attach, api: api, request: request, ctx: ctx, normalizeError: normalizeError,
    capabilities: capabilities, supports: supports, need: need, env: env,
    get mode() { return mode; },
    get apiOk() { return apiOk || mode === 'demo'; },
    get canWrite() { return mode === 'hub' || mode === 'demo'; },
    get demo() { return demo; },
    HOST_EVENTS: HOST_EVENTS
  };
})(QKit);
