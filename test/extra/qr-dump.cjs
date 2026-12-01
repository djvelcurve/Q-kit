// Generates many QR codes with QKit and writes them as JSON for the Python cross-check.
const K = require(process.argv[2]);
const crypto = require('node:crypto');
const out = [];
let seed = 1;
function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }
function randBytes(n) { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; }
const ECCS = ['L', 'M', 'Q', 'H'];
function add(bytes, opts, tag) {
  const q = K.qr.encode(bytes, opts);
  out.push({ tag, data: Buffer.from(bytes).toString('base64'), opts, version: q.version, ecc: q.ecc, mask: q.mask, size: q.size, bits: Buffer.from(q.modules).toString('base64') });
}
for (let v = 1; v <= 40; v++) for (const e of ECCS) {
  const cap = K.qr.capacity(v, e);
  const capPrev = v > 1 ? K.qr.capacity(v - 1, e) : -1;
  add(randBytes(cap), { ecc: e, boost: false }, `max v${v}${e}`);             // exactly full
  add(randBytes(capPrev + 1), { ecc: e, boost: false }, `min v${v}${e}`);      // one byte more than previous version
  add(randBytes(rnd(cap + 1)), { ecc: e, minVersion: v, maxVersion: v, mask: rnd(8), boost: false }, `forced v${v}${e}`);
}
for (let m = 0; m < 8; m++) for (const e of ECCS) add(new TextEncoder().encode('pirate:zs1test?amount=1.5&memo=Beleg%20' + m), { ecc: e, mask: m }, `mask${m}${e}`);
for (let i = 0; i < 400; i++) add(randBytes(rnd(300)), { ecc: ECCS[rnd(4)] }, `random${i}`);
const texts = ['', 'A', 'Grüße aus Norderstedt 🏴‍☠️', 'bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.0015&label=Shop', 'raven:RQ6fb1kUnLA3Ft5i2HjwP8Bk1kzDzrBjrM?amount=10'];
texts.forEach((t, i) => ECCS.forEach((e) => add(new TextEncoder().encode(t), { ecc: e }, `text${i}${e}`)));
require('node:fs').writeFileSync(process.argv[3], JSON.stringify(out));
console.log('wrote', out.length, 'codes');
