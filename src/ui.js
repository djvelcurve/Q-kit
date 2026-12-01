/* ---- ui.js ---- */
/* The few UI pieces every app needs. Deliberately unstyled beyond layout: colours come from CSS variables
 * (--qk-toast-bg, --qk-toast-fg, --qk-toast-ok, --qk-toast-err, --qk-toast-radius) so each app keeps its own look. */
(function (K) {
  'use strict';
  var box = null;

  var CSS = '.qk-toasts{position:fixed;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);' +
    'display:flex;flex-direction:column;gap:8px;z-index:2147483000;pointer-events:none;max-width:min(92vw,520px)}' +
    '.qk-toast{pointer-events:auto;padding:10px 14px;border-radius:var(--qk-toast-radius,10px);font:inherit;line-height:1.35;' +
    'background:var(--qk-toast-bg,#1d1f24);color:var(--qk-toast-fg,#fff);box-shadow:0 6px 24px rgba(0,0,0,.28);' +
    'border-left:4px solid transparent;opacity:0;transform:translateY(8px);transition:opacity .18s,transform .18s}' +
    '.qk-toast.qk-in{opacity:1;transform:none}' +
    '.qk-toast.qk-ok{border-left-color:var(--qk-toast-ok,#3ecf8e)}.qk-toast.qk-err{border-left-color:var(--qk-toast-err,#ff6b6b)}' +
    '@media (prefers-reduced-motion:reduce){.qk-toast{transition:none}}';

  function ensure() {
    if (box || typeof document === 'undefined') return box;
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    box = document.createElement('div');
    box.className = 'qk-toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    return box;
  }

  /* toast('Saved', { type: 'ok' | 'err' | 'info', ms: 3500 }). Text only — never HTML. */
  function toast(message, opts) {
    opts = opts || {};
    var b = ensure();
    if (!b) return;
    var el = document.createElement('div');
    el.className = 'qk-toast' + (opts.type === 'ok' ? ' qk-ok' : opts.type === 'err' ? ' qk-err' : '');
    el.textContent = String(message);
    b.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('qk-in'); });
    var ms = opts.ms || (opts.type === 'err' ? 6000 : 3500);
    setTimeout(function () {
      el.classList.remove('qk-in');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, ms);
  }

  /* Disable a button while its action runs, so a second click cannot publish or pay twice. */
  async function busy(button, fn) {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try { return await fn(); }
    finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  }

  /* Maps an error to an i18n key the app can translate: 'err.DECLINED', 'err.TIMEOUT', ... Falls back to the message. */
  function errorText(err) {
    var code = (err && err.code) || 'ERROR';
    var key = 'err.' + code;
    var txt = K.i18n ? K.i18n.t(key) : key;
    return txt !== key ? txt : (err && err.message) || code;
  }

  K.ui = { toast: toast, busy: busy, errorText: errorText };
})(QKit);
