/* ---- video.js ---- */
/* Video on QDN: fitting a video under an upload limit with as little quality loss as possible, and publishing it in the
 * format Q-Tube reads (so it shows up there and in every app that reads Q-Tube videos).
 *
 * Limits, checked in the source code (Dec 2026):
 *   Qortal Core  service VIDEO has no own limit, every resource is capped at 2 GiB (ArbitraryDataFile.MAX_FILE_SIZE);
 *                ATTACHMENT 50 MiB, QCHAT_ATTACHMENT 1 MiB (Service.java)
 *   Q-Tube       videoMaxSize = 2 GB, maxSize = 2 GiB - 1 byte (constants/Misc.ts); rejects HEVC and MKV files
 *
 * plan() only decides – it never touches a file. Encoding is the app's job (WebCodecs or anything else).
 * Bitrates are in bits per second, sizes in bytes. "Equivalent" bitrates are expressed in H.264 terms: a codec that
 * needs half the bits for the same picture has efficiency 2. */
(function (K) {
  'use strict';
  var U = K.util;

  var MiB = 1024 * 1024, GiB = 1024 * MiB;
  var LIMITS = { QTUBE: 2 * GiB - 1, QORTAL_MAX: 2 * GiB, ATTACHMENT: 50 * MiB, QCHAT_ATTACHMENT: MiB };

  /* Short side of the frame (so portrait videos are treated like landscape ones) */
  var LADDER = [2160, 1440, 1080, 720, 540, 480, 360, 240];
  /* YouTube's recommended SDR upload bitrates for 24–30 fps, H.264 (Mbit/s). Above that, extra bits buy nothing visible. */
  var REF = [[2160, 40], [1440, 16], [1080, 8], [720, 5], [480, 2.5], [360, 1], [240, 0.6]];
  /* Relative efficiency compared with H.264 at the same visual quality (conservative values for hardware encoders) */
  var EFF = { avc: 1, hevc: 1.6, vp9: 1.5, av1: 1.9, vp8: 1.05, mpeg4: 0.8, mpeg2: 0.6 };
  /* Below this many bits per pixel and frame the picture visibly breaks up – then a smaller frame looks better */
  var MIN_BPP = { avc: 0.055, hevc: 0.035, vp9: 0.037, av1: 0.03, vp8: 0.05 };
  var PLAY_CONTAINERS = ['mp4'];                 // what Q-Tube and every player (incl. iOS) takes without trouble
  var PLAY_VIDEO = ['avc'];
  var PLAY_AUDIO = ['aac', 'mp3'];

  function num(v) { v = +v; return isFinite(v) && v > 0 ? v : 0; }
  function short(w, h) { return Math.min(w, h); }
  function even(n) { n = Math.round(n); return Math.max(2, n - (n % 2)); }

  /* Reference bitrate (H.264, bit/s) for a frame size and frame rate, interpolated between the ladder steps */
  function refBitrate(width, height, fps) {
    var s = short(width, height), r;
    if (s >= REF[0][0]) r = REF[0][1] * s / REF[0][0];
    else if (s <= REF[REF.length - 1][0]) r = REF[REF.length - 1][1] * s / REF[REF.length - 1][0];
    else for (var i = 0; i < REF.length - 1; i++) {
      var a = REF[i], b = REF[i + 1];
      if (s <= a[0] && s >= b[0]) { r = b[1] + (a[1] - b[1]) * (s - b[0]) / (a[0] - b[0]); break; }
    }
    var f = num(fps) || 30;
    return r * 1e6 * (f > 31 ? 1.5 : f < 20 ? 0.75 : 1);
  }

  /* Frame size scaled so the short side is `target`, aspect kept, both even */
  function scaleTo(width, height, target) {
    var s = short(width, height);
    if (target >= s) return { width: even(width), height: even(height) };
    var k = target / s;
    return { width: even(width * k), height: even(height * k) };
  }

  function bpp(bitrate, width, height, fps) { return bitrate / (width * height * (num(fps) || 30)); }

  /* Quality label from how close the equivalent bitrate comes to YouTube's upload recommendation */
  function grade(bitrate, codec, width, height, fps) {
    var ratio = bitrate * (EFF[codec] || 1) / refBitrate(width, height, fps);
    return ratio >= 0.9 ? 'excellent' : ratio >= 0.55 ? 'high' : ratio >= 0.32 ? 'good' : ratio >= 0.18 ? 'ok' : 'low';
  }

  /* Normalize codec names from containers/WebCodecs: 'avc1.64001f' -> 'avc', 'mp4a.40.2' -> 'aac', 'hvc1' -> 'hevc' */
  function codecOf(s) {
    s = String(s || '').toLowerCase();
    if (/^(avc|h264|h\.264)/.test(s)) return 'avc';
    if (/^(hvc|hev|hevc|h265|h\.265)/.test(s)) return 'hevc';
    if (/^(vp09|vp9)/.test(s)) return 'vp9';
    if (/^(vp08|vp8)/.test(s)) return 'vp8';
    if (/^(av01|av1)/.test(s)) return 'av1';
    if (/^(mp4a\.40|aac)/.test(s)) return 'aac';
    if (/^(mp4a\.6b|mp4a\.69|mp3)/.test(s)) return 'mp3';
    if (/^opus/.test(s)) return 'opus';
    if (/^(vorbis)/.test(s)) return 'vorbis';
    if (/^(ac-?3|ec-?3|eac3)/.test(s)) return 'ac3';
    if (/^flac/.test(s)) return 'flac';
    if (/^(pcm|lpcm|ulaw|alaw)/.test(s)) return 'pcm';
    if (/^(prores|ap4|apcn|apch|apcs|apco)/.test(s)) return 'prores';
    return s.split('.')[0];
  }

  /* Decide what to do with a video.
   * src:  { size, duration, width, height, fps, videoCodec, videoBitrate?, audioCodec?, audioBitrate?, container, hdr? }
   *       container: 'mp4' | 'mov' | 'mkv' | 'webm' | …  (lowercase)
   * opts: { limit (bytes, default Q-Tube), codec: 'avc' | 'av1' | 'vp9' | 'hevc' (output, default 'avc'),
   *         slim: also shrink a fitting file when that costs nothing visible, maxShort: cap the short side,
   *         audioBitrate (default 160 kbit/s), margin (share of the limit to aim for, default 0.96),
   *         videoBitrate: force a video bitrate (used for a retry) }
   * Returns { action: 'keep' | 'remux' | 'encode', reasons: [...], width, height, fps, codec, videoBitrate, audio:
   *   'copy' | 'encode' | 'none', audioBitrate, estSize, grade, scaled, warnings: [...], slimSize } */
  function plan(src, opts) {
    src = src || {}; opts = opts || {};
    var limit = num(opts.limit) || LIMITS.QTUBE;
    var out = opts.codec || 'avc';
    var margin = opts.margin || 0.96;
    var size = num(src.size), dur = num(src.duration), w = num(src.width), h = num(src.height);
    if (!dur || !w || !h) throw K.error('INVALID', 'Video needs duration, width and height');
    var fps = Math.min(num(src.fps) || 30, 60);
    var vc = codecOf(src.videoCodec), ac = src.audioCodec ? codecOf(src.audioCodec) : '';
    var container = String(src.container || '').toLowerCase();
    var hasAudio = !!ac;
    var srcAudio = hasAudio ? (num(src.audioBitrate) || 128000) : 0;
    var srcVideo = num(src.videoBitrate) || Math.max(1, size * 8 / dur - srcAudio);
    var reasons = [], warnings = [];
    if (src.hdr) warnings.push('HDR');

    var fits = size > 0 && size <= limit;
    var videoOk = PLAY_VIDEO.indexOf(vc) >= 0 || (vc === out && out !== 'hevc');
    var audioOk = !hasAudio || PLAY_AUDIO.indexOf(ac) >= 0;
    var containerOk = PLAY_CONTAINERS.indexOf(container) >= 0;
    if (!fits) reasons.push('TOO_BIG');
    if (!videoOk) reasons.push('VIDEO_CODEC');
    if (!audioOk) reasons.push('AUDIO_CODEC');
    if (!containerOk) reasons.push('CONTAINER');

    var cap = opts.maxShort ? Math.min(opts.maxShort, short(w, h)) : short(w, h);
    var tooLarge = short(w, h) > cap;
    if (tooLarge) reasons.push('RESOLUTION');

    /* What the picture needs at most: the source itself (never better than the original) or YouTube level,
     * whichever is lower. "slim" stops at 1× the reference, otherwise 2× (to not touch already-good videos). */
    function wanted(width, height) {
      /* a smaller frame needs fewer bits, but less than proportionally (detail gets denser) */
      var srcEq = srcVideo * (EFF[vc] || 1) * Math.pow((width * height) / (w * h), 0.75);
      var capEq = refBitrate(width, height, fps) * (opts.slim ? 1 : 2);
      return Math.min(srcEq, capEq) / (EFF[out] || 1);
    }
    var slimFull = scaleTo(w, h, cap);
    var slimSize = Math.round((Math.min(srcVideo, refBitrate(slimFull.width, slimFull.height, fps) / (EFF[out] || 1)) + Math.min(srcAudio, 192000)) * dur / 8 * 1.01);

    var slimWorth = opts.slim && size > 0 && slimSize < size * 0.75;
    if (slimWorth) reasons.push('SLIM');

    var base = { reasons: reasons, warnings: warnings, fps: fps, limit: limit, slimSize: slimSize, srcVideoBitrate: Math.round(srcVideo) };

    if (!reasons.length) {
      return Object.assign(base, { action: 'keep', width: w, height: h, codec: vc, videoBitrate: Math.round(srcVideo),
        audio: hasAudio ? 'copy' : 'none', audioBitrate: srcAudio, estSize: size, grade: 'original', scaled: false });
    }
    if (fits && videoOk && !tooLarge && !slimWorth && !opts.videoBitrate) {
      /* only the wrapper (and maybe the sound) is wrong: copy the picture bit for bit */
      var reAudio = hasAudio && !audioOk;
      var aBr = reAudio ? (opts.audioBitrate || 160000) : srcAudio;
      var est = Math.round(size + (aBr - srcAudio) * dur / 8);
      if (est <= limit) return Object.assign(base, { action: 'remux', width: w, height: h, codec: vc, videoBitrate: Math.round(srcVideo),
        audio: hasAudio ? (reAudio ? 'encode' : 'copy') : 'none', audioBitrate: aBr, estSize: est, grade: 'original', scaled: false });
    }

    /* Re-encode. Budget for picture + sound, then the largest frame that still gets enough bits per pixel. */
    var total = limit * margin * 8 / dur;
    var audio = 'none', aBits = 0;
    if (hasAudio) {
      var copyable = PLAY_AUDIO.indexOf(ac) >= 0 && srcAudio <= 320000;
      aBits = copyable ? srcAudio : (opts.audioBitrate || 160000);
      audio = copyable ? 'copy' : 'encode';
      if (aBits > total * 0.2) { aBits = Math.max(64000, Math.min(opts.audioBitrate || 160000, Math.round(total * 0.12))); audio = 'encode'; }
    }
    var budget = total - aBits;
    if (budget < 50000) throw K.error('INVALID', 'Limit too small for this duration');

    var minBpp = MIN_BPP[out] || 0.05;
    var steps = [cap].concat(LADDER.filter(function (s) { return s < cap; }));
    var pick = null;
    for (var i = 0; i < steps.length; i++) {
      /* Step down only when the budget is short – a source-limited bitrate is no reason for a smaller frame */
      var d = scaleTo(w, h, steps[i]);
      var avail = Math.min(opts.videoBitrate || Infinity, budget);
      pick = { dims: d, bitrate: Math.min(avail, wanted(d.width, d.height)), avail: avail };
      if (bpp(avail, d.width, d.height, fps) >= minBpp) break;
    }
    if (bpp(pick.avail, pick.dims.width, pick.dims.height, fps) < minBpp) warnings.push('LOW_QUALITY');
    var vBits = Math.max(100000, Math.round(pick.bitrate));
    var estSize = Math.round((vBits + aBits) * dur / 8 * 1.01);
    if (fits && estSize > size && vc === out) { vBits = Math.round(vBits * size / estSize); estSize = size; }   // never bigger than before for the same codec
    return Object.assign(base, {
      action: 'encode', width: pick.dims.width, height: pick.dims.height, codec: out, videoBitrate: vBits,
      audio: audio, audioBitrate: aBits, estSize: estSize, grade: grade(vBits, out, pick.dims.width, pick.dims.height, fps),
      scaled: pick.dims.width !== even(w) || pick.dims.height !== even(h)
    });
  }

  /* After an encode came out too big (hardware encoders overshoot): a plan for the next attempt with a lower bitrate.
   * Returns null when the result already fits. */
  function retry(prev, src, opts, actualSize) {
    var limit = prev.limit;
    if (actualSize <= limit) return null;
    var dur = num(src.duration);
    var aBytes = prev.audioBitrate * dur / 8;
    var factor = Math.max(0.3, (limit * 0.95 - aBytes) / Math.max(1, actualSize - aBytes));
    var next = plan(src, Object.assign({}, opts, { videoBitrate: Math.round(prev.videoBitrate * factor) }));
    next.constant = true;          // switch the encoder to constant bitrate – predictable size wins now
    next.attempt = (prev.attempt || 1) + 1;
    return next;
  }

  /* ---------------- Q-Tube ---------------- */
  var QTUBE_VIDEO_BASE = 'qtube_vid_';
  var CATEGORIES = [
    [1, 'Movies'], [2, 'Series'], [3, 'Music'], [4, 'Education'], [5, 'Lifestyle'], [6, 'Gaming'], [7, 'Technology'],
    [8, 'Sports'], [9, 'News & Politics'], [10, 'Cooking & Food'], [11, 'Animation'], [12, 'Science'],
    [13, 'Health & Wellness'], [14, 'DIY & Crafts'], [15, 'Kids & Family'], [16, 'Comedy'], [17, 'Travel & Adventure'],
    [18, 'Art & Design'], [19, 'Nature & Environment'], [20, 'Business & Finance'], [21, 'Personal Development'],
    [22, 'Religion'], [23, 'History'], [24, 'Anime'], [25, 'Cartoons'], [26, 'Qortal'], [27, 'Paranormal'],
    [28, 'Spirituality'], [29, 'Privacy'], [99, 'Other']
  ].map(function (c) { return { id: c[0], name: c[1] }; });
  /* Unterkategorien gibt es in Q-Tube nur für Movies, Series, Education und Anime (constants/Categories.ts) */
  var SUB = {
    1: [[101, 'Action & Adventure'], [102, 'Comedy'], [103, 'Drama'], [104, 'Fantasy & Science Fiction'], [105, 'Horror & Thriller'],
      [106, 'Documentaries'], [107, 'Animated'], [108, 'Family & Kids'], [109, 'Romance'], [110, 'Mystery & Crime'],
      [111, 'Historical & War'], [112, 'Musicals & Music Films'], [113, 'Indie Films'], [114, 'International Films'],
      [115, 'Biographies & True Stories'], [199, 'Other']],
    2: [[201, 'Dramas'], [202, 'Comedies'], [203, 'Reality & Competition'], [204, 'Documentaries & Docuseries'], [205, 'Sci-Fi & Fantasy'],
      [206, 'Crime & Mystery'], [207, 'Animated Series'], [208, 'Kids & Family'], [209, 'Historical & Period Pieces'],
      [210, 'Action & Adventure'], [211, 'Horror & Thriller'], [212, 'Romance'], [213, 'Anthologies'], [214, 'International Series'],
      [215, 'Miniseries'], [299, 'Other']],
    4: [[400, 'Tutorial'], [401, 'Qortal'], [402, 'Documentary'], [499, 'Other']],
    24: [[2401, 'Kodomomuke'], [2402, 'Shonen'], [2403, 'Shoujo'], [2404, 'Seinen'], [2405, 'Josei'], [2406, 'Mecha'],
      [2407, 'Mahou Shoujo'], [2408, 'Isekai'], [2409, 'Yaoi'], [2410, 'Yuri'], [2411, 'Harem'], [2412, 'Ecchi'], [2413, 'Idol'], [2499, 'Other']]
  };
  function byName(a, b) { return a.name === 'Other' ? 1 : b.name === 'Other' ? -1 : a.name.localeCompare(b.name); }
  CATEGORIES.sort(byName);
  var SUBCATEGORIES = {};
  Object.keys(SUB).forEach(function (k) { SUBCATEGORIES[k] = SUB[k].map(function (c) { return { id: c[0], name: c[1] }; }).sort(byName); });
  var QTUBE_PLAYLIST_BASE = 'qtube_playlist_';
  var IMG = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
  function validSub(category, sub) {
    var list = SUBCATEGORIES[+category] || [];
    return list.some(function (c) { return c.id === +sub; }) ? +sub : '';
  }

  /* Same rules as Q-Tube: identifier from the title, max 30 characters, plus a 6-character random id */
  function slug(title) {
    return String(title || '').replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim().toLowerCase();
  }
  function qtubeIds(title, id) {
    id = id || U.randomId(6);
    return { identifier: QTUBE_VIDEO_BASE + slug(title).slice(0, 30) + '_' + id, id: id };
  }
  function textToHtml(text) {
    var paras = String(text || '').split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
    return paras.map(function (p) { return '<p>' + U.esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  /* Body of the DOCUMENT `<identifier>_metadata` exactly as Q-Tube writes it (useVideoPublishingWorkflow.tsx).
   * v: { name, title, description (plain text), cover (data URI), extracts ([data URI]), category (id), subcategory,
   *      file: { name, type, size }, duration (s), identifier?, id? } */
  function qtubeMetadata(v) {
    if (!v || !U.isStr(v.title, 1000) || !v.title.trim()) throw K.error('INVALID', 'Q-Tube video needs a title');
    if (!v.name) throw K.error('NO_NAME', 'Q-Tube video needs a name');
    var ids = v.identifier ? { identifier: v.identifier, id: v.id || v.identifier.split('_').pop() } : qtubeIds(v.title);
    var file = v.file || {};
    var ext = (String(file.name || '').split('.').length > 1 ? String(file.name).split('.').pop() : 'mp4').toLowerCase();
    var description = String(v.description || '');
    return {
      identifier: ids.identifier,
      code: v.code || U.randomId(5),
      body: {
        title: v.title, version: 1,
        fullDescription: description,
        htmlDescription: textToHtml(description),
        videoImage: IMG.test(v.cover || '') ? v.cover : '',
        videoReference: { name: v.name, identifier: ids.identifier, service: 'VIDEO' },
        extracts: (v.extracts || []).filter(function (x) { return IMG.test(x); }).slice(0, 4),
        commentsId: QTUBE_VIDEO_BASE + '_cm_' + ids.id,
        category: +v.category || 99,
        subcategory: validSub(v.category, v.subcategory),
        code: '',
        videoType: file.type || 'video/mp4',
        filename: String(v.title).replace(/[<>:"/\\|?*]/g, '').trim() + '.' + ext,
        fileSize: num(file.size),
        duration: num(v.duration)
      }
    };
  }

  /* The two resources Q-Tube publishes for one video (metadata first, as Q-Tube does), ready for qdn.publishMany */
  function qtubeResources(v) {
    var m = qtubeMetadata(v);
    m.body.code = m.code;
    var desc = '**category:' + m.body.category + ';subcategory:' + m.body.subcategory + ';code:' + m.code + '**' + m.body.fullDescription.slice(0, 150);
    var title = String(v.title).slice(0, 50);
    var list = [
      { name: v.name, service: 'DOCUMENT', identifier: m.identifier + '_metadata', data: m.body, title: title,
        description: desc, tag1: QTUBE_VIDEO_BASE, filename: 'video_metadata.json' },
      { name: v.name, service: 'VIDEO', identifier: m.identifier, file: v.blob, title: title, description: desc,
        filename: (v.file && v.file.name) || 'video.mp4', tag1: QTUBE_VIDEO_BASE }
    ];
    list.ref = { identifier: m.identifier + '_metadata', service: 'DOCUMENT', name: v.name, code: m.code };
    return list;
  }

  /* Playlists, wie Q-Tube sie schreibt: service PLAYLIST, qtube_playlist_<titel>_<id>, Videos als Verweis auf ihr
   * Metadaten-DOCUMENT. Q-Tube verlangt für neue Playlists Titel, Beschreibung, Cover und Kategorie. */
  function playlistMeta(body) {
    var codes = (body.videos || []).map(function (x) { return 'c:' + x.code + ';'; }).slice(0, 10).join('');
    return '**category:' + body.category + ';subcategory:' + body.subcategory + ';' + codes + '**' + String(body.description || '').slice(0, 120);
  }
  function newPlaylist(p, refs) {
    if (!p || !U.isStr(p.title, 1000) || !p.title.trim()) throw K.error('INVALID', 'Playlist needs a title');
    if (!String(p.description || '').trim()) throw K.error('INVALID', 'Playlist needs a description');
    if (!IMG.test(p.cover || '')) throw K.error('INVALID', 'Playlist needs a cover image');
    var id = p.id || U.randomId(6);
    var identifier = QTUBE_PLAYLIST_BASE + slug(p.title).slice(0, 30) + '_' + id;
    var body = {
      title: p.title, version: 1, description: String(p.description), htmlDescription: textToHtml(p.description),
      image: p.cover, videos: refs.slice(), commentsId: QTUBE_PLAYLIST_BASE + '_cm_' + id,
      category: +p.category || 99, subcategory: validSub(p.category, p.subcategory)
    };
    return { name: p.name, service: 'PLAYLIST', identifier: identifier, data: body, title: String(p.title).slice(0, 50),
      description: playlistMeta(body), tag1: QTUBE_VIDEO_BASE };
  }
  /* Bestehende Playlist (Body wie gelesen) um Videos ergänzen – alle anderen Felder bleiben, wie Q-Tube es macht */
  function extendPlaylist(name, identifier, body, refs) {
    if (!U.isObj(body) || !Array.isArray(body.videos)) throw K.error('INVALID', 'Not a Q-Tube playlist');
    if (String(identifier).indexOf(QTUBE_PLAYLIST_BASE) !== 0) throw K.error('INVALID', 'Not a Q-Tube playlist');
    var have = {};
    body.videos.forEach(function (x) { if (x && x.identifier) have[x.name + '/' + x.identifier] = true; });
    var next = Object.assign({}, body, { videos: body.videos.concat(refs.filter(function (r) { return !have[r.name + '/' + r.identifier]; })) });
    return { name: name, service: 'PLAYLIST', identifier: identifier, data: next, title: String(next.title || '').slice(0, 50),
      description: playlistMeta(next), tag1: QTUBE_VIDEO_BASE };
  }
  /* Eigene Q-Tube-Playlists eines Namens (neueste zuerst), optional nach Titel gefiltert */
  async function myPlaylists(name, title) {
    var rows = await K.qdn.search({ service: 'PLAYLIST', identifier: QTUBE_PLAYLIST_BASE, prefix: true, name: name,
      title: title || undefined, includeMetadata: true, limit: 50 });
    return rows.filter(function (r) { return r && U.sameName(r.name, name) && String(r.identifier).indexOf(QTUBE_PLAYLIST_BASE) === 0; })
      .map(function (r) { return { name: r.name, identifier: r.identifier, title: (r.metadata && r.metadata.title) || prettyPl(r.identifier), updated: r.updated || r.created || 0 }; });
  }
  function prettyPl(id) { return String(id).replace(QTUBE_PLAYLIST_BASE, '').replace(/_[a-z0-9]+$/i, '').replace(/-/g, ' '); }

  /* Mehrere Videos (und optional eine Playlist) mit EINER Bestätigung, wie Q-Tubes Sammel-Upload.
   * o: { name, videos: [v wie bei qtubeMetadata + blob], titlePrefix?, playlist?: { mode: 'new', title, description, cover,
   *      category, subcategory } | { mode: 'existing', identifier } }
   * Gibt { identifiers: [...], playlist: identifier|null, result } zurück. */
  async function qtubePublishBatch(o) {
    if (!o || !o.name) throw K.error('NO_NAME', 'Publishing needs a name');
    var videos = (o.videos || []).filter(function (v) { return v && v.blob; });
    if (!videos.length) throw K.error('INVALID', 'Nothing to publish');
    var list = [], refs = [], ids = [];
    videos.forEach(function (v) {
      var r = qtubeResources(Object.assign({}, v, { name: o.name, title: (o.titlePrefix || '') + v.title }));
      list.push(r[0], r[1]); refs.push(r.ref); ids.push(r[1].identifier);
    });
    var pl = null;
    if (o.playlist && o.playlist.mode === 'new') {
      pl = newPlaylist(Object.assign({ name: o.name }, o.playlist), refs);
      list.push(pl);
    } else if (o.playlist && o.playlist.mode === 'existing') {
      var body = await K.qdn.fetch('PLAYLIST', o.name, o.playlist.identifier, {});
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
      pl = extendPlaylist(o.name, o.playlist.identifier, body, refs);
      list.push(pl);
    }
    var result = await K.qdn.publishMany(list);
    return { identifiers: ids, playlist: pl ? pl.identifier : null, result: result };
  }

  /* Publish a video so Q-Tube lists it. One confirmation for both resources. Returns { identifier, result }. */
  async function qtubePublish(v) {
    if (!v.blob) throw K.error('INVALID', 'Nothing to publish');
    var out = await qtubePublishBatch({ name: v.name, videos: [v], playlist: v.playlist });
    return { identifier: out.identifiers[0], playlist: out.playlist, result: out.result };
  }

  /* Read side: a Q-Tube metadata body -> normalized object or null (QDN is open to everyone, so validate). */
  function qtubeParse(d, res) {
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return null; } }
    if (!U.isObj(d) || !U.isStr(d.title, 1000)) return null;
    var ref = U.isObj(d.videoReference) ? d.videoReference : {};
    var name = U.isStr(ref.name, 64) && ref.name ? ref.name : (res && res.name) || '';
    var identifier = U.isStr(ref.identifier, 128) ? ref.identifier : '';
    if (!name || !identifier) return null;
    return {
      title: d.title.slice(0, 200), description: U.isStr(d.fullDescription, 20000) ? d.fullDescription : '',
      name: name, identifier: identifier, service: ref.service === 'VIDEO' ? 'VIDEO' : 'VIDEO',
      cover: IMG.test(d.videoImage || '') ? d.videoImage : '', category: +d.category || 0,
      duration: num(d.duration), fileSize: num(d.fileSize), type: U.isStr(d.videoType, 60) ? d.videoType : ''
    };
  }

  K.video = {
    LIMITS: LIMITS, LADDER: LADDER, EFFICIENCY: EFF,
    plan: plan, retry: retry, refBitrate: refBitrate, scaleTo: scaleTo, codecOf: codecOf, grade: grade,
    qtube: {
      VIDEO_BASE: QTUBE_VIDEO_BASE, PLAYLIST_BASE: QTUBE_PLAYLIST_BASE, CATEGORIES: CATEGORIES, SUBCATEGORIES: SUBCATEGORIES,
      MAX_SIZE: LIMITS.QTUBE, ids: qtubeIds, metadata: qtubeMetadata, resources: qtubeResources, publish: qtubePublish,
      publishBatch: qtubePublishBatch, newPlaylist: newPlaylist, extendPlaylist: extendPlaylist, myPlaylists: myPlaylists,
      parse: qtubeParse
    }
  };
})(QKit);
