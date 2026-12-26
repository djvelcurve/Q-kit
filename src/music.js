/* ---- music.js ---- */
/* Music on QDN: playlists that Qadence, Q-Music and Ear-Bump can all read, and playing large audio files reliably.
 *
 * Playlist formats, checked in the apps' source code (Dec 2026). All use service PLAYLIST and a JSON body with `songs`:
 *   Ear-Bump    earbump_playlist_*     { title, description, image (data URI, required), songs: [{ name, service, identifier, title, artist }] }
 *   Q-Music 2.x enjoymusic_playlist_*  { title, description, publishedDate, songs: [{ identifier, publisher, title, artist }] }
 *                                      cover as THUMBNAIL under the same identifier; reads earbump_playlist_ too
 *   Q-Music old qmusic_playlist_*
 *   Qadence     qadence_playlist_*     the shared body below plus { app: 'qadence', v, id, members, updated }
 *               (older Qadence playlists: service JSON, qadence-pl-<id>, { app: 'qadence', tracks: [...] })
 * The shared body writes both spellings per song (name + publisher, artist + author), so every reader finds its field.
 *
 * Audio: DJ mixes reach 100+ MB. A node that does not hold them needs minutes, so readiness waits while there is
 * progress. Some uploads carry a wrong file name (Mix.png) and the node then serves image/png; Safari and Firefox
 * refuse that, so play() falls back to a Blob with the detected audio type. That needs the whole file first; stream()
 * plays MP3s of any size and any file name after the first piece instead. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge, Q = K.qdn;

  var PLAYLIST_PREFIXES = ['qadence_playlist_', 'enjoymusic_playlist_', 'earbump_playlist_', 'qmusic_playlist_'];
  var SONG_PREFIXES = ['earbump_song_', 'enjoymusic_song_', 'qmusic_track_', 'qmusic_song_'];
  var STRIP = /^(qadence_playlist_|enjoymusic_playlist_|earbump_playlist_|qmusic_playlist_|earbump_song_|enjoymusic_song_|qmusic_track_|qmusic_song_|qmusic_|music_|song_|audio_)/i;
  var AUDIO_EXT = /\.(mp3|m4a|aac|mp4|ogg|oga|opus|wav|flac|webm|weba)$/i;
  var IMG = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i;
  var GONE = ['NOT_PUBLISHED', 'UNSUPPORTED', 'BLOCKED', 'BUILD_FAILED', 'MISSING_DATA'];
  var LIB_ID = 'qadence_lib';

  function str(v, max) { return typeof v === 'string' ? v.trim().slice(0, max || 200) : ''; }
  function json(d) { if (typeof d !== 'string') return d; try { return JSON.parse(d); } catch (e) { return null; } }

  /* 'Q-Music' | 'Ear-Bump' | 'Qadence' | '' from an identifier */
  function appOf(identifier) {
    var id = String(identifier || '').toLowerCase();
    if (id.indexOf('qadence') === 0) return 'Qadence';
    if (id.indexOf('earbump_') === 0) return 'Ear-Bump';
    if (id.indexOf('enjoymusic_') === 0 || id.indexOf('qmusic_') === 0) return 'Q-Music';
    return '';
  }

  /* Readable title from an identifier: earbump_song_reggaeton_mix_1_ZOVRVerk -> 'reggaeton mix 1' */
  function prettyId(id) {
    var s = String(id || '').replace(STRIP, '').replace(/[_-]+/g, ' ').trim();
    s = s.replace(/\s+\d{10,}$/, '').replace(/\s+[a-z0-9]{6,}$/i, function (m) { return /\d/.test(m) && /[a-z]/i.test(m) ? '' : m; }).trim();
    return s || String(id || '');
  }

  /* One song reference in any app's spelling -> { name, identifier, title, artist } or null */
  function songRef(x) {
    if (!U.isObj(x) || (x.service && x.service !== 'AUDIO')) return null;
    var name = str(x.name, 64) || str(x.publisher, 64);
    var identifier = str(x.identifier, 64) || str(x.id, 64);
    if (!name || !identifier) return null;
    return { name: name, identifier: identifier, title: str(x.title, 160) || prettyId(identifier), artist: str(x.author, 80) || str(x.artist, 80) || name };
  }

  function thumbPath(name, identifier) { return '/arbitrary/THUMBNAIL/' + U.enc(name) + '/' + U.enc(identifier) + '?async=true'; }

  /* Any playlist body (all formats above) -> normalized playlist or null. res: the search row { name, identifier, metadata, ... } */
  function parsePlaylist(data, res) {
    res = res || {};
    var d = json(data);
    if (!U.isObj(d)) return null;
    var list = Array.isArray(d.songs) ? d.songs : (d.app === 'qadence' && Array.isArray(d.tracks)) ? d.tracks : null;
    if (!list) return null;
    var identifier = str(res.identifier, 64), owner = str(res.name, 64);
    var image = typeof d.image === 'string' && d.image.length <= 2 * 1024 * 1024 && IMG.test(d.image) ? d.image : null;
    var meta = res.metadata || {};
    return {
      owner: owner,
      identifier: identifier,
      app: appOf(identifier) || (d.app === 'qadence' ? 'Qadence' : ''),
      title: str(d.title, 120) || str(meta.title, 120) || prettyId(identifier) || 'Playlist',
      description: str(d.description, 1000) || str(meta.description, 1000),
      image: image,
      cover: image || (owner && /^enjoymusic_playlist_/i.test(identifier) ? thumbPath(owner, identifier) : null),
      members: d.app === 'qadence' && Array.isArray(d.members) ? d.members.filter(function (m) { return U.isStr(m, 64) && m; }).slice(0, 20) : [],
      updated: +d.updated || Date.parse(d.publishedDate || '') || res.updated || res.created || 0,
      tracks: list.map(songRef).filter(Boolean).slice(0, 1000)
    };
  }

  /* The shared body. o: { title, description, tracks, image?, publishedAt?, extra? } (extra: app-specific fields) */
  function buildPlaylist(o) {
    o = o || {};
    var songs = (o.tracks || []).map(songRef).filter(Boolean).map(function (t) {
      return { name: t.name, publisher: t.name, service: 'AUDIO', identifier: t.identifier, title: t.title, artist: t.artist, author: t.artist };
    });
    var d = { title: str(o.title, 120), description: str(o.description, 1000), publishedDate: new Date(o.publishedAt || Date.now()).toISOString(), songs: songs };
    if (typeof o.image === 'string' && IMG.test(o.image)) d.image = o.image;
    if (U.isObj(o.extra)) Object.keys(o.extra).forEach(function (k) { if (!(k in d)) d[k] = o.extra[k]; });
    if (!d.title) throw K.error('INVALID', 'A playlist needs a title');
    if (!songs.length) throw K.error('INVALID', 'A playlist needs at least one song');
    if (U.b64utf8(JSON.stringify(d)).length > 1024 * 1024) throw K.error('INVALID', 'Playlist too large; split it');
    return d;
  }

  /* Publish under PLAYLIST. o: buildPlaylist fields + { id, prefix = 'qadence_playlist_', name? }. Resolves the identifier. */
  async function publishPlaylist(o) {
    var identifier = (o.prefix || 'qadence_playlist_') + String(o.id || U.randomId(10));
    if (!/^[A-Za-z0-9_\-.]+$/.test(identifier) || identifier.length > Q.MAX_IDENTIFIER) throw K.error('INVALID', 'Bad playlist identifier: ' + identifier);
    var d = buildPlaylist(o);
    await Q.publish({ service: 'PLAYLIST', identifier: identifier, name: o.name, data: d, title: d.title.slice(0, 55),
      description: (d.description || d.songs.length + ' songs').slice(0, 240) });
    return identifier;
  }

  /* Search rows across prefixes (default: all formats), newest first. opts: { prefixes, limit, names, query } */
  async function searchPlaylists(opts) {
    opts = opts || {};
    var prefixes = opts.prefixes || PLAYLIST_PREFIXES;
    var lists = await Promise.all(prefixes.map(function (prefix) {
      var p = { service: 'PLAYLIST', identifier: prefix, prefix: true, limit: opts.limit || 30, includeMetadata: true, reverse: true };
      if (opts.names) p.names = opts.names;
      if (opts.query) p.query = opts.query;
      return Q.search(p).then(function (rows) {
        return rows.filter(function (r) { return r && r.name && String(r.identifier || '').indexOf(prefix) === 0; });
      }).catch(function () { return []; });
    }));
    var seen = new Set(), out = [];
    lists.forEach(function (rows) { rows.forEach(function (r) { var k = r.name + '/' + r.identifier; if (!seen.has(k)) { seen.add(k); out.push(r); } }); });
    return out.sort(function (a, b) { return (b.updated || b.created || 0) - (a.updated || a.created || 0); });
  }

  /* Load one playlist: a search row, or (name, identifier). Old Qadence ids (qadence-pl-*) are read from JSON. */
  async function loadPlaylist(rowOrName, identifier) {
    var row = U.isObj(rowOrName) ? rowOrName : { name: rowOrName, identifier: identifier };
    var service = /^qadence-pl-/.test(row.identifier) ? 'JSON' : 'PLAYLIST';
    return Q.read(Object.assign({ service: service }, row), parsePlaylist);
  }

  /* ---------- Playing ---------- */
  function audioPath(t) { return '/arbitrary/AUDIO/' + U.enc(t.name) + '/' + U.enc(t.identifier); }

  async function rawStatus(service, name, identifier) {
    var path = '/arbitrary/resource/status/' + U.enc(service) + '/' + U.enc(name) + '/' + U.enc(identifier) + '?build=true';
    try { return await B.api(path, 15000); }
    catch (e) {
      // detect() ran while the node was still waking up (Qortal GO connecting): the file comes from the same address, so ask there
      if (e && e.code === 'NO_API' && typeof fetch === 'function') { var st = await directJson(path); if (st && st.status) return st; }
      if (!B.canWrite) return null;
      try { return await B.request({ action: 'GET_QDN_RESOURCE_STATUS', service: service, name: name, identifier: identifier, build: true }, 15000); }
      catch (e2) { return null; }
    }
  }

  async function directJson(path) {
    var c = typeof AbortController === 'function' ? new AbortController() : null, timer = c && setTimeout(function () { c.abort(); }, 15000);
    try { var r = await fetch(path, c ? { signal: c.signal } : undefined), d = r.ok ? JSON.parse(await r.text()) : null; return U.isObj(d) ? d : null; }
    catch (e) { return null; }
    finally { clearTimeout(timer); }
  }

  /* Some nodes send no percentLoaded: count the chunks instead. */
  function nodeStep(st) {
    var n = +st.localChunkCount, all = +st.totalChunkCount, p = typeof st.percentLoaded === 'number' ? st.percentLoaded : all > 0 && n >= 0 ? n / all * 100 : null;
    return { step: 'node', percent: p === null || !isFinite(p) ? null : Math.max(0, Math.min(100, p)), loaded: n >= 0 ? n : null, total: all > 0 ? all : null, status: st.status };
  }

  /* While the player waits for its first data: say how far it is. If the node is in fact still fetching (its status could
   * not be read before), report that. Returns a function that ends it. */
  function watchStart(el, t, opts) {
    if (!opts || !opts.onStep) return function () {};
    var over = false;
    (async function () {
      while (!over && !(opts.signal && opts.signal.aborted)) {
        var st = await rawStatus('AUDIO', t.name, t.identifier), at = 0, d = +el.duration;
        if (over) return;
        if (st && st.status && st.status !== 'READY') opts.onStep(nodeStep(st));
        else {
          try { if (el.buffered && el.buffered.length) at = el.buffered.end(el.buffered.length - 1); } catch (e) { at = 0; }
          opts.onStep({ step: 'buffer', percent: d > 0 && isFinite(d) ? Math.min(100, at / d * 100) : null, loaded: at, total: d > 0 && isFinite(d) ? d : null, status: 'READY' });
        }
        await U.sleep(opts.poll || 1500);
      }
    })();
    return function () { over = true; };
  }

  /* Wait until the node has built the file. Gives up after `stall` ms without progress (default 90 s, at most `max`).
   * opts: { onProgress(percent, status), onStep(step), signal, stall, max, size (bytes, if known) }. Resolves the
   * playable path; rejects UNAVAILABLE / ABORTED. onStep gets { step, percent, loaded, total, status }, percent is null while unknown:
   *   'node'     the node fetches the file (loaded/total in chunks)
   *   'buffer'   the player loads the start (loaded/total in seconds)      only from play()
   *   'download' the whole file is loaded because of a wrong file type (loaded/total in bytes)   only from play() */
  async function ready(t, opts) {
    opts = opts || {};
    var t0 = Date.now(), last = Date.now(), mark = '';
    var stall = opts.stall || 90000, max = opts.max || 20 * 60000;
    while (Date.now() - t0 < max && Date.now() - last < stall) {
      if (opts.signal && opts.signal.aborted) throw K.error('ABORTED', 'Cancelled');
      var st = await rawStatus('AUDIO', t.name, t.identifier);
      var s = st && st.status;
      if (!s || s === 'READY') return audioPath(t);
      if (GONE.indexOf(s) >= 0) throw K.error('UNAVAILABLE', 'Audio not available: ' + s);
      var m = s + '|' + (st.localChunkCount || 0);
      if (m !== mark) { mark = m; last = Date.now(); }
      if (opts.onProgress && typeof st.percentLoaded === 'number') opts.onProgress(Math.round(st.percentLoaded), s);
      if (opts.onStep) opts.onStep(nodeStep(st));
      await U.sleep(opts.poll || 1500);
    }
    throw K.error('UNAVAILABLE', 'Audio did not become ready');
  }

  /* Detected audio MIME type when the stored file name does not say so (Mix.png), else null. */
  async function mimeFix(t) {
    try {
      var path = '/arbitrary/resource/properties/AUDIO/' + U.enc(t.name) + '/' + U.enc(t.identifier), p;
      try { p = await B.api(path, 30000); } catch (e) { if (!e || e.code !== 'NO_API' || typeof fetch !== 'function') throw e; p = await directJson(path); }
      if (!U.isObj(p) || !/^audio\//i.test(p.mimeType || '') || AUDIO_EXT.test(p.filename || '')) return null;
      return p.mimeType;
    } catch (e) { return null; }
  }

  var held = null; // keep a single big Blob alive
  async function blobUrl(t, type, opts) {
    opts = opts || {};
    var r = await fetch(audioPath(t), opts.signal ? { signal: opts.signal } : undefined);
    if (!r.ok) throw K.error('UNAVAILABLE', 'HTTP ' + r.status);
    var parts = [], total = +(r.headers && r.headers.get && r.headers.get('content-length')) || +opts.size || 0;
    if (opts.onStep && r.body && r.body.getReader) {
      var reader = r.body.getReader(), got = 0, told = 0;
      for (;;) {
        var c = await reader.read();
        if (c.done) break;
        parts.push(c.value); got += c.value.length;
        if (Date.now() - told > 250) { told = Date.now(); opts.onStep({ step: 'download', percent: total ? Math.min(100, got / total * 100) : null, loaded: got, total: total || null, status: 'READY' }); }
      }
    } else parts.push(await r.blob());
    var u = URL.createObjectURL(new Blob(parts, { type: type }));
    if (held) URL.revokeObjectURL(held);
    held = u;
    return u;
  }

  /* Rejects once a pending play() is hopeless: the stored file type is no audio and nothing has started after `wait` ms
   * (some players neither start nor fail then). Asks the node only in that case. */
  function stuck(el, t, wait, over) {
    return new Promise(function (_, no) {
      setTimeout(function () {
        if (over()) return;
        mimeFix(t).then(function (type) { if (type && !over() && !(el.readyState > 2)) no(new Error('stuck')); });
      }, wait);
    });
  }

  /* Play a track in an <audio> element: wait for the node, set src, play; on an unsupported source retry with a typed
   * Blob. opts as for ready(). A browser autoplay block rejects with code DECLINED (start again from a tap). */
  async function play(el, t, opts) {
    var url = await ready(t, opts);
    el.src = url;
    var end = watchStart(el, t, opts), settled = false;
    try { await Promise.race([el.play(), stuck(el, t, (opts && opts.patience) || 6000, function () { return settled; })]); settled = true; end(); return url; }
    catch (e) {
      settled = true; end();
      if (e && e.name === 'NotAllowedError') throw K.error('DECLINED', 'Playback needs a tap');
      var type = await mimeFix(t);
      if (!type) throw K.error('UNAVAILABLE', 'Audio format not playable here');
      var bu = await blobUrl(t, type, opts);
      el.src = bu;
      try { await el.play(); } catch (e2) { throw K.error(e2 && e2.name === 'NotAllowedError' ? 'DECLINED' : 'UNAVAILABLE', String(e2 && e2.message || e2)); }
      return bu;
    }
  }

  /* ---------- Streaming MP3s piece by piece ----------
   * For files a player refuses because of their file name (Mix.png), and for phones: only the piece being heard and the next
   * ones are in memory. Reads byte ranges, cuts them at MP3 frames and joins them without a gap through Web Audio. */

  /* Frame header at i -> { len, samples, rate, key } or null */
  var KBPS = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
  var HZ = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  function frameAt(b, i) {
    if (i + 4 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xE6) !== 0xE2) return null; // sync, layer III
    var v = (b[i + 1] >> 3) & 3, br = b[i + 2] >> 4, sr = (b[i + 2] >> 2) & 3;
    if (v === 1 || !br || br === 15 || sr === 3) return null;
    var rate = HZ[v][sr], samples = v === 3 ? 1152 : 576;
    return { len: Math.floor(samples / 8 * KBPS[v === 3 ? 3 : 2][br] * 1000 / rate) + ((b[i + 2] >> 1) & 1), samples: samples, rate: rate, key: v + '/' + sr };
  }
  function isInfoFrame(b, i, len) { // Xing/Info/VBRI: describes the file, holds no sound
    for (var k = i + 4; k < Math.min(i + 40, i + len - 4, b.length - 4); k++) {
      var w = String.fromCharCode(b[k], b[k + 1], b[k + 2], b[k + 3]);
      if (w === 'Xing' || w === 'Info' || w === 'VBRI') return true;
    }
    return false;
  }
  /* Offsets of all complete frames in the bytes. Three in a row prove a start, so pictures in tags are not mistaken for sound. */
  function mp3Frames(b) {
    var at = [], i = 0, key = '', sure = false, f, g, h, rate = 0, samples = 0;
    while (i + 4 <= b.length) {
      f = frameAt(b, i);
      if (f && (key && f.key !== key)) f = null;
      if (f && !sure) {
        g = frameAt(b, i + f.len); h = g && frameAt(b, i + f.len + g.len);
        if (!g || !h || g.key !== f.key || h.key !== f.key) f = null;
      }
      if (!f) { sure = false; i++; continue; }
      if (i + f.len > b.length) break;
      if (at.length || !isInfoFrame(b, i, f.len)) at.push(i);
      sure = true; key = f.key; rate = f.rate; samples = f.samples; i += f.len;
    }
    return { at: at, end: i, rate: rate, seconds: rate ? samples / rate : 0 };
  }

  async function bytes(url, a, b, signal) {
    var r = await fetch(url, { headers: { Range: 'bytes=' + a + '-' + b }, signal: signal });
    if (r.status !== 206) {
      try { if (r.body && r.body.cancel) r.body.cancel(); } catch (e) { /* already closed */ }
      throw K.error(r.ok ? 'UNSUPPORTED' : 'UNAVAILABLE', r.ok ? 'The node does not serve byte ranges' : 'HTTP ' + r.status);
    }
    var m = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '');
    return { data: new Uint8Array(await r.arrayBuffer()), total: m ? +m[1] : 0 };
  }

  /* Play an MP3 of any size into a Web Audio node. ctx: running AudioContext (create or resume it in the tap), out: node to
   * play into. opts: as for ready() plus { loop, piece = 1 MB, ahead = 40 (seconds kept ready), onEnd, onStall(waiting),
   * onError }.
   * Resolves once sound is scheduled: { pause(), resume(), stop(), position, paused, waiting }.
   * Rejects UNSUPPORTED when the file is no MP3 or the node serves no ranges; fall back to play() then. */
  async function stream(ctx, out, t, opts) {
    opts = opts || {};
    var LEAD = 10, SKIP = 6, FADE = 2;                       // frames: pieces overlap, so the decoder has settled at the seam
    var PIECE = opts.piece || 1048576, AHEAD = opts.ahead || 40, FIRST = Math.min(PIECE, 393216);
    var url = await ready(t, opts), own = typeof AbortController === 'function' ? new AbortController() : null;
    var list = [], next = 0, total = 0, tag = 0, clock = 0, t0 = 0, held = 0, paused = false, over = false, busy = false, waiting = false, done = false, timer = 0, fails = 0, retryAt = 0;
    if (opts.signal) opts.signal.addEventListener('abort', stop);
    function pos() { return paused ? held : Math.max(0, ctx.currentTime - t0); }

    /* fetch and decode the piece at `next`; clock is the time of its first new frame */
    async function load() {
      var from = next, first = from === 0, got, fr;
      if (!total) { // the node does not shorten a range at the end of the file, it breaks off: so ask for the size first
        got = await bytes(url, 0, 9, own && own.signal);
        var d = got.data;
        total = got.total;
        if (!total) throw K.error('UNSUPPORTED', 'The node does not tell the file size');
        if (d[0] === 0x49 && d[1] === 0x44 && d[2] === 0x33) tag = 10 + ((d[6] & 127) << 21 | (d[7] & 127) << 14 | (d[8] & 127) << 7 | (d[9] & 127)); // ID3, often with a cover
      }
      if (first) from = tag;
      if (from >= total - 4) { if (first) throw K.error('UNSUPPORTED', 'No MP3 data found'); return { last: true, buffer: null }; }
      got = await bytes(url, from, Math.min(from + (first ? FIRST : PIECE), total) - 1, own && own.signal);
      fr = mp3Frames(got.data);
      var last = from + got.data.length >= total;
      if (fr.at.length < LEAD * 3) {
        if (first) throw K.error('UNSUPPORTED', 'No MP3 data found');
        return { last: true, buffer: null };
      }
      var cut = got.data.slice(fr.at[0], fr.end), lead = first ? 0 : LEAD;
      var buffer = await new Promise(function (yes, no) { // callback form: older Safari returns no promise
        var p = ctx.decodeAudioData(cut.buffer, yes, function (e) { no(e || new Error('decode')); });
        if (p && p.catch) p.catch(function () {});
      });
      return { buffer: buffer, last: last, first: first, start: clock - lead * fr.seconds, frame: fr.seconds, frames: fr.at.length, next: from + fr.at[fr.at.length - LEAD] };
    }

    function schedule(p) {
      var f = p.frame, end = p.start + Math.min(p.buffer.duration, p.frames * f), from = p.start + (p.first ? 0 : SKIP * f);
      var fadeOut = p.last ? end : p.start + (p.frames - LEAD + SKIP) * f, at = Math.max(from, pos());
      p.until = p.last ? end : fadeOut;
      if (at >= p.until) return;
      var n = ctx.createBufferSource(), g = ctx.createGain(), when = t0 + at;
      n.buffer = p.buffer; n.connect(g); g.connect(out);
      // the value too, not only the event: rounding may start the sound a sample before it, and that is a click
      if (!p.first && at <= from + 0.001) { g.gain.value = 0; g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(1, when + FADE * f); }
      if (!p.last) { g.gain.setValueAtTime(1, Math.max(when, t0 + fadeOut)); g.gain.linearRampToValueAtTime(0, t0 + fadeOut + FADE * f); }
      n.start(when, at - p.start); n.stop(t0 + (p.last ? end : fadeOut + FADE * f));
      p.node = n; p.gain = g;
    }
    function drop(p) { if (!p.node) return; try { p.node.stop(); } catch (e) { /* not started */ } p.node.disconnect(); p.gain.disconnect(); p.node = null; }
    function wait(v) { if (waiting !== v) { waiting = v; if (opts.onStall) opts.onStall(v); } }

    async function more() {
      if (busy || over || done) return;
      busy = true;
      try {
        var p = await load();
        if (over) return;
        fails = 0;
        if (p.buffer) {
          // came too late: move the timeline so that nothing is skipped
          if (!paused && list.length && list[list.length - 1].until < pos()) t0 = ctx.currentTime + 0.08 - list[list.length - 1].until;
          list.push(p);
          clock = p.start + p.frames * p.frame;
          if (!paused && t0) schedule(p); else p.until = p.start + (p.last ? p.frames : p.frames - LEAD + SKIP) * p.frame;
          next = p.next;
        }
        if (p.last) { if (opts.loop) next = 0; else done = true; }
        wait(false);
      } catch (e) {
        if (over || !list.length) throw e;
        fails++; retryAt = Date.now() + Math.min(15, Math.pow(2, fails)) * 1000; // network hiccup: try again, less and less often
        if (fails > 6) { stop(); if (opts.onError) opts.onError(e); }
      } finally { busy = false; }
    }
    function tick() {
      if (over) return;
      var now = pos(), tail = list[list.length - 1];
      while (list.length > 1 && list[0].until < now - 1) drop(list.shift());
      if (!paused && tail && tail.until < now) {
        if (done) { stop(); if (opts.onEnd) opts.onEnd(); return; }
        wait(true);
      }
      if (!done && tail && tail.until - now < AHEAD && Date.now() >= retryAt) more().catch(function () {});
    }
    function stop() {
      if (over) return;
      over = true; clearInterval(timer);
      if (own) own.abort();
      if (opts.signal) opts.signal.removeEventListener('abort', stop);
      list.forEach(drop); list = [];
    }
    if (opts.onStep) opts.onStep({ step: 'buffer', percent: null, loaded: 0, total: null, status: 'READY' });
    try { await more(); } catch (e) { stop(); throw e && e.code ? e : K.error(e && e.name === 'AbortError' ? 'ABORTED' : 'UNSUPPORTED', String(e && e.message || e)); }
    if (over) throw K.error('ABORTED', 'Cancelled');
    t0 = ctx.currentTime + 0.06;
    list.forEach(schedule);
    timer = setInterval(tick, 500);
    tick();
    return {
      pause: function () { if (paused || over) return; held = pos(); paused = true; list.forEach(drop); },
      resume: function () { if (!paused || over) return; t0 = ctx.currentTime + 0.03 - held; paused = false; list.forEach(schedule); tick(); },
      stop: stop,
      get position() { return pos(); },
      get paused() { return paused; },
      get waiting() { return waiting; },
      get pieces() { return list.length; }
    };
  }

  /* ---------- Where long tracks were left (DJ mixes) ----------
   * Local only, per song (name/identifier), most recent `max` songs. Only tracks longer than `min` seconds; a position
   * in the first 15 s or the last 30 s counts as "start over". opts: { key (full localStorage key, default
   * <storagePrefix>music-pos), min = 600, max = 60, every = 5000 (ms between saves while playing) }
   *   var r = QKit.music.resumer({ key: 'myapp:music-pos' });
   *   r.attach(audioEl, function () { return currentTrack; });   // saves on timeupdate (throttled), pause; forgets on end
   *   var at = r.apply(audioEl, track);                          // after play() started: seeks, returns seconds or 0 */
  function resumer(opts) {
    opts = opts || {};
    var key = opts.key || (K.config.storagePrefix + 'music-pos');
    var min = opts.min != null ? opts.min : 600, max = opts.max || 60, every = opts.every || 5000;
    var id = function (t) { return t.name + '/' + t.identifier; };
    function ls() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }
    function load() { try { var s = ls(); var m = s ? JSON.parse(s.getItem(key) || '{}') : {}; return U.isObj(m) ? m : {}; } catch (e) { return {}; } }
    function store(m) { try { var s = ls(); if (s) s.setItem(key, JSON.stringify(m)); } catch (e) { /* unavailable or full */ } }
    function get(t) { var v = t && load()[id(t)]; return v && v.s > 0 ? v.s : 0; }
    function forget(t) { if (!t) return; var m = load(); if (m[id(t)]) { delete m[id(t)]; store(m); } }
    function save(t, seconds, duration) {
      if (!t || !(duration > min)) return;
      var m = load(), s = Math.floor(seconds);
      if (!(s >= 15) || s > duration - 30) delete m[id(t)];
      else m[id(t)] = { s: s, at: Date.now() };
      var keys = Object.keys(m);
      if (keys.length > max) keys.sort(function (a, b) { return m[a].at - m[b].at; }).slice(0, keys.length - max).forEach(function (k) { delete m[k]; });
      store(m);
    }
    function attach(el, current) {
      var last = 0;
      var tick = function (force) {
        var t = current();
        if (!t || !el.src) return;
        if (!force && Date.now() - last < every) return;
        last = Date.now();
        save(t, el.currentTime, el.duration);
      };
      var onTime = function () { tick(false); }, onPause = function () { tick(true); }, onEnd = function () { forget(current()); };
      el.addEventListener('timeupdate', onTime); el.addEventListener('pause', onPause); el.addEventListener('ended', onEnd);
      return function detach() { el.removeEventListener('timeupdate', onTime); el.removeEventListener('pause', onPause); el.removeEventListener('ended', onEnd); };
    }
    function apply(el, t) {
      var at = get(t);
      if (!at || (el.duration && at >= el.duration - 30)) return 0;
      try { el.currentTime = at; return at; } catch (e) { return 0; }
    }
    return { get: get, save: save, forget: forget, attach: attach, apply: apply, remember: function (el, t) { if (t && el.src) save(t, el.currentTime, el.duration); } };
  }

  /* ---------- Qadence library (private) ----------
   * Qadence keeps playlists and likes encrypted on the user's name (DOCUMENT_PRIVATE qadence_lib, for the user's own key).
   * Any app of the same user can read it, e.g. to offer "your Qadence playlists" in Fascicle. Needs the Hub (decrypt
   * dialog on first use). Resolves { savedAt, playlists: [parsed], liked: [{ name, identifier }] } or null. */
  async function qadenceLibrary(name) {
    if (!B.canWrite) throw K.error('NO_BRIDGE', 'Reading the private library needs the Qortal UI');
    var n = name || (K.identity ? K.identity.requireName() : null);
    if (!n) throw K.error('NO_NAME', 'No name');
    var enc = null;
    try {
      var txt = await B.api('/arbitrary/DOCUMENT_PRIVATE/' + U.enc(n) + '/' + LIB_ID + '?encoding=base64', 60000);
      if (typeof txt === 'string' && /^[A-Za-z0-9+/=\s]{16,}$/.test(txt.trim())) enc = txt.trim();
    } catch (e) {
      if (e.code === 'HTTP' && e.status === 404) return null;
    }
    if (!enc) {
      try { var x = await B.request({ action: 'FETCH_QDN_RESOURCE', name: n, service: 'DOCUMENT_PRIVATE', identifier: LIB_ID, encoding: 'base64' }, 90000); enc = str(typeof x === 'string' ? x : x && x.data, 1e9); }
      catch (e) { return null; }
    }
    if (!enc) return null;
    var dec = await K.crypto.decrypt(enc);
    var s = str(typeof dec === 'string' ? dec : dec && dec.data, 1e9);
    var d = json(s.charAt(0) === '{' ? s : U.utf8b64(s));
    if (!U.isObj(d) || d.app !== 'qadence' || d.kind !== 'library') return null;
    return {
      savedAt: +d.savedAt || 0,
      playlists: (Array.isArray(d.playlists) ? d.playlists : []).map(function (p) {
        var pl = parsePlaylist({ app: 'qadence', title: U.isObj(p) ? p.title : '', tracks: U.isObj(p) ? p.tracks : null, members: U.isObj(p) ? p.members : [] }, {});
        if (pl) { pl.id = str(p.id, 16); pl.app = 'Qadence'; pl.updated = +p.updated || 0; }
        return pl;
      }).filter(Boolean),
      liked: (Array.isArray(d.liked) ? d.liked : []).map(function (k) {
        var i = String(k).indexOf('/'); return i > 0 ? { name: String(k).slice(0, i), identifier: String(k).slice(i + 1) } : null;
      }).filter(Boolean)
    };
  }

  /* ---------- Listening together (open format) ----------
   * One small object describes "this song, at this point, at this moment": { v: 1, app, name, identifier, title,
   * artist, pos (seconds), at (ms epoch when pos was true), playing, from (sender's name or '') }.
   * Today it travels as a link (listen-along: the receiver jumps to where the sender is now). A live jam later sends
   * the same object over a real-time channel (MoQ / private channels in the Hub, see REFERENZ.md) — only the
   * transport changes, so apps that read the link already speak the jam format.
   *   var s = QKit.music.jamState({ track, pos: audio.currentTime, playing: !audio.paused, from: me });
   *   var link = 'qortal://APP/Qadence?jam=' + QKit.music.jamEncode(s);
   *   var got = QKit.music.jamDecode(param);  // validated object or null
   *   audio.currentTime = QKit.music.jamPosition(got); // where the sender is *now* */
  function b64url(s) { return U.b64utf8 ? U.b64utf8(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : ''; }
  function unb64url(s) {
    var t = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    return U.utf8b64 ? U.utf8b64(t) : '';
  }
  function jamState(o) {
    o = o || {};
    var r = songRef(o.track || o);
    if (!r) return null;
    var pos = Math.max(0, Math.floor(+o.pos || 0));
    return { v: 1, app: str(o.app, 40) || 'qadence', name: r.name, identifier: r.identifier, title: str(r.title, 120),
      artist: str(r.artist, 80), pos: pos, at: +o.at || Date.now(), playing: o.playing !== false, from: str(o.from, 40) };
  }
  function jamEncode(s) { var j = jamState(s); return j ? b64url(JSON.stringify(j)) : ''; }
  function jamDecode(param) {
    if (!param || String(param).length > 2000) return null;
    var d;
    try { d = typeof param === 'object' ? param : JSON.parse(unb64url(param)); } catch (e) { return null; }
    if (!U.isObj(d) || d.v !== 1) return null;
    var r = songRef(d);
    if (!r || /[\u0000-\u001f\/]/.test(r.name + r.identifier)) return null;
    var at = +d.at;
    return { v: 1, app: str(d.app, 40), name: r.name, identifier: r.identifier, title: str(d.title, 120) || r.title,
      artist: str(d.artist, 80) || r.artist, pos: Math.max(0, Math.floor(+d.pos || 0)), at: at > 0 ? at : 0,
      playing: d.playing !== false, from: str(d.from, 40) };
  }
  /* Where the sender is now: pos plus the time since `at` while playing. Links older than maxAge (default 6 h) start
   * where they were shared instead, so an old link does not land somewhere random. Never beyond duration - 5 s. */
  function jamPosition(s, now, duration, maxAge) {
    if (!s) return 0;
    var age = ((now || Date.now()) - (s.at || 0)) / 1000;
    var p = s.pos;
    if (s.playing && s.at && age > 0 && age < (maxAge || 6 * 3600)) p += age;
    if (duration > 0 && p > duration - 5) p = s.pos < duration - 5 ? s.pos : 0;
    return Math.max(0, Math.floor(p));
  }

  K.music = {
    PLAYLIST_PREFIXES: PLAYLIST_PREFIXES, SONG_PREFIXES: SONG_PREFIXES,
    jamState: jamState, jamEncode: jamEncode, jamDecode: jamDecode, jamPosition: jamPosition,
    appOf: appOf, prettyId: prettyId, songRef: songRef,
    parsePlaylist: parsePlaylist, buildPlaylist: buildPlaylist, publishPlaylist: publishPlaylist,
    searchPlaylists: searchPlaylists, loadPlaylist: loadPlaylist,
    audioPath: audioPath, ready: ready, mimeFix: mimeFix, blobUrl: blobUrl, play: play, mp3Frames: mp3Frames, stream: stream,
    resumer: resumer,
    qadenceLibrary: qadenceLibrary
  };
})(QKit);
