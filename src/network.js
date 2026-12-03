/* ---- network.js ---- */
/* The Qortal network as a node sees it, reduced to countries — never to IP addresses.
 * read(): connected peers, recently known peers, Reticulum mesh peers, newest block, online minters (all optional,
 * each may fail alone).
 * Reticulum peers (Core ≥ the reticulum branch, endpoint /peers/reticulum) carry no IP — only a destination hash, link
 * status and round-trip time. They have no place on a map; summarize() reports them as `placeless`, together with IP
 * peers that cannot be placed (host names, unknown ranges). `mode` says how much of the picture is geographic:
 * 'geo' (everything placed), 'mixed' (some without place), 'symbolic' (nothing placeable — pure mesh).
 * geo.parse(): IP → country table (kit/geo/ip-country.bin, built from NRO data, CC BY 4.0). Lookups stay on the device.
 * summarize(): countries and continents with counts; the result contains no address of any kind.
 * gosper(): an aperture-7 hex fractal — node i sits on a hex lattice at the position its base-7 digits describe,
 * so 7 cells form a flower, 7 flowers a larger flower, and so on. Used to draw counts as nested hexagons. */
(function (K) {
  'use strict';

  var CONTINENTS = ['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA'];
  var DAY = 86400000;

  /* "1.2.3.4:12392", "[2001:db8::1]:12392", "2001:db8::1" → { ip, family }. Host names → null (not resolvable here). */
  function parseAddress(s) {
    if (typeof s !== 'string') return null;
    s = s.trim();
    var m = /^\[([0-9a-fA-F:.]+)\](?::\d+)?$/.exec(s);
    if (m) return v6(m[1]);
    m = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(s);
    if (m) return v4(m[1]);
    if (s.indexOf(':') !== s.lastIndexOf(':')) return v6(s);
    return null;
  }
  function v4(ip) {
    var p = ip.split('.').map(Number);
    if (p.some(function (x) { return !(x >= 0 && x <= 255); })) return null;
    return { ip: ip, family: 4, num: ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] };
  }
  function v6(ip) {
    var lower = ip.toLowerCase();
    var mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
    if (mapped) return v4(mapped[1]);
    var halves = lower.split('::');
    if (halves.length > 2) return null;
    var a = halves[0] ? halves[0].split(':') : [];
    var b = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    if (b.length && b[b.length - 1].indexOf('.') >= 0) return null;   /* embedded IPv4 other than ::ffff: — ignore */
    var fill = 8 - a.length - b.length;
    if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
    var groups = a.concat(new Array(halves.length === 2 ? fill : 0).fill('0'), b);
    if (groups.length !== 8 || groups.some(function (g) { return !/^[0-9a-f]{1,4}$/.test(g); })) return null;
    var g = groups.map(function (x) { return parseInt(x, 16); });
    return { ip: lower, family: 6, top24: ((g[0] << 16) + (g[1] & 0xff00)) * 1 };
  }

  /* A Reticulum destination hash: 16 bytes as 32 hex characters. */
  function isMeshId(s) { return typeof s === 'string' && /^[0-9a-fA-F]{32}$/.test(s.trim()); }

  var LINK_RANK = { ACTIVE: 0, HANDSHAKE: 1, PENDING: 1, STALE: 2, CLOSED: 3 };

  /* Private, loopback and link-local addresses say nothing about a country. */
  function isPublic(a) {
    if (!a) return false;
    if (a.family === 4) {
      var n = a.num, o1 = n >>> 24, o2 = (n >>> 16) & 255;
      return !(o1 === 10 || o1 === 127 || o1 === 0 || o1 >= 224 || (o1 === 172 && o2 >= 16 && o2 < 32) ||
        (o1 === 192 && o2 === 168) || (o1 === 169 && o2 === 254) || (o1 === 100 && o2 >= 64 && o2 < 128));
    }
    var hi = a.top24 >>> 16;
    return !(a.ip === '::1' || a.ip === '::' || (hi & 0xfe00) === 0xfc00 || (hi & 0xffc0) === 0xfe80);
  }

  /* ---------- geo table ---------- */
  function parseGeo(buffer) {
    var u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    if (magic !== 'QGEO' || u8[4] !== 1) throw K.error('INVALID', 'Not a QGEO v1 table');
    var n = u8[5], o = 6, countries = [null];
    for (var i = 0; i < n; i++) {
      var lat = dv.getInt16(o + 2, true), lng = dv.getInt16(o + 4, true), c = u8[o + 6];
      countries.push({
        code: String.fromCharCode(u8[o], u8[o + 1]),
        lat: lat === 0x7fff ? null : lat / 100, lng: lat === 0x7fff ? null : lng / 100,
        continent: CONTINENTS[c] || null
      });
      o += 7;
    }
    var l1 = u8.subarray(o, o + 65536); o += 65536;
    var l2n = dv.getUint16(o, true); o += 2;
    var l2 = u8.subarray(o, o + l2n * 16); o += l2n * 16;
    var l2idx = new Int32Array(65536).fill(-1);
    for (var b = 0, k = 0; b < 65536; b++) if (l1[b] === 255) l2idx[b] = k++;
    var n6 = dv.getUint32(o, true); o += 4;
    var s6 = new Uint32Array(n6);
    for (var j = 0; j < n6; j++) s6[j] = dv.getUint32(o + j * 4, true);
    var k6 = u8.subarray(o + n6 * 4, o + n6 * 5);

    function lookup(addr) {
      var a = typeof addr === 'string' ? parseAddress(addr) : addr;
      if (!isPublic(a)) return null;
      var ci;
      if (a.family === 4) {
        var blk = a.num >>> 16;
        ci = l1[blk];
        if (ci === 255) ci = l2[l2idx[blk] * 16 + ((a.num >>> 12) & 15)];
      } else {
        var key = a.top24 >>> 0, lo = 0, hi = n6 - 1, hit = -1;
        while (lo <= hi) { var mid = (lo + hi) >> 1; if (s6[mid] <= key) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
        ci = hit >= 0 ? k6[hit] : 0;
      }
      return ci ? countries[ci] : null;
    }
    return { country: lookup, countries: countries.slice(1) };
  }

  /* ---------- reading ---------- */
  function getter(opts) {
    if (opts && typeof opts.get === 'function') return opts.get;
    return function (p) { return K.bridge.api(p, 15000); };
  }
  async function attempt(fn) { try { return await fn(); } catch (e) { return undefined; } }

  /* Snapshot of what this node sees. Addresses are kept only so summarize() can place them; do not display them. */
  async function read(opts) {
    opts = opts || {};
    var get = getter(opts);
    var now = opts.now || Date.now();
    var maxAge = (opts.knownMaxAgeDays == null ? 7 : opts.knownMaxAgeDays) * DAY;
    var res = await Promise.all([
      attempt(function () { return get('/peers'); }),
      opts.known === false ? undefined : attempt(function () { return get('/peers/known'); }),
      attempt(function () { return get('/blocks/last'); }),
      opts.minters === false ? undefined : attempt(function () { return get('/addresses/online/levels'); }),
      opts.mesh === false ? undefined : attempt(function () { return get('/peers/reticulum'); })
    ]);
    var block = res[2] && typeof res[2] === 'object' && +res[2].height > 0
      ? { height: +res[2].height, timestamp: +res[2].timestamp || null, onlineAccounts: +res[2].onlineAccountsCount || null }
      : null;
    var ours = block ? block.height : null;
    function syncOf(h) { return ours != null && h != null ? h >= ours - 5 : null; }
    var seen = Object.create(null);
    var nodeIds = Object.create(null);
    var connected = [];
    var meshByKey = Object.create(null);
    var mesh = [];
    var dataLinks = 0;

    /* One Reticulum link → one node entry. A node may have a BASE (core) and a DATA (QDN) link; nodeId ties them
     * together, otherwise the link id. DATA links without a node id only count as data links. */
    function addMesh(p) {
      if (!p || typeof p !== 'object') return;
      if (p.nodeId && nodeIds[p.nodeId] === 'ip') return;          // same node already placed through its IP link
      var aspect = p.aspect === 'DATA' ? 'DATA' : 'BASE';
      var key = p.nodeId ? 'n:' + p.nodeId : p.linkId ? 'l:' + p.linkId : p.destinationHash ? 'd:' + p.destinationHash
        : isMeshId(p.address) && p.direction !== 'INBOUND' ? 'd:' + p.address : null;
      if (aspect === 'DATA' && !p.nodeId) { dataLinks++; return; }
      if (!key) key = 'i:' + mesh.length;
      if (aspect === 'DATA') dataLinks++;
      var h = +p.lastHeight || null;
      var status = typeof p.linkStatus === 'string' ? p.linkStatus.toUpperCase() : 'ACTIVE';
      if (p.reachable === false && status === 'ACTIVE') status = 'STALE';
      var rtt = +p.rtt > 0 ? +p.rtt : null;
      var cur = meshByKey[key];
      if (cur) {
        if (LINK_RANK[status] < LINK_RANK[cur.status]) cur.status = status;
        if (rtt != null && (cur.rtt == null || rtt < cur.rtt)) cur.rtt = rtt;
        if (h != null && (cur.height == null || h > cur.height)) { cur.height = h; cur.synced = syncOf(h); }
        return;
      }
      cur = { key: key, status: LINK_RANK[status] == null ? 'PENDING' : status, rtt: rtt, height: h, synced: syncOf(h),
        direction: p.direction === 'INBOUND' ? 'in' : 'out' };
      if (p.nodeId) nodeIds[p.nodeId] = 'mesh';
      meshByKey[key] = cur;
      mesh.push(cur);
    }

    (Array.isArray(res[0]) ? res[0] : []).forEach(function (p) {
      if (!p) return;
      if (isMeshId(p.address) || p.linkStatus || p.aspect) return;   // Reticulum peer listed in /peers → handled below
      var a = parseAddress(p.address);
      var h = +p.lastHeight || null;
      if (!a) {
        /* host name or unparsable: a real connection, just not placeable */
        if (typeof p.address === 'string' && p.address && !seen['h:' + p.address]) {
          seen['h:' + p.address] = 1;
          connected.push({ addr: null, direction: p.direction === 'INBOUND' ? 'in' : 'out', height: h, synced: syncOf(h) });
        }
        return;
      }
      if (seen[a.ip]) return;
      seen[a.ip] = 1;
      if (p.nodeId) nodeIds[p.nodeId] = 'ip';
      connected.push({ addr: a, direction: p.direction === 'INBOUND' ? 'in' : 'out', height: h, synced: syncOf(h) });
    });
    (Array.isArray(res[0]) ? res[0] : []).forEach(function (p) {
      if (p && (isMeshId(p.address) || p.linkStatus || p.aspect)) addMesh(p);
    });
    (Array.isArray(res[4]) ? res[4] : []).forEach(addMesh);

    var known = [];
    (Array.isArray(res[1]) ? res[1] : []).forEach(function (p) {
      var a = parseAddress(p && p.address);
      if (!a || seen[a.ip]) return;
      var last = +p.lastConnected || 0;
      if (!last || now - last > maxAge) return;
      seen[a.ip] = 1;
      known.push({ addr: a, lastConnected: last });
    });
    var minters = null, minterLevels = null;
    if (Array.isArray(res[3])) {
      /* network-wide: every node keeps the same list of online minting accounts — accounts, not nodes */
      minterLevels = res[3].map(function (l) { return { level: +l.level || 0, count: +l.count || 0 }; })
        .filter(function (l) { return l.count > 0; }).sort(function (a, b) { return a.level - b.level; });
      minters = minterLevels.reduce(function (s, l) { return s + l.count; }, 0) || null;
      if (!minters) minterLevels = null;
    }
    if (minters == null && block) minters = block.onlineAccounts;
    return {
      at: now, block: block, minters: minters, minterLevels: minterLevels, connected: connected, known: known, mesh: mesh, dataLinks: dataLinks,
      available: { peers: Array.isArray(res[0]), known: Array.isArray(res[1]), block: !!block, minters: minters != null, mesh: Array.isArray(res[4]) }
    };
  }

  /* Countries and continents with counts. No addresses in the result. */
  function summarize(snap, geo) {
    var byCode = Object.create(null), unlocated = 0;
    var placeless = [];
    function add(addr, field, extra) {
      var c = addr.addr && geo ? geo.country(addr.addr) : null;
      if (!c || c.lat == null) {
        unlocated++;
        if (field === 'connected') placeless.push({ kind: 'ip', status: 'ACTIVE', rtt: null, synced: addr.synced == null ? null : !!addr.synced });
        return;
      }
      var row = byCode[c.code] || (byCode[c.code] = { code: c.code, lat: c.lat, lng: c.lng, continent: c.continent, connected: 0, known: 0, synced: 0 });
      row[field]++;
      if (extra) row.synced++;
    }
    (snap.connected || []).forEach(function (p) { add(p, 'connected', p.synced); });
    (snap.known || []).forEach(function (p) { add(p, 'known'); });
    var countries = Object.keys(byCode).map(function (k) { return byCode[k]; })
      .sort(function (a, b) { return (b.connected - a.connected) || (b.known - a.known) || (a.code < b.code ? -1 : 1); });
    var cont = Object.create(null);
    countries.forEach(function (c) {
      var key = c.continent || '??';
      var w = c.connected + c.known;
      var r = cont[key] || (cont[key] = { code: key, connected: 0, known: 0, synced: 0, countries: [], _lat: 0, _x: 0, _y: 0, _w: 0 });
      r.connected += c.connected; r.known += c.known; r.synced += c.synced; r.countries.push(c.code);
      /* weighted centre; longitude averaged on the circle so the Pacific does not pull everything to 0° */
      var rad = c.lng * Math.PI / 180;
      r._lat += c.lat * w; r._x += Math.cos(rad) * w; r._y += Math.sin(rad) * w; r._w += w;
    });
    var continents = Object.keys(cont).map(function (k) {
      var r = cont[k];
      var out = { code: r.code, connected: r.connected, known: r.known, synced: r.synced, countries: r.countries,
        lat: r._w ? r._lat / r._w : 0, lng: r._w ? Math.atan2(r._y, r._x) * 180 / Math.PI : 0 };
      return out;
    }).sort(function (a, b) { return (b.connected + b.known) - (a.connected + a.known); });
    var located = countries.reduce(function (s, c) { return s + c.connected + c.known; }, 0);
    var meshNodes = (snap.mesh || []).map(function (m) {
      return { kind: 'mesh', status: m.status, rtt: m.rtt, synced: m.synced == null ? null : !!m.synced };
    });
    /* best links first: active before pending before stale, then by round-trip time — drawn from the centre out */
    placeless = meshNodes.concat(placeless).sort(function (a, b) {
      return (LINK_RANK[a.status] - LINK_RANK[b.status]) || ((a.rtt == null ? 1e9 : a.rtt) - (b.rtt == null ? 1e9 : b.rtt));
    });
    var active = meshNodes.filter(function (m) { return m.status === 'ACTIVE'; });
    var rtts = meshNodes.map(function (m) { return m.rtt; }).filter(function (r) { return r != null; }).sort(function (a, b) { return a - b; });
    var connectedLocated = countries.reduce(function (s, c) { return s + c.connected; }, 0);
    var mode = !placeless.length ? 'geo' : connectedLocated > 0 ? 'mixed' : 'symbolic';
    return {
      at: snap.at, block: snap.block, minters: snap.minters, minterLevels: snap.minterLevels || null, available: snap.available, mode: mode,
      countries: countries, continents: continents, placeless: placeless,
      mesh: { nodes: meshNodes.length, active: active.length, synced: meshNodes.filter(function (m) { return m.synced; }).length,
        dataLinks: snap.dataLinks || 0, medianRtt: rtts.length ? rtts[(rtts.length - 1) >> 1] : null },
      totals: { connected: (snap.connected || []).length, known: (snap.known || []).length, mesh: meshNodes.length,
        located: located, unlocated: unlocated, countries: countries.length }
    };
  }

  /* ---------- the fractal ---------- */
  /* Eisenstein integers: ω = e^{iπ/3}; B = 2 + ω has norm 7, and {0, 1, ω, …, ω⁵} is a complete residue system
   * modulo B. So every index has exactly one base-B expansion with those digits → no two cells ever overlap. */
  var W = [[1, 0], [0.5, Math.sqrt(3) / 2], [-0.5, Math.sqrt(3) / 2], [-1, 0], [-0.5, -Math.sqrt(3) / 2], [0.5, -Math.sqrt(3) / 2]];
  var B = [2.5, Math.sqrt(3) / 2];
  function mul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }

  /* Positions for n cells (unit = distance between neighbouring cell centres).
   * Each item: { x, y, digits } — digits[k] is the base-7 digit at level k (0 = centre of that level's flower). */
  function gosper(n) {
    var out = [];
    var powers = [[1, 0]];
    for (var i = 0; i < n; i++) {
      var x = 0, y = 0, v = i, k = 0, digits = [];
      while (v > 0) {
        var d = v % 7;
        digits.push(d);
        if (!powers[k]) powers[k] = mul(powers[k - 1], B);
        if (d) { var t = mul(powers[k], W[d - 1]); x += t[0]; y += t[1]; }
        v = Math.floor(v / 7); k++;
      }
      out.push({ x: x, y: y, digits: digits });
    }
    return out;
  }

  /* Centres of the level-L flowers that contain cells 0..n-1 (level 1 = groups of 7, level 2 = groups of 49 …). */
  function gosperClusters(n, level) {
    var size = Math.pow(7, level), out = [];
    var cells = gosper(n);
    for (var start = 0; start < n; start += size) {
      var c = cells[start], x = c.x, y = c.y;
      /* subtract the lower digits of the first cell: what remains is the flower's centre */
      var p = [1, 0];
      for (var k = 0; k < level; k++) {
        var d = c.digits[k] || 0;
        if (d) { var t = mul(p, W[d - 1]); x -= t[0]; y -= t[1]; }
        p = mul(p, B);
      }
      out.push({ x: x, y: y, count: Math.min(size, n - start) });
    }
    return out;
  }

  /* Radius around the origin that a flower of n cells occupies (for spacing and hit tests). */
  function gosperRadius(n) {
    var cells = gosper(Math.max(1, n)), r = 0;
    cells.forEach(function (c) { var d = Math.hypot(c.x, c.y); if (d > r) r = d; });
    return r + 0.6;
  }

  /* Polling: calls cb(snapshot) now and every interval ms; a new block also emits 'network:block'. */
  function watch(opts, cb) {
    opts = opts || {};
    var stopped = false, timer = null, lastHeight = null;
    async function tick() {
      if (stopped) return;
      var snap = await read(opts);
      if (stopped) return;
      if (snap.block && lastHeight != null && snap.block.height > lastHeight) K.emit('network:block', snap.block);
      if (snap.block) lastHeight = snap.block.height;
      try { cb(snap); } catch (e) { if (typeof console !== 'undefined') console.error('[QKit] network.watch', e); }
      timer = setTimeout(tick, opts.interval || 20000);
    }
    tick();
    return function stop() { stopped = true; clearTimeout(timer); };
  }

  K.network = {
    CONTINENTS: CONTINENTS,
    parseAddress: parseAddress, isPublic: isPublic, isMeshId: isMeshId,
    geo: { parse: parseGeo },
    read: read, summarize: summarize, watch: watch,
    gosper: gosper, gosperClusters: gosperClusters, gosperRadius: gosperRadius
  };
})(QKit);
