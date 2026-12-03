/* ---- demo.js ---- */
/* In-memory stand-in for a node and a Qortal UI, so an app can be opened and explored anywhere:
 * as a local file, in a normal browser, in a store listing. Nothing leaves the page. Activated automatically
 * when neither the bridge nor the Core API is reachable, or with ?demo=1.
 * Apps extend it with K.bridge.demo.seed([...]) and K.bridge.demo.handle('ACTION', fn). */
(function (K) {
  'use strict';
  var U = K.util;

  function create(opts) {
    opts = opts || {};
    var address = opts.address || 'QdemoAddress1111111111111111111111';
    var names = opts.names || ['DemoUser'];
    var balances = Object.assign({ QORT: '100.00000000', BTC: '0.01000000', LTC: '1.00000000', DOGE: '500.00000000',
      DGB: '1000.00000000', RVN: '1000.00000000', ARRR: '50.00000000' }, opts.balances || {});
    var groups = opts.groups || [];
    var resources = [];            // { service, name, identifier, data64, created, updated, metadata }
    var custom = {};
    var log = [];
    var height = 2000000;
    var clock = 0;
    function now() { return Date.now() + (clock++); }

    function find(service, name, identifier) {
      return resources.find(function (r) {
        return r.service === service && U.sameName(r.name, name) && (r.identifier || '') === (identifier || '');
      });
    }

    function put(r) {
      var hit = find(r.service, r.name, r.identifier);
      var t = now();
      var rec = {
        service: r.service, name: r.name, identifier: r.identifier || '',
        data64: r.data64 != null ? r.data64 : U.b64utf8(typeof r.data === 'string' ? r.data : JSON.stringify(r.data)),
        created: hit ? hit.created : (+r.created > 0 ? +r.created : t), updated: hit ? t : null,   /* created: historische Beispiele */
        metadata: { title: r.title, description: r.description, category: r.category, tags: r.tags }
      };
      if (hit) resources[resources.indexOf(hit)] = rec; else resources.push(rec);
      return rec;
    }

    function listing(r) {
      return { name: r.name, service: r.service, identifier: r.identifier, created: r.created, updated: r.updated,
        size: r.data64.length, latestSignature: 'demo' + (r.updated || r.created), metadata: r.metadata };
    }

    function searchRes(q) {
      var names_ = q.names || [];
      var out = resources.filter(function (r) {
        if (q.service && r.service !== q.service) return false;
        if (q.identifier != null && q.identifier !== '') {
          if (q.prefix ? r.identifier.indexOf(q.identifier) !== 0 : r.identifier !== q.identifier) return false;
        }
        if (names_.length && !names_.some(function (n) { return U.sameName(n, r.name); })) return false;
        if (q.query && (r.identifier + ' ' + r.name + ' ' + (r.metadata.title || '')).toLowerCase().indexOf(String(q.query).toLowerCase()) < 0) return false;
        return true;
      }).map(listing);
      out.sort(function (a, b) { return (a.updated || a.created) - (b.updated || b.created); });
      if (q.reverse) out.reverse();
      var off = Number(q.offset) || 0;
      var lim = Number(q.limit) || 0;
      return lim ? out.slice(off, off + lim) : out.slice(off);
    }

    function decode(rec) {
      var txt = U.utf8b64(rec.data64);
      try { return JSON.parse(txt); } catch (e) { return txt; }
    }

    function notFound(path) { throw K.error('HTTP', 'HTTP 404 ' + path, { status: 404 }); }

    /* ---- Core API (reads) ---- */
    async function get(path) {
      var u = new URL(path, 'http://demo.local');
      var seg = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      var q = u.searchParams;
      if (u.pathname === '/blocks/height') return height;
      if (seg[0] === 'names' && seg[1] === 'address') return seg[2] === address ? names.map(function (n) { return { name: n, owner: address }; }) : [];
      if (seg[0] === 'names' && seg[1] === 'primary') return seg[2] === address && names[0] ? { name: names[0], owner: address } : notFound(path);
      if (seg[0] === 'names' && seg.length === 2) {
        var n = names.find(function (x) { return U.sameName(x, seg[1]); });
        return n ? { name: n, owner: address, data: '' } : notFound(path);
      }
      if (seg[0] === 'addresses' && seg[1] === 'balance') return seg[2] === address ? Number(balances.QORT) : 0;
      if (seg[0] === 'groups' && seg[1] === 'member') return seg[2] === address ? groups.slice() : [];
      if (u.pathname === '/arbitrary/resources/search') {
        return searchRes({
          service: q.get('service'), identifier: q.get('identifier'), prefix: q.get('prefix') === 'true',
          names: q.getAll('name'), query: q.get('query'), reverse: q.get('reverse') === 'true',
          limit: q.get('limit'), offset: q.get('offset')
        });
      }
      if (seg[0] === 'arbitrary' && seg[1] === 'resource' && seg[2] === 'status') {
        return find(seg[3], seg[4], seg[5]) ? { status: 'READY', percentLoaded: 100 } : { status: 'NOT_PUBLISHED' };
      }
      if (seg[0] === 'arbitrary' && seg.length >= 3) {
        var rec = find(seg[1], seg[2], seg[3]);
        return rec ? decode(rec) : notFound(path);
      }
      return notFound(path);
    }

    /* ---- qortalRequest (writes and UI functions) ---- */
    var ACTIONS = {
      SHOW_ACTIONS: function () { return Object.keys(ACTIONS).concat(Object.keys(custom)); },
      WHICH_UI: function () { return 'DEMO'; },
      IS_USING_PUBLIC_NODE: function () { return false; },
      GET_USER_ACCOUNT: function () { return { address: address, publicKey: 'demoPublicKey' }; },
      GET_ACCOUNT_NAMES: function () { return names.map(function (n) { return { name: n, owner: address }; }); },
      GET_PRIMARY_NAME: function () { return names[0] || ''; },
      GET_NAME_DATA: function (p) { return get('/names/' + U.enc(p.name)); },
      GET_WALLET_BALANCE: function (p) { return balances[p.coin] != null ? balances[p.coin] : '0.00000000'; },
      GET_USER_WALLET: function (p) { return { address: p.coin === 'QORT' ? address : 'demo-' + p.coin + '-address' }; },
      SEARCH_QDN_RESOURCES: function (p) { return searchRes(p); },
      FETCH_QDN_RESOURCE: function (p) {
        var rec = find(p.service, p.name, p.identifier);
        if (!rec) throw new Error('Resource not found');
        return p.encoding === 'base64' ? rec.data64 : decode(rec);
      },
      GET_QDN_RESOURCE_STATUS: function (p) { return get('/arbitrary/resource/status/' + [p.service, p.name, p.identifier || ''].map(U.enc).join('/')); },
      PUBLISH_QDN_RESOURCE: async function (p) {
        if (!names.some(function (n) { return U.sameName(n, p.name); })) throw new Error('Name is not owned by this account');
        var data64 = p.data64 != null ? p.data64 : p.base64;
        if (data64 == null && p.file) data64 = await U.fileToB64(p.file);
        if (data64 == null) throw new Error('Missing fields: data64');
        put({ service: p.service, name: p.name, identifier: p.identifier, data64: data64,
          title: p.title, description: p.description, category: p.category, tags: p.tags });
        return { signature: 'demoSig' + now(), timestamp: Date.now() };
      },
      PUBLISH_MULTIPLE_QDN_RESOURCES: function (p) {
        return Promise.all((p.resources || []).map(function (r) { return ACTIONS.PUBLISH_QDN_RESOURCE(r); }));
      },
      SEND_COIN: function (p) {
        var have = U.toUnits(balances[p.coin]);
        var amt = U.toUnits(p.amount);
        if (have == null || amt == null) throw new Error('Missing fields: coin, amount');
        if (amt > have) throw new Error('Insufficient funds');
        balances[p.coin] = U.fromUnits(have - amt);
        return { signature: 'demoPay' + now(), coin: p.coin, recipient: p.recipient, amount: p.amount };
      },
      JOIN_GROUP: function (p) {
        if (!groups.some(function (g) { return g.groupId === Number(p.groupId); })) groups.push({ groupId: Number(p.groupId), groupName: 'Demo group ' + p.groupId });
        return { signature: 'demoJoin' + now() };
      },
      SEND_CHAT_MESSAGE: function () { return { signature: 'demoChat' + now() }; },
      OPEN_NEW_TAB: function () { return true; },
      ENCRYPT_DATA: function (p) { return 'demoenc:' + p.data64; },
      DECRYPT_DATA: function (p) { return String(p.encryptedData).replace(/^demoenc:/, ''); },
      ENCRYPT_QORTAL_GROUP_DATA: function (p) { return 'demogrp:' + p.data64; },
      DECRYPT_QORTAL_GROUP_DATA: function (p) { return String(p.data64).replace(/^demogrp:/, ''); }
    };

    /* Unknown actions reject immediately (the real Hub never answers them — the kit's timeout covers that). */
    async function request(payload) {
      var a = payload && payload.action;
      log.push(payload);
      var fn = custom[a] || ACTIONS[a];
      if (!fn) throw K.error('UNSUPPORTED', a + ' is not part of the demo');
      return fn(payload);
    }

    return {
      get: get, request: request,
      /* seed([{ service, name, identifier, data }]) — preload example content. */
      seed: function (list) { (list || []).forEach(put); },
      /* handle('ACTION', payload => result) — add or replace an action. */
      handle: function (action, fn) { custom[action] = fn; },
      get log() { return log; },
      get resources() { return resources.map(listing); },
      address: address, names: names, balances: balances
    };
  }

  K.demo = { create: create };
})(QKit);
