/* Tests for the QR encoder (qr) and payment requests (payreq).
 * Reference data comes from independent implementations: Project Nayuki's qrcodegen (fixtures/qr-reference.json,
 * see gen-qr-fixtures.py) and Python hashlib + the BIP 173/350 reference encoder (fixtures/addresses.json, see
 * gen-addresses.py). The wallet parsers are ports of the code in the Stashi wallet (Pirate Chain). */
const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { load, fakeFetch } = require('./helpers.cjs');
const QR_REF = require('./fixtures/qr-reference.json');
const ADDR = require('./fixtures/addresses.json');

const K = load({});
const P = K.payreq;

/* deterministic random numbers, so a failure can be reproduced */
function rng(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s % n; };
}

const ADDRS = {
  QORT: ADDR.valid.find((v) => v.coin === 'QORT').address,
  BTC: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
  BTC_BECH: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  LTC: ADDR.valid.find((v) => v.coin === 'LTC' && v.type === 'p2pkh').address,
  DOGE: ADDR.valid.find((v) => v.coin === 'DOGE' && v.type === 'p2pkh').address,
  DGB: ADDR.valid.find((v) => v.coin === 'DGB' && v.type === 'p2sh').address,
  RVN: ADDR.valid.find((v) => v.coin === 'RVN' && v.type === 'p2pkh').address,
  ARRR: 'zs14sk0j58tl0pp3geamszpyc376em6uuvrezhsr2zuxmnefryx6nptjwl7rydtr9rdn73e6da36gv',
  ARRR_IW: ADDR.valid.find((v) => v.coin === 'ARRR' && v.type === 'ironwood').address
};

/* ================= QR encoder ================= */

test('qr: every code is bit-identical to the reference encoder (all versions, levels, masks)', () => {
  assert.ok(QR_REF.length >= 240);
  for (const ref of QR_REF) {
    const q = K.qr.encode(Buffer.from(ref.data, 'base64'), ref.opts);
    const hash = nodeCrypto.createHash('sha256').update(Buffer.from(q.modules)).digest('hex');
    assert.equal(q.version, ref.version, ref.tag + ' version');
    assert.equal(q.mask, ref.mask, ref.tag + ' mask');
    assert.equal(q.ecc, ref.ecc, ref.tag + ' ecc');
    assert.equal(hash, ref.sha256, ref.tag + ' modules');
  }
  const versions = new Set(QR_REF.map((r) => r.version));
  for (let v = 1; v <= 40; v++) assert.ok(versions.has(v), 'version ' + v + ' covered');
});

test('qr: capacity is exact — full fits, one byte more needs the next version, too long is INVALID', () => {
  for (const ecc of ['L', 'M', 'Q', 'H']) {
    for (const v of [1, 2, 9, 10, 26, 27, 39]) {
      const cap = K.qr.capacity(v, ecc);
      assert.equal(K.qr.encode(new Uint8Array(cap), { ecc, boost: false }).version, v, `v${v}${ecc} full`);
      assert.equal(K.qr.encode(new Uint8Array(cap + 1), { ecc, boost: false }).version, v + 1, `v${v}${ecc} +1`);
    }
  }
  assert.equal(K.qr.capacity(40, 'L'), 2953);
  assert.throws(() => K.qr.encode(new Uint8Array(2954), { ecc: 'L' }), { code: 'INVALID', field: 'data' });
  assert.throws(() => K.qr.encode('x', { ecc: 'X' }), { code: 'INVALID' });
  assert.throws(() => K.qr.encode('x', { mask: 8 }), { code: 'INVALID' });
  assert.throws(() => K.qr.encode('x', { minVersion: 5, maxVersion: 4 }), { code: 'INVALID' });
  assert.throws(() => K.qr.encode('x'.repeat(100), { maxVersion: 2 }), { code: 'INVALID' });
});

test('qr: boost raises the level only when the version stays the same', () => {
  const q = K.qr.encode('A', { ecc: 'L' });
  assert.equal(q.version, 1);
  assert.equal(q.ecc, 'H');
  assert.equal(K.qr.encode('A', { ecc: 'L', boost: false }).ecc, 'L');
});

test('qr: strings are encoded as UTF-8', () => {
  const a = K.qr.encode('Grüße 🏴‍☠️', { ecc: 'M' });
  const b = K.qr.encode(new TextEncoder().encode('Grüße 🏴‍☠️'), { ecc: 'M' });
  assert.deepEqual(Array.from(a.modules), Array.from(b.modules));
});

test('qr: svg has the quiet zone, one square per dark module, and escapes title and colours', () => {
  const q = K.qr.encode('hello', { ecc: 'M' });
  const dark = q.modules.reduce((a, b) => a + b, 0);
  const s = K.qr.svg(q, { title: '<script>"x"</script>', dark: '#123"/><x', light: null });
  assert.match(s, new RegExp(`viewBox="0 0 ${q.size + 8} ${q.size + 8}"`));
  assert.equal((s.match(/h1v1h-1z/g) || []).length, dark);
  assert.ok(!s.includes('<script>'));
  assert.ok(!s.includes('"/><x'));
  assert.ok(!s.includes('<rect'));                       // light: null → transparent
  assert.ok(s.startsWith('<svg') && s.endsWith('</svg>'));
  assert.match(K.qr.svg('hello', { border: 0 }), new RegExp(`viewBox="0 0 ${q.size} ${q.size}"`));
  assert.match(K.qr.svg('hello'), /M4,4h1v1h-1z/);       // top-left finder corner starts at the border
});

test('qr: canvas output draws whole-pixel modules', () => {
  const rects = [];
  const ctx = { fillStyle: '', fillRect: (x, y, w, h) => rects.push([x, y, w, h]), clearRect() {} };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const q = K.qr.encode('canvas', { ecc: 'Q' });
  K.qr.toCanvas(canvas, q, { scale: 5 });
  assert.equal(canvas.width, (q.size + 8) * 5);
  const dark = q.modules.reduce((a, b) => a + b, 0);
  assert.equal(rects.length, dark + 1);                   // background + modules
  assert.ok(rects.slice(1).every(([x, y, w, h]) => w === 5 && h === 5 && x % 5 === 0 && y % 5 === 0));
});

/* ================= SHA-256 and addresses ================= */

test('sha256 matches node:crypto at every padding boundary and for large input', () => {
  const r = rng(1);
  const lens = [];
  for (let i = 0; i <= 200; i++) lens.push(i);
  lens.push(1000, 4096, 65537);
  for (const n of lens) {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = r(256);
    assert.equal(Buffer.from(P._sha256(b)).toString('hex'), nodeCrypto.createHash('sha256').update(b).digest('hex'), 'length ' + n);
  }
});

test('addresses: independent vectors (base58check, bech32, bech32m, Pirate) are judged correctly', () => {
  for (const v of ADDR.valid) {
    const r = P.validateAddress(v.coin, v.address);
    assert.equal(r.ok, true, `${v.coin} ${v.address} should be valid (${r.reason})`);
    assert.equal(r.type, v.type, `${v.coin} ${v.address} type`);
  }
  for (const v of ADDR.invalid) {
    const r = P.validateAddress(v.coin, v.address);
    assert.equal(r.ok, false, `${v.coin} ${v.address} should be invalid`);
    if (v.reason === 'CHECKSUM_OR_NETWORK') assert.ok(['CHECKSUM', 'NETWORK'].includes(r.reason), r.reason);
    else assert.equal(r.reason, v.reason, `${v.coin} ${v.address}`);
  }
});

test('addresses: every single-character typo is caught', () => {
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const cases = [['QORT', ADDRS.QORT, B58], ['BTC', ADDRS.BTC, B58], ['RVN', ADDRS.RVN, B58], ['BTC', ADDRS.BTC_BECH, BECH], ['ARRR', ADDRS.ARRR, BECH]];
  let checked = 0;
  for (const [coin, addr, alphabet] of cases) {
    const start = alphabet === BECH ? addr.lastIndexOf('1') + 1 : 1;
    for (let i = start; i < addr.length; i++) {
      for (const ch of alphabet) {
        if (ch === addr[i]) continue;
        const typo = addr.slice(0, i) + ch + addr.slice(i + 1);
        assert.equal(P.validateAddress(coin, typo).ok, false, `${coin} typo at ${i}: ${typo}`);
        checked++;
      }
    }
    /* swapped neighbours */
    for (let i = start; i < addr.length - 1; i++) {
      if (addr[i] === addr[i + 1]) continue;
      const sw = addr.slice(0, i) + addr[i + 1] + addr[i] + addr.slice(i + 2);
      assert.equal(P.validateAddress(coin, sw).ok, false, `${coin} swap at ${i}`);
    }
  }
  assert.ok(checked > 8000);
});

test('addresses: whitespace is trimmed, bech32 is normalised to lower case, ARRR Ironwood is flagged', () => {
  assert.equal(P.validateAddress('BTC', '  ' + ADDRS.BTC + '\n').ok, true);
  assert.equal(P.validateAddress('BTC', ADDRS.BTC_BECH.toUpperCase()).address, ADDRS.BTC_BECH);
  const iw = P.validateAddress('ARRR', ADDRS.ARRR_IW);
  assert.equal(iw.ok, true);
  assert.deepEqual(Array.from(iw.warnings), ['ARRR_IRONWOOD']);
  assert.deepEqual(Array.from(P.validateAddress('ARRR', ADDRS.ARRR).warnings), []);
  assert.equal(P.validateAddress('arrr', ADDRS.ARRR).ok, true);              // coin is case-insensitive
  assert.throws(() => P.validateAddress('ETH', 'x'), { code: 'INVALID', field: 'coin' });
  assert.equal(P.validateAddress('BTC', null).reason, 'EMPTY');
});

test('detect: an address names its coin; DOGE and DGB share the D prefix', () => {
  assert.deepEqual(Array.from(P.detect(ADDRS.QORT)), ['QORT']);
  assert.deepEqual(Array.from(P.detect(ADDRS.ARRR)), ['ARRR']);
  assert.deepEqual(Array.from(P.detect(ADDRS.BTC_BECH)), ['BTC']);
  assert.deepEqual(Array.from(P.detect(ADDRS.DOGE)), ['DOGE', 'DGB']);
  assert.deepEqual(Array.from(P.detect('hello')), []);
});

/* ================= building requests ================= */

test('build: exact URI per coin, in the formats the wallets read', () => {
  assert.equal(P.build({ coin: 'BTC', address: ADDRS.BTC, amount: '0.0015', label: 'Café Ü', message: 'Beleg 7' }).uri,
    `bitcoin:${ADDRS.BTC}?amount=0.0015&label=Caf%C3%A9%20%C3%9C&message=Beleg%207`);
  assert.equal(P.build({ coin: 'LTC', address: ADDRS.LTC, amount: 2 }).uri, `litecoin:${ADDRS.LTC}?amount=2`);
  assert.equal(P.build({ coin: 'DOGE', address: ADDRS.DOGE, amount: '100.5' }).uri, `dogecoin:${ADDRS.DOGE}?amount=100.5`);
  assert.equal(P.build({ coin: 'DGB', address: ADDRS.DGB }).uri, `digibyte:${ADDRS.DGB}`);
  assert.equal(P.build({ coin: 'RVN', address: ADDRS.RVN, amount: '10' }).uri, `raven:${ADDRS.RVN}?amount=10`);
  const arrr = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'Art. A-17 · Beleg R-42' });
  assert.equal(arrr.uri, `pirate:${ADDRS.ARRR}?amount=12.5&memo=Art.%20A-17%20%C2%B7%20Beleg%20R-42`);
  assert.deepEqual({ ...arrr.prefill }, { amount: true, memo: true });
  const q = P.build({ coin: 'QORT', address: ADDRS.QORT, amount: '5' });
  assert.equal(q.uri, ADDRS.QORT);
  assert.deepEqual(Array.from(q.warnings), ['NO_PREFILL']);
  assert.deepEqual({ ...q.prefill }, { amount: false, memo: false });
  assert.deepEqual(Array.from(P.build({ coin: 'QORT', address: ADDRS.QORT }).warnings), []);
});

test('build: amounts are canonical and never rounded', () => {
  const b = (amount) => P.build({ coin: 'BTC', address: ADDRS.BTC, amount }).amount;
  assert.equal(b('1,5'), '1.5');
  assert.equal(b(0.1), '0.1');
  assert.equal(b(0.3 - 0.1), '0.2');                  // float noise below 8 decimals disappears in toFixed(8)
  assert.equal(b('0.00000001'), '0.00000001');
  assert.equal(b('1.50000000000'), '1.5');            // extra zeros are fine
  assert.equal(b('007'), '7');
  assert.equal(b('21000000'), '21000000');
  assert.equal(b(''), null);
  assert.equal(b(null), null);
  for (const bad of ['0', '0.000000001', '-1', '1e3', '1.2.3', 'abc', '1,000.50', ' ', NaN, Infinity, '0x10', '1 000']) {
    assert.throws(() => b(bad), { code: 'INVALID', field: 'amount' }, String(bad));
  }
});

test('build: ARRR memo is limited to 512 bytes UTF-8 (counted in bytes, not characters)', () => {
  const ok = P.build({ coin: 'ARRR', address: ADDRS.ARRR, memo: 'a'.repeat(512) });
  assert.equal(ok.memo.length, 512);
  assert.throws(() => P.build({ coin: 'ARRR', address: ADDRS.ARRR, memo: 'a'.repeat(513) }), { code: 'INVALID', field: 'memo' });
  assert.equal(P.build({ coin: 'ARRR', address: ADDRS.ARRR, memo: 'ä'.repeat(256) }).memo.length, 256);
  assert.throws(() => P.build({ coin: 'ARRR', address: ADDRS.ARRR, memo: 'ä'.repeat(257) }), { code: 'INVALID', field: 'memo' });
  assert.equal(P.memoBytes('🏴‍☠️'), 13);
  assert.equal(P.build({ coin: 'ARRR', address: ADDRS.ARRR, memo: 'a\nb\tc\u0000' }).memo, 'a b c');   // control characters
});

test('build: a memo for a coin without memo goes into the BIP 21 message, with a warning', () => {
  const r = P.build({ coin: 'BTC', address: ADDRS.BTC, amount: '1', memo: 'Beleg 7', message: 'Danke' });
  assert.equal(r.memo, '');
  assert.equal(r.message, 'Danke · Beleg 7');
  assert.ok(r.warnings.includes('MEMO_NOT_ON_CHAIN'));
  assert.deepEqual({ ...r.prefill }, { amount: true, memo: false });
});

test('build: invalid input is rejected with the field that is wrong', () => {
  assert.throws(() => P.build({ coin: 'BTC', address: ADDRS.LTC }), { code: 'INVALID', field: 'address', reason: 'NETWORK' });
  assert.throws(() => P.build({ coin: 'ARRR', address: ADDRS.ARRR.slice(0, -1) + 'q' }), { code: 'INVALID', field: 'address' });
  assert.throws(() => P.build({ coin: 'XMR', address: 'x' }), { code: 'INVALID', field: 'coin' });
  assert.throws(() => P.build({ coin: 'BTC', address: ADDRS.BTC, label: 'x'.repeat(201) }), { code: 'INVALID', field: 'label' });
  assert.throws(() => P.build({}), { code: 'INVALID', field: 'coin' });
});

/* ================= parsing and wallet compatibility ================= */

/* Port of _parsePiratePaymentRequest + _sanitizeRequestAmount from the Stashi wallet
 * (app/lib/features/send/send_screen.dart). Uri.splitQueryString decodes '+' as space and %XX as UTF-8. */
function stashiParse(input) {
  const raw = input.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (!lower.startsWith('pirate:')) return null;
  let normalized = raw;
  if (lower.startsWith('pirate://')) normalized = 'pirate:' + raw.substring('pirate://'.length);
  const payload = normalized.substring(normalized.indexOf(':') + 1);
  if (!payload) return null;
  const parts = payload.split('?');
  let address = parts[0];
  if (address.endsWith('/')) address = address.slice(0, -1);
  let amount = null, memo = null;
  if (parts.length > 1) {
    const params = {};
    for (const kv of parts.slice(1).join('?').split('&')) {
      if (!kv) continue;
      const i = kv.indexOf('=');
      const dec = (s) => decodeURIComponent(s.replace(/\+/g, ' '));
      const k = dec(i < 0 ? kv : kv.slice(0, i));
      if (!(k in params)) params[k] = dec(i < 0 ? '' : kv.slice(i + 1));   // Dart keeps the first value
    }
    if (params.amount != null) {
      const n = params.amount.trim().replace(/,/g, '');
      amount = /^\d+(\.\d{0,8})?$/.test(n) ? n : null;
    }
    memo = params.memo;
    if ((memo == null || memo === '') && params.message != null) memo = params.message;
  }
  return { address, amount, memo };
}

/* A plain BIP 21 reader in the style of the Qt wallets: split on & and =, percent-decode. Our URIs never contain a
 * raw '+', so it does not matter whether a wallet reads '+' as space. */
function bip21Parse(uri) {
  const m = /^([a-z]+):([^?]*)(?:\?(.*))?$/i.exec(uri);
  const params = {};
  for (const kv of (m[3] || '').split('&')) {
    if (!kv) continue;
    const [k, v = ''] = kv.split('=');
    params[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return { scheme: m[1], address: m[2], params };
}

function randomText(r, maxLen) {
  const pool = ['a', 'Z', '0', ' ', '+', '%', '&', '=', '#', '?', '/', ':', '@', '"', "'", '<', '>', ',', ';', '.', '-', '_', '~',
    '!', '*', '(', ')', 'ä', 'ß', 'é', '€', '·', '中', '🏴‍☠️', '😀', '%20', '%2B', '\\', '[', ']', '{', '}'];
  let s = '';
  const n = 1 + r(maxLen);
  for (let i = 0; i < n; i++) s += pool[r(pool.length)];
  return s.trim() || 'x';
}

test('wallet compatibility: Stashi reads address, amount and memo exactly as written (2000 random requests)', () => {
  const r = rng(42);
  for (let i = 0; i < 2000; i++) {
    let memo = randomText(r, 60);
    while (P.memoBytes(memo) > 512) memo = memo.slice(0, -1);
    const units = BigInt(1 + r(2000000000)) * BigInt(1 + r(1000));
    const amount = K.util.formatAmount(units);
    const addr = i % 2 ? ADDRS.ARRR : ADDRS.ARRR_IW;
    const req = P.build({ coin: 'ARRR', address: addr, amount, memo });
    const s = stashiParse(req.uri);
    assert.equal(s.address, addr);
    assert.equal(s.amount, amount, req.uri);
    assert.equal(s.memo, req.memo, req.uri);
    assert.ok(!/[ +#]/.test(req.uri.split('?')[1] || ''), 'no raw space, plus or hash in the query: ' + req.uri);
  }
});

test('wallet compatibility: BIP 21 coins round-trip label and message through a plain decoder', () => {
  const r = rng(7);
  for (const coin of ['BTC', 'LTC', 'DOGE', 'DGB', 'RVN']) {
    for (let i = 0; i < 300; i++) {
      const label = randomText(r, 30), message = randomText(r, 50);
      const amount = K.util.formatAmount(BigInt(1 + r(100000000)));
      const req = P.build({ coin, address: ADDRS[coin], amount, label, message });
      const p = bip21Parse(req.uri);
      assert.equal(p.scheme, P.SPEC[coin].scheme);
      assert.equal(p.address, ADDRS[coin]);
      assert.equal(p.params.amount, amount);
      assert.equal(p.params.label, req.label);
      assert.equal(p.params.message, req.message);
      assert.ok(!/[ +#]/.test(req.uri), req.uri);
    }
  }
});

test('parse: reads our own output back for every coin (round trip)', () => {
  const r = rng(99);
  for (let i = 0; i < 500; i++) {
    const coin = P.COINS[1 + r(6)];
    const amount = r(4) ? K.util.formatAmount(BigInt(1 + r(1e9))) : '';
    const memo = coin === 'ARRR' && r(2) ? randomText(r, 40) : '';
    const label = coin !== 'ARRR' && r(2) ? randomText(r, 20) : '';
    const req = P.build({ coin, address: ADDRS[coin], amount, memo, label });
    const p = P.parse(req.uri);
    assert.equal(p.coin, coin);
    assert.equal(p.address, req.address);
    assert.equal(p.amount, req.amount, req.uri);
    assert.equal(p.memo, req.memo);
    assert.equal(p.label, req.label);
  }
});

test('parse: variants other wallets produce', () => {
  assert.equal(P.parse(`BITCOIN:${ADDRS.BTC}?amount=1`).amount, '1');
  assert.equal(P.parse(`pirate://${ADDRS.ARRR}/?amt=2&msg=hi%20there`).memo, 'hi there');
  assert.equal(P.parse(`pirate:${ADDRS.ARRR}?amt=2`).amount, '2');
  assert.equal(P.parse(`pirate:${ADDRS.ARRR}?message=x`).memo, 'x');
  assert.equal(P.parse(`pirate:${ADDRS.ARRR}?memo=a+b`).memo, 'a b');
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?amount=1&amount=2`).amount, '1');          // first value wins, as in Stashi
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?req-somethingyoudontunderstand=1`), null);  // BIP 21: must not pay
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?somethingyoudontunderstand=1`).address, ADDRS.BTC);
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?amount=1e3`), null);
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?amount=0.000000001`), null);
  assert.equal(P.parse(`bitcoin:${ADDRS.BTC}?label=%E0%A4`), null);                     // broken UTF-8
  assert.equal(P.parse(`bitcoin:${ADDRS.LTC}`), null);                                    // wrong network
  assert.equal(P.parse(`ethereum:0xabc`), null);
  assert.equal(P.parse(`https://example.com`), null);
  assert.equal(P.parse(''), null);
  const bare = P.parse(ADDRS.QORT);
  assert.equal(bare.coin, 'QORT');
  assert.deepEqual(Array.from(P.parse(ADDRS.DOGE).coins), ['DOGE', 'DGB']);
  assert.equal(P.parse(ADDRS.ARRR).coin, 'ARRR');
});

/* ================= matching, templates, price lists ================= */

test('tagAmount / readTag: a unique amount identifies a payment without memo', () => {
  assert.equal(P.tagAmount('12.5', 42), '12.50000042');
  assert.equal(P.tagAmount('1', 999), '1.00000999');
  assert.equal(P.tagAmount('0.00000001', 5, { digits: 1 }), '0.00000006');
  assert.equal(P.readTag('12.50000042', '12.5'), 42);
  assert.equal(P.readTag('12.5', '12.5'), 0);
  assert.equal(P.readTag('12.50001', '12.5'), null);     // 1000 units: outside 3 digits
  assert.equal(P.readTag('12.4', '12.5'), null);
  assert.equal(P.readTag('nonsense', '12.5'), null);
  assert.throws(() => P.tagAmount('1', 1000), { code: 'INVALID', field: 'tag' });
  assert.throws(() => P.tagAmount('1', -1), { code: 'INVALID' });
  assert.throws(() => P.tagAmount('1', 1.5), { code: 'INVALID' });
  assert.throws(() => P.tagAmount('1', 1, { digits: 7 }), { code: 'INVALID', field: 'digits' });
  const r = rng(3);
  for (let i = 0; i < 1000; i++) {
    const base = K.util.formatAmount(BigInt(1 + r(1e9)));
    const tag = r(1000);
    assert.equal(P.readTag(P.tagAmount(base, tag), base), tag);
  }
});

test('fill: placeholders are replaced, unknown ones stay visible', () => {
  assert.equal(P.fill('Art. {sku} · Beleg {ref}', { sku: 'A-17', ref: 'R-42' }), 'Art. A-17 · Beleg R-42');
  assert.equal(P.fill('Beleg {ref}', {}), 'Beleg {ref}');
  assert.equal(P.fill('{a}{a}', { a: 0 }), '00');
  assert.equal(P.fill('{a}', { a: '' }), '{a}');
  assert.equal(P.fill('{toString}', {}), '{toString}');
  assert.deepEqual(Array.from(P.placeholders('{a} {b} {a} {c d}')), ['a', 'b']);
});

test('item: price-list entries from untrusted storage are cleaned', () => {
  assert.equal(P.item(null), null);
  assert.equal(P.item({ title: '' }), null);
  assert.equal(P.item({ title: 'x'.repeat(121) }), null);
  assert.equal(P.item({ title: 42 }), null);
  const it = P.item({ id: 'abc', title: ' Kaffee ', sku: 'K-1', memo: 'Art. {sku}', prices: { QORT: '1,5', BTC: '0.00001', ETH: '1', LTC: 'free', DOGE: '0', ARRR: 3 } });
  assert.equal(it.id, 'abc');
  assert.equal(it.title, 'Kaffee');
  assert.deepEqual({ ...it.prices }, { QORT: '1.5', BTC: '0.00001', ARRR: '3' });
  assert.match(P.item({ title: 'x' }).id, /^[a-z0-9]{10}$/);
});

test('forItem: one article becomes a ready request with filled memo', () => {
  const it = { id: 'i1', title: 'Kaffee', sku: 'K-1', memo: 'Art. {sku} · Beleg {ref}', prices: { ARRR: '12.5', BTC: '0.0001', QORT: '3' } };
  const a = P.forItem(it, 'ARRR', { address: ADDRS.ARRR, vars: { ref: 'R-2026-0042' } });
  assert.equal(a.memo, 'Art. K-1 · Beleg R-2026-0042');
  assert.equal(a.amount, '12.5');
  assert.equal(a.item.title, 'Kaffee');
  assert.deepEqual(Array.from(a.warnings), []);
  const missing = P.forItem(it, 'ARRR', { address: ADDRS.ARRR });
  assert.ok(missing.warnings.includes('MEMO_PLACEHOLDER'));
  const tagged = P.forItem(it, 'BTC', { address: ADDRS.BTC, tag: 7, vars: { ref: 'R1' } });
  assert.equal(tagged.amount, '0.00010007');
  assert.ok(tagged.warnings.includes('MEMO_NOT_ON_CHAIN'));
  assert.throws(() => P.forItem(it, 'LTC', { address: ADDRS.LTC }), { code: 'INVALID', field: 'amount' });
  assert.throws(() => P.forItem({}, 'BTC', { address: ADDRS.BTC }), { code: 'INVALID', field: 'item' });
  assert.throws(() => P.forItem(it, 'BTC', { address: ADDRS.LTC }), { code: 'INVALID', field: 'address' });
});

test('qr helper: a request becomes a scannable SVG whose title is the URI', () => {
  const req = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '1', memo: 'R-1' });
  const s = P.qr(req);
  assert.ok(s.startsWith('<svg'));
  assert.ok(s.includes('<title>' + K.util.esc(req.uri) + '</title>'));
  assert.throws(() => P.qr({}), { code: 'INVALID' });
});

/* ================= paying inside a Qortal UI ================= */

test('pay: sends SEND_COIN with the memo for ARRR only; pay.send refuses a memo for other coins', async () => {
  const calls = [];
  const K2 = load({ bridge: async (p) => { calls.push(p); return { ok: true }; }, fetch: fakeFetch() });
  await K2.bridge.detect();
  const arrr = K2.payreq.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'Beleg 7' });
  await K2.payreq.pay(arrr);
  await K2.payreq.pay(K2.payreq.build({ coin: 'BTC', address: ADDRS.BTC, amount: '0.001', memo: 'ignored' }).uri);
  const sends = calls.filter((c) => c.action === 'SEND_COIN');
  assert.deepEqual({ ...sends[0] }, { action: 'SEND_COIN', coin: 'ARRR', recipient: ADDRS.ARRR, amount: '12.50000000', memo: 'Beleg 7' });
  assert.deepEqual({ ...sends[1] }, { action: 'SEND_COIN', coin: 'BTC', recipient: ADDRS.BTC, amount: '0.00100000' });
  await assert.rejects(K2.pay.send({ coin: 'BTC', recipient: ADDRS.BTC, amount: '1', memo: 'x' }), { code: 'INVALID', field: 'memo' });
  await assert.rejects(K2.pay.send({ coin: 'ARRR', recipient: ADDRS.ARRR, amount: '1', memo: 'a'.repeat(513) }), { code: 'INVALID', field: 'memo' });
  await assert.rejects(K2.payreq.pay(K2.payreq.build({ coin: 'BTC', address: ADDRS.BTC })), { code: 'INVALID', field: 'amount' });
  await assert.rejects(K2.payreq.pay('nonsense'), { code: 'INVALID' });
});

/* ================= NFC ================= */

/* NDEF message with one URI record (identifier code 0 = no abbreviation) inside a type-2-tag TLV, built by hand. */
function ndefTlvLength(uri) {
  const payload = 1 + Buffer.byteLength(uri);
  const record = (payload > 255 ? 7 : 4) + payload;
  return record + (record >= 255 ? 4 : 2) + 1;
}

test('nfc: size matches a hand-built NDEF record, unavailable outside a top-level Web NFC page', async () => {
  for (const n of [1, 100, 250, 251, 252, 253, 254, 255, 256, 600]) {
    const uri = 'x'.repeat(n);
    assert.equal(P.nfc.size(uri), ndefTlvLength(uri), 'length ' + n);
  }
  const arrr = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'R-42' });
  assert.ok(P.nfc.size(arrr.uri) <= 144, 'short memo fits an NTAG213 (144 bytes)');
  const long = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'Art. A-17 · Beleg R-2026-0042' });
  assert.ok(P.nfc.size(long.uri) > 144 && P.nfc.size(long.uri) <= 504, 'longer memo needs an NTAG215');
  assert.equal(P.nfc.available(), false);
  await assert.rejects(P.nfc.write(arrr), { code: 'UNSUPPORTED' });
});

test('nfc: writes one url record when Web NFC is there; errors are mapped', async () => {
  const written = [];
  let fail = null;
  const win = { isSecureContext: true };
  win.top = win;
  win.NDEFReader = function () { this.write = async (msg, opts) => { if (fail) { const e = new Error('x'); e.name = fail; throw e; } written.push([msg, opts]); }; };
  const K3 = load({ globals: { window: win } });
  assert.equal(K3.payreq.nfc.available(), true);
  await K3.payreq.nfc.write('pirate:zs1abc?amount=1');
  assert.deepEqual(JSON.parse(JSON.stringify(written[0][0])), { records: [{ recordType: 'url', data: 'pirate:zs1abc?amount=1' }] });
  assert.equal(written[0][1].overwrite, true);
  for (const [name, code] of [['NotAllowedError', 'DECLINED'], ['NotSupportedError', 'UNSUPPORTED'], ['AbortError', 'TIMEOUT'], ['NetworkError', 'ERROR']]) {
    fail = name;
    await assert.rejects(K3.payreq.nfc.write('pirate:x'), { code });
  }
  const framed = { isSecureContext: true, top: {}, NDEFReader: win.NDEFReader };   // inside an iframe (Hub, Go)
  assert.equal(load({ globals: { window: framed } }).payreq.nfc.available(), false);
  const insecure = { isSecureContext: false, NDEFReader: win.NDEFReader };
  insecure.top = insecure;
  assert.equal(load({ globals: { window: insecure } }).payreq.nfc.available(), false);
});

test('qr size: dense codes are flagged, oversized ones too, and qr() falls back to level L only when needed', () => {
  const short = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'R-42' });
  assert.deepEqual({ ...P.qrSize(short.uri) }, { version: 7, modules: 45, ecc: 'M' });
  assert.ok(!short.warnings.includes('QR_DENSE'));
  const dense = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '12.5', memo: 'x'.repeat(512) });
  assert.ok(dense.warnings.includes('QR_DENSE'));
  assert.ok(P.qrSize(dense.uri).version > P.DENSE_VERSION);
  /* 256 × 'ä' = 512 bytes memo, percent-encoded about 1640 characters: needs version 34 at level M */
  const umlauts = P.build({ coin: 'ARRR', address: ADDRS.ARRR, amount: '1', memo: 'ä'.repeat(256) });
  assert.ok(umlauts.warnings.includes('QR_DENSE'));
  assert.equal(P.qrSize(umlauts.uri, 'H'), null);                    // does not fit at level H at all
  assert.ok(P.qr(umlauts).startsWith('<svg'));
  assert.throws(() => P.qr(umlauts, { ecc: 'H' }), { code: 'INVALID', field: 'data' });
  const tooLong = 'pirate:' + ADDRS.ARRR + '?memo=' + 'x'.repeat(3000);
  assert.equal(P.qrSize(tooLong), null);
  assert.throws(() => P.qr(tooLong), { code: 'INVALID', field: 'data' });
  /* boundary: exactly at the version-15 capacity is not dense, one byte more is */
  const cap = K.qr.capacity(15, 'M');
  assert.equal(P.qrSize('x'.repeat(cap)).version, 15);
  assert.equal(P.qrSize('x'.repeat(cap + 1)).version, 16);
});
