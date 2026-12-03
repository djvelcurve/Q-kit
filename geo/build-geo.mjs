#!/usr/bin/env node
/* Builds kit/geo/ip-country.bin — a compact IP → country table plus one point per country, for QKit.network.
 *
 * Purpose: show where the Qortal network lives at country level without ever showing or sending an IP address.
 * The lookup runs on the user's device; nothing is requested from any service.
 *
 *   node geo/build-geo.mjs --ip <dir> --tools <node_modules> [--out geo/ip-country.bin]
 *
 *   --ip     unpacked npm package @ip-location-db/geo-whois-asn-country (CSV, CC BY 4.0 by NRO)
 *   --tools  a node_modules folder with world-atlas, i18n-iso-countries, countries-list, d3-geo, topojson-client
 *            (only needed here, never shipped)
 *
 * Format (little endian, version 1):
 *   "QGEO" u8 version u8 countryCount
 *   countryCount × { 2 ASCII code, i16 lat×100, i16 lng×100, u8 continent }   (lat 0x7fff = no point)
 *   IPv4 level 1: 65536 × u8, one per /16: 0 unknown, 1..254 country index, 255 = mixed → level 2
 *   u16 level2Count, level2Count × 16 × u8: the /20 blocks of every mixed /16, in /16 order (majority country)
 *   u32 v6Count, v6Count × u32 start (top 24 bits of the address << 8), v6Count × u8 country   (/24, majority)
 * Continents: AF AN AS EU NA OC SA (index 0–6), 255 unknown.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (f) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : null; };
const ipDir = arg('--ip');
const tools = arg('--tools');
const out = arg('--out') || join(here, 'ip-country.bin');
if (!ipDir || !tools) { console.error('usage: build-geo.mjs --ip <dir> --tools <node_modules>'); process.exit(1); }

const req = createRequire(join(resolve(tools), 'x.js'));
const topo = req('topojson-client');
const { geoArea, geoCentroid } = req('d3-geo');
const iso = req('i18n-iso-countries');
const { countries: clist } = req('countries-list');
const CONT = ['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA'];

const csv = (f) => readFileSync(join(ipDir, f), 'utf8').trim().split('\n').map((l) => l.split(','));
const v4 = csv('geo-whois-asn-country-ipv4-num.csv').map(([a, b, c]) => [+a, +b, c]);
const v6 = csv('geo-whois-asn-country-ipv6-num.csv').map(([a, b, c]) => [BigInt(a), BigInt(b), c]);

/* Country list: every code that occurs, sorted, index from 1. */
const codes = [...new Set([...v4, ...v6].map((r) => r[2]))].sort();
if (codes.length > 254) throw new Error('too many countries: ' + codes.length);
const idx = new Map(codes.map((c, i) => [c, i + 1]));

/* One point per country: centroid of its largest polygon (France → mainland, not French Guiana). */
const atlas = JSON.parse(readFileSync(req.resolve('world-atlas/countries-10m.json'), 'utf8'));
const feats = topo.feature(atlas, atlas.objects.countries).features;
const byNum = new Map();
for (const f of feats) {
  if (!f.id) continue;
  let g = f.geometry;
  if (g.type === 'MultiPolygon') {
    const polys = g.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }));
    g = polys.reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a));
  }
  byNum.set(String(f.id).padStart(3, '0'), geoCentroid(g));
}
/* Places the 10m atlas folds into another country (overseas departments) or leaves out: approximate centres. */
const EXTRA = {
  AN: [12.2, -69.0, 'NA'], BQ: [12.18, -68.25, 'NA'], BV: [-54.42, 3.36, 'AN'], CC: [-12.16, 96.87, 'AS'],
  CX: [-10.49, 105.62, 'AS'], GF: [3.93, -53.13, 'SA'], GP: [16.25, -61.55, 'NA'], MQ: [14.64, -61.02, 'NA'],
  RE: [-21.11, 55.53, 'AF'], SJ: [78.5, 16.0, 'EU'], TK: [-9.2, -171.85, 'OC'], XK: [42.6, 20.9, 'EU'], YT: [-12.83, 45.17, 'AF']
};
let unplaced = [];
const countryRows = codes.map((c) => {
  const num = iso.alpha2ToNumeric(c);
  const x = EXTRA[c];
  const p = x ? [x[1], x[0]] : num && byNum.get(num);
  const cont = CONT.indexOf(x ? x[2] : clist[c] ? clist[c].continent : '');
  if (!p) unplaced.push(c);
  return { c, lat: p ? Math.round(p[1] * 100) : 0x7fff, lng: p ? Math.round(p[0] * 100) : 0, cont: cont < 0 ? 255 : cont };
});

/* IPv4: majority country per /16, mixed /16 refined to /20. */
function majority(rows, shift, blocks) {
  const cnt = new Map();
  for (const [a, b, c] of rows) {
    let s = a;
    while (s <= b) {
      const blk = Math.floor(s / 2 ** shift);
      const e = Math.min(b, (blk + 1) * 2 ** shift - 1);
      if (blk < blocks) {
        let m = cnt.get(blk); if (!m) cnt.set(blk, m = new Map());
        m.set(c, (m.get(c) || 0) + e - s + 1);
      }
      s = e + 1;
    }
  }
  return cnt;
}
const top = (m) => [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
const c16 = majority(v4, 16, 65536);
const c20 = majority(v4, 12, 1 << 20);
const L1 = new Uint8Array(65536);
const L2 = [];
for (let b = 0; b < 65536; b++) {
  const m = c16.get(b);
  if (!m) continue;
  if (m.size === 1) { L1[b] = idx.get(top(m)); continue; }
  L1[b] = 255;
  const sub = new Uint8Array(16);
  for (let k = 0; k < 16; k++) { const m2 = c20.get(b * 16 + k); sub[k] = m2 ? idx.get(top(m2)) : idx.get(top(m)); }
  L2.push(sub);
}

/* IPv6 at /24: country with the most address space inside each /24 (counted in /48 units); runs merged, gaps inherit. */
const w6 = new Map();
for (const [a, b, c] of v6) {
  let s = a >> 80n;               // /48 units
  const e = b >> 80n;
  while (s <= e) {
    const blk = Number(s >> 24n);
    const end = BigInt(blk + 1) << 24n;
    const upto = e < end ? e : end - 1n;
    let m = w6.get(blk); if (!m) w6.set(blk, m = new Map());
    m.set(c, (m.get(c) || 0) + Number(upto - s + 1n));
    s = upto + 1n;
  }
}
const s6 = [], k6 = [];
for (const blk of [...w6.keys()].sort((x, y) => x - y)) {
  const k = idx.get(top(w6.get(blk)));
  if (k6.length && k6[k6.length - 1] === k) continue;
  s6.push(blk * 256); k6.push(k);
}

const size = 6 + codes.length * 7 + 65536 + 2 + L2.length * 16 + 4 + s6.length * 5;
const buf = Buffer.alloc(size);
let o = 0;
buf.write('QGEO', o, 'ascii'); o += 4;
buf.writeUInt8(1, o++); buf.writeUInt8(codes.length, o++);
for (const r of countryRows) {
  buf.write(r.c, o, 'ascii'); o += 2;
  buf.writeInt16LE(r.lat, o); o += 2; buf.writeInt16LE(r.lng, o); o += 2;
  buf.writeUInt8(r.cont, o++);
}
Buffer.from(L1).copy(buf, o); o += 65536;
buf.writeUInt16LE(L2.length, o); o += 2;
for (const s of L2) { Buffer.from(s).copy(buf, o); o += 16; }
buf.writeUInt32LE(s6.length, o); o += 4;
for (const p of s6) { buf.writeUInt32LE(p, o); o += 4; }
for (const k of k6) buf.writeUInt8(k, o++);
writeFileSync(out, buf);
console.log(`${out}: ${size} bytes · ${codes.length} countries (${unplaced.length} without point: ${unplaced.join(' ')}) · ` +
  `${L2.length} mixed /16 · ${s6.length} IPv6 ranges`);
