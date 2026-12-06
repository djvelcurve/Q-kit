/* QKit.verify: check protocol and the QDN round trip (submitted → confirmed → listed → available → content → unique). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fakeFetch } = require('./helpers.cjs');

const FAST = { timeout: 60, interval: 10 };
const SIG = '3'.repeat(88);
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64');
const status = (res, id) => res.rows.find((r) => r.id === id).status;

/* A small live node: search rows, status and content are set per test. */
function liveNode({ rows = () => [], content = () => 404, st = () => ({ status: 'READY' }), tx = () => 404, publish } = {}) {
  const calls = [];
  const bridge = async (req) => {
    calls.push(req);
    if (req.action === 'GET_USER_ACCOUNT') return { address: 'QAddr1', publicKey: 'pk' };
    if (req.action === 'PUBLISH_QDN_RESOURCE') return publish ? publish(req) : { signature: SIG };
    return null;
  };
  bridge.calls = calls;
  const fetch = fakeFetch({
    '/names/address/QAddr1': [{ name: 'Shahin' }],
    '/names/primary/QAddr1': { name: 'Shahin' },
    '/arbitrary/resources/search': (p) => rows(p),
    '/arbitrary/resource/status/': (p) => st(p),
    '/transactions/signature/': (p) => tx(p),
    '/arbitrary/': (p) => content(p)
  });
  return { bridge, fetch };
}

/* ---------- diff ---------- */

test('diff: equal values, first difference with path, ignored paths and wildcards', () => {
  const K0 = load();
  const K = { verify: { diff: (...a) => { const d = K0.verify.diff(...a); return d && { ...d }; } } }; // plain object across the vm realm
  assert.equal(K.verify.diff({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), null);
  assert.deepEqual(K.verify.diff({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), { path: 'a.1.b', expected: '2', actual: '3' });
  assert.deepEqual(K.verify.diff({ a: 1 }, { a: 1, extra: true }), { path: 'extra', expected: '(missing)', actual: 'true' });
  assert.deepEqual(K.verify.diff([1, 2], [1]), { path: '(root).length', expected: '2', actual: '1' });
  assert.equal(K.verify.diff({ a: 1, sync: { t: 1 } }, { a: 1, sync: { t: 2 } }, { ignore: ['sync'] }), null);
  assert.equal(K.verify.diff({ items: [{ id: 1, ts: 5 }] }, { items: [{ id: 1, ts: 9 }] }, { ignore: ['items.*.ts'] }), null);
  assert.ok(K.verify.diff({ items: [{ id: 1 }] }, { items: [{ id: 2 }] }, { ignore: ['items.*.ts'] }));
  const long = K.verify.diff({ t: 'x'.repeat(500) }, { t: 'y' });
  assert.ok(long.expected.length <= 80, 'values in a difference are shortened, so reports never carry whole payloads');
});

/* ---------- protocol ---------- */

test('protocol: verified only when every required criterion passed; optional ones do not decide', () => {
  const K = load();
  const p = K.verify.protocol('t');
  p.add('a', 'A').add('b', 'B').add('c', 'C', { required: false });
  assert.equal(p.overall, 'unverified', 'nothing run yet');
  p.pass('a', 'ok');
  assert.equal(p.overall, 'partial', 'a required check still NOT_RUN');
  p.na('b', 'not relevant here');
  assert.equal(p.overall, 'verified');
  p.fail('c', 'optional');
  assert.equal(p.overall, 'verified', 'a failed optional check does not change the result');
  p.blocked('b', 'declined');
  assert.equal(p.overall, 'blocked');
  p.fail('a', 'wrong');
  assert.equal(p.overall, 'unverified', 'FAIL wins over BLOCKED');
  const q = K.verify.protocol('only n/a');
  q.add('x', 'X').na('x', 'none');
  assert.equal(q.overall, 'unverified', 'all N/A proves nothing');
  assert.throws(() => p.set('a', 'OK'), { code: 'INVALID' });
  assert.throws(() => p.add('a', 'again'), { code: 'INVALID' });
});

test('protocol.check: return values, FAIL on errors, BLOCKED when the check could not be done', async () => {
  const K = load();
  const p = K.verify.protocol('t');
  ['t', 'f', 'obj', 'err', 'declined'].forEach((id) => p.add(id, id));
  await p.check('t', () => true);
  await p.check('f', async () => false);
  await p.check('obj', () => ({ ok: true, observed: { n: 3 }, evidence: 'read back' }));
  await p.check('err', () => { throw new Error('boom'); });
  await p.check('declined', () => { throw K.error('DECLINED', 'User declined request'); });
  const st = Object.fromEntries(p.rows.map((r) => [r.id, r.status]));
  assert.deepEqual(st, { t: 'PASS', f: 'FAIL', obj: 'PASS', err: 'FAIL', declined: 'BLOCKED' });
  assert.equal(p.rows.find((r) => r.id === 'obj').observed, '{"n":3}');
});

test('markdown: report table, escaped cells, environment named; finish() goes to history and the event', async () => {
  const K = load();
  await K.bridge.detect(); // nothing reachable -> demo
  const seen = [];
  K.on('verified', (r) => seen.push(r));
  const p = K.verify.protocol('Backup | test', { level: 'Standard' });
  p.add('a', 'Saved', { method: 'read | back', expected: '3' }).pass('a', '', { observed: 3 });
  const md = p.markdown('de');
  assert.match(md, /Ergebnis: \*\*verifiziert\*\*/);
  assert.match(md, /Demo-Knoten im Speicher – kein Live-Nachweis/);
  assert.match(md, /\| Kriterium \| Prüfverfahren \/ Umgebung \| Erwartet \| Beobachtet \/ Nachweis \| Status \|/);
  assert.match(md, /read \\\| back/);
  assert.match(p.markdown('en'), /Result: \*\*verified\*\*/);
  const res = p.finish();
  assert.equal(res.scope, 'demo');
  assert.equal(seen.length, 1);
  assert.equal(K.verify.history()[0].title, 'Backup | test');
});

/* ---------- QDN round trip, demo ---------- */

test('demo round trip: saveMine then re-read – verified, but labelled as demo and without block evidence', async () => {
  const K = load();
  K.configure({ app: 'fa', prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const state = { sessions: [{ day: 1, sets: 12 }], savedAt: 1 };
  const res = await K.verify.qdn({ service: 'JSON', identifier: K.qdn.ident('save'), publish: () => K.qdn.saveMine('save', state), expect: state, ...FAST });
  assert.equal(res.overall, 'verified');
  assert.equal(res.scope, 'demo');
  assert.equal(status(res, 'submitted'), 'PASS');
  assert.equal(status(res, 'confirmed'), 'N/A');
  assert.equal(status(res, 'content'), 'PASS');
  assert.equal(res.resource.identifier, 'fa_save');
});

test('without an expected value the content check stays NOT_RUN and the result is never "verified"', async () => {
  const K = load();
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_x', publish: () => K.qdn.saveMine('x', { a: 1 }), ...FAST });
  assert.equal(status(res, 'content'), 'NOT_RUN');
  assert.equal(res.overall, 'partial');
});

test('private data: compared after decode; without decode NOT_RUN', async () => {
  const K = load();
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const data = { log: [1, 2, 3] };
  const publish = () => K.qdn.publish({ service: 'DOCUMENT_PRIVATE', identifier: 'fa_backup', data64: b64('demoenc:' + b64(data)) });
  const decode = async (enc) => JSON.parse(Buffer.from(String(await K.crypto.decrypt(Buffer.from(enc, 'base64').toString())), 'base64').toString());
  const ok = await K.verify.qdn({ service: 'DOCUMENT_PRIVATE', identifier: 'fa_backup', publish, decode, expect: data, ...FAST });
  assert.equal(status(ok, 'content'), 'PASS', JSON.stringify(ok.rows));
  const no = await K.verify.qdn({ service: 'DOCUMENT_PRIVATE', identifier: 'fa_backup', expect: data, ...FAST });
  assert.equal(status(no, 'submitted'), 'N/A');
  assert.equal(status(no, 'content'), 'NOT_RUN');
  assert.equal(no.overall, 'partial');
});

test('declined publish: BLOCKED, the rest NOT_RUN – nothing is claimed', async () => {
  const K = load();
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_x', expect: {}, publish: async () => { throw K.error('DECLINED', 'User declined request'); }, ...FAST });
  assert.equal(status(res, 'submitted'), 'BLOCKED');
  assert.deepEqual(['listed', 'available', 'content'].map((id) => status(res, id)), ['NOT_RUN', 'NOT_RUN', 'NOT_RUN']);
  assert.equal(res.overall, 'blocked');
});

/* ---------- QDN round trip, live node (simulated) ---------- */

test('live: an error answer instead of a rejection counts as FAIL', async () => {
  const n = liveNode({ publish: () => ({ error: { message: 'Insufficient balance' } }) });
  const K = load(n);
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_x', expect: {}, publish: () => K.bridge.request({ action: 'PUBLISH_QDN_RESOURCE' }), ...FAST });
  assert.equal(status(res, 'submitted'), 'FAIL');
  assert.equal(res.overall, 'unverified');
});

test('live: the node lists the new time but serves the old file – content FAIL (the Fascicle 1.4.4 case)', async () => {
  let now = 0;
  const n = liveNode({
    rows: () => [{ name: 'Shahin', service: 'JSON', identifier: 'fa_save', created: 1, updated: now }],
    content: () => ({ sessions: 2 })
  });
  const K = load(n);
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({
    identifier: 'fa_save', expect: { sessions: 3 },
    publish: async () => { now = Date.now(); return { signature: SIG }; }, confirm: false, ...FAST
  });
  assert.equal(res.scope, 'live');
  assert.equal(status(res, 'listed'), 'PASS');
  assert.equal(status(res, 'available'), 'PASS');
  assert.equal(status(res, 'content'), 'FAIL');
  assert.match(res.rows.find((r) => r.id === 'content').evidence, /sessions: expected 3, got 2/);
  assert.equal(res.overall, 'unverified');
});

test('live: only an older version listed → listed BLOCKED (timeout), never PASS', async () => {
  const n = liveNode({
    rows: () => [{ name: 'Shahin', service: 'JSON', identifier: 'fa_save', created: 1000, updated: 2000 }],
    content: () => ({ a: 1 })
  });
  const K = load(n);
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_save', expect: { a: 1 }, publish: async () => ({ signature: SIG }), confirm: false, ...FAST });
  assert.equal(status(res, 'listed'), 'BLOCKED');
  assert.match(res.rows.find((r) => r.id === 'listed').evidence, /TIMEOUT: only an older version/);
  assert.equal(res.overall, 'blocked');
});

test('live: block confirmation from the signature; pending stays BLOCKED and only decides when required', async () => {
  let height = 0;
  const n = liveNode({
    rows: () => [{ name: 'Shahin', service: 'JSON', identifier: 'fa_s', created: Date.now() }],
    content: () => ({ a: 1 }),
    tx: () => ({ signature: SIG, blockHeight: height })
  });
  const K = load(n);
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const pending = await K.verify.qdn({ identifier: 'fa_s', expect: { a: 1 }, publish: async () => ({ signature: SIG }), ...FAST });
  assert.equal(status(pending, 'confirmed'), 'BLOCKED');
  assert.equal(pending.overall, 'verified', 'listed + READY + content prove the node has it; the block is optional evidence');
  const strict = await K.verify.qdn({ identifier: 'fa_s', expect: { a: 1 }, publish: async () => ({ signature: SIG }), confirmRequired: true, ...FAST });
  assert.equal(strict.overall, 'blocked');
  height = 2100000;
  const done = await K.verify.qdn({ identifier: 'fa_s', expect: { a: 1 }, publish: async () => [{ signature: SIG }], confirmRequired: true, ...FAST });
  assert.equal(status(done, 'confirmed'), 'PASS');
  assert.match(done.rows.find((r) => r.id === 'confirmed').observed, /block 2100000/);
  assert.equal(done.overall, 'verified');
  const nosig = await K.verify.qdn({ identifier: 'fa_s', expect: { a: 1 }, publish: async () => true, ...FAST });
  assert.equal(status(nosig, 'confirmed'), 'NOT_RUN');
});

test('live: bad resource status is a FAIL, a slow build a timeout', async () => {
  const mk = (s) => liveNode({ rows: () => [{ name: 'Shahin', identifier: 'fa_s', created: Date.now() }], st: () => ({ status: s, percentLoaded: 40 }), content: () => ({}) });
  for (const [s, want] of [['BUILD_FAILED', 'FAIL'], ['DOWNLOADING', 'BLOCKED']]) {
    const K = load(mk(s));
    await K.bridge.detect();
    await K.identity.connect();
    const res = await K.verify.qdn({ identifier: 'fa_s', expect: {}, confirm: false, ...FAST });
    assert.equal(status(res, 'available'), want, s);
  }
});

test('live: duplicate publications under a prefix are caught', async () => {
  const t = () => Date.now();
  const n = liveNode({
    rows: (p) => p.includes('prefix=true')
      ? [{ name: 'Shahin', identifier: 'fa_backup_1', created: t() }, { name: 'Shahin', identifier: 'fa_backup_2', created: t() }, { name: 'Shahin', identifier: 'fa_backup_0', created: 5 }]
      : [{ name: 'Shahin', identifier: 'fa_backup_2', created: t() }],
    content: () => ({ a: 1 })
  });
  const K = load(n);
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_backup_2', prefix: 'fa_backup_', expect: { a: 1 }, publish: async () => ({ signature: SIG }), confirm: false, ...FAST });
  assert.equal(status(res, 'unique'), 'FAIL');
  assert.match(res.rows.find((r) => r.id === 'unique').evidence, /fa_backup_1/);
  assert.equal(res.overall, 'unverified');
});

test('an existing resource can be checked without publishing (e.g. a second session)', async () => {
  const n = liveNode({ rows: () => [{ name: 'Shahin', identifier: 'fa_s', created: 10 }], content: () => ({ a: 1 }) });
  const K = load(n);
  await K.bridge.detect();
  await K.identity.connect();
  const res = await K.verify.qdn({ identifier: 'fa_s', expect: (d) => d.a === 1 || 'a should be 1', since: 0, ...FAST });
  assert.equal(status(res, 'submitted'), 'N/A');
  assert.equal(status(res, 'listed'), 'PASS');
  assert.equal(res.overall, 'verified');
  const gone = load(liveNode());
  await gone.bridge.detect();
  await gone.identity.connect();
  const r2 = await gone.verify.qdn({ identifier: 'fa_s', expect: {}, since: 0, ...FAST });
  assert.equal(status(r2, 'listed'), 'FAIL', 'without a publish in the check, missing means missing');
});

test('an app protocol can be extended: the round trip adds its rows and leaves finishing to the app', async () => {
  const K = load();
  K.configure({ prefix: 'fa_' });
  await K.bridge.detect();
  await K.identity.connect();
  const p = K.verify.protocol('Fascicle save');
  p.add('local', 'Saved locally').pass('local', 'localStorage read back');
  const before = K.verify.history().length;
  await K.verify.qdn({ protocol: p, identifier: 'fa_save', publish: () => K.qdn.saveMine('save', { a: 1 }), expect: { a: 1 }, ...FAST });
  assert.equal(K.verify.history().length, before, 'not finished yet');
  p.add('reload', 'After reload').pass('reload', 'second session');
  const res = p.finish();
  assert.deepEqual([...res.rows.map((r) => r.id)], ['local', 'submitted', 'confirmed', 'listed', 'available', 'content', 'reload']);
  assert.equal(res.overall, 'verified');
});
