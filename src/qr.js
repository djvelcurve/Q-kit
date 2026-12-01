/* ---- qr.js ---- */
/* QR code encoder without dependencies (Q-Apps may not load scripts from a CDN). Byte mode, UTF-8, versions 1–40,
 * all four error correction levels, automatic mask choice by the penalty rules of ISO/IEC 18004.
 * Follows the structure of Project Nayuki's reference implementation (MIT) and is checked against it bit for bit
 * (kit/test/qr-crosscheck.py). Output as SVG string or onto a canvas. */
(function (K) {
  'use strict';

  var ECL = { L: 0, M: 1, Q: 2, H: 3 };
  var ECL_FORMAT = [1, 0, 3, 2];          // format bits for L, M, Q, H
  var ECL_NAMES = ['L', 'M', 'Q', 'H'];

  /* Per version (index 1–40) and level: error correction codewords per block, number of blocks. */
  var ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];
  var NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  function bit(x, i) { return ((x >>> i) & 1) !== 0; }

  function rawDataModules(ver) {
    var r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }
  function dataCodewords(ver, ecl) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * NUM_BLOCKS[ecl][ver];
  }
  /* Bits a byte-mode segment of n bytes needs at this version. */
  function segmentBits(ver, n) { return 4 + (ver < 10 ? 8 : 16) + n * 8; }

  /* Largest number of bytes that fit — for UIs that want to warn before encoding. */
  function capacity(ver, ecc) {
    var e = ECL[ecc || 'M'];
    var bits = dataCodewords(ver, e) * 8 - 4 - (ver < 10 ? 8 : 16);
    return Math.max(0, Math.floor(bits / 8));
  }

  /* ---- Reed–Solomon over GF(2^8), polynomial 0x11D ---- */
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsDivisor(degree) {
    var r = [];
    for (var i = 0; i < degree - 1; i++) r.push(0);
    r.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < r.length; j++) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    var r = divisor.map(function () { return 0; });
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ r.shift();
      r.push(0);
      for (var j = 0; j < divisor.length; j++) r[j] ^= gfMul(divisor[j], factor);
    }
    return r;
  }

  function alignmentPositions(ver) {
    if (ver === 1) return [];
    var size = ver * 4 + 17;
    var n = Math.floor(ver / 7) + 2;
    var step = Math.floor((ver * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
    var r = [6];
    for (var pos = size - 7; r.length < n; pos -= step) r.splice(1, 0, pos);
    return r;
  }

  function toBytes(data) {
    /* isView instead of instanceof: byte arrays from another realm (iframe, worker, vm) must count too */
    if (data != null && typeof data === 'object' && (ArrayBuffer.isView(data) || Array.isArray(data))) {
      return data instanceof Uint8Array ? data : Uint8Array.from(data);
    }
    return new TextEncoder().encode(String(data));
  }

  /* encode(text | bytes, { ecc: 'L'|'M'|'Q'|'H' (default 'M'), boost: true, minVersion: 1, maxVersion: 40, mask: -1 })
   * → { version, size, ecc, mask, isDark(x, y), modules: Uint8Array(size*size) row by row, 1 = dark } */
  function encode(data, opts) {
    opts = opts || {};
    var bytes = toBytes(data);
    var eclName = String(opts.ecc || 'M').toUpperCase();
    if (!(eclName in ECL)) throw K.error('INVALID', 'Unknown error correction level: ' + opts.ecc, { field: 'ecc' });
    var ecl = ECL[eclName];
    var minV = opts.minVersion == null ? 1 : opts.minVersion;
    var maxV = opts.maxVersion == null ? 40 : opts.maxVersion;
    var mask = opts.mask == null ? -1 : opts.mask;
    if (!(minV >= 1 && minV <= maxV && maxV <= 40) || mask < -1 || mask > 7 || mask !== Math.floor(mask)) {
      throw K.error('INVALID', 'Invalid QR options', { field: 'options' });
    }

    var ver, used;
    for (ver = minV; ; ver++) {
      used = segmentBits(ver, bytes.length);
      var fitsCount = ver < 10 ? bytes.length < 256 : bytes.length < 65536;
      if (fitsCount && used <= dataCodewords(ver, ecl) * 8) break;
      if (ver >= maxV) throw K.error('INVALID', 'Data too long for a QR code (' + bytes.length + ' bytes)', { field: 'data' });
    }
    if (opts.boost !== false) {
      for (var e = ecl + 1; e <= ECL.H; e++) if (used <= dataCodewords(ver, e) * 8) ecl = e;
    }

    /* Bit stream: mode 0100, count, bytes, terminator, byte padding, 0xEC/0x11 padding */
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    for (var b = 0; b < bytes.length; b++) put(bytes[b], 8);
    var capBits = dataCodewords(ver, ecl) * 8;
    put(0, Math.min(4, capBits - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < capBits; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var dataCw = [];
    for (var c = 0; c < bits.length; c += 8) {
      var v = 0;
      for (var k = 0; k < 8; k++) v = (v << 1) | bits[c + k];
      dataCw.push(v);
    }

    /* Error correction blocks and interleaving */
    var numBlocks = NUM_BLOCKS[ecl][ver], eccLen = ECC_PER_BLOCK[ecl][ver];
    var rawCw = Math.floor(rawDataModules(ver) / 8);
    var numShort = numBlocks - rawCw % numBlocks;
    var shortLen = Math.floor(rawCw / numBlocks);
    var divisor = rsDivisor(eccLen);
    var blocks = [];
    for (var i = 0, pos = 0; i < numBlocks; i++) {
      var dat = dataCw.slice(pos, pos + shortLen - eccLen + (i < numShort ? 0 : 1));
      pos += dat.length;
      var ecc = rsRemainder(dat, divisor);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var all = [];
    for (var col = 0; col < blocks[0].length; col++) {
      for (var j = 0; j < blocks.length; j++) {
        if (col !== shortLen - eccLen || j >= numShort) all.push(blocks[j][col]);
      }
    }

    /* Matrix */
    var size = ver * 4 + 17;
    var mod = new Uint8Array(size * size);
    var fn = new Uint8Array(size * size);
    function setF(x, y, dark) { mod[y * size + x] = dark ? 1 : 0; fn[y * size + x] = 1; }

    for (var t = 0; t < size; t++) { setF(6, t, t % 2 === 0); setF(t, 6, t % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (p) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = p[0] + dx, yy = p[1] + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
        }
      }
    });
    var al = alignmentPositions(ver), last = al.length - 1;
    for (var ai = 0; ai < al.length; ai++) {
      for (var aj = 0; aj < al.length; aj++) {
        if ((ai === 0 && aj === 0) || (ai === 0 && aj === last) || (ai === last && aj === 0)) continue;
        for (var ady = -2; ady <= 2; ady++) {
          for (var adx = -2; adx <= 2; adx++) setF(al[ai] + adx, al[aj] + ady, Math.max(Math.abs(adx), Math.abs(ady)) !== 1);
        }
      }
    }
    function drawFormat(m) {
      var data5 = (ECL_FORMAT[ecl] << 3) | m, rem = data5;
      for (var q = 0; q < 10; q++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var fb = ((data5 << 10) | rem) ^ 0x5412;
      for (var a = 0; a <= 5; a++) setF(8, a, bit(fb, a));
      setF(8, 7, bit(fb, 6));
      setF(8, 8, bit(fb, 7));
      setF(7, 8, bit(fb, 8));
      for (var a2 = 9; a2 < 15; a2++) setF(14 - a2, 8, bit(fb, a2));
      for (var a3 = 0; a3 < 8; a3++) setF(size - 1 - a3, 8, bit(fb, a3));
      for (var a4 = 8; a4 < 15; a4++) setF(8, size - 15 + a4, bit(fb, a4));
      setF(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rv = ver;
      for (var q = 0; q < 12; q++) rv = (rv << 1) ^ ((rv >>> 11) * 0x1F25);
      var vb = (ver << 12) | rv;
      for (var vi = 0; vi < 18; vi++) {
        var vbit = bit(vb, vi), va = size - 11 + vi % 3, vbb = Math.floor(vi / 3);
        setF(va, vbb, vbit);
        setF(vbb, va, vbit);
      }
    }

    /* Codewords in the zigzag order */
    var bi = 0, total = all.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var jj = 0; jj < 2; jj++) {
          var x = right - jj;
          var up = ((right + 1) & 2) === 0;
          var y = up ? size - 1 - vert : vert;
          if (!fn[y * size + x] && bi < total) {
            mod[y * size + x] = bit(all[bi >>> 3], 7 - (bi & 7)) ? 1 : 0;
            bi++;
          }
        }
      }
    }

    function applyMask(m) {
      for (var yy = 0; yy < size; yy++) {
        for (var xx = 0; xx < size; xx++) {
          var inv;
          switch (m) {
            case 0: inv = (xx + yy) % 2 === 0; break;
            case 1: inv = yy % 2 === 0; break;
            case 2: inv = xx % 3 === 0; break;
            case 3: inv = (xx + yy) % 3 === 0; break;
            case 4: inv = (Math.floor(xx / 3) + Math.floor(yy / 2)) % 2 === 0; break;
            case 5: inv = (xx * yy) % 2 + (xx * yy) % 3 === 0; break;
            case 6: inv = ((xx * yy) % 2 + (xx * yy) % 3) % 2 === 0; break;
            default: inv = ((xx + yy) % 2 + (xx * yy) % 3) % 2 === 0;
          }
          var idx = yy * size + xx;
          if (inv && !fn[idx]) mod[idx] ^= 1;
        }
      }
    }

    function addHistory(len, h) {
      if (h[0] === 0) len += size;
      h.pop();
      h.unshift(len);
    }
    function countPatterns(h) {
      var n = h[1];
      var core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
      return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
    }
    function terminate(color, len, h) {
      if (color) { addHistory(len, h); len = 0; }
      len += size;
      addHistory(len, h);
      return countPatterns(h);
    }
    function penalty() {
      var p = 0, line, color, run, hist, dark = 0;
      for (line = 0; line < 2; line++) {
        for (var a = 0; a < size; a++) {
          color = 0; run = 0; hist = [0, 0, 0, 0, 0, 0, 0];
          for (var bb = 0; bb < size; bb++) {
            var m = line === 0 ? mod[a * size + bb] : mod[bb * size + a];
            if (m === color) {
              run++;
              if (run === 5) p += 3;
              else if (run > 5) p++;
            } else {
              addHistory(run, hist);
              if (!color) p += countPatterns(hist) * 40;
              color = m;
              run = 1;
            }
          }
          p += terminate(color, run, hist) * 40;
        }
      }
      for (var y2 = 0; y2 < size - 1; y2++) {
        for (var x2 = 0; x2 < size - 1; x2++) {
          var cc = mod[y2 * size + x2];
          if (cc === mod[y2 * size + x2 + 1] && cc === mod[(y2 + 1) * size + x2] && cc === mod[(y2 + 1) * size + x2 + 1]) p += 3;
        }
      }
      for (var z = 0; z < mod.length; z++) dark += mod[z];
      var tot = size * size;
      p += (Math.ceil(Math.abs(dark * 20 - tot * 10) / tot) - 1) * 10;
      return p;
    }

    if (mask === -1) {
      var best = Infinity;
      for (var mm = 0; mm < 8; mm++) {
        applyMask(mm);
        drawFormat(mm);
        var pen = penalty();
        if (pen < best) { best = pen; mask = mm; }
        applyMask(mm);
      }
    }
    applyMask(mask);
    drawFormat(mask);

    return {
      version: ver, size: size, ecc: ECL_NAMES[ecl], mask: mask, modules: mod,
      isDark: function (x, y) { return x >= 0 && y >= 0 && x < size && y < size && mod[y * size + x] === 1; }
    };
  }

  function codeOf(input, opts) { return input && input.modules && input.size ? input : encode(input, opts); }

  /* SVG markup. opts: everything encode() takes, plus border (quiet zone in modules, default 4 — scanners need it),
   * dark, light (colours; light: null for transparent), size (pixel width/height attribute), title (accessible name). */
  function svg(input, opts) {
    opts = opts || {};
    var q = codeOf(input, opts);
    var border = opts.border == null ? 4 : opts.border;
    var dim = q.size + border * 2;
    var d = [];
    for (var y = 0; y < q.size; y++) {
      for (var x = 0; x < q.size; x++) if (q.modules[y * q.size + x]) d.push('M' + (x + border) + ',' + (y + border) + 'h1v1h-1z');
    }
    var esc = K.util ? K.util.esc : function (s) { return String(s).replace(/[&<>"']/g, ''); };
    var px = opts.size ? ' width="' + Number(opts.size) + '" height="' + Number(opts.size) + '"' : '';
    var light = opts.light === undefined ? '#ffffff' : opts.light;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '"' + px +
      ' shape-rendering="crispEdges" role="img"' + (opts.title ? ' aria-label="' + esc(opts.title) + '"' : '') + '>' +
      (opts.title ? '<title>' + esc(opts.title) + '</title>' : '') +
      (light ? '<rect width="100%" height="100%" fill="' + esc(light) + '"/>' : '') +
      '<path d="' + d.join('') + '" fill="' + esc(opts.dark || '#000000') + '"/></svg>';
  }

  /* Draw onto a canvas (whole pixels per module, so phone cameras get sharp edges). Returns the canvas.
   * opts: as svg(), plus scale (pixels per module, default 8). */
  function toCanvas(canvas, input, opts) {
    opts = opts || {};
    var q = codeOf(input, opts);
    var border = opts.border == null ? 4 : opts.border;
    var scale = Math.max(1, Math.floor(opts.scale || 8));
    var dim = (q.size + border * 2) * scale;
    canvas.width = dim;
    canvas.height = dim;
    var ctx = canvas.getContext('2d');
    var light = opts.light === undefined ? '#ffffff' : opts.light;
    if (light) { ctx.fillStyle = light; ctx.fillRect(0, 0, dim, dim); } else ctx.clearRect(0, 0, dim, dim);
    ctx.fillStyle = opts.dark || '#000000';
    for (var y = 0; y < q.size; y++) {
      for (var x = 0; x < q.size; x++) if (q.modules[y * q.size + x]) ctx.fillRect((x + border) * scale, (y + border) * scale, scale, scale);
    }
    return canvas;
  }

  K.qr = { encode: encode, svg: svg, toCanvas: toCanvas, capacity: capacity };
})(QKit);
