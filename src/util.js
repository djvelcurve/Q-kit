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
    sleep: sleep, pool: pool
  };
})(QKit);
