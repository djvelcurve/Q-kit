const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { load, fakeFetch, memoryStorage } = require('./helpers.cjs');

/* ---------- environment detection ---------- */

test('bridge declared as top-level const (the real Hub case) is found', async () => {
  const K = load({ bridge: async () => 'ok', fetch: fakeFetch() });
  assert.equal(await K.bridge.detect(), 'hub');
  assert.equal(K.bridge.canWrite, true);
  assert.equal(await K.bridge.request({ action: 'X' }), 'ok');
});

test('bridge on window (older UIs) is found too', async () => {
  const K = load({ windowBridge: async () => 'ok' });
  assert.equal(await K.bridge.detect(), 'hub');
});

test('no bridge but a reachable node -> web mode: reads work, writes say NO_BRIDGE', async () => {
  const K = load({ fetch: fakeFetch({ '/names/address/': [{ name: 'Alice' }] }) });
  assert.equal(await K.bridge.detect(), 'web');
  assert.deepEqual(Array.from(await K.identity.namesOf('Qabc')), ['Alice']);
  await assert.rejects(K.bridge.request({ action: 'GET_USER_ACCOUNT' }), { code: 'NO_BRIDGE' });
});

test('public gateway: the injected qortalRequest has nobody behind it -> web mode, never hub or demo', async () => {
  const asked = [];
  const bridge = (r) => { asked.push(r.action); return new Promise(() => {}); };   // a gateway never answers UI actions
  const K = load({ bridge, fetch: fakeFetch({ '/names/Ana': { name: 'Ana' } }), globals: { _qdnContext: 'gateway' } });
  assert.equal(await K.bridge.detect(), 'web');
  assert.equal(K.bridge.canWrite, false);
  assert.equal((await K.bridge.api('/names/Ana')).name, 'Ana');
  await assert.rejects(K.identity.connect(), (e) => e.code === 'NO_BRIDGE');
  // a gateway that hides /blocks/height but serves searches still allows reads
  const only = async (url) => (String(url).startsWith('/arbitrary/resources/search')
    ? { ok: true, status: 200, text: async () => '[]' } : { ok: false, status: 404, text: async () => 'x' });
  const K2 = load({ bridge, fetch: only, globals: { _qdnContext: 'gateway' } });
  assert.equal(await K2.bridge.detect(), 'web');
  assert.equal(K2.bridge.apiOk, true);
  // unreachable API: still no sample data on a real page, and the app can tell
  const K3 = load({ bridge, globals: { _qdnContext: 'gateway' } });
  assert.equal(await K3.bridge.detect(), 'web');
  assert.equal(K3.bridge.apiOk, false);
  assert.deepEqual(asked, []);
  // the Qortal UI (context "render") stays what it was
  const K4 = load({ bridge, fetch: fakeFetch(), globals: { _qdnContext: 'render' } });
  assert.equal(await K4.bridge.detect(), 'hub');
});

test('nothing reachable -> demo mode; ?demo=1 forces it even inside a UI', async () => {
  const K = load({});
  assert.equal(await K.bridge.detect(), 'demo');
  const K2 = load({ bridge: async () => 'real', fetch: fakeFetch(), location: { href: 'http://x/render/APP/T?demo=1', protocol: 'http:' } });
  assert.equal(await K2.bridge.detect(), 'demo');
});

test('demo disabled -> offline', async () => {
  const K = load({});
  K.configure({ demo: false });
  assert.equal(await K.bridge.detect(), 'offline');
});

test('node-injected context values are read', async () => {
  const K = load({ globals: { _qdnName: 'Hammerblock', _qdnLang: 'de', _qdnTheme: 'light' } });
  const c = K.bridge.ctx();
  assert.equal(c.name, 'Hammerblock');
  assert.equal(c.lang, 'de');
  assert.equal(c.theme, 'light');
  assert.equal(c.path, null);
});

/* ---------- request behaviour ---------- */

test('an action the UI never answers ends in TIMEOUT instead of hanging', async () => {
  const K = load({ bridge: () => new Promise(() => {}), fetch: fakeFetch() });
  await K.bridge.detect();
  await assert.rejects(K.bridge.request({ action: 'DOES_NOT_EXIST' }, 30), { code: 'TIMEOUT' });
});

test('errors are normalised: user decline, error objects, public-node refusals', async () => {
  const answers = {
    A: () => { throw new Error('User declined request'); },
    B: () => ({ error: 'Missing fields: pollName, optionIndex' }),
    C: () => { throw { error: 'This action cannot be done through a public node' }; },
    D: () => { throw 'something odd'; }
  };
  const K = load({ bridge: async (p) => answers[p.action](), fetch: fakeFetch() });
  await K.bridge.detect();
  await assert.rejects(K.bridge.request({ action: 'A' }), { code: 'DECLINED' });
  await assert.rejects(K.bridge.request({ action: 'B' }), { code: 'INVALID' });
  await assert.rejects(K.bridge.request({ action: 'C' }), { code: 'PUBLIC_NODE' });
  await assert.rejects(K.bridge.request({ action: 'D' }), { code: 'ERROR', message: 'something odd' });
});

test('capabilities come from SHOW_ACTIONS; unsupported features fail fast with UNSUPPORTED', async () => {
  const seen = [];
  const K = load({
    bridge: async (p) => { seen.push(p); if (p.action === 'SHOW_ACTIONS') return ['GET_USER_ACCOUNT', 'SAVE_FILE']; return true; },
    fetch: fakeFetch()
  });
  await K.bridge.detect();
  assert.equal(K.bridge.supports('SAVE_FILE'), null, 'unknown before asking');
  await K.bridge.capabilities();
  assert.equal(K.bridge.supports('SAVE_FILE'), true);
  assert.equal(K.bridge.supports('NOTIFICATION_ADD'), false);
  await assert.rejects(K.next.notify.requestPermission(), { code: 'UNSUPPORTED' });
  assert.ok(!seen.some((p) => p.action === 'NOTIFICATION_PERMISSION'), 'the unsupported action was never sent');
});

test('when SHOW_ACTIONS itself fails, calls are let through rather than blocked', async () => {
  const K = load({ bridge: async (p) => { if (p.action === 'SHOW_ACTIONS') throw new Error('nope'); return 'sent'; }, fetch: fakeFetch() });
  await K.bridge.detect();
  assert.equal(await K.next.call('RNS_CLOSE', { connectionId: 'x' }), 'sent');
});

/* ---------- identity ---------- */

test('connect resolves names, primary and a remembered active name', async () => {
  const storage = memoryStorage();
  const mk = () => load({
    localStorage: storage,
    bridge: async (p) => (p.action === 'GET_USER_ACCOUNT' ? { address: 'Qme', publicKey: 'pk' } : null),
    fetch: fakeFetch({ '/names/address/Qme': [{ name: 'Alpha' }, { name: 'Beta' }], '/names/primary/Qme': { name: 'Beta' } })
  });
  const K = mk();
  K.configure({ storagePrefix: 't:' });
  await K.bridge.detect();
  const me = await K.identity.connect();
  assert.equal(me.name, 'Beta', 'primary name is the default');
  assert.deepEqual(Array.from(me.names), ['Alpha', 'Beta']);
  K.identity.setActiveName('alpha');
  assert.equal(K.identity.me.name, 'Alpha');
  assert.equal(K.identity.isMine('BETA'), true);
  assert.throws(() => K.identity.setActiveName('Mallory'), { code: 'NO_NAME' });

  const K2 = mk();
  K2.configure({ storagePrefix: 't:' });
  await K2.bridge.detect();
  const again = await K2.identity.resume();
  assert.equal(again.name, 'Alpha', 'choice survives a reload');
});

test('an account without a name cannot publish and says why', async () => {
  const K = load({ bridge: async () => ({ address: 'Qnew' }), fetch: fakeFetch({ '/names/address/': [], '/names/primary/': 404 }) });
  await K.bridge.detect();
  await K.identity.connect();
  await assert.rejects(K.qdn.publish({ identifier: 'app_x', data: { a: 1 } }), { code: 'NO_NAME' });
});

/* ---------- QDN ---------- */

test('search builds the Core query (prefix default, repeated names) and falls back to the bridge without API', async () => {
  const f = fakeFetch({ '/arbitrary/resources/search': [] });
  const K = load({ fetch: f });
  K.configure({ prefix: 'hb_' });
  await K.bridge.detect();
  await K.qdn.search({ names: ['A b', 'C'], includeMetadata: true });
  const url = f.calls.find((c) => c.startsWith('/arbitrary/resources/search'));
  assert.match(url, /identifier=hb_/);
  assert.match(url, /prefix=true/);
  assert.match(url, /name=A%20b&name=C/);
  assert.match(url, /exactmatchnames=true/);
  assert.match(url, /includemetadata=true/);

  const sent = [];
  const K2 = load({ bridge: async (p) => { sent.push(p); return [{ name: 'A', identifier: 'hb_1' }]; } }); // no fetch at all
  K2.configure({ prefix: 'hb_' });
  await K2.bridge.detect();
  const res = await K2.qdn.search({ name: 'A' });
  assert.equal(res.length, 1);
  assert.equal(sent[0].action, 'SEARCH_QDN_RESOURCES');
  assert.deepEqual(Array.from(sent[0].names), ['A']);
  assert.equal(sent[0].identifier, 'hb_');
});

test('search falls back to the bridge when the API fails, without sending empty parameters', async () => {
  const f = fakeFetch({ '/arbitrary/resources/search': () => { throw new Error('gateway down'); } });
  const sent = [];
  const K = load({ fetch: f, bridge: async (p) => { sent.push(p); return [{ name: 'A', service: 'APP' }]; } });
  await K.bridge.detect();
  const res = await K.qdn.search({ service: 'APP', identifier: null, prefix: null, names: ['A'] });
  assert.equal(res.length, 1);
  assert.equal(sent.at(-1).action, 'SEARCH_QDN_RESOURCES');
  assert.equal(sent.at(-1).service, 'APP');
  assert.ok(!('identifier' in sent.at(-1)) && !('prefix' in sent.at(-1)), 'null parameters are left out');
});

test('identifiers are prefixed and checked against the 64-character limit', async () => {
  const K = load({});
  K.configure({ prefix: 'qw_' });
  assert.equal(K.qdn.ident('lot', 'abc'), 'qw_lot_abc');
  assert.throws(() => K.qdn.ident('x'.repeat(70)), { code: 'INVALID' });
  assert.throws(() => K.qdn.ident('bad id/../x'), { code: 'INVALID' });
});

test('demo round trip: publish, list with validation, per-user save, update', async () => {
  const K = load({});
  K.configure({ prefix: 'app_' });
  await K.bridge.detect();
  await K.identity.connect();
  assert.equal(K.identity.me.name, 'DemoUser');

  // someone else publishes garbage under our prefix — QDN is permissionless
  K.bridge.demo.seed([
    { service: 'JSON', name: 'Mallory', identifier: 'app_item_evil', data: { title: 42 } },
    { service: 'JSON', name: 'Bob', identifier: 'app_item_ok', data: { title: 'Bobs item' } }
  ]);
  await K.qdn.publish({ identifier: K.qdn.ident('item', 'mine'), data: { title: 'Mine — ünïcödé ✓' } });

  const valid = (d, res) => (K.util.isStr(d.title, 80) ? { title: d.title, by: res.name } : null);
  const items = await K.qdn.loadAll({ identifier: 'app_item_' }, valid);
  assert.deepEqual(Array.from(items, (i) => i.data.by).sort(), ['Bob', 'DemoUser']);
  assert.ok(items.some((i) => i.data.title === 'Mine — ünïcödé ✓'), 'UTF-8 survives base64');

  assert.equal(await K.qdn.loadMine('save'), null);
  await K.qdn.saveMine('save', { level: 3 });
  await K.qdn.saveMine('save', { level: 4 });
  assert.deepEqual({ ...(await K.qdn.loadMine('save')) }, { level: 4 });
  assert.equal((await K.qdn.search({ identifier: 'app_save' })).length, 1, 'an update replaces, it does not duplicate');

  await assert.rejects(K.qdn.publish({ name: 'Bob', identifier: 'app_x', data: {} }), /not owned/);
});

test('publish passes files natively and keeps metadata and app fee fields', async () => {
  const sent = [];
  const K = load({ bridge: async (p) => { sent.push(p); return {}; }, fetch: fakeFetch() });
  await K.bridge.detect();
  const file = new Blob(['hello']);
  await K.qdn.publish({ name: 'Me', service: 'IMAGE', identifier: 'app_img', file, title: 'T', appFee: 1, appFeeRecipient: 'Q-Builder' });
  assert.equal(sent[0].action, 'PUBLISH_QDN_RESOURCE');
  assert.equal(sent[0].file, file);
  assert.equal(sent[0].data64, undefined);
  assert.equal(sent[0].appFee, 1);
  await K.qdn.publishMany([{ name: 'Me', identifier: 'app_a', data: { a: 1 } }, { name: 'Me', identifier: 'app_b', data: 'text' }]);
  assert.equal(sent[1].action, 'PUBLISH_MULTIPLE_QDN_RESOURCES');
  assert.equal(K.util.utf8b64(sent[1].resources[0].data64), '{"a":1}');
  assert.equal(K.util.utf8b64(sent[1].resources[1].data64), 'text');
});

test('a missing resource reads as null, not as an error', async () => {
  const K = load({ fetch: fakeFetch({ '/arbitrary/JSON/': 404 }) });
  await K.bridge.detect();
  assert.equal(await K.qdn.fetch('JSON', 'Nobody', 'app_none'), null);
});

/* ---------- payments ---------- */

test('amounts are exact to 8 decimals', () => {
  const U = load({}).util;
  assert.equal(U.fromUnits(U.toUnits('0.1') + U.toUnits('0.2')), '0.30000000');
  assert.equal(U.toUnits('1,5'), 150000000n);
  assert.equal(U.toUnits('abc'), null);
  assert.equal(U.toUnits('-1'), null);
  assert.equal(U.formatAmount(123450000n), '1.2345');
  assert.equal(U.formatAmount(100000000n), '1');
});

test('send normalises the amount, rejects nonsense, and the demo wallet enforces the balance', async () => {
  const K = load({});
  await K.bridge.detect();
  await K.identity.connect();
  const r = await K.pay.send({ coin: 'QORT', recipient: 'Bob', amount: 1.5 });
  assert.equal(r.amount, '1.50000000');
  assert.equal(await K.pay.balance('QORT'), '98.5');
  await assert.rejects(K.pay.send({ coin: 'QORT', recipient: 'Bob', amount: '0' }), { code: 'INVALID' });
  await assert.rejects(K.pay.send({ coin: 'XYZ', recipient: 'Bob', amount: '1' }), { code: 'INVALID' });
  await assert.rejects(K.pay.send({ coin: 'LTC', recipient: 'Bob', amount: '5' }), /Insufficient/);
  assert.deepEqual(Array.from(K.pay.LIST), ['QORT', 'BTC', 'LTC', 'DOGE', 'DGB', 'RVN', 'ARRR']);
});

test('ARRR is reported unusable on a public node', async () => {
  const K = load({ bridge: async (p) => (p.action === 'IS_USING_PUBLIC_NODE' ? true : 'HUB'), fetch: fakeFetch() });
  await K.bridge.detect();
  assert.deepEqual({ ...(await K.pay.usable('ARRR')) }, { ok: false, reason: 'PUBLIC_NODE' });
  assert.equal((await K.pay.usable('LTC')).ok, true);
});

/* ---------- util ---------- */

test('html`` escapes interpolations, raw() opts out, arrays join', () => {
  const U = load({}).util;
  const evil = '<img src=x onerror=alert(1)>';
  assert.equal(String(U.html`<p>${evil}</p>`), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(String(U.html`<ul>${['a', '<b>'].map((x) => U.html`<li>${x}</li>`)}</ul>`), '<ul><li>a</li><li>&lt;b&gt;</li></ul>');
  assert.equal(String(U.html`${U.raw('<b>ok</b>')}${null}${false}`), '<b>ok</b>');
});

test('base64 helpers survive unicode and large inputs', () => {
  const U = load({}).util;
  const s = 'Grüße 🌍 '.repeat(20000);
  assert.equal(U.utf8b64(U.b64utf8(s)), s);
});

test('storage is namespaced and never throws', () => {
  const K = load({ localStorage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  K.util.store.set('a', 1);
  assert.equal(K.util.store.get('a', 'fallback'), 'fallback');
});

/* ---------- i18n / theme ---------- */

test('language: UI language is used, host changes are followed until the user chooses', async () => {
  const K = load({ globals: { _qdnLang: 'de' } });
  K.configure({ langs: ['en', 'de', 'es'], defaultLang: 'en' });
  K.i18n.init({ en: { hi: 'Hello {name}', only: 'English only' }, de: { hi: 'Hallo {name}' }, es: { hi: 'Hola {name}' } });
  assert.equal(K.i18n.lang, 'de');
  assert.equal(K.t('hi', { name: 'Shahin' }), 'Hallo Shahin');
  assert.equal(K.t('only'), 'English only', 'falls back to the default language');
  assert.equal(K.t('missing.key'), 'missing.key');
  K.emit('host:LANGUAGE_CHANGED', { language: 'es-MX' });
  assert.equal(K.i18n.lang, 'es');
  K.i18n.setLang('en');
  K.emit('host:LANGUAGE_CHANGED', { language: 'de' });
  assert.equal(K.i18n.lang, 'en', 'the user\'s own choice wins');
});

test('language: browserLang false ignores the browser, follow() returns to the UI language', () => {
  const K = load({ navLang: 'de-DE' });
  K.configure({ langs: ['en', 'de'], defaultLang: 'en', browserLang: false });
  K.i18n.init({ en: { a: 'A' }, de: { a: 'Ä' } });
  assert.equal(K.i18n.lang, 'en', 'no UI language: default, not the browser');
  K.emit('host:LANGUAGE_CHANGED', { language: 'de' });
  assert.equal(K.i18n.lang, 'de');
  K.i18n.setLang('en');
  assert.equal(K.i18n.following, false);
  let emitted = null; K.on('lang', (l) => { emitted = l; });
  assert.equal(K.i18n.follow(), 'de', 'back to the last UI language');
  K.emit('host:LANGUAGE_CHANGED', { language: 'fr' });
  assert.equal(K.i18n.lang, 'en', 'unsupported UI language: default again, not the previous one');
  K.emit('host:LANGUAGE_CHANGED', { language: 'de' });
  assert.equal(emitted, 'de');
  assert.equal(K.i18n.following, true);
  const K2 = load({ navLang: 'de-DE' });
  K2.configure({ langs: ['en', 'de'], defaultLang: 'en' });
  K2.i18n.init({ en: {}, de: {} });
  assert.equal(K2.i18n.lang, 'de', 'default behaviour unchanged: browser language');
  K2.i18n.setLang('de');
  assert.equal(K2.i18n.following, false, 'choosing the current language still counts as a choice');
});

test('theme follows the UI until the user toggles', () => {
  const K = load({ globals: { _qdnTheme: 'light' } });
  assert.equal(K.theme.init(), 'light');
  K.emit('host:THEME_CHANGED', { theme: 'dark' });
  assert.equal(K.theme.current, 'dark');
  K.theme.toggle();
  K.emit('host:THEME_CHANGED', { theme: 'dark' });
  assert.equal(K.theme.current, 'light');
});

/* ---------- newer capabilities ---------- */

test('saveFile streams in 256 KiB chunks when available, aborts on failure, else uses SAVE_FILE', async () => {
  const blob = new Blob([new Uint8Array(600 * 1024)]);
  const sent = [];
  let failWrite = false;
  const mk = (actions) => load({
    fetch: fakeFetch(),
    bridge: async (p) => {
      sent.push(p);
      if (p.action === 'SHOW_ACTIONS') return actions;
      if (p.action === 'FILE_SAVE_OPEN') return { saveId: 's1' };
      if (p.action === 'FILE_SAVE_WRITE' && failWrite && p.offset > 0) throw new Error('SAVE_IO_ERROR');
      return { saved: true };
    }
  });

  let K = mk(['FILE_SAVE_OPEN', 'FILE_SAVE_WRITE', 'FILE_SAVE_FINISH', 'FILE_SAVE_ABORT', 'SAVE_FILE']);
  await K.bridge.detect();
  assert.deepEqual({ ...(await K.next.saveFile(blob, 'a.bin')) }, { streamed: true });
  const writes = sent.filter((p) => p.action === 'FILE_SAVE_WRITE');
  assert.deepEqual(writes.map((w) => w.offset), [0, 262144, 524288]);
  assert.equal(writes.reduce((n, w) => n + w.data.byteLength, 0), blob.size);
  assert.equal(sent.find((p) => p.action === 'FILE_SAVE_OPEN').size, blob.size);
  assert.equal(sent[sent.length - 1].action, 'FILE_SAVE_FINISH');

  sent.length = 0; failWrite = true;
  K = mk(['FILE_SAVE_OPEN', 'FILE_SAVE_WRITE', 'FILE_SAVE_FINISH', 'FILE_SAVE_ABORT']);
  await K.bridge.detect();
  await assert.rejects(K.next.saveFile(blob, 'a.bin'), /SAVE_IO_ERROR/);
  assert.equal(sent[sent.length - 1].action, 'FILE_SAVE_ABORT');
  assert.ok(!sent.some((p) => p.action === 'FILE_SAVE_FINISH'));

  sent.length = 0; failWrite = false;
  K = mk(['SAVE_FILE']);
  await K.bridge.detect();
  assert.deepEqual({ ...(await K.next.saveFile(blob, 'a.bin')) }, { streamed: false });
  assert.equal(sent[sent.length - 1].action, 'SAVE_FILE');
});

test('notification subscriptions are shaped the way the Hub validates them', async () => {
  const sent = [];
  const K = load({ fetch: fakeFetch(), bridge: async (p) => { sent.push(p); return p.action === 'SHOW_ACTIONS' ? ['NOTIFICATION_ADD', 'NOTIFICATION_REMOVE'] : true; } });
  await K.bridge.detect();
  await K.next.notify.subscribe({ id: 'new-lots', link: 'qortal://APP/Hammerblock', filters: { service: 'JSON', identifier: 'hb_lot_', prefix: true }, message: { en: 'New lot', de: 'Neues Los' } });
  const add = sent.find((p) => p.action === 'NOTIFICATION_ADD');
  assert.equal(add.notifications[0].notificationId, 'new-lots');
  assert.equal(add.notifications[0].message.en, 'New lot');
  assert.throws(() => K.next.notify.subscribe({ id: 'x', link: 'l', filters: {}, message: { de: 'nur deutsch' } }), { code: 'INVALID' });
});

test('the action list is complete and the recent ones are a subset', () => {
  const K = load({});
  assert.equal(new Set(K.ACTIONS.list).size, K.ACTIONS.list.length);
  assert.ok(K.ACTIONS.list.length >= 120);
  for (const a of K.ACTIONS.recent) assert.ok(K.ACTIONS.list.includes(a), a);
  for (const a of ['PUBLISH_QDN_RESOURCE', 'SEND_COIN', 'SHOW_ACTIONS', 'RNS_CONNECT', 'NOTIFICATION_ADD']) assert.ok(K.ACTIONS.list.includes(a), a);
});

/* ---------- build ---------- */

test('build: module selection pulls dependencies; inject is repeatable and leaves the rest untouched', () => {
  const kit = path.join(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qkit-'));
  const out = path.join(tmp, 'small.js');
  execFileSync('node', [path.join(kit, 'build.mjs'), '--modules', 'qdn', '--out', out]);
  const small = fs.readFileSync(out, 'utf8');
  assert.match(small, /Modules: core, util, bridge, qdn\./);
  assert.ok(!small.includes('---- pay.js ----'));

  const page = path.join(tmp, 'index.html');
  fs.writeFileSync(page, '<html><head>\n<!-- qkit:start -->old stuff $1 $&<!-- qkit:end -->\n</head><body>$& keep me</body></html>');
  execFileSync('node', [path.join(kit, 'build.mjs'), 'inject', page, '--modules', 'ui']);
  const once = fs.readFileSync(page, 'utf8');
  execFileSync('node', [path.join(kit, 'build.mjs'), 'inject', page, '--modules', 'ui']);
  const twice = fs.readFileSync(page, 'utf8');
  assert.equal(once, twice);
  assert.ok(once.includes('<body>$& keep me</body>'));
  assert.ok(!once.includes('old stuff'));
  assert.equal(once.match(/<script>/g).length, 1);

  assert.throws(() => execFileSync('node', [path.join(kit, 'build.mjs'), 'inject', out], { stdio: 'pipe' }));
  assert.throws(() => execFileSync('node', [path.join(kit, 'build.mjs'), '--modules', 'nope'], { stdio: 'pipe' }));
});

test('sendMail publishes a Q-Mail in the format of Qortal Q-Mail', async () => {
  const f = fakeFetch({
    '/names/Lumen': () => ({ name: 'Lumen', owner: 'QownerAddress000000000000000abcdef' }),
    '/addresses/publickey/QownerAddress000000000000000abcdef': () => 'PUBKEY_OF_LUMEN_0000000000000000'
  });
  const sent = [];
  const K = load({ fetch: f, bridge: async (p) => { sent.push(p); if (p.action === 'GET_USER_ACCOUNT') return { address: 'Qme', publicKey: 'x' }; if (p.action === 'GET_ACCOUNT_NAMES') return [{ name: 'Fan' }]; return true; } });
  await K.bridge.detect();
  await assert.rejects(K.social.sendMail({ to: 'Lumen', text: 'hi' }), (e) => e.code === 'NO_NAME');
  await K.social.sendMail({ to: 'Lumen', subject: 'Tip', text: 'Danke <3\n\nWeiter so', from: 'Fan' });
  const req = sent.at(-1);
  assert.equal(req.action, 'PUBLISH_QDN_RESOURCE');
  assert.equal(req.service, 'MAIL_PRIVATE');
  assert.equal(req.name, 'Fan');
  assert.equal(req.encrypt, true);
  assert.equal(JSON.stringify(req.publicKeys), JSON.stringify(['PUBKEY_OF_LUMEN_0000000000000000']));
  assert.match(req.identifier, /^_mail_qortal_qmail_Lumen_abcdef_mail_[A-Za-z0-9]{12}$/);
  assert.ok(req.identifier.length <= 64);
  const mail = JSON.parse(Buffer.from(req.data64, 'base64').toString('utf8'));
  assert.equal(mail.recipient, 'Lumen');
  assert.deepEqual(mail.to, ['Lumen']);
  assert.equal(mail.version, 1);
  assert.equal(mail.textContentV2, '<p>Danke &lt;3</p><p><br></p><p>Weiter so</p>');
  assert.deepEqual(mail.generalData, { thread: [], threadV2: [] });
});

test('inbox lists incoming Q-Mails per name without decrypting, newest first, since filters', async () => {
  const addr = 'QmyAddress0000000000000000000xyz123';
  const prefix = (n) => '_mail_qortal_qmail_' + n + '_xyz123_mail_';
  const f = fakeFetch({
    '/arbitrary/resources/search': (p) => {
      const u = new URL(p, 'http://n');
      assert.equal(u.searchParams.get('service'), 'MAIL_PRIVATE');
      assert.equal(u.searchParams.get('prefix'), 'true');
      const id = u.searchParams.get('identifier');
      if (id === prefix('Lumen')) return [
        { name: 'Ann', identifier: prefix('Lumen') + 'aaaaaaaaaaaa', created: 3000 },
        { name: 'Ann', identifier: prefix('Lumen') + 'aaaaaaaaaaaa', created: 3000 }, // doppelt
        { name: 'Bob', identifier: prefix('Lumen') + 'bbbbbbbbbbbb', created: 1000 },
        { name: 'Evil', identifier: '_mail_qortal_qmail_Other_xyz123_mail_x', created: 9000 }, // passt nicht zum Präfix
        { identifier: prefix('Lumen') + 'noname', created: 5000 }
      ];
      if (id === prefix('Second')) return [{ name: 'Cy', identifier: prefix('Second') + 'cccccccccccc', created: 2000 }];
      return [];
    }
  });
  const K = load({ fetch: f });
  await K.bridge.detect();
  const all = await K.social.inbox(['Lumen', 'Second'], addr);
  assert.deepEqual(Array.from(all, (m) => m.from + '>' + m.to), ['Ann>Lumen', 'Cy>Second', 'Bob>Lumen']);
  assert.equal(all[0].at, 3000);
  const fresh = await K.social.inbox(['Lumen', 'Second'], addr, { since: 1500 });
  assert.deepEqual(Array.from(fresh, (m) => m.from), ['Ann', 'Cy']);
  assert.deepEqual(Array.from(await K.social.inbox([], addr)), []);
  assert.equal((await K.social.inbox(['Lumen'], addr, { limit: 1 })).length, 1);
});

test('inbox fails loudly only when nothing could be searched', async () => {
  const K = load({ fetch: async () => { throw new Error('down'); } });
  K.configure({ demo: false });
  assert.equal(await K.bridge.detect(), 'offline');
  await assert.rejects(K.social.inbox(['Lumen'], 'Qabc'), { code: 'NO_API' });
});

test('history reads recent QORT payments with direction and exact amounts', async () => {
  const me = 'QmeAddress';
  const f = fakeFetch({
    '/transactions/search': (p) => {
      const u = new URL(p, 'http://n');
      assert.equal(u.searchParams.get('txType'), 'PAYMENT');
      assert.equal(u.searchParams.get('address'), me);
      assert.equal(u.searchParams.get('confirmationStatus'), 'BOTH');
      return [
        { type: 'PAYMENT', creatorAddress: 'Qother', recipient: me, amount: '1.50000000', timestamp: 200, signature: 's1', blockHeight: 5 },
        { type: 'PAYMENT', creatorAddress: me, recipient: 'Qother', amount: '0.1', timestamp: 300, signature: 's2' },
        { type: 'PAYMENT', creatorAddress: me, recipient: me, amount: '2', timestamp: 100, signature: 's3', blockHeight: 4 },
        { type: 'ARBITRARY', creatorAddress: me, timestamp: 400 },
        { type: 'PAYMENT', creatorAddress: 'Qx', recipient: me, amount: 'NaN', timestamp: 500 }
      ];
    }
  });
  const K = load({ fetch: f });
  await K.bridge.detect();
  const h = await K.pay.history(me, { limit: 10 });
  assert.deepEqual(Array.from(h, (x) => x.dir + ' ' + x.amount + ' ' + x.confirmed), ['out 0.1 false', 'in 1.5 true', 'self 2 true']);
  assert.equal(h[1].from, 'Qother');
  await assert.rejects(K.pay.history(''), { code: 'INVALID' });
});

test('social.link kodiert Leerzeichen und Sonderzeichen (Regression 0.18.1)', () => {
  const K = load({});
  assert.equal(K.social.link('APP', 'NETFLIQS'), 'qortal://APP/NETFLIQS');
  assert.equal(K.social.link('APP', 'Linqs', 'Simon James'), 'qortal://APP/Linqs/Simon%20James');
  assert.equal(K.social.link('APP', 'Qortal World', null, '/island/My Name'), 'qortal://APP/Qortal%20World/island/My%20Name');
  assert.equal(K.social.link('WEBSITE', 'Intro', null, 'docs'), 'qortal://WEBSITE/Intro/docs');
});
