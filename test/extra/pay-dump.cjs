// Builds real payment requests with QKit and writes URI + SVG for the scanner test.
const K = require(process.argv[2]); const P = K.payreq; const f = require(process.argv[3]);
const pick = (coin, type) => f.valid.find((v) => v.coin === coin && (!type || v.type === type)).address;
let seed = 5; const r = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const memos = ['Art. A-17 · Beleg R-2026-0042', 'Rechnung 4711 – Grüße aus Norderstedt', '🏴‍☠️ Kaffee + Kuchen & mehr = 100% lecker #1', 'x'.repeat(512), 'ä'.repeat(256), ''];
const out = [];
const addrs = { QORT: pick('QORT'), BTC: pick('BTC','p2tr'), LTC: pick('LTC','p2wpkh'), DOGE: pick('DOGE'), DGB: pick('DGB','p2wsh'), RVN: pick('RVN'), ARRR: pick('ARRR','sapling'), ARRR2: pick('ARRR','ironwood') };
for (const [k, address] of Object.entries(addrs)) {
  const coin = k.replace(/\d$/, '');
  for (const memo of memos) {
    if (coin !== 'ARRR' && P.memoBytes(memo) > 200) continue;
    const amount = K.util.formatAmount(BigInt(1 + r(1e12)));
    const req = P.build({ coin, address, amount, memo, label: coin === 'ARRR' || coin === 'QORT' ? '' : 'Laden Ü&Co' });
    for (const ecc of ['L', 'M', 'Q', 'H']) { if (!P.qrSize(req.uri, ecc)) continue; const v = P.qrSize(req.uri, ecc).version; out.push({ coin, uri: req.uri, memo: req.memo, amount: req.amount, message: req.message, label: req.label, ecc, version: v, svg: P.qr(req, { ecc, boost: false }) }); }
  }
}
require('fs').writeFileSync(process.argv[4], JSON.stringify(out)); console.log(out.length, 'payment QR codes');
