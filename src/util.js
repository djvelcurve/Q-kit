/* ---- util.js ---- */
/* Small helpers: safe HTML, base64, storage, ids, coin amounts. All QDN content is untrusted and must be escaped. */
(function (K) {
  'use strict';

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"'`]/g, function (c) { return ESC[c]; }); }

  /* html`...` escapes every interpolation unless it is wrapped in raw() or is itself the result of html``. */
  function Raw(s) { this.s = s; }
  Raw.prototype.toString = function () { return this.s; };
  function raw(s) { return new Raw(String(s)); }
  function val(v) {
    if (v == null || v === false) return '';
    if (v instanceof Raw) return v.s;
    if (Array.isArray(v)) return v.map(val).join('');
    return esc(v);
  }
  function html(strings) {
    var out = '';
    for (var i = 0; i < strings.length; i++) {
      out += strings[i];
      if (i + 1 < arguments.length) out += val(arguments[i + 1]);
    }
    return new Raw(out);
  }

  function enc(s) { return encodeURIComponent(String(s)); }

  /* ---- base64 (UTF-8 safe, chunked so large inputs do not overflow the call stack) ---- */
  function bytesToB64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64ToBytes(b64) {
    var bin = atob(String(b64).replace(/\s+/g, ''));
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function b64utf8(str) { return bytesToB64(new TextEncoder().encode(String(str))); }
  function utf8b64(b64) { return new TextDecoder().decode(b64ToBytes(b64)); }
  function b64ToBlob(b64, type) { return new Blob([b64ToBytes(b64)], { type: type || 'application/octet-stream' }); }
  function fileToB64(file) {
    return file.arrayBuffer().then(function (buf) { return bytesToB64(new Uint8Array(buf)); });
  }

  /* ---- localStorage, namespaced per app; never throws (private mode, sandboxed frames) ---- */
  function ls() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }
  var store = {
    get: function (k, d) {
      try { var s = ls(); var v = s ? s.getItem(K.config.storagePrefix + k) : null; return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) { try { var s = ls(); if (s) s.setItem(K.config.storagePrefix + k, JSON.stringify(v)); } catch (e) { /* unavailable or full */ } },
    remove: function (k) { try { var s = ls(); if (s) s.removeItem(K.config.storagePrefix + k); } catch (e) { /* ignore */ } }
  };

  function randomId(len) {
    var n = len || 12;
    var abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var out = '';
    var buf = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (var i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < n; j++) out += abc[buf[j] % abc.length];
    return out;
  }

  /* Qortal names compare case-insensitively. */
  function sameName(a, b) { return a != null && b != null && String(a).toLowerCase() === String(b).toLowerCase(); }

  /* ---------- SHA-256 (synchronous; crypto.subtle is async and missing outside secure contexts) ---------- */
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256(msg) {
    var len = msg.length;
    var total = ((len + 9 + 63) >> 6) << 6;
    var buf = new Uint8Array(total);
    buf.set(msg);
    buf[len] = 0x80;
    var bitsHi = Math.floor(len / 0x20000000), bitsLo = (len << 3) >>> 0;
    buf[total - 8] = bitsHi >>> 24; buf[total - 7] = bitsHi >>> 16; buf[total - 6] = bitsHi >>> 8; buf[total - 5] = bitsHi;
    buf[total - 4] = bitsLo >>> 24; buf[total - 3] = bitsLo >>> 16; buf[total - 2] = bitsLo >>> 8; buf[total - 1] = bitsLo;
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64);
    for (var off = 0; off < total; off += 64) {
      for (var i = 0; i < 16; i++) {
        var o = off + i * 4;
        w[i] = ((buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]) >>> 0;
      }
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    var out = new Uint8Array(32);
    for (i = 0; i < 8; i++) { out[i * 4] = h[i] >>> 24; out[i * 4 + 1] = h[i] >>> 16; out[i * 4 + 2] = h[i] >>> 8; out[i * 4 + 3] = h[i]; }
    return out;
  }
  /* ---- amounts: all supported coins use 8 decimals; BigInt units avoid float rounding ---- */
  var UNIT = 100000000n;
  function toUnits(dec) {
    if (dec == null) return null;
    var s = String(dec).trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var parts = s.split('.');
    var frac = (parts[1] || '').slice(0, 8).padEnd(8, '0');
    return BigInt(parts[0]) * UNIT + BigInt(frac);
  }
  function fromUnits(units) {
    var v = BigInt(units);
    var neg = v < 0n; if (neg) v = -v;
    return (neg ? '-' : '') + (v / UNIT).toString() + '.' + (v % UNIT).toString().padStart(8, '0');
  }
  function formatAmount(units, maxDecimals) {
    var s = fromUnits(units);
    var parts = s.split('.');
    var frac = parts[1].slice(0, maxDecimals == null ? 8 : maxDecimals).replace(/0+$/, '');
    return frac ? parts[0] + '.' + frac : parts[0];
  }

  /* ---- shape checks for untrusted QDN JSON ---- */
  function isStr(v, max) { return typeof v === 'string' && v.length <= (max || 10000); }
  function isInt(v, min, max) { return Number.isInteger(v) && v >= (min == null ? -Infinity : min) && v <= (max == null ? Infinity : max); }
  function isObj(v) { return v != null && typeof v === 'object' && !Array.isArray(v); }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* Run async jobs with a concurrency cap; results keep input order. */
  async function pool(items, limit, fn) {
    var out = new Array(items.length);
    var next = 0;
    async function worker() {
      while (next < items.length) {
        var i = next++;
        try { out[i] = await fn(items[i], i); } catch (e) { out[i] = undefined; }
      }
    }
    var n = Math.max(1, Math.min(limit || 6, items.length));
    var workers = [];
    for (var w = 0; w < n; w++) workers.push(worker());
    await Promise.all(workers);
    return out;
  }

  K.util = {
    esc: esc, raw: raw, html: html, enc: enc,
    bytesToB64: bytesToB64, b64ToBytes: b64ToBytes, b64utf8: b64utf8, utf8b64: utf8b64, b64ToBlob: b64ToBlob, fileToB64: fileToB64,
    store: store, randomId: randomId, sameName: sameName,
    UNIT: UNIT, toUnits: toUnits, fromUnits: fromUnits, formatAmount: formatAmount,
    isStr: isStr, isInt: isInt, isObj: isObj,
    sleep: sleep, pool: pool, sha256: sha256
  };
})(QKit);
