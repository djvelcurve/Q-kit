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

  /* ---- Dialogs ----
   * Replacements for window.confirm / prompt / alert. The native ones are unreliable inside Q-Apps: the desktop
   * Qortal Hub runs on Electron, which does not support prompt() at all, and a sandboxed iframe without
   * allow-modals silently returns false/null for all three. These are plain DOM, promise-based and themed through
   * CSS variables (--qk-dlg-bg, --qk-dlg-fg, --qk-dlg-muted, --qk-dlg-line, --qk-dlg-accent, --qk-dlg-accent-fg,
   * --qk-dlg-danger, --qk-dlg-radius, --qk-dlg-field-bg), falling back to the page's own colours.
   *
   *   if (await QKit.ui.confirm('Delete "Tides"?', { okLabel: 'Delete', danger: true })) ...
   *   const title = await QKit.ui.prompt('New title', current);   // string, or null when cancelled
   *   await QKit.ui.alert('Saved.');
   *
   * Labels: opts.okLabel / opts.cancelLabel, else i18n keys 'dlg.ok' / 'dlg.cancel' when the app defines them,
   * else OK / Cancel in the document language (en, de, es built in). Text only — never HTML.
   * Only one dialog at a time: a second call waits until the first one is closed. */
  var DLG_CSS = '.qk-dlg-wrap{position:fixed;inset:0;z-index:2147483100;display:flex;align-items:center;justify-content:center;' +
    'padding:20px;background:rgba(10,10,16,.48);opacity:0;transition:opacity .15s}' +
    '.qk-dlg-wrap.qk-in{opacity:1}' +
    '.qk-dlg{width:min(420px,100%);background:var(--qk-dlg-bg,Canvas);color:var(--qk-dlg-fg,CanvasText);' +
    'border:1px solid var(--qk-dlg-line,rgba(127,127,127,.25));border-radius:var(--qk-dlg-radius,16px);padding:20px;' +
    'box-shadow:0 18px 60px rgba(0,0,0,.35);font:inherit;max-height:85dvh;overflow:auto;transform:translateY(8px) scale(.98);transition:transform .15s}' +
    '.qk-dlg-wrap.qk-in .qk-dlg{transform:none}' +
    '.qk-dlg-msg{margin:0 0 16px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}' +
    '.qk-dlg-field{display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:10px 12px;font:inherit;color:inherit;' +
    'background:var(--qk-dlg-field-bg,transparent);border:1px solid var(--qk-dlg-line,rgba(127,127,127,.35));border-radius:10px}' +
    '.qk-dlg-field:focus{outline:2px solid var(--qk-dlg-accent,Highlight);outline-offset:1px}' +
    '.qk-dlg-row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}' +
    '.qk-dlg-btn{font:inherit;font-weight:600;min-height:40px;padding:8px 16px;border-radius:999px;cursor:pointer;' +
    'border:1px solid var(--qk-dlg-line,rgba(127,127,127,.35));background:transparent;color:inherit}' +
    '.qk-dlg-btn.qk-ok{background:var(--qk-dlg-accent,Highlight);color:var(--qk-dlg-accent-fg,HighlightText);border-color:transparent}' +
    '.qk-dlg-btn.qk-danger{background:var(--qk-dlg-danger,#d93a3a);color:#fff;border-color:transparent}' +
    '.qk-dlg-btn:focus-visible{outline:2px solid var(--qk-dlg-accent,Highlight);outline-offset:2px}' +
    '@media (prefers-reduced-motion:reduce){.qk-dlg-wrap,.qk-dlg{transition:none}}';
  var DLG_WORDS = { en: ['OK', 'Cancel'], de: ['OK', 'Abbrechen'], es: ['Aceptar', 'Cancelar'] };
  var dlgStyled = false;
  var dlgQueue = Promise.resolve();

  function dlgLabels(opts) {
    var doc = typeof document !== 'undefined' ? document : null;
    var lang = (K.i18n && K.i18n.lang) || (doc && doc.documentElement && doc.documentElement.lang) ||
      (typeof navigator !== 'undefined' && navigator.language) || 'en';
    var words = DLG_WORDS[String(lang).toLowerCase().split(/[-_]/)[0]] || DLG_WORDS.en;
    function fromI18n(key, fallback) {
      if (!K.i18n) return fallback;
      var v = K.i18n.t(key);
      return v && v !== key ? v : fallback;
    }
    return {
      ok: opts.okLabel || fromI18n('dlg.ok', words[0]),
      cancel: opts.cancelLabel || fromI18n('dlg.cancel', words[1])
    };
  }

  /* kind: 'confirm' | 'prompt' | 'alert'. Resolves true/false, string/null, or undefined. */
  function openDialog(kind, message, value, opts) {
    opts = opts || {};
    var cancelValue = kind === 'confirm' ? false : kind === 'prompt' ? null : undefined;
    if (typeof document === 'undefined' || !document.body) return Promise.resolve(cancelValue);
    if (!dlgStyled) {
      var st = document.createElement('style');
      st.textContent = DLG_CSS;
      document.head.appendChild(st);
      dlgStyled = true;
    }
    var labels = dlgLabels(opts);
    return new Promise(function (resolve) {
      var before = document.activeElement;
      var wrap = document.createElement('div');
      wrap.className = 'qk-dlg-wrap';
      var dlg = document.createElement('div');
      dlg.className = 'qk-dlg';
      dlg.setAttribute('role', kind === 'alert' ? 'alertdialog' : 'dialog');
      dlg.setAttribute('aria-modal', 'true');
      var msg = document.createElement('p');
      msg.className = 'qk-dlg-msg';
      msg.id = 'qk-dlg-msg-' + Date.now();
      msg.textContent = String(message == null ? '' : message);
      dlg.setAttribute('aria-labelledby', msg.id);
      dlg.appendChild(msg);
      var field = null;
      if (kind === 'prompt') {
        field = document.createElement(opts.multiline ? 'textarea' : 'input');
        field.className = 'qk-dlg-field';
        if (opts.multiline) { field.rows = 5; } else field.type = 'text';
        field.value = value == null ? '' : String(value);
        if (opts.placeholder) field.setAttribute('placeholder', opts.placeholder);
        if (opts.maxLength) field.setAttribute('maxlength', String(opts.maxLength));
        field.setAttribute('aria-labelledby', msg.id);
        dlg.appendChild(field);
      }
      var row = document.createElement('div');
      row.className = 'qk-dlg-row';
      var cancelBtn = null;
      if (kind !== 'alert') {
        cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'qk-dlg-btn';
        cancelBtn.textContent = labels.cancel;
        row.appendChild(cancelBtn);
      }
      var okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'qk-dlg-btn ' + (opts.danger ? 'qk-danger' : 'qk-ok');
      okBtn.textContent = labels.ok;
      row.appendChild(okBtn);
      dlg.appendChild(row);
      wrap.appendChild(dlg);

      var done = false;
      function close(result) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        if (before && typeof before.focus === 'function') { try { before.focus(); } catch (e) { /* gone */ } }
        resolve(result);
      }
      function accept() { close(kind === 'confirm' ? true : kind === 'prompt' ? field.value : undefined); }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(cancelValue); }
        else if (e.key === 'Enter') {
          if (opts.multiline && e.target === field && !e.ctrlKey && !e.metaKey) return;
          e.preventDefault(); e.stopPropagation();
          if (cancelBtn && e.target === cancelBtn) close(cancelValue); else accept();
        }
        else if (e.key === 'Tab') {
          /* keep focus inside the dialog */
          var items = [field, cancelBtn, okBtn].filter(Boolean);
          var i = items.indexOf(document.activeElement);
          e.preventDefault();
          var next = items[(i + (e.shiftKey ? items.length - 1 : 1)) % items.length] || items[0];
          next.focus();
        }
      }
      okBtn.addEventListener('click', accept);
      if (cancelBtn) cancelBtn.addEventListener('click', function () { close(cancelValue); });
      wrap.addEventListener('click', function (e) { if (e.target === wrap) close(cancelValue); });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(wrap);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { wrap.classList.add('qk-in'); });
      else wrap.classList.add('qk-in');
      if (field) { field.focus(); if (field.select) field.select(); }
      else if (opts.danger && cancelBtn) cancelBtn.focus(); /* a stray Enter must not delete */
      else okBtn.focus();
    });
  }

  function queued(kind) {
    return function (message, a, b) {
      var value = kind === 'prompt' ? a : undefined;
      var opts = kind === 'prompt' ? b : a;
      var run = function () { return openDialog(kind, message, value, opts); };
      var p = dlgQueue.then(run, run);
      dlgQueue = p.then(function () {}, function () {});
      return p;
    };
  }

  K.ui = {
    toast: toast, busy: busy, errorText: errorText,
    confirm: queued('confirm'), prompt: queued('prompt'), alert: queued('alert')
  };
})(QKit);
