/* QKit.ui.confirm / prompt / alert: own dialogs instead of the native ones (Electron has no prompt()). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

/* Just enough DOM for the dialog code. */
function fakeDocument(lang) {
  const listeners = {};
  function el(tag) {
    const handlers = {};
    const attrs = {};
    const node = {
      tagName: tag.toUpperCase(), children: [], parentNode: null, className: '', textContent: '', value: '', id: '', type: '',
      classList: { add(c) { node.className += ' ' + c; }, contains(c) { return node.className.split(/\s+/).includes(c); } },
      setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null },
      appendChild(c) { c.parentNode = node; node.children.push(c); return c; },
      removeChild(c) { node.children = node.children.filter((x) => x !== c); c.parentNode = null; return c; },
      addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
      fire(t, e = {}) { (handlers[t] || []).forEach((fn) => fn(Object.assign({ target: node, preventDefault() {}, stopPropagation() {} }, e))); },
      focus() { doc.activeElement = node; }, select() {}
    };
    return node;
  }
  const doc = {
    documentElement: { lang }, head: el('head'), body: el('body'), activeElement: null,
    createElement: el,
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter((x) => x !== fn); },
    key(key, extra = {}) { (listeners.keydown || []).slice().forEach((fn) => fn(Object.assign({ key, target: doc.activeElement, preventDefault() {}, stopPropagation() {} }, extra))); },
    listenerCount: () => (listeners.keydown || []).length
  };
  return doc;
}
const dialog = (doc) => doc.body.children.find((c) => c.className.includes('qk-dlg-wrap'));
const buttons = (doc) => dialog(doc).children[0].children.find((c) => c.className === 'qk-dlg-row').children;
const tick = () => new Promise((r) => setTimeout(r, 0));

test('confirm resolves true on OK, false on Cancel, Escape and backdrop; cleans up', async () => {
  const doc = fakeDocument('en');
  const K = load({ globals: { document: doc } });
  let p = K.ui.confirm('Delete it?');
  await tick();
  const [cancel, ok] = buttons(doc);
  assert.equal(cancel.textContent, 'Cancel');
  assert.equal(ok.textContent, 'OK');
  assert.equal(dialog(doc).children[0].children[0].textContent, 'Delete it?');
  ok.fire('click');
  assert.equal(await p, true);
  assert.equal(dialog(doc), undefined, 'dialog removed');
  assert.equal(doc.listenerCount(), 0, 'key listener removed');

  p = K.ui.confirm('Again?'); await tick();
  buttons(doc)[0].fire('click');
  assert.equal(await p, false);

  p = K.ui.confirm('Esc?'); await tick();
  doc.key('Escape');
  assert.equal(await p, false);

  p = K.ui.confirm('Backdrop?'); await tick();
  const wrap = dialog(doc); wrap.fire('click', { target: wrap });
  assert.equal(await p, false);
});

test('danger confirm focuses Cancel so a stray Enter does not delete', async () => {
  const doc = fakeDocument('en');
  const K = load({ globals: { document: doc } });
  const p = K.ui.confirm('Delete everything?', { danger: true, okLabel: 'Delete' });
  await tick();
  const [cancel, ok] = buttons(doc);
  assert.equal(ok.textContent, 'Delete');
  assert.ok(ok.className.includes('qk-danger'));
  assert.equal(doc.activeElement, cancel);
  doc.key('Enter');
  assert.equal(await p, false, 'Enter on the focused Cancel button cancels');
});

test('prompt returns the edited text, null when cancelled; German labels from the document language', async () => {
  const doc = fakeDocument('de');
  const K = load({ globals: { document: doc } });
  let p = K.ui.prompt('Neuer Titel', 'Alt');
  await tick();
  const field = dialog(doc).children[0].children.find((c) => c.tagName === 'INPUT');
  assert.equal(field.value, 'Alt');
  assert.equal(doc.activeElement, field);
  assert.equal(buttons(doc)[0].textContent, 'Abbrechen');
  field.value = 'Neu';
  doc.key('Enter');
  assert.equal(await p, 'Neu');

  p = K.ui.prompt('Neuer Titel', 'Alt'); await tick();
  doc.key('Escape');
  assert.equal(await p, null);
});

test('alert has one button; dialogs queue instead of stacking', async () => {
  const doc = fakeDocument('es');
  const K = load({ globals: { document: doc } });
  const a = K.ui.alert('Uno');
  const b = K.ui.confirm('Dos');
  await tick();
  assert.equal(doc.body.children.filter((c) => c.className.includes('qk-dlg-wrap')).length, 1, 'only one open');
  assert.equal(buttons(doc).length, 1);
  assert.equal(buttons(doc)[0].textContent, 'Aceptar');
  buttons(doc)[0].fire('click');
  assert.equal(await a, undefined);
  await tick();
  assert.equal(dialog(doc).children[0].children[0].textContent, 'Dos');
  buttons(doc)[1].fire('click');
  assert.equal(await b, true);
});

test('without a document the dialogs resolve to the cancel value instead of throwing', async () => {
  const K = load();
  assert.equal(await K.ui.confirm('x'), false);
  assert.equal(await K.ui.prompt('x', 'y'), null);
  assert.equal(await K.ui.alert('x'), undefined);
});
