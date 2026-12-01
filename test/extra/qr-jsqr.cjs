const K = require(process.argv[2]); const jsQR = require('jsqr');
let ok = 0, n = 0, seed = 7; const r = (m) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m;
for (let i = 0; i < 300; i++) {
  const len = 1 + r(250); const b = new Uint8Array(len); for (let j = 0; j < len; j++) b[j] = r(256);
  const q = K.qr.encode(b, { ecc: 'LMQH'[r(4)] }); const s = 4, dim = (q.size + 8) * s;
  const px = new Uint8ClampedArray(dim * dim * 4).fill(255);
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y * q.size + x])
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) { const o = (((y + 4) * s + dy) * dim + (x + 4) * s + dx) * 4; px[o] = px[o + 1] = px[o + 2] = 0; }
  const res = jsQR(px, dim, dim); n++;
  if (res && Buffer.from(res.binaryData).equals(Buffer.from(b))) ok++; else console.log('fail', i, len, q.version);
}
console.log(`jsQR decoded ${ok}/${n}`);
