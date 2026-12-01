/* ---- payreq.js ---- */
/* Payment requests for the coins of the Qortal wallet: a QR code (or NFC tag) that opens the payer's wallet with
 * address, amount and – for Pirate Chain – an on-chain memo already filled in, so a payment can be matched to an
 * article or receipt.
 *
 * URI formats are taken from the wallets themselves (checked 29.11.2026):
 *   BTC  bitcoin:   LTC litecoin:   DOGE dogecoin:   DGB digibyte:   RVN raven:     (BIP 21: amount, label, message)
 *   ARRR pirate:<zs1…|pirate1…>?amount=…&memo=…  (Stashi wallet and PirateWallet-Lite; memo is percent-encoded
 *        UTF-8 text, at most 512 bytes – not base64 as in Zcash's ZIP 321)
 *   QORT has no wallet URI scheme; the QR code holds the bare address and amount/memo cannot be prefilled.
 * Only Pirate Chain carries the memo on chain. For the others use tagAmount(): a unique amount identifies the
 * payment instead. */
(function (K) {
  'use strict';
  var U = K.util;

  var SPEC = {
    QORT: { scheme: null, memo: false, b58: [58] },
    BTC: { scheme: 'bitcoin', memo: false, b58: [0, 5], hrp: 'bc' },
    LTC: { scheme: 'litecoin', memo: false, b58: [48, 50, 5], hrp: 'ltc' },
    DOGE: { scheme: 'dogecoin', memo: false, b58: [30, 22] },
    DGB: { scheme: 'digibyte', memo: false, b58: [30, 63, 5], hrp: 'dgb' },
    RVN: { scheme: 'raven', memo: false, b58: [60, 122] },
    ARRR: { scheme: 'pirate', memo: true, shielded: ['zs', 'pirate'] }
  };
  var MEMO_MAX = 512;
  var LABEL_MAX = 200;
  var COIN_LIST = ['QORT', 'BTC', 'LTC', 'DOGE', 'DGB', 'RVN', 'ARRR'];

  function coinOf(c) {
    var k = String(c || '').toUpperCase();
    if (!SPEC[k]) throw K.error('INVALID', 'Unknown coin: ' + c, { field: 'coin' });
    return k;
  }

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

  /* ---------- Base58Check ---------- */
  var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  /* Exact decode: the number part plus one zero byte per leading '1'. */
  function b58check(s) {
    if (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(s)) return null;
    var zeros = 0;
    while (zeros < s.length && s[zeros] === '1') zeros++;
    var num = [];
    for (var i = zeros; i < s.length; i++) {
      var carry = B58.indexOf(s[i]);
      for (var j = 0; j < num.length; j++) {
        carry += num[j] * 58;
        num[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry > 0) { num.push(carry & 0xff); carry >>= 8; }
    }
    var out = new Uint8Array(zeros + num.length);
    for (var k = 0; k < num.length; k++) out[zeros + k] = num[num.length - 1 - k];
    if (out.length < 5) return null;
    var body = out.subarray(0, out.length - 4);
    var sum = sha256(sha256(body));
    for (var c = 0; c < 4; c++) if (sum[c] !== out[out.length - 4 + c]) return { bad: true };
    return { version: body[0], payload: body.subarray(1), length: out.length };
  }

  /* ---------- Bech32 / Bech32m (BIP 173 / 350) ---------- */
  var CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  function polymod(values) {
    var chk = 1;
    for (var i = 0; i < values.length; i++) {
      var top = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ values[i];
      for (var j = 0; j < 5; j++) if ((top >>> j) & 1) chk ^= GEN[j];
    }
    return chk >>> 0;
  }
  function hrpExpand(hrp) {
    var r = [];
    for (var i = 0; i < hrp.length; i++) r.push(hrp.charCodeAt(i) >> 5);
    r.push(0);
    for (i = 0; i < hrp.length; i++) r.push(hrp.charCodeAt(i) & 31);
    return r;
  }
  /* → { hrp, data (5-bit words without checksum), variant: 'bech32'|'bech32m' } or null */
  function bech32decode(str, maxLen) {
    if (str.length > (maxLen || 90)) return null;
    var lower = str.toLowerCase(), upper = str.toUpperCase();
    if (str !== lower && str !== upper) return null;
    str = lower;
    var pos = str.lastIndexOf('1');
    if (pos < 1 || pos + 7 > str.length) return null;
    var hrp = str.slice(0, pos);
    for (var h = 0; h < hrp.length; h++) { var cc = hrp.charCodeAt(h); if (cc < 33 || cc > 126) return null; }
    var data = [];
    for (var i = pos + 1; i < str.length; i++) {
      var d = CHARSET.indexOf(str[i]);
      if (d < 0) return null;
      data.push(d);
    }
    var pm = polymod(hrpExpand(hrp).concat(data));
    var variant = pm === 1 ? 'bech32' : pm === 0x2bc830a3 ? 'bech32m' : null;
    if (!variant) return null;
    return { hrp: hrp, data: data.slice(0, -6), variant: variant };
  }
  function convertBits(data, from, to) {
    var acc = 0, bits = 0, out = [], maxv = (1 << to) - 1;
    for (var i = 0; i < data.length; i++) {
      acc = (acc << from) | data[i];
      bits += from;
      while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
    }
    if (bits >= from || ((acc << (to - bits)) & maxv)) return null;   // no padding allowed on decode
    return out;
  }

  /* validateAddress(coin, address) → { ok, coin, address, type, reason, warnings[] }
   * Checks format, network and checksum, so a typo is caught before a QR code goes to print.
   * reason: EMPTY | FORMAT | CHECKSUM | NETWORK | LENGTH */
  function validateAddress(coin, address) {
    coin = coinOf(coin);
    var s = String(address == null ? '' : address).trim();
    var res = { ok: false, coin: coin, address: s, type: null, reason: null, warnings: [] };
    if (!s) { res.reason = 'EMPTY'; return res; }
    var spec = SPEC[coin];

    if (spec.shielded) {
      var z = bech32decode(s, 200);
      if (!z) { res.reason = /^(zs|pirate)1/i.test(s) ? 'CHECKSUM' : 'FORMAT'; return res; }
      if (spec.shielded.indexOf(z.hrp) < 0) { res.reason = 'NETWORK'; return res; }
      if (z.variant !== 'bech32') { res.reason = 'CHECKSUM'; return res; }
      var raw = convertBits(z.data, 5, 8);
      if (!raw || raw.length !== 43) { res.reason = 'LENGTH'; return res; }
      res.ok = true;
      res.address = s.toLowerCase();
      res.type = z.hrp === 'zs' ? 'sapling' : 'ironwood';
      /* Qortal Core 6.1.x accepts only zs1… (78 characters) for ARRR. */
      if (res.type === 'ironwood') res.warnings.push('ARRR_IRONWOOD');
      return res;
    }

    if (spec.hrp && s.toLowerCase().indexOf(spec.hrp + '1') === 0) {
      var w = bech32decode(s, 90);
      if (!w) { res.reason = 'CHECKSUM'; return res; }
      if (w.hrp !== spec.hrp || !w.data.length) { res.reason = 'NETWORK'; return res; }
      var ver = w.data[0];
      var prog = convertBits(w.data.slice(1), 5, 8);
      if (ver > 16 || !prog || prog.length < 2 || prog.length > 40) { res.reason = 'LENGTH'; return res; }
      if (ver === 0 && prog.length !== 20 && prog.length !== 32) { res.reason = 'LENGTH'; return res; }
      if ((ver === 0) !== (w.variant === 'bech32')) { res.reason = 'CHECKSUM'; return res; }
      res.ok = true;
      res.address = s.toLowerCase();
      res.type = ver === 0 ? (prog.length === 20 ? 'p2wpkh' : 'p2wsh') : ver === 1 && prog.length === 32 ? 'p2tr' : 'segwit-v' + ver;
      return res;
    }

    var b = b58check(s);
    if (!b) { res.reason = 'FORMAT'; return res; }
    if (b.bad) { res.reason = 'CHECKSUM'; return res; }
    if (b.length !== 25) { res.reason = 'LENGTH'; return res; }
    if (spec.b58.indexOf(b.version) < 0) { res.reason = 'NETWORK'; return res; }
    res.ok = true;
    res.type = coin === 'QORT' ? 'qortal' : b.version === spec.b58[0] ? 'p2pkh' : 'p2sh';
    return res;
  }

  /* Which coins an address could belong to (DOGE and DGB share the "D" prefix). */
  function detect(address) {
    return COIN_LIST.filter(function (c) { return validateAddress(c, address).ok; });
  }

  function memoBytes(s) { return new TextEncoder().encode(String(s == null ? '' : s)).length; }

  /* Amount → canonical decimal (no exponent, no trailing zeros, '.' separator). Accepts strings, numbers and "1,5".
   * Rejects more than 8 decimals instead of rounding silently – a price must not change on its way into a QR code. */
  function normAmount(v) {
    if (v == null || v === '') return null;
    var s = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(8) : '') : String(v).trim();
    if (/^\d+,\d+$/.test(s)) s = s.replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) throw K.error('INVALID', 'Invalid amount: ' + v, { field: 'amount' });
    var frac = s.split('.')[1] || '';
    if (frac.replace(/0+$/, '').length > 8) throw K.error('INVALID', 'More than 8 decimals: ' + v, { field: 'amount' });
    var units = U.toUnits(s);
    if (units <= 0n) throw K.error('INVALID', 'Amount must be greater than zero', { field: 'amount' });
    return U.formatAmount(units);
  }

  function cleanText(v, max, field) {
    if (v == null || v === '') return '';
    var s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (max && memoBytes(s) > max) throw K.error('INVALID', field + ' too long (' + memoBytes(s) + ' of ' + max + ' bytes)', { field: field });
    return s;
  }

  /* build({ coin, address, amount?, memo?, label?, message? }) → request
   *   { coin, address, amount, memo, label, message, uri, prefill: { amount, memo }, warnings[] }
   * memo: ARRR → sent on chain (≤ 512 bytes UTF-8). Other coins have no memo; it is put into the BIP 21 message,
   *   which the payer's wallet shows but which never reaches the recipient (warning MEMO_NOT_ON_CHAIN).
   * QORT: uri is the bare address (warning NO_PREFILL when amount or memo were given).
   * Throws INVALID with .field = coin | address | amount | memo | label | message. */
  function build(o) {
    o = o || {};
    var coin = coinOf(o.coin);
    var spec = SPEC[coin];
    var v = validateAddress(coin, o.address);
    if (!v.ok) throw K.error('INVALID', 'Invalid ' + coin + ' address (' + v.reason + ')', { field: 'address', reason: v.reason });
    var amount = normAmount(o.amount);
    var warnings = v.warnings.slice();
    var memo = cleanText(o.memo, spec.memo ? MEMO_MAX : LABEL_MAX, 'memo');
    var label = cleanText(o.label, LABEL_MAX, 'label');
    var message = cleanText(o.message, LABEL_MAX, 'message');
    var uri, prefill = { amount: false, memo: false };

    if (coin === 'QORT') {
      uri = v.address;
      if (amount || memo) warnings.push('NO_PREFILL');
      label = ''; message = '';
    } else if (coin === 'ARRR') {
      var q = [];
      if (amount) { q.push('amount=' + amount); prefill.amount = true; }
      if (memo) { q.push('memo=' + encodeURIComponent(memo)); prefill.memo = true; }
      uri = 'pirate:' + v.address + (q.length ? '?' + q.join('&') : '');
      label = ''; message = '';
    } else {
      if (memo) {
        warnings.push('MEMO_NOT_ON_CHAIN');
        message = message ? message + ' · ' + memo : memo;
        memo = '';
      }
      var p = [];
      if (amount) { p.push('amount=' + amount); prefill.amount = true; }
      if (label) p.push('label=' + encodeURIComponent(label));
      if (message) p.push('message=' + encodeURIComponent(message));
      uri = spec.scheme + ':' + v.address + (p.length ? '?' + p.join('&') : '');
    }
    var size = qrSize(uri);
    if (!size) warnings.push('QR_TOO_LONG');
    else if (size.version > DENSE_VERSION) warnings.push('QR_DENSE');
    return { coin: coin, address: v.address, amount: amount, memo: memo, label: label, message: message, uri: uri, prefill: prefill, warnings: warnings };
  }

  /* Phones read printed codes up to about version 15 (77×77 modules) reliably; beyond that the memo should be
   * shortened. qrSize(uri, ecc) → { version, modules, ecc } at level M (falling back to L), or null if it cannot fit. */
  var DENSE_VERSION = 15;
  function qrSize(uri, ecc) {
    var bytes = memoBytes(uri);
    var levels = ecc ? [ecc] : ['M', 'L'];
    for (var i = 0; i < levels.length; i++) {
      for (var v = 1; v <= 40; v++) {
        if (bytes <= K.qr.capacity(v, levels[i])) return { version: v, modules: v * 4 + 17, ecc: levels[i] };
      }
    }
    return null;
  }

  function decodeComponent(s) {
    try { return decodeURIComponent(s.replace(/\+/g, '%20')); } catch (e) { return null; }
  }

  /* parse(text) → { coin, address, amount, memo, label, message, params } or null.
   * Reads every scheme above (case-insensitive, with or without "//"), ARRR's alternative keys amt/msg/message,
   * BIP 21 req-* parameters (unknown required parameters make the request invalid, as the BIP demands),
   * and a bare address. The address is validated; the amount must be a valid decimal. */
  function parse(text) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return null;
    var m = /^([a-z][a-z0-9+.-]*):(?:\/\/)?([^?#]*)(?:\?([^#]*))?/i.exec(s);
    var coin = null, addr, query = '';
    if (m && !/^(zs|pirate)1/i.test(s)) {
      var scheme = m[1].toLowerCase();
      for (var c in SPEC) if (SPEC[c].scheme === scheme) coin = c;
      if (!coin) return null;
      addr = m[2].replace(/\/$/, '');
      query = m[3] || '';
    } else {
      var guess = detect(s);
      if (!guess.length) return null;
      return { coin: guess[0], coins: guess, address: validateAddress(guess[0], s).address, amount: null, memo: '', label: '', message: '', params: {} };
    }
    var v = validateAddress(coin, addr);
    if (!v.ok) return null;
    var params = {};
    if (query) {
      var parts = query.split('&');
      for (var i = 0; i < parts.length; i++) {
        if (!parts[i]) continue;
        var eq = parts[i].indexOf('=');
        var k = decodeComponent(eq < 0 ? parts[i] : parts[i].slice(0, eq));
        var val = decodeComponent(eq < 0 ? '' : parts[i].slice(eq + 1));
        if (k == null || val == null) return null;
        if (!(k in params)) params[k] = val;
      }
    }
    var amountRaw = params.amount != null ? params.amount : coin === 'ARRR' ? params.amt : undefined;
    if (amountRaw == null && params['req-amount'] != null) amountRaw = params['req-amount'];
    var amount = null;
    if (amountRaw != null && amountRaw !== '') {
      if (!/^\d+(\.\d{1,8})?$/.test(amountRaw) && !/^\d+\.$/.test(amountRaw)) return null;
      try { amount = normAmount(amountRaw.replace(/\.$/, '')); } catch (e) { return null; }
    }
    if (coin !== 'ARRR') {
      for (var key in params) if (key.indexOf('req-') === 0 && key !== 'req-amount') return null;
    }
    var memo = '';
    if (coin === 'ARRR') memo = params.memo != null ? params.memo : params.msg != null ? params.msg : params.message || '';
    return {
      coin: coin, coins: [coin], address: v.address, amount: amount, memo: memo,
      label: coin === 'ARRR' ? '' : params.label || '', message: coin === 'ARRR' ? '' : params.message || '', params: params
    };
  }

  /* ---------- matching payments without memo ---------- */
  /* tagAmount('12.5', 42, { digits: 3 }) → '12.50000042': the tag is added in the smallest units, so it costs the
   * payer at most (10^digits − 1) units. readTag(received, base, digits) recovers it (or null). */
  function tagAmount(amount, tag, opts) {
    var digits = (opts && opts.digits) || 3;
    if (!(digits >= 1 && digits <= 6)) throw K.error('INVALID', 'digits must be 1–6', { field: 'digits' });
    var max = Math.pow(10, digits);
    if (!Number.isInteger(tag) || tag < 0 || tag >= max) throw K.error('INVALID', 'Tag must be an integer below ' + max, { field: 'tag' });
    var base = U.toUnits(normAmount(amount));
    return U.formatAmount(base + BigInt(tag));
  }
  function readTag(received, base, opts) {
    var digits = (opts && opts.digits) || 3;
    var r, b;
    try { r = U.toUnits(normAmount(received)); b = U.toUnits(normAmount(base)); } catch (e) { return null; }
    var diff = r - b;
    return diff >= 0n && diff < BigInt(Math.pow(10, digits)) ? Number(diff) : null;
  }

  /* ---------- memo templates and price lists ---------- */
  /* fill('Art. {sku} · Beleg {ref}', { sku: 'A-17', ref: 'R-2026-0042' }) → 'Art. A-17 · Beleg R-2026-0042'.
   * Unknown placeholders stay visible, so a missing value is noticed instead of silently dropped. */
  function fill(template, vars) {
    vars = vars || {};
    return String(template == null ? '' : template).replace(/\{([a-zA-Z0-9_]+)\}/g, function (all, key) {
      return Object.prototype.hasOwnProperty.call(vars, key) && vars[key] != null && vars[key] !== '' ? String(vars[key]) : all;
    });
  }
  function placeholders(template) {
    var out = [], re = /\{([a-zA-Z0-9_]+)\}/g, mm;
    while ((mm = re.exec(String(template || '')))) if (out.indexOf(mm[1]) < 0) out.push(mm[1]);
    return out;
  }

  /* item(raw) → a clean price-list entry or null. Use it on everything loaded from QDN or localStorage.
   * { id, title, sku, prices: { QORT: '1.5', ARRR: '12' }, memo: 'template' } */
  function item(raw) {
    if (!U.isObj(raw)) return null;
    if (!U.isStr(raw.title, 120) || !raw.title.trim()) return null;
    var out = {
      id: U.isStr(raw.id, 64) && raw.id ? raw.id : U.randomId(10),
      title: raw.title.trim(),
      sku: U.isStr(raw.sku, 64) ? raw.sku.trim() : '',
      prices: {},
      memo: U.isStr(raw.memo, 300) ? raw.memo : ''
    };
    if (U.isObj(raw.prices)) {
      for (var c in raw.prices) {
        if (!SPEC[c]) continue;
        try { var a = normAmount(raw.prices[c]); if (a) out.prices[c] = a; } catch (e) { /* skip invalid price */ }
      }
    }
    return out;
  }

  /* forItem(item, coin, { address, vars, tag, digits }) → build() result for one article.
   * vars fill the memo template; {sku}, {title} and {id} are provided from the item. */
  function forItem(it, coin, opts) {
    opts = opts || {};
    coin = coinOf(coin);
    var clean = item(it);
    if (!clean) throw K.error('INVALID', 'Invalid item', { field: 'item' });
    var price = clean.prices[coin];
    if (!price) throw K.error('INVALID', 'No ' + coin + ' price for ' + clean.title, { field: 'amount' });
    if (opts.tag != null) price = tagAmount(price, opts.tag, { digits: opts.digits });
    var vars = { sku: clean.sku, title: clean.title, id: clean.id };
    if (opts.vars) for (var k in opts.vars) if (Object.prototype.hasOwnProperty.call(opts.vars, k)) vars[k] = opts.vars[k];
    var memo = fill(clean.memo, vars);
    var r = build({ coin: coin, address: opts.address, amount: price, memo: memo, label: opts.label });
    r.item = clean;
    if (placeholders(memo).length) r.warnings.push('MEMO_PLACEHOLDER');
    return r;
  }

  /* ---------- outputs ---------- */
  /* qr(request | uri, opts) → SVG markup. Level M by default (raised automatically when it costs no size, lowered
   * to L only when M cannot hold the data and no level was asked for). */
  function qr(req, opts) {
    var uri = typeof req === 'string' ? req : req && req.uri;
    if (!uri) throw K.error('INVALID', 'Nothing to encode', { field: 'uri' });
    var o = { ecc: 'M', title: uri };
    if (opts) for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    if (!(opts && opts.ecc)) { var fit = qrSize(uri); if (fit) o.ecc = fit.ecc; }
    return K.qr.svg(uri, o);
  }

  /* Pay a request inside a Qortal UI (SEND_COIN; the user confirms). Accepts a request object or a URI. */
  async function pay(req) {
    var r = typeof req === 'string' ? parse(req) : req;
    if (!r || !r.coin || !r.address) throw K.error('INVALID', 'Not a payment request', { field: 'uri' });
    if (!r.amount) throw K.error('INVALID', 'The request has no amount', { field: 'amount' });
    return K.pay.send({ coin: r.coin, recipient: r.address, amount: r.amount, memo: r.coin === 'ARRR' ? r.memo : undefined });
  }

  /* ---------- NFC (Web NFC: Chrome on Android, top-level page, https) ----------
   * Writes the URI onto an NFC tag (NTAG213 holds 144 bytes, NTAG215 504, NTAG216 888). Tapping the tag opens the
   * payer's wallet on Android if the wallet handles the scheme. iOS does not open wallet schemes from tags in the
   * background, and Q-Apps in an iframe (Hub, Go) cannot use Web NFC – then offer the URI for an NFC writer app. */
  var nfc = {
    available: function () {
      try {
        var g = typeof window !== 'undefined' ? window : null;
        if (!g || typeof g.NDEFReader !== 'function') return false;
        if (g.isSecureContext === false) return false;
        return g.top === g;
      } catch (e) { return false; }
    },
    /* Bytes the record needs on the tag (NDEF URI record with the "no prefix" code, plus TLV framing). */
    size: function (uri) {
      var n = memoBytes(uri) + 1;                 // payload: identifier code + URI
      var rec = 3 + (n > 255 ? 3 : 0) + 1 + n;    // header, type length, payload length (1 or 4), type 'U'
      return rec + (rec > 254 ? 4 : 2) + 1;       // TLV + terminator
    },
    write: async function (req, opts) {
      var uri = typeof req === 'string' ? req : req && req.uri;
      if (!uri) throw K.error('INVALID', 'Nothing to write', { field: 'uri' });
      if (!nfc.available()) throw K.error('UNSUPPORTED', 'Web NFC is not available here');
      try {
        var w = new window.NDEFReader();
        await w.write({ records: [{ recordType: 'url', data: uri }] }, { overwrite: true, signal: opts && opts.signal });
        return true;
      } catch (e) {
        var name = e && e.name;
        if (name === 'NotAllowedError') throw K.error('DECLINED', 'NFC permission denied');
        if (name === 'NotSupportedError') throw K.error('UNSUPPORTED', 'NFC not supported');
        if (name === 'AbortError') throw K.error('TIMEOUT', 'NFC write aborted');
        throw K.error('ERROR', (e && e.message) || 'NFC write failed');
      }
    }
  };

  K.payreq = {
    COINS: COIN_LIST, SPEC: SPEC, MEMO_MAX: MEMO_MAX,
    validateAddress: validateAddress, detect: detect, build: build, parse: parse,
    memoBytes: memoBytes, normAmount: normAmount, tagAmount: tagAmount, readTag: readTag,
    fill: fill, placeholders: placeholders, item: item, forItem: forItem,
    qr: qr, qrSize: qrSize, DENSE_VERSION: DENSE_VERSION, pay: pay, nfc: nfc,
    _sha256: sha256
  };
})(QKit);
