const test = require('node:test');
const assert = require('node:assert/strict');
const { load, memoryStorage } = require('./helpers.cjs');
const WIDGET = { search: '?goWidget=1&theme=light&lang=de', href: 'http://n/render/APP/Fascicle?goWidget=1&theme=light&lang=de', protocol: 'http:' };
const ctx = { _qdnName: 'My App', _qdnTheme: 'dark', _qdnLang: 'en' };

test('start reads the address at once, without any request', () => {
  const calls = [];
  const K = load({ location: WIDGET, globals: ctx, bridge: async (p) => { calls.push(p.action); } });
  assert.deepEqual({ ...K.widget.start() }, { active: true, theme: 'light', lang: 'de' });
  assert.equal(K.bridge.mode, 'hub');
  assert.deepEqual(calls, []);
});
test('opened as a normal app, GO_WIDGET_* is never asked', async () => {
  const calls = [];
  const K = load({ location: { search: '', href: 'http://n/render/APP/X', protocol: 'http:' }, globals: ctx, bridge: async (p) => { calls.push(p.action); } });
  assert.equal(K.widget.start().active, false);
  assert.equal(await K.widget.size({ width: 'half', height: 140 }), null);
  assert.equal(await K.widget.info(), null);
  assert.deepEqual(calls, []);
});
test('size passes the wish on and survives a refusal', async () => {
  let last, fail = false;
  const K = load({ location: WIDGET, globals: ctx, bridge: async (p) => { last = p; if (fail) throw { error: 'WIDGET_REQUEST_NOT_ALLOWED' }; return { applied: true }; } });
  K.widget.start();
  assert.equal((await K.widget.size({ width: 'half', height: 140 })).applied, true);
  assert.deepEqual({ ...last }, { action: 'GO_WIDGET_SET_SIZE', width: 'half', height: 140 });
  fail = true;
  assert.equal(await K.widget.size({ width: 'half' }), null);
});
test('the account is not asked for on its own before the user agreed once', async () => {
  let asked = 0, decline = false;
  const localStorage = memoryStorage();
  const mk = () => { const K = load({ localStorage, location: WIDGET, globals: ctx, bridge: async () => { asked++; if (decline) throw { error: 'User declined request' }; return { address: 'Qabc' }; } }); K.widget.start(); return K; };
  assert.equal(await mk().widget.account({ quiet: true }), null);
  assert.equal(asked, 0);
  assert.equal(await mk().widget.account(), 'Qabc');
  assert.equal(await mk().widget.account({ quiet: true }), 'Qabc');
  decline = true;
  assert.equal(await mk().widget.account({ quiet: true }), null);
  decline = false;
  const before = asked;
  assert.equal(await mk().widget.account({ quiet: true }), null, 'a declined quiet request is not repeated');
  assert.equal(asked, before);
});
test('a slow quiet answer means a dialog was shown: not again on its own', async () => {
  const localStorage = memoryStorage();
  let wait = 0, asked = 0;
  const mk = () => { const K = load({ localStorage, location: WIDGET, globals: ctx, bridge: async () => { asked++; await new Promise((r) => setTimeout(r, wait)); return { address: 'Qabc' }; } }); K.widget.start(); return K; };
  await mk().widget.account();
  wait = 2700;
  assert.equal(await mk().widget.account({ quiet: true }), 'Qabc');
  assert.equal(await mk().widget.account({ quiet: true }), null);
  assert.equal(asked, 2);
});
test('account after a tap reports a refusal, and a malformed address is no account', async () => {
  let K = load({ location: WIDGET, globals: ctx, bridge: async () => { throw { error: 'User declined request' }; } });
  K.widget.start();
  await assert.rejects(K.widget.account(), { code: 'DECLINED' });
  K = load({ location: WIDGET, globals: ctx, bridge: async () => ({ address: 'x/../y' }) });
  K.widget.start();
  await assert.rejects(K.widget.account(), { code: 'NO_ACCOUNT' });
});
test('open links the app of the same name, false without a UI', async () => {
  let last;
  let K = load({ location: WIDGET, globals: ctx, bridge: async (p) => { last = p; return true; } });
  K.widget.start();
  assert.equal(await K.widget.open('/plan'), true);
  assert.equal(last.qortalLink, 'qortal://APP/My%20App/plan');
  K = load({ location: WIDGET, globals: ctx });
  K.widget.start();
  assert.equal(await K.widget.open(), false);
});
test('a public gateway stays without requests', async () => {
  let asked = 0;
  const K = load({ location: WIDGET, globals: { ...ctx, _qdnContext: 'gateway' }, bridge: async () => { asked++; } });
  K.widget.start();
  assert.equal(await K.widget.open(), false);
  await assert.rejects(K.widget.account(), { code: 'NO_BRIDGE' });
  assert.equal(asked, 0);
});
