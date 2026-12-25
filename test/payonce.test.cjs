/* pay.once: no payment is requested twice without the user knowing. Simulated UI and node, nothing is sent. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, memoryStorage } = require('./helpers.cjs');

const ME = 'QMe1111111111111111111111111111111', BOB = 'QBob111111111111111111111111111111', EVE = 'QEve111111111111111111111111111111';

/* A chain and a UI. next: queue of behaviours for SEND_COIN: 'ok' | 'lost' (paid, answer unknown) | 'unknown' (not paid,
 * answer unknown) | any object or string to reject with. */
function world(next, opts = {}) {
  const w = { txs: opts.txs || [], sent: [], asked: [], answer: false, down: false };
  const pay = (r) => { const t = { type: 'PAYMENT', creatorAddress: ME, recipient: r.recipient, amount: r.amount, timestamp: Date.now(), signature: 'sig' + (w.txs.length + 1) }; w.txs.unshift(t); return t; };
  const bridge = async (r) => {
    if (r.action === 'GET_USER_ACCOUNT') return { address: ME };
    if (r.action !== 'SEND_COIN') throw { error: 'unexpected ' + r.action };
    w.sent.push(r);
    const how = next.shift() || 'ok';
    if (opts.delay) await new Promise((f) => setTimeout(f, opts.delay));
    if (how === 'ok') return pay(r);
    if (how === 'lost') pay(r);
    if (how === 'lost' || how === 'unknown') throw { error: 'PAYMENT_OUTCOME_UNKNOWN', code: 'PAYMENT_OUTCOME_UNKNOWN', message: 'Hub couldn\'t tell' };
    throw how;
  };
  const fetch = async (url) => {
    const p = String(url), ok = (v) => ({ ok: true, status: 200, text: async () => typeof v === 'string' ? v : JSON.stringify(v) });
    if (p === '/blocks/height') return ok('2000000');
    if (p === '/names/Bob') return ok({ name: 'Bob', owner: BOB });
    if (p.startsWith('/crosschain/arrr/validateaddress')) {
      w.checked = (w.checked || 0) + 1;
      if (opts.arrr === 'silent') throw new Error('offline');
      if (opts.arrr != null) return ok(String(opts.arrr));
    }
    if (p.startsWith('/transactions/search') && !w.down) {
      const off = Number(/offset=(\d+)/.exec(p)[1]);
      return ok(w.txs.slice(off, off + 100));
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };
  w.storage = opts.storage || memoryStorage();
  w.K = load({ bridge, fetch, localStorage: w.storage });
  w.once = (o) => w.K.pay.once(Object.assign({ coin: 'QORT', recipient: 'Bob', amount: '5', wait: 0, ask: async (t) => { w.asked.push(t); return w.answer; } }, o));
  return w;
}
const code = (c) => (e) => e.code === c;

test('a clear answer: sent once, nothing left behind, the next tip is a new payment', async () => {
  const w = world(['ok', 'ok']);
  const r = await w.once();
  assert.equal(r.already, false); assert.equal(r.signature, 'sig1'); assert.equal(r.recipient, BOB);
  assert.equal(w.K.pay.attempt({ from: ME, coin: 'QORT', recipient: BOB }), null);
  await w.once();
  assert.equal(w.sent.length, 2); assert.equal(w.asked.length, 0);
  assert.equal(w.sent[0].recipient, BOB); assert.equal(w.sent[0].amount, '5.00000000');
});

test('answer lost, payment on the chain: reported as sent without a second request', async () => {
  const w = world(['lost']);
  const r = await w.once();
  assert.equal(r.state, 'sent'); assert.equal(r.signature, 'sig1'); assert.equal(w.sent.length, 1);
});

test('answer lost and the chain not readable: UNCERTAIN; the retry finds the payment and does not pay again', async () => {
  const w = world(['lost']);
  w.down = true;
  await assert.rejects(w.once(), (e) => e.code === 'UNCERTAIN' && /5 QORT/.test(e.message));
  w.down = false;
  const r = await w.once();
  assert.equal(r.already, true); assert.equal(w.sent.length, 1); assert.equal(w.asked.length, 0);
});

test('nothing on the chain: the user is asked; "don\'t pay" sends nothing and keeps the entry; "pay again" pays', async () => {
  const w = world(['unknown', 'ok']);
  await assert.rejects(w.once(), code('UNCERTAIN'));
  await assert.rejects(w.once({ label: '@Bob' }), code('DECLINED'));
  assert.equal(w.sent.length, 1); assert.match(w.asked[0], /5 QORT/); assert.match(w.asked[0], /not visible/);
  assert.equal(w.K.pay.attempt({ from: ME, coin: 'QORT', recipient: BOB }).state, 'open');
  w.answer = true;
  assert.equal((await w.once()).already, false);
  assert.equal(w.sent.length, 2);
});

test('declining the second request does not forget the first unclear one', async () => {
  const w = world(['unknown', { error: 'USER_DECLINED', code: 'USER_DECLINED', message: 'User declined request' }]);
  w.answer = true;
  await assert.rejects(w.once(), code('UNCERTAIN'));
  await assert.rejects(w.once(), code('DECLINED'));
  assert.equal(w.K.pay.attempt({ from: ME, coin: 'QORT', recipient: BOB }).state, 'open');
});

test('survives a reload, and the host\'s own five-minute limit counts as unclear', async () => {
  const storage = memoryStorage();
  const a = world([new Error('The request timed out')], { storage });
  await assert.rejects(a.once(), code('UNCERTAIN'));
  const b = world([], { storage });
  await assert.rejects(b.once(), code('DECLINED'));
  assert.equal(b.asked.length, 1); assert.equal(b.sent.length, 0);
});

test('certain refusals leave no entry, in every Hub language', async () => {
  const sure = ['User declined request', 'Benutzer hat die Anfrage abgelehnt', 'Zahlung abgelehnt.', 'El usuario rechazó la solicitud', 'Pago rechazado.',
    'L\'utilisateur a refusé la requête', 'L\'utente ha rifiutato la richiesta', 'O usuário recusou a solicitação', 'Pagamento recusado.', 'Пользователь отклонил запрос',
    'ユーザーがリクエストを拒否しました', '用户拒绝请求', 'Kasutaja keeldus taotlusest', 'Makse tagasi lükatud.', 'Insufficient funds', 'Unzureichende Mittel',
    'Unable to prepare this payment safely. Check the address, amount, balance, fee, and node connection.',
    'Diese Zahlung kann nicht sicher vorbereitet werden. Prüfe Adresse, Betrag, Guthaben, Gebühr und Node-Verbindung.', 'Missing fields: recipient'];
  for (const message of sure) {
    const w = world([{ error: message, message }]);
    await assert.rejects(w.once({ coin: 'LTC', recipient: 'Lxyz' }), (e) => e.code !== 'UNCERTAIN', message);
    assert.equal(w.K.pay.attempt({ from: ME, coin: 'LTC', recipient: 'Lxyz' }), null, message);
  }
});

test('the Hub\'s "outcome unknown" of a foreign coin is never read as a refusal; other coins point to the wallet', async () => {
  const unknown = ['The broadcast outcome is unknown. Do not send again. Check transaction ab in your wallet history.',
    'Das Ergebnis der Übertragung ist unbekannt. Nicht erneut senden. Prüfe Transaktion ab im Wallet-Verlauf.',
    'Se desconoce el resultado de la transmisión. No vuelvas a enviar el pago.', 'Failed to send', 'Senden fehlgeschlagen'];
  for (const message of unknown) {
    const w = world([{ error: message, message }]);
    await assert.rejects(w.once({ coin: 'LTC', recipient: 'Lxyz' }), code('UNCERTAIN'), message);
    await assert.rejects(w.once({ coin: 'LTC', recipient: 'Lxyz' }), code('DECLINED'));
    assert.equal(w.sent.length, 1); assert.match(w.asked[0], /LTC can only be checked in your wallet/);
  }
});

test('keep: something owed once is paid once, also with a clear answer', async () => {
  const w = world(['ok']);
  const o = { key: 'order:7', keep: true };
  assert.equal((await w.once(o)).already, false);
  const again = await w.once(o);
  assert.equal(again.already, true); assert.equal(again.signature, 'sig1'); assert.equal(w.sent.length, 1);
  await w.once({ key: 'order:8', keep: true });
  assert.equal(w.sent.length, 2);
});

test('forget: after delivery the same key can be paid again, an unclear entry is not forgotten', async () => {
  const w = world(['ok', 'ok', 'unknown']);
  const o = { key: 'fee', keep: true };
  await w.once(o); w.K.pay.forget({ from: ME, key: 'fee' }); await w.once(o);
  assert.equal(w.sent.length, 2);
  w.K.pay.forget({ from: ME, key: 'fee' });
  await assert.rejects(w.once(o), code('UNCERTAIN'));
  w.K.pay.forget({ from: ME, key: 'fee' });
  assert.equal(w.K.pay.attempt({ from: ME, key: 'fee' }).state, 'open');
});

test('an answer without a signature is completed from the chain', async () => {
  const w = world([]);
  const r = await w.once({ from: ME, send: async (p) => { w.txs.unshift({ type: 'PAYMENT', creatorAddress: ME, recipient: p.recipient, amount: p.amount, timestamp: Date.now(), signature: 'late' }); return true; } });
  assert.equal(r.signature, 'late');
});

test('an earlier equal tip is not mistaken for the unclear one', async () => {
  const w = world(['ok', 'unknown']);
  await w.once();
  await assert.rejects(w.once(), code('UNCERTAIN'));
  await assert.rejects(w.once(), code('DECLINED'));
  assert.equal(w.asked.length, 1);
});

test('only the right payment counts: sender, recipient, amount and time', async () => {
  const now = Date.now(), base = { type: 'PAYMENT', creatorAddress: ME, recipient: BOB, amount: '5.00000000', timestamp: now, signature: 'x' };
  for (const wrong of [{ creatorAddress: EVE }, { recipient: EVE }, { amount: '5.00000001' }, { timestamp: now - 3600000 }, { type: 'AT' }]) {
    const w = world(['unknown'], { txs: [Object.assign({}, base, wrong)] });
    await assert.rejects(w.once(), code('UNCERTAIN'), JSON.stringify(wrong));
  }
});

test('another amount after the first payment was found is a new payment', async () => {
  const w = world(['lost', 'ok']);
  w.down = true; await assert.rejects(w.once(), code('UNCERTAIN')); w.down = false;
  assert.equal((await w.once({ amount: '1' })).already, false);
  assert.deepEqual(w.sent.map((s) => s.amount), ['5.00000000', '1.00000000']); assert.equal(w.asked.length, 0);
});

test('double tap: one request, both callers get the same answer', async () => {
  const w = world(['ok', 'ok'], { delay: 20 });
  const [a, b] = await Promise.all([w.once(), w.once()]);
  assert.equal(w.sent.length, 1); assert.equal(a.signature, b.signature);
});

test('a QORT entry older than the transaction lifetime is dropped once the chain shows nothing', async () => {
  const w = world(['unknown', 'ok']);
  await assert.rejects(w.once(), code('UNCERTAIN'));
  const key = 'app:pay.once:' + JSON.stringify([ME, ['QORT', BOB]]);
  const rec = JSON.parse(w.storage.getItem(key)); rec.at -= 26 * 3600000; w.storage.setItem(key, JSON.stringify(rec));
  assert.equal((await w.once()).already, false); assert.equal(w.asked.length, 0);
});

test('without storage the protection holds while the page is open', async () => {
  const broken = { getItem: () => null, setItem: () => { throw new Error('denied'); }, removeItem: () => {} };
  const w = world(['unknown'], { storage: broken });
  await assert.rejects(w.once(), code('UNCERTAIN'));
  await assert.rejects(w.once(), code('DECLINED'));
  assert.equal(w.sent.length, 1);
});

test('bad input and unknown names never reach the wallet; an own transport is used when given', async () => {
  const w = world([]);
  await assert.rejects(w.once({ amount: '0' }), code('INVALID'));
  await assert.rejects(w.once({ recipient: 'Nobody' }), code('INVALID'));
  await assert.rejects(w.once({ coin: 'XYZ' }), code('INVALID'));
  assert.equal(w.sent.length, 0);
  let got; const r = await w.once({ from: ME, send: async (p) => { got = p; return 'txid'; } });
  assert.equal(got.action, 'SEND_COIN'); assert.equal(r.signature, 'txid'); assert.equal(w.sent.length, 0);
});

test('normalizeError: host codes and time limits get their own kit codes', async () => {
  const w = world([]); await w.K.init();
  const n = w.K.bridge.normalizeError;
  assert.equal(n({ error: 'PAYMENT_OUTCOME_UNKNOWN', code: 'PAYMENT_OUTCOME_UNKNOWN', message: 'Check your transactions' }).code, 'UNCERTAIN');
  assert.equal(n({ error: 'PAYMENT_OUTCOME_UNKNOWN', code: 'PAYMENT_OUTCOME_UNKNOWN', message: 'Check your transactions' }).message, 'Check your transactions');
  assert.equal(n(new Error('The request timed out')).code, 'TIMEOUT');
  assert.equal(n({ error: 'Benutzer hat die Anfrage abgelehnt' }).code, 'DECLINED');
  assert.equal(n({ error: 'USER_DECLINED', code: 'USER_DECLINED', message: 'x' }).code, 'DECLINED');
  assert.equal(w.K.pay.outcome('User declined request'), 'declined');
});

/* ---- ARRR: pirate1… needs Qortal Core 6.2.0 (its /crosschain/arrr/validateaddress answers; older nodes say 404) ---- */
const PIRATE1 = 'pirate1lyp0g5438qkp9s5me5epku9ak9k0dxqsfyt9z894zym8qw38sps488ljyee27yw29vc2cyj8mse';   // from Core's own tests
const ZS1 = 'zs1mj80tkyjqjhc84aquetymwgrasxjdkkft0qcn5xtp2p9r42vs5ernyv4nzgufmz6xzuqvw20w9z';
test('ARRR to pirate1 is sent when the node supports it', async () => {
  const w = world(['ok'], { arrr: true });
  assert.equal(w.K.payreq.validateAddress('ARRR', PIRATE1).ok, true);
  assert.equal((await w.once({ coin: 'ARRR', recipient: PIRATE1, amount: '1' })).state, 'sent');
  assert.equal(w.sent[0].recipient, PIRATE1);
});
test('an outdated or silent node stops a pirate1 payment before the wallet is asked, and leaves nothing open', async () => {
  for (const [arrr, reason] of [[undefined, 'CORE_OUTDATED'], ['silent', 'NODE_SILENT']]) {
    const w = world([], { arrr });
    await assert.rejects(w.once({ coin: 'ARRR', recipient: PIRATE1, amount: '1' }), (e) => e.code === 'UNSUPPORTED' && e.reason === reason);
    assert.equal(w.sent.length, 0);
    assert.equal(w.K.pay.attempt({ from: ME, coin: 'ARRR', recipient: PIRATE1 }), null);
  }
  const own = world([], {});
  let asked = 0;
  await assert.rejects(own.once({ coin: 'ARRR', recipient: PIRATE1, amount: '1', send: async () => { asked++; } }), code('UNSUPPORTED'));
  assert.equal(asked, 0);
  const no = world([], { arrr: false });
  await assert.rejects(no.once({ coin: 'ARRR', recipient: PIRATE1, amount: '1' }), code('INVALID'));
});
test('zs1 addresses and other coins need no check', async () => {
  const w = world(['ok', 'ok'], {});
  await w.once({ coin: 'ARRR', recipient: ZS1, amount: '1' });
  await w.once({ recipient: BOB });
  assert.equal(w.checked, undefined);
  assert.equal(w.sent.length, 2);
});
