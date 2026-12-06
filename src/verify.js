/* ---- verify.js ---- */
/* Evidence instead of success messages. Two parts:
 *
 * 1) A check protocol for any app: criteria with method, expectation, observation and a status, and an overall
 *    result that is only "verified" when every required criterion passed.
 *
 *      const p = QKit.verify.protocol('Fascicle backup');
 *      p.add('local', 'Saved on this device', { expected: 'state after the session' });
 *      p.pass('local', 'read back from localStorage', { observed: '3 sessions' });
 *      p.result().overall;   // 'verified' | 'partial' | 'unverified' | 'blocked'
 *      p.markdown('de');     // the report table
 *
 * 2) A QDN round trip that keeps apart what "saved" can mean on Qortal – each one is its own piece of evidence:
 *      submitted  the UI accepted the publish (no error, no `false`)
 *      confirmed  the transaction is in a block (needs a signature in the UI's answer)
 *      listed     the node lists the NEW version (search timestamp after the start)
 *      available  the node can serve the data (status READY)
 *      content    a fresh read returns what was meant to be saved
 *      unique     no duplicate publications under a prefix (optional)
 *
 *      const r = await QKit.verify.qdn({
 *        service: 'JSON', name, identifier: QKit.qdn.ident('save'),
 *        publish: () => QKit.qdn.saveMine('save', state),
 *        expect: state, ignore: ['savedAt']
 *      });
 *
 * Statuses: PASS (shown), FAIL (disproved), NOT_RUN (not done), BLOCKED (could not be done, e.g. declined or timed
 * out), N/A (not relevant, with a reason). A missing, skipped or timed-out check is never a pass. In demo mode the
 * protocol says so: an in-memory node is not live evidence. Reports never contain the saved data itself – only
 * sizes, field counts and the first differing path with shortened values. The module only reads; it publishes only
 * through the `publish` function the app passes in. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  var STATUS = ['PASS', 'FAIL', 'NOT_RUN', 'BLOCKED', 'N/A'];
  var BAD_STATUS = ['NOT_PUBLISHED', 'BUILD_FAILED', 'UNSUPPORTED', 'BLOCKED'];
  var BLOCKING_CODES = ['DECLINED', 'UNSUPPORTED', 'NO_BRIDGE', 'PUBLIC_NODE', 'NO_ACCOUNT', 'NO_NAME', 'TIMEOUT', 'ABORTED'];
  var history = [];

  var TXT = {
    en: {
      overall: { verified: 'verified', partial: 'partially verified', unverified: 'not verified', blocked: 'blocked' },
      live: 'live node', demo: 'demo node in memory – not live evidence', offline: 'no node',
      head: ['Criterion', 'Method / environment', 'Expected', 'Observed / evidence', 'Status'],
      result: 'Result', env: 'Environment', level: 'Check level', optional: 'optional',
      submitted: 'Publish accepted by the Qortal UI', confirmed: 'Transaction in a block',
      listed: 'Node lists the new version', available: 'Node can serve the data (READY)',
      content: 'Fresh read matches what was saved', unique: 'No duplicate publications'
    },
    de: {
      overall: { verified: 'verifiziert', partial: 'teilweise verifiziert', unverified: 'nicht verifiziert', blocked: 'blockiert' },
      live: 'Live-Knoten', demo: 'Demo-Knoten im Speicher – kein Live-Nachweis', offline: 'kein Knoten',
      head: ['Kriterium', 'Prüfverfahren / Umgebung', 'Erwartet', 'Beobachtet / Nachweis', 'Status'],
      result: 'Ergebnis', env: 'Umgebung', level: 'Prüftiefe', optional: 'optional',
      submitted: 'Veröffentlichung von der Qortal-Oberfläche angenommen', confirmed: 'Transaktion in einem Block',
      listed: 'Knoten listet die neue Version', available: 'Knoten kann die Daten liefern (READY)',
      content: 'Frisch gelesener Inhalt entspricht dem Gespeicherten', unique: 'Keine doppelten Veröffentlichungen'
    }
  };
  function lang(l) {
    var x = l || (K.i18n && K.i18n.lang) || K.config.defaultLang || 'en';
    return TXT[String(x).slice(0, 2)] ? String(x).slice(0, 2) : 'en';
  }
  function tx(l) { return TXT[lang(l)]; }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function short(v, max) {
    var s;
    if (v === undefined) s = 'undefined';
    else if (typeof v === 'string') s = v;
    else { try { s = JSON.stringify(v); } catch (e) { s = String(v); } }
    max = max || 80;
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }
  function scopeNow() {
    var m = B.mode;
    return m === 'demo' ? 'demo' : (m === 'hub' || m === 'web') ? 'live' : 'offline';
  }

  /* ---------- deep comparison ---------- */

  /* null when equal, otherwise { path, expected, actual } of the first difference (values shortened).
   * opts.ignore: dotted paths that are skipped, e.g. ['sync', 'meta.savedAt']; '*' matches one level ('items.*.ts'). */
  function diff(expected, actual, opts) {
    var ignore = (opts && opts.ignore || []).map(function (p) { return String(p).split('.'); });
    function ignored(path) {
      return ignore.some(function (pat) {
        if (pat.length > path.length) return false;
        for (var i = 0; i < pat.length; i++) if (pat[i] !== '*' && pat[i] !== path[i]) return false;
        return true;
      });
    }
    function walk(a, b, path) {
      if (ignored(path)) return null;
      var here = path.join('.') || '(root)';
      if (a === b || (typeof a === 'number' && typeof b === 'number' && isNaN(a) && isNaN(b))) return null;
      var ta = Array.isArray(a) ? 'array' : a === null ? 'null' : typeof a;
      var tb = Array.isArray(b) ? 'array' : b === null ? 'null' : typeof b;
      if (ta !== tb || (ta !== 'object' && ta !== 'array')) return { path: here, expected: short(a), actual: short(b) };
      if (ta === 'array') {
        if (a.length !== b.length) return { path: here + '.length', expected: String(a.length), actual: String(b.length) };
        for (var i = 0; i < a.length; i++) { var d = walk(a[i], b[i], path.concat(String(i))); if (d) return d; }
        return null;
      }
      var keys = Object.keys(a).concat(Object.keys(b).filter(function (k) { return !Object.prototype.hasOwnProperty.call(a, k); }));
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        if (ignored(path.concat(k))) continue;
        var inA = Object.prototype.hasOwnProperty.call(a, k) && a[k] !== undefined;
        var inB = Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
        if (inA !== inB) return { path: path.concat(k).join('.'), expected: inA ? short(a[k]) : '(missing)', actual: inB ? short(b[k]) : '(missing)' };
        var dd = walk(a[k], b[k], path.concat(k));
        if (dd) return dd;
      }
      return null;
    }
    return walk(expected, actual, []);
  }

  function describe(v) {
    if (Array.isArray(v)) return v.length + ' entries';
    if (U.isObj(v)) return Object.keys(v).length + ' fields';
    if (typeof v === 'string') return v.length + ' characters';
    return typeof v;
  }

  /* ---------- protocol ---------- */

  function protocol(title, opts) {
    opts = opts || {};
    var rows = [];
    var started = Date.now();
    var finished = null;

    function row(id) {
      var r = rows.find(function (x) { return x.id === id; });
      if (!r) throw K.error('INVALID', 'Unknown criterion: ' + id);
      return r;
    }
    function add(id, label, o) {
      o = o || {};
      if (rows.some(function (x) { return x.id === id; })) throw K.error('INVALID', 'Criterion already exists: ' + id);
      rows.push({
        id: id, label: label || id, required: o.required !== false, method: o.method || '', expected: o.expected || '',
        observed: '', evidence: '', status: 'NOT_RUN', at: null
      });
      return api;
    }
    function set(id, status, evidence, o) {
      if (STATUS.indexOf(status) < 0) throw K.error('INVALID', 'Unknown status: ' + status);
      var r = row(id);
      o = o || {};
      r.status = status;
      r.evidence = evidence ? String(evidence).slice(0, 300) : '';
      if (o.observed !== undefined) r.observed = short(o.observed, 160);
      if (o.method) r.method = o.method;
      if (o.expected) r.expected = o.expected;
      r.at = Date.now();
      return api;
    }
    /* fn returns true/false, or { ok, observed, evidence, status }. A thrown error is FAIL – or BLOCKED when it means
     * the check could not be done (declined, unsupported, no bridge, timeout …). */
    async function check(id, fn) {
      row(id);
      try {
        var out = await fn();
        if (out === true || out === false) return set(id, out ? 'PASS' : 'FAIL', '');
        out = out || {};
        var st = out.status || (out.ok ? 'PASS' : 'FAIL');
        return set(id, st, out.evidence || '', { observed: out.observed });
      } catch (e) {
        var blocked = e && BLOCKING_CODES.indexOf(e.code) >= 0;
        return set(id, blocked ? 'BLOCKED' : 'FAIL', (e && e.code ? e.code + ': ' : '') + String(e && e.message || e));
      }
    }
    function overall() {
      var req = rows.filter(function (r) { return r.required; });
      if (!req.length) return 'unverified';
      if (req.some(function (r) { return r.status === 'FAIL'; })) return 'unverified';
      if (req.some(function (r) { return r.status === 'BLOCKED'; })) return 'blocked';
      if (req.every(function (r) { return r.status === 'PASS' || r.status === 'N/A'; })) {
        return req.some(function (r) { return r.status === 'PASS'; }) ? 'verified' : 'unverified';
      }
      return req.some(function (r) { return r.status === 'PASS'; }) ? 'partial' : 'unverified';
    }
    function result() {
      return {
        title: title, level: opts.level || 'standard', scope: opts.scope || scopeNow(), mode: B.mode,
        startedAt: started, finishedAt: finished, overall: overall(),
        rows: rows.map(function (r) { return Object.assign({}, r); })
      };
    }
    function finish() {
      finished = Date.now();
      var res = result();
      history.unshift(res);
      if (history.length > 20) history.length = 20;
      K.emit('verified', res);
      return res;
    }
    function markdown(l) {
      var t = tx(l), res = result();
      var cell = function (s) { return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' '); };
      var out = ['**' + cell(title) + '** · ' + t.result + ': **' + t.overall[res.overall] + '** · ' + t.env + ': ' +
        t[res.scope] + (opts.level ? ' · ' + t.level + ': ' + opts.level : ''), '',
      '| ' + t.head.join(' | ') + ' |', '|---|---|---|---|---|'];
      res.rows.forEach(function (r) {
        var obs = [r.observed, r.evidence].filter(Boolean).join(' – ');
        out.push('| ' + [cell(r.label + (r.required ? '' : ' (' + t.optional + ')')), cell(r.method), cell(r.expected), cell(obs), r.status].join(' | ') + ' |');
      });
      return out.join('\n');
    }
    var api = {
      add: add, set: set, check: check, result: result, finish: finish, markdown: markdown,
      pass: function (id, ev, o) { return set(id, 'PASS', ev, o); },
      fail: function (id, ev, o) { return set(id, 'FAIL', ev, o); },
      notRun: function (id, ev, o) { return set(id, 'NOT_RUN', ev, o); },
      blocked: function (id, ev, o) { return set(id, 'BLOCKED', ev, o); },
      na: function (id, ev, o) { return set(id, 'N/A', ev, o); },
      get rows() { return rows; }, get overall() { return overall(); }
    };
    return api;
  }

  /* ---------- QDN round trip ---------- */

  function signaturesOf(res) {
    var out = [];
    (function walk(x, depth) {
      if (x == null || depth > 2) return;
      if (typeof x === 'string') { if (/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(x)) out.push(x); return; }
      if (Array.isArray(x)) { x.forEach(function (y) { walk(y, depth + 1); }); return; }
      if (typeof x === 'object') {
        if (typeof x.signature === 'string') out.push(x.signature);
        else if (x.transaction) walk(x.transaction, depth + 1);
      }
    })(res, 0);
    return out;
  }
  function answerError(res) {
    if (res === false) return 'the UI answered false';
    if (res && typeof res === 'object' && !Array.isArray(res) && res.error) return short(res.error.message || res.error, 160);
    return null;
  }

  async function poll(fn, timeout, interval) {
    var deadline = Date.now() + timeout;
    var last;
    for (;;) {
      last = await fn();
      if (last && last.done) return last;
      if (Date.now() + interval > deadline) return Object.assign({ timedOut: true }, last || {});
      await wait(interval);
    }
  }

  async function readRaw(service, name, identifier, timeout) {
    var path = '/arbitrary/' + U.enc(service) + '/' + U.enc(name) + '/' + U.enc(identifier) + '?encoding=base64';
    if (B.mode !== 'demo' && B.apiOk) {
      try { var t = await B.api(path, timeout); if (typeof t === 'string' && t.trim()) return t.trim(); } catch (e) {
        if (!B.canWrite) throw e;
      }
    }
    var x = await B.request({ action: 'FETCH_QDN_RESOURCE', service: service, name: name, identifier: identifier, encoding: 'base64' }, timeout);
    var s = typeof x === 'string' ? x : x && x.data;
    if (typeof s !== 'string') throw K.error('INVALID', 'No base64 data in the answer');
    return s.trim();
  }

  /* o: { service, name, identifier, publish?, response?, since?, expect?, decode?, compare?, ignore?, raw?,
   *      confirm (default true), prefix?, maxNew (default 1), timeout (ms per stage, default 180000), interval (5000),
   *      skew (ms, default 60000), title?, level?, lang?, protocol? }
   * Resolves the protocol result; never throws for a failed check (the status says it). */
  async function qdn(o) {
    o = o || {};
    var service = o.service || 'JSON';
    var identifier = o.identifier;
    var name = o.name || (K.identity && K.identity.me && K.identity.me.name) || null;
    var t = tx(o.lang);
    var p = o.protocol || protocol(o.title || (service + ' ' + (name || '?') + '/' + identifier), { level: o.level });
    var timeout = o.timeout != null ? o.timeout : 180000;
    var interval = o.interval != null ? o.interval : 5000;
    var skew = o.skew != null ? o.skew : 60000;
    var priv = /_PRIVATE$/.test(service);
    var raw = o.raw != null ? o.raw : priv;
    var ref = service + ' ' + name + '/' + identifier;
    // A protocol passed in by the app stays open for its own rows; the app calls finish() itself.
    var done = function () { return o.protocol ? p.result() : p.finish(); };

    var hasPublish = typeof o.publish === 'function' || o.response !== undefined;
    p.add('submitted', t.submitted, { required: hasPublish, method: 'publish answer', expected: 'no error' });
    p.add('confirmed', t.confirmed, { required: o.confirmRequired === true, method: 'GET /transactions/signature', expected: 'blockHeight > 0' });
    p.add('listed', t.listed, { method: 'search ' + ref, expected: 'updated/created after start' });
    p.add('available', t.available, { method: 'resource status (build=true)', expected: 'READY' });
    p.add('content', t.content, { required: true, method: raw ? 'fresh read (base64)' + (o.decode ? ' + decode' : '') : 'fresh read', expected: o.expect !== undefined ? (typeof o.expect === 'function' ? 'check function' : describe(o.expect)) : '' });
    if (o.prefix) p.add('unique', t.unique, { method: 'search prefix ' + o.prefix, expected: '≤ ' + (o.maxNew || 1) + ' new' });

    if (!name || !identifier) {
      p.blocked('listed', 'name and identifier are needed');
      p.blocked('available', 'name and identifier are needed');
      p.blocked('content', 'name and identifier are needed');
      return done();
    }

    // 1) submitted
    var since = o.since != null ? o.since : Date.now();
    var response = o.response;
    if (typeof o.publish === 'function') {
      since = o.since != null ? o.since : Date.now();
      try {
        response = await o.publish();
        var err = answerError(response);
        if (err) p.fail('submitted', err);
        else p.pass('submitted', '', { observed: signaturesOf(response).length ? 'signature ' + short(signaturesOf(response)[0], 24) : 'answer without signature' });
      } catch (e) {
        var blocked = e && BLOCKING_CODES.indexOf(e.code) >= 0 || /declin|denied|reject|cancel/i.test(String(e && e.message || e));
        p.set('submitted', blocked ? 'BLOCKED' : 'FAIL', (e && e.code ? e.code + ': ' : '') + short(e && e.message || e, 200));
        ['confirmed', 'listed', 'available', 'content', 'unique'].forEach(function (id) {
          if (p.rows.some(function (r) { return r.id === id; })) p.notRun(id, 'publish did not go through');
        });
        return done();
      }
    } else if (response !== undefined) {
      var err2 = answerError(response);
      if (err2) p.fail('submitted', err2); else p.pass('submitted', 'answer passed in by the app');
    } else {
      p.na('submitted', 'checks an existing resource; no publish in this check');
    }

    // 2) confirmed – independent of the rest, so a slow block does not hide the other evidence
    var sigs = signaturesOf(response);
    if (o.confirm === false) p.na('confirmed', 'not requested');
    else if (B.mode === 'demo') p.na('confirmed', 'the demo node has no blocks');
    else if (!B.apiOk) p.blocked('confirmed', 'Core API not reachable');
    else if (!sigs.length) p.notRun('confirmed', response === undefined ? 'no publish answer to take a signature from' : 'the UI answered without a signature');
    else {
      var c = await poll(async function () {
        var heights = [];
        for (var i = 0; i < sigs.length; i++) {
          try {
            var txr = await B.api('/transactions/signature/' + U.enc(sigs[i]), 15000);
            heights.push(txr && txr.blockHeight > 0 ? txr.blockHeight : 0);
          } catch (e) { heights.push(0); }
        }
        return { done: heights.every(function (h) { return h > 0; }), heights: heights };
      }, timeout, interval);
      if (c.done) p.pass('confirmed', '', { observed: 'block ' + c.heights.join(', ') });
      else p.blocked('confirmed', 'TIMEOUT: not seen in a block within ' + Math.round(timeout / 1000) + ' s – check again later');
    }

    // 3) listed – the node shows a version from after the start
    var row = null;
    var l = await poll(async function () {
      try {
        var rows = await K.qdn.search({ service: service, identifier: identifier, prefix: false, names: [name], limit: 5 });
        var hit = rows.find(function (r) { return r.identifier === identifier && U.sameName(r.name, name); });
        if (!hit) return { done: false, why: 'not listed yet' };
        var ts = hit.updated || hit.created || 0;
        if (ts + skew < since) return { done: false, why: 'only an older version (' + new Date(ts).toISOString() + ')', ts: ts };
        row = hit;
        return { done: true, ts: ts };
      } catch (e) { return { done: false, why: (e.code || 'ERROR') + ': ' + short(e.message, 120) }; }
    }, timeout, interval);
    if (l.done) p.pass('listed', '', { observed: new Date(l.ts).toISOString() });
    else if (o.publish || response !== undefined) p.blocked('listed', 'TIMEOUT: ' + (l.why || 'not listed'));
    else p.fail('listed', l.why || 'not listed');

    // 4) available
    var a = await poll(async function () {
      try {
        var st = await B.api('/arbitrary/resource/status/' + U.enc(service) + '/' + U.enc(name) + '/' + U.enc(identifier) + '?build=true', 15000);
        var s = st && st.status;
        if (s === 'READY') return { done: true, s: s };
        if (BAD_STATUS.indexOf(s) >= 0 && (s !== 'NOT_PUBLISHED' || l.done)) return { done: true, bad: true, s: s };
        return { done: false, s: s, pct: st && st.percentLoaded };
      } catch (e) {
        if (e.code === 'NO_API' && B.canWrite) {
          try {
            var st2 = await B.request({ action: 'GET_QDN_RESOURCE_STATUS', service: service, name: name, identifier: identifier, build: true }, 30000);
            if (st2 && st2.status === 'READY') return { done: true, s: 'READY' };
            return { done: false, s: st2 && st2.status };
          } catch (x) { return { done: false, s: (x.code || 'ERROR') }; }
        }
        return { done: false, s: (e.code || 'ERROR') };
      }
    }, timeout, interval);
    if (a.done && !a.bad) p.pass('available', '', { observed: 'READY' });
    else if (a.done && a.bad) p.fail('available', 'status ' + a.s);
    else p.blocked('available', 'TIMEOUT: last status ' + (a.s || 'unknown') + (a.pct != null ? ' (' + a.pct + ' %)' : ''));

    // 5) content
    if (o.expect === undefined) p.notRun('content', 'no expected value given – a read alone proves nothing');
    else if (raw && priv && typeof o.decode !== 'function') p.notRun('content', 'private data: pass decode (e.g. decrypt) to compare');
    else {
      await p.check('content', async function () {
        var data;
        if (raw) {
          data = await readRaw(service, name, identifier, 90000);
          if (typeof o.decode === 'function') data = await o.decode(data);
        } else {
          data = await K.qdn.fetch(service, name, identifier, { timeout: 90000 });
          if (typeof o.decode === 'function') data = await o.decode(data);
        }
        if (data == null) return { ok: false, evidence: 'nothing came back' };
        if (typeof o.expect === 'function') {
          var v = await o.expect(data);
          if (v === true) return { ok: true, observed: describe(data) };
          return { ok: false, observed: describe(data), evidence: typeof v === 'string' ? v : 'check function said no' };
        }
        var d = typeof o.compare === 'function' ? o.compare(o.expect, data) : diff(o.expect, data, { ignore: o.ignore });
        if (!d) return { ok: true, observed: 'identical (' + describe(data) + ')' };
        return { ok: false, observed: describe(data), evidence: typeof d === 'string' ? d : 'differs at ' + d.path + ': expected ' + d.expected + ', got ' + d.actual };
      });
    }

    // 6) unique
    if (o.prefix) {
      await p.check('unique', async function () {
        var rows = await K.qdn.search({ service: service, identifier: o.prefix, prefix: true, names: [name], limit: 50 });
        var fresh = rows.filter(function (r) { return U.sameName(r.name, name) && ((r.updated || r.created || 0) + skew >= since); });
        var max = o.maxNew || 1;
        return { ok: fresh.length <= max, observed: fresh.length + ' new since start', evidence: fresh.length > max ? fresh.map(function (r) { return r.identifier; }).slice(0, 5).join(', ') : '' };
      });
    }

    var res = done();
    res.resource = { service: service, name: name, identifier: identifier, listed: row };
    return res;
  }

  K.verify = {
    protocol: protocol, qdn: qdn, diff: diff, signaturesOf: signaturesOf,
    history: function () { return history.slice(); },
    STATUS: STATUS
  };
})(QKit);
