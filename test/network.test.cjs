const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fakeFetch } = require('./helpers.cjs');

const GEO = fs.readFileSync(path.join(__dirname, '..', 'geo', 'ip-country.bin'));
const DAY = 86400000;
const NOW = 1764720000000;

function node(routes) {
  return async (p) => {
    if (!(p in routes)) throw new Error('404 ' + p);
    const v = routes[p];
    if (v instanceof Error) throw v;
    return v;
  };
}

test('addresses: IPv4, IPv6 in brackets, mapped IPv4, host names and junk', () => {
  const N = load({}).network;
  assert.deepEqual({ ...N.parseAddress('85.214.132.117:12392') }, { ip: '85.214.132.117', family: 4, num: 1440121973 });
  assert.equal(N.parseAddress('[2a01:4f8::1]:12392').family, 6);
  assert.equal(N.parseAddress('2a01:4f8::1').ip, '2a01:4f8::1');
  assert.equal(N.parseAddress('[::ffff:91.198.174.192]:1').ip, '91.198.174.192');
  assert.equal(N.parseAddress('node1.qortal.org:12392'), null);
  assert.equal(N.parseAddress('999.1.1.1:1'), null);
  assert.equal(N.parseAddress('1:2:3'), null);
  assert.equal(N.parseAddress(null), null);
});

test('private, loopback and link-local addresses are never placed', () => {
  const N = load({}).network;
  const g = N.geo.parse(GEO);
  for (const a of ['10.1.2.3', '127.0.0.1', '172.20.0.1', '192.168.0.10', '169.254.1.1', '100.64.0.1', '[::1]:1', '[fe80::1]:1', '[fd00::1]:1'])
    assert.equal(g.country(a), null, a);
});

test('geo table: well-known ranges land in the right country, with a point and continent', () => {
  const g = load({}).network.geo.parse(GEO);
  assert.equal(g.country('8.8.8.8:12392').code, 'US');
  const de = g.country('85.214.132.117');
  assert.equal(de.code, 'DE');
  assert.equal(de.continent, 'EU');
  assert.ok(de.lat > 47 && de.lat < 55 && de.lng > 6 && de.lng < 15);
  assert.equal(g.country('[2a01:4f8::1]:12392').code, 'DE');
  assert.equal(g.country('2001:4860:4860::8888').code, 'US');
  assert.ok(g.countries.length > 240);
  assert.ok(g.countries.every((c) => c.lat != null && c.continent), 'every country has a point and a continent');
});

test('geo table rejects foreign data', () => {
  const N = load({}).network;
  assert.throws(() => N.geo.parse(new Uint8Array(16)), { code: 'INVALID' });
});

test('read: dedupes, marks sync, keeps only recently seen known peers, sums minters', async () => {
  const N = load({}).network;
  const snap = await N.read({
    now: NOW,
    get: node({
      '/peers': [
        { address: '85.214.132.117:12392', direction: 'OUTBOUND', lastHeight: 2000000 },
        { address: '85.214.132.117:12393', direction: 'INBOUND', lastHeight: 2000000 },   // same IP, other port
        { address: '8.8.8.8:12392', direction: 'INBOUND', lastHeight: 1990000 },
        { address: 'node9.example.org:12392', direction: 'OUTBOUND', lastHeight: 2000000 }
      ],
      '/peers/known': [
        { address: '8.8.8.8:12392', lastConnected: NOW - DAY },          // already connected
        { address: '1.0.16.1:12392', lastConnected: NOW - 2 * DAY },     // JP, recent
        { address: '1.0.64.1:12392', lastConnected: NOW - 30 * DAY },    // too old
        { address: '1.0.128.1:12392' }                                   // never connected
      ],
      '/blocks/last': { height: 2000002, timestamp: NOW - 20000, onlineAccountsCount: 811 },
      '/addresses/online/levels': [{ level: 0, count: 3 }, { level: 5, count: 400 }, { level: 10, count: 7 }]
    })
  });
  assert.equal(snap.connected.length, 3);                 // the host name is a real connection, only not placeable
  assert.equal(snap.connected[2].addr, null);
  assert.equal(snap.connected[0].direction, 'out');
  assert.equal(snap.connected[0].synced, true);
  assert.equal(snap.connected[1].synced, false);
  assert.deepEqual([...snap.known.map((k) => k.addr.ip)], ['1.0.16.1']);
  assert.equal(snap.block.height, 2000002);
  assert.equal(snap.minters, 410);
  assert.deepEqual([...snap.minterLevels].map((l) => ({ ...l })), [{ level: 0, count: 3 }, { level: 5, count: 400 }, { level: 10, count: 7 }]);
  assert.deepEqual({ ...snap.available }, { peers: true, known: true, block: true, minters: true, mesh: false });
});

test('read: every source may fail alone; minters fall back to the block', async () => {
  const N = load({}).network;
  const snap = await N.read({ get: node({ '/blocks/last': { height: 5, onlineAccountsCount: 9 } }) });
  assert.equal(snap.connected.length, 0);
  assert.equal(snap.minters, 9);
  assert.equal(snap.minterLevels, null);
  assert.deepEqual({ ...snap.available }, { peers: false, known: false, block: true, minters: true, mesh: false });
  const none = await N.read({ get: node({}) });
  assert.equal(none.block, null);
  assert.equal(none.minters, null);
});

test('summarize: countries and continents with counts — and not a single address in the result', async () => {
  const N = load({}).network;
  const g = N.geo.parse(GEO);
  const snap = await N.read({
    now: NOW,
    get: node({
      '/peers': [
        { address: '85.214.132.117:1', lastHeight: 10 }, { address: '85.214.0.9:1', lastHeight: 10 },
        { address: '8.8.8.8:1', lastHeight: 1 }, { address: '[2a01:4f8::1]:1', lastHeight: 10 },
        { address: '192.168.1.9:1', lastHeight: 10 }
      ],
      '/peers/known': [{ address: '1.0.16.1:1', lastConnected: NOW - DAY }],
      '/blocks/last': { height: 10 }
    })
  });
  const s = N.summarize(snap, g);
  assert.equal(s.minterLevels, null);
  const de = s.countries.find((c) => c.code === 'DE');
  assert.equal(de.connected, 3);
  assert.equal(de.synced, 3);
  assert.equal(s.countries[0].code, 'DE');
  assert.equal(s.totals.connected, 5);
  assert.equal(s.totals.unlocated, 1);
  assert.equal(s.mode, 'mixed');                           // the LAN peer is a real node, just without a place
  assert.deepEqual([...s.placeless].map((p) => p.kind), ['ip']);
  const eu = s.continents.find((c) => c.code === 'EU');
  assert.equal(eu.connected, 3);
  assert.ok(s.continents.find((c) => c.code === 'AS').known === 1);
  const text = JSON.stringify(s);
  assert.doesNotMatch(text, /85\.214|8\.8\.8\.8|2a01|192\.168|1\.0\.16/);
});

test('summarize: continent centre is averaged on the circle (no jump across the date line)', () => {
  const N = load({}).network;
  const fake = { country: (a) => (a.num & 1 ? { code: 'FJ', lat: -17, lng: 178, continent: 'OC' } : { code: 'WS', lat: -13, lng: -172, continent: 'OC' }) };
  const s = N.summarize({ connected: [{ addr: { num: 1 } }, { addr: { num: 2 } }], known: [] }, fake);
  assert.ok(Math.abs(Math.abs(s.continents[0].lng) - 177) < 2, String(s.continents[0].lng));
});

test('gosper: cells never overlap, first ring are neighbours, flowers nest by sevens', () => {
  const N = load({}).network;
  const cells = N.gosper(343);
  const keys = new Set(cells.map((c) => c.x.toFixed(6) + ',' + c.y.toFixed(6)));
  assert.equal(keys.size, 343);
  assert.deepEqual([...cells.slice(1, 7)].map((c) => Math.round(Math.hypot(c.x, c.y) * 1000) / 1000), [1, 1, 1, 1, 1, 1]);
  // minimum distance between any two cells is exactly one lattice step
  let min = Infinity;
  for (let i = 0; i < 120; i++) for (let j = i + 1; j < 120; j++) min = Math.min(min, Math.hypot(cells[i].x - cells[j].x, cells[i].y - cells[j].y));
  assert.ok(Math.abs(min - 1) < 1e-9);
  const lv1 = N.gosperClusters(20, 1);
  assert.deepEqual([...lv1].map((c) => c.count), [7, 7, 6]);
  assert.ok(Math.abs(Math.hypot(lv1[1].x, lv1[1].y) - Math.sqrt(7)) < 1e-9, 'flower centres are √7 apart');
  const lv2 = N.gosperClusters(100, 2);
  assert.deepEqual([...lv2].map((c) => c.count), [49, 49, 2]);
  assert.ok(Math.abs(Math.hypot(lv2[1].x, lv2[1].y) - 7) < 1e-9);
  assert.ok(N.gosperRadius(49) > N.gosperRadius(7));
});

test('watch: emits network:block when the height grows, stop() ends polling', async () => {
  const K = load({});
  let h = 100;
  const seen = [];
  K.on('network:block', (b) => seen.push(b.height));
  const snaps = [];
  const stop = K.network.watch({ interval: 5, known: false, minters: false, get: async (p) => { if (p === '/blocks/last') return { height: h++ }; throw new Error('no'); } }, (s) => snaps.push(s));
  await new Promise((r) => setTimeout(r, 40));
  stop();
  const n = snaps.length;
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(n >= 3);
  assert.equal(snaps.length, n);
  assert.deepEqual(seen.slice(0, 2), [101, 102]);
});

test('default reader goes through the Core API of the bridge', async () => {
  const K = load({ fetch: fakeFetch({ '/peers/known': [], '/peers': [{ address: '8.8.8.8:1' }], '/blocks/last': { height: 3 } }) });
  await K.bridge.detect();
  const snap = await K.network.read({ minters: false });
  assert.equal(snap.connected.length, 1);
  assert.equal(snap.block.height, 3);
});

const H = (c) => c.repeat(32);   // a 32-hex destination hash

test('Reticulum: mesh peers from /peers/reticulum become placeless nodes, best links first', async () => {
  const N = load({}).network;
  assert.equal(N.isMeshId(H('a')), true);
  assert.equal(N.isMeshId('85.214.1.1:1'), false);
  const snap = await N.read({
    now: NOW,
    get: node({
      '/peers': [{ address: '85.214.132.117:12392', lastHeight: 100, nodeId: 'QipNode' }],
      '/peers/reticulum': [
        { address: H('a'), destinationHash: H('a'), nodeId: 'N1', aspect: 'BASE', linkStatus: 'ACTIVE', rtt: 180, lastHeight: 100, direction: 'OUTBOUND' },
        { address: H('b'), destinationHash: H('b'), nodeId: 'N1', aspect: 'DATA', linkStatus: 'ACTIVE', rtt: 90 },     // same node, QDN link
        { address: H('c'), linkId: 'L2', aspect: 'BASE', linkStatus: 'PENDING', direction: 'INBOUND' },
        { address: H('c'), linkId: 'L3', aspect: 'BASE', linkStatus: 'ACTIVE', rtt: 40, lastHeight: 80, direction: 'INBOUND' }, // same local hash, other link
        { address: H('d'), aspect: 'DATA', linkStatus: 'ACTIVE' },                                                      // data link, no node id
        { address: H('e'), nodeId: 'QipNode', aspect: 'BASE', linkStatus: 'ACTIVE' },                                  // already placed via IP
        { address: H('f'), destinationHash: H('f'), aspect: 'BASE', linkStatus: 'ACTIVE', reachable: false, direction: 'OUTBOUND' }
      ],
      '/blocks/last': { height: 100 }
    })
  });
  assert.equal(snap.available.mesh, true);
  assert.equal(snap.mesh.length, 4);
  assert.equal(snap.dataLinks, 2);
  const n1 = snap.mesh.find((m) => m.key === 'n:N1');
  assert.equal(n1.rtt, 90);                                 // fastest link of the node
  assert.equal(n1.synced, true);
  assert.equal(snap.mesh.find((m) => m.key === 'd:' + H('f')).status, 'STALE');

  const g = N.geo.parse(GEO);
  const s = N.summarize(snap, g);
  assert.equal(s.mode, 'mixed');
  assert.equal(s.mesh.nodes, 4);
  assert.equal(s.mesh.active, 2);
  assert.equal(s.mesh.dataLinks, 2);
  assert.equal(s.mesh.medianRtt, 40);                       // lower median of [40, 90]
  assert.deepEqual([...s.placeless].map((p) => p.status + ':' + p.rtt), ['ACTIVE:40', 'ACTIVE:90', 'PENDING:null', 'STALE:null']);
  assert.equal(s.totals.mesh, 4);
  assert.doesNotMatch(JSON.stringify(s), /aaaa|cccc|ffff|N1|QipNode|L3|85\.214/);
});

test('Reticulum only: nothing placeable → symbolic mode', async () => {
  const N = load({}).network;
  const snap = await N.read({
    get: node({
      '/peers': [{ address: H('1'), linkStatus: 'ACTIVE', aspect: 'BASE', rtt: 300, lastHeight: 9 }],   // mesh peer listed in /peers
      '/peers/reticulum': [{ address: H('2'), destinationHash: H('2'), aspect: 'BASE', linkStatus: 'HANDSHAKE', direction: 'OUTBOUND' }],
      '/blocks/last': { height: 9 }
    })
  });
  assert.equal(snap.connected.length, 0);
  assert.equal(snap.mesh.length, 2);
  const s = N.summarize(snap, N.geo.parse(GEO));
  assert.equal(s.mode, 'symbolic');
  assert.equal(s.countries.length, 0);
  assert.equal(s.placeless[0].status, 'ACTIVE');
});

test('IP peers that cannot be placed join the placeless group', async () => {
  const N = load({}).network;
  const snap = await N.read({ get: node({ '/peers': [{ address: 'node1.example.org:12392', lastHeight: 5 }, { address: '8.8.8.8:1', lastHeight: 5 }], '/blocks/last': { height: 5 } }) });
  const s = N.summarize(snap, N.geo.parse(GEO));
  assert.equal(s.mode, 'mixed');
  assert.deepEqual([...s.placeless].map((p) => p.kind), ['ip']);
  assert.equal(s.mesh.nodes, 0);
});
