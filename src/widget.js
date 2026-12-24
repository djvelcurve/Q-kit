/* ---- widget.js ---- */
/* Home widgets (Qortal Hub 3.1 and Qortal GO): a small Q-App in a frame on the Home screen, published as APP with the
 * tag "go-widget" and an identifier starting with "go-widget". The contract, from the Hub's docs/home-widgets.md:
 *   - the page is opened with ?goWidget=1&theme=dark|light&lang=xx and draws on a transparent background;
 *   - it may read and open apps. Paying, publishing, decrypting, chat, files and unknown actions are refused
 *     (code WIDGET_REQUEST_NOT_ALLOWED); asking for the account or opening a tab only works while Home is showing;
 *   - it pauses while it is not visible and polls at most every 30 s.
 * So: start() draws nothing and waits for nothing, and every request here fails softly. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;
  var MIN_POLL = 30000, QUIET = 2500, REMEMBER = 'widget.account', VIEW = 'widget.view.';
  var active = false, visible = true, theme = null, lang = null, started = false;

  function param(name) {
    try { return new URLSearchParams(location.search || '').get(name); } catch (e) { return null; }
  }
  function applyTheme(v) {
    if ((v !== 'dark' && v !== 'light') || v === theme) return;
    theme = v;
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.setAttribute('data-theme', theme);
    if (started) K.emit('widget:theme', theme);
  }
  function applyLang(v) {
    if (typeof v !== 'string' || !/^[a-z]{2}([-_][a-z]{2,4})?$/i.test(v) || v === lang) return;
    lang = v;
    if (started) K.emit('widget:lang', lang);
  }

  /* Synchronous. Returns { active, theme, lang }; active is false when the page was opened like a normal app. */
  function start() {
    if (started) return state();
    active = param('goWidget') === '1';
    B.attach();
    applyTheme(param('theme') || B.ctx().theme || 'dark');
    applyLang(param('lang') || B.ctx().lang || (typeof navigator !== 'undefined' && navigator.language) || 'en');
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('message', function (ev) {
        var d = ev && ev.data;
        if (!d || typeof d !== 'object') return;
        if (d.action === 'GO_WIDGET_VISIBILITY' && d.payload) show(d.payload.visible !== false);
        else if (d.action === 'THEME_CHANGED') applyTheme(d.theme);
        else if (d.action === 'LANGUAGE_CHANGED') applyLang(d.language);
      });
    }
    started = true;
    return state();
  }
  function state() { return { active: active, theme: theme, lang: lang }; }
  function show(v) {
    if (v === visible) return;
    visible = v;
    K.emit('widget:visible', visible);
  }

  /* GO_WIDGET_* is never answered outside a widget frame: only asked inside one, null when there is no answer. */
  async function own(payload) {
    if (!active) return null;
    try { return await B.request(payload, 3000); } catch (e) { return null; }
  }
  /* size({ width: 'small' | 'half' | 'full', height: 140 }): taken until the user resizes the widget. */
  function size(s) { return own(Object.assign({ action: 'GO_WIDGET_SET_SIZE' }, s)); }
  function info() { return own({ action: 'GO_WIDGET_INFO' }); }

  /* The signed-in address. The UI asks the user unless "always allow" was ticked, and a Home screen must not greet
   * people with a dialog. So account({ quiet: true }) only asks when the last answer came at once, which means without
   * a dialog; otherwise it returns null and the widget shows a button that calls account(). */
  async function account(opts) {
    var quiet = !!(opts && opts.quiet);
    if (quiet && U.store.get(REMEMBER, null) !== 'quiet') return null;
    var from = Date.now();
    var acc;
    try { acc = await B.request({ action: 'GET_USER_ACCOUNT' }); }
    catch (e) {
      if (e.code === 'DECLINED' || quiet) U.store.remove(REMEMBER);
      if (quiet) return null;
      throw e;
    }
    var address = acc && acc.address;
    if (typeof address !== 'string' || !/^[a-zA-Z0-9]{1,128}$/.test(address)) {
      if (quiet) return null;
      throw K.error('NO_ACCOUNT', 'No account');
    }
    // After a tap there may have been a dialog with "always allow": try quietly once next time.
    if (!quiet || Date.now() - from < QUIET) U.store.set(REMEMBER, 'quiet');
    else U.store.remove(REMEMBER);
    return address;
  }

  /* Opens the full app (by default the one published under the widget's own name). False when there is no UI to do it.
   * open(path, { name, reuse }): with reuse the Hub shows the app where it is already open instead of adding a second
   * tab. That matters for apps that keep their state in memory: two tabs would overwrite each other. The Hub hands the
   * path to the open tab (NAVIGATE_TO_PATH) and loads it there again if the app does not answer NAVIGATION_SUCCESS
   * within a second, so only ask for it when a reload loses nothing. */
  async function open(path, opts) {
    var o = opts && typeof opts === 'object' ? opts : { name: opts };
    var n = o.name || B.ctx().name;
    if (!n) return false;
    var req = { action: 'OPEN_NEW_TAB', qortalLink: 'qortal://APP/' + encodeURIComponent(n) + (path ? '/' + String(path).replace(/^\/+/, '') : '') };
    if (o.reuse) req.navigateIfAlreadyOpen = true;
    try { await B.request(req, 15000); return true; }
    catch (e) { return false; }
  }

  /* A widget with several views: what the user picked, remembered on this device for each published identifier on its
   * own. Until then the identifier decides ('go-widget-progress' starts with 'progress'), so one file can be published
   * more than once to put two views on Home, which takes every widget only once. null: nothing says, use your default. */
  function slug() { return String(param('identifier') || B.ctx().identifier || '').replace(/^go-widget-?/i, '').toLowerCase(); }
  function view(names) {
    var id = slug(), picked = U.store.get(VIEW + id, null);
    return names.indexOf(picked) >= 0 ? picked : names.indexOf(id) >= 0 ? id : null;
  }
  function setView(name) { if (name == null) U.store.remove(VIEW + slug()); else U.store.set(VIEW + slug(), name); }

  /* Runs fn every ms (at least 30 s) while visible, and at once when the widget comes back into view. Returns stop(). */
  function every(fn, ms) {
    var timer = null, wait = Math.max(MIN_POLL, ms || MIN_POLL);
    function run() { try { fn(); } catch (e) { K.emit('error', e); } }
    function on() { if (!timer) timer = setInterval(run, wait); }
    function off() { clearInterval(timer); timer = null; }
    if (visible) on();
    var un = K.on('widget:visible', function (v) { if (v) { run(); on(); } else off(); });
    return function () { off(); un(); };
  }

  K.widget = { start: start, size: size, info: info, account: account, open: open, every: every, view: view, setView: setView,
    get active() { return active; }, get visible() { return visible; }, get theme() { return theme; }, get lang() { return lang; } };
})(QKit);
