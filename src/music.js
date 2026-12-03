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
 * refuse that, so play() falls back to a Blob with the detected audio type. */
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
    try { return await B.api('/arbitrary/resource/status/' + U.enc(service) + '/' + U.enc(name) + '/' + U.enc(identifier) + '?build=true', 15000); }
    catch (e) {
      if (!B.canWrite) return null;
      try { return await B.request({ action: 'GET_QDN_RESOURCE_STATUS', service: service, name: name, identifier: identifier, build: true }, 15000); }
      catch (e2) { return null; }
    }
  }

  /* Wait until the node has built the file. Gives up after `stall` ms without progress (default 90 s, at most `max`).
   * opts: { onProgress(percent, status), signal, stall, max }. Resolves the playable path; rejects UNAVAILABLE / ABORTED. */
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
      await U.sleep(opts.poll || 1500);
    }
    throw K.error('UNAVAILABLE', 'Audio did not become ready');
  }

  /* Detected audio MIME type when the stored file name does not say so (Mix.png), else null. */
  async function mimeFix(t) {
    try {
      var p = await B.api('/arbitrary/resource/properties/AUDIO/' + U.enc(t.name) + '/' + U.enc(t.identifier), 30000);
      if (!U.isObj(p) || !/^audio\//i.test(p.mimeType || '') || AUDIO_EXT.test(p.filename || '')) return null;
      return p.mimeType;
    } catch (e) { return null; }
  }

  var held = null; // keep a single big Blob alive
  async function blobUrl(t, type) {
    var r = await fetch(audioPath(t));
    if (!r.ok) throw K.error('UNAVAILABLE', 'HTTP ' + r.status);
    var u = URL.createObjectURL(new Blob([await r.blob()], { type: type }));
    if (held) URL.revokeObjectURL(held);
    held = u;
    return u;
  }

  /* Play a track in an <audio> element: wait for the node, set src, play; on an unsupported source retry with a typed
   * Blob. opts as for ready(). A browser autoplay block rejects with code DECLINED (start again from a tap). */
  async function play(el, t, opts) {
    var url = await ready(t, opts);
    el.src = url;
    try { await el.play(); return url; }
    catch (e) {
      if (e && e.name === 'NotAllowedError') throw K.error('DECLINED', 'Playback needs a tap');
      var type = await mimeFix(t);
      if (!type) throw K.error('UNAVAILABLE', 'Audio format not playable here');
      var bu = await blobUrl(t, type);
      el.src = bu;
      try { await el.play(); } catch (e2) { throw K.error(e2 && e2.name === 'NotAllowedError' ? 'DECLINED' : 'UNAVAILABLE', String(e2 && e2.message || e2)); }
      return bu;
    }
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
    audioPath: audioPath, ready: ready, mimeFix: mimeFix, blobUrl: blobUrl, play: play,
    resumer: resumer,
    qadenceLibrary: qadenceLibrary
  };
})(QKit);
