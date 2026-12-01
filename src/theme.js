/* ---- theme.js ---- */
/* Light/dark. Order: the user's own choice > the Qortal UI's theme > the system. Sets <html data-theme="dark|light">;
 * the app's CSS decides what that looks like. */
(function (K) {
  'use strict';
  var U = K.util;
  var theme = 'dark';
  var userChose = false;

  function norm(v) { return v === 'light' || v === 'dark' ? v : null; }

  function system() {
    try { return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
    catch (e) { return 'dark'; }
  }

  function apply() {
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.setAttribute('data-theme', theme);
  }

  function init() {
    var stored = norm(U.store.get('theme', null));
    userChose = !!stored;
    theme = stored || norm(K.bridge.ctx().theme) || system();
    apply();
    return theme;
  }

  function set(v, fromHost) {
    var n = norm(v);
    if (!n || n === theme) return theme;
    theme = n;
    if (!fromHost) { userChose = true; U.store.set('theme', n); }
    apply();
    K.emit('theme', theme);
    return theme;
  }

  function toggle() { return set(theme === 'dark' ? 'light' : 'dark'); }

  K.on('host:THEME_CHANGED', function (d) { if (!userChose && d) set(d.theme, true); });

  K.theme = { init: init, set: set, toggle: toggle, get current() { return theme; } };
})(QKit);
