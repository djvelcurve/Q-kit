/* Songs on QDN: a readable title, the real artist, genre tags and "is this music at all?" from one search row.
 *
 * Upload apps describe audio in very different ways (rows checked on the network, 2026-12-25):
 *   Ear-Bump     earbump_song_*          description "v=earbump1;rev=…;genre=Electronic;releaseDate=…;author=ZeroMedia"
 *   Q-Music 2.x  enjoymusic_song_*       description "title=06%20Smash%20'N'%20Grab;author=AC%2FDC;album=Black%20Ice;genre=Rock;mood=…"
 *                                        newer uploads are percent-encoded, older ones are not; the 240-byte limit can cut a
 *                                        value in the middle of an escape. `author` is sometimes only the track number ("02")
 *                                        or the uploader. metadata.title is cut at about 80 bytes, the description is not.
 *                enjoymusic_podcast_*    talk, not music
 *   Q-Podcasts   qpodcasts-episode-*     talk
 *   NodeFM       nodefm-audio-<uuid>     title only: no artist, no genre; station jingles in between
 *   others       no metadata at all, the identifier can be random characters
 *
 * Nothing here guesses silently: titleKnown / artistKnown say whether the value was given or is a fallback. */
(function (K) {
  'use strict';

  var MUSIC_ID = /^(earbump_song_|enjoymusic_song_|qmusic_track_|qmusic_song_)/i;
  var SPOKEN_ID = /^(enjoymusic_podcast_|qpodcasts?-|qpodcasts?_|enjoymusic_audiobook_)/i;
  var ID_PREFIX = /^(earbump_song_|enjoymusic_song_|enjoymusic_podcast_|enjoymusic_audiobook_|qmusic_track_|qmusic_song_|qmusic_|music_|song_|audio_|pub-q-manager-|nodefm-(?:submission-)?audio-|qpodcasts?-episode-)/i;
  var EXT = /\.(mp3|m4a|aac|mp4|ogg|oga|opus|wav|flac|webm|weba)$/i;
  var SPOKEN = /\b(podcasts?|audiobooks?|hörbuch|audiolibro|sermon|predigt|lecture|vortrag|conferencia|sprachnachricht|sprachmemo|voice ?(?:note|memo|message)s?)\b|cast\s*#\s*\d|\b(?:episode|folge|episodio)\s*#?\d/i;
  var SPOKEN_WEAK = /\b(interview|episode|folge|tutorial|nachrichten|noticias|test)\b/i; /* also fine song titles: only without other evidence */
  var JINGLE = /\bjingles?\b|\bstation ?ids?\b|\bsweeper\b/i;
  var HINT = /\b(music|musik|música|musica|songs?|lied|canción|cancion|beats?|remix|album|single|track|mix|dj|instrumental|lofi|lo-fi|hip ?hop|rap|rock|pop|jazz|techno|house|edm|trance|metal|punk|reggae|reggaeton|blues|classical|klassik|ambient|electronic|synthwave|folk|country|soul|funk|disco|dnb|drum ?(?:and|&|n) ?bass|dubstep|hardcore|hardstyle|trap|cumbia|salsa|bachata|piano|guitar|gitarre|guitarra|orchestra|soundtrack)\b/i;
  var SPOKEN_CATS = ['NEWS', 'POLITICS', 'KNOWLEDGE', 'LANGUAGE', 'SCIENCE', 'TECHNOLOGY', 'CRYPTOCURRENCY', 'BUSINESS', 'FINANCE', 'HEALTH',
    'HISTORY', 'PHILOSOPHY', 'PSYCHOLOGY', 'FAITH', 'SPIRITUALITY', 'STORYTELLING', 'BOOKS', 'QORTAL', 'SOFTWARE', 'COMMUNICATIONS'];
  var NO_TAG = /^(other|others|music|musik|música|musica|audio|songs?|mp3|unknown|none|n\/a|-)$/i;
  var VERSION_WORD = /^(remaster|remix|radio|live|edit|extended|original|instrumental|acoustic|unplugged|version|mix\b|demo|mono|stereo|karaoke|cover|feat|ft\b|part|pt\b|teil|\d)/i;

  function text(v, max) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 200) : ''; }

  /* "AC%2FDC" -> "AC/DC". Leaves "100% Pure" alone and survives a value that was cut inside an escape. */
  function decode(v) {
    var s = String(v == null ? '' : v);
    if (!/%[0-9a-f]{2}/i.test(s)) return s;
    for (var i = 0; i < 5; i++) {
      try { return decodeURIComponent(s); } catch (e) { /* cut inside a multi-byte character: drop the last escape */ }
      var cut = s.replace(/%[0-9a-f]{0,2}$/i, '');
      if (cut === s) break;
      s = cut;
    }
    return s.replace(/%([2-7][0-9a-f])/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
  }

  /* "title=A;author=B" -> { title: 'A', author: 'B' }. Split first, decode after: an encoded ";" belongs to the value. */
  function fields(desc) {
    var out = {};
    String(desc || '').split(/[;\n|]/).forEach(function (part) {
      var m = /^\s*([a-zäöüáéíóúñ]{2,20})\s*[=:]\s*(.+)$/i.exec(part);
      if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = text(decode(m[2]), 300);
    });
    return out;
  }
  function first(o, keys) { for (var i = 0; i < keys.length; i++) if (o[keys[i]]) return o[keys[i]]; return ''; }

  /* Identifier -> readable words, or '' when it is only random characters */
  function idTitle(identifier) {
    var s = String(identifier || '');
    if (MUSIC_ID.test(s)) s = s.replace(/_[a-z0-9]{6,8}$/i, ''); /* Ear-Bump and Q-Music append a random key */
    s = s.replace(ID_PREFIX, '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)) return '';
    s = s.replace(/[_\-~]+/g, ' ').trim();
    s = s.replace(/\s+\d{10,}$/, '').replace(/\s+[a-z0-9]{6,}$/i, function (m) {
      return /\d/.test(m) && /[a-z]/i.test(m) || /[a-z][A-Z]/.test(m) ? '' : m; }).trim();
    var readable = s.split(' ').some(function (w) { return /^[a-zà-öø-ÿ]{3,}$/i.test(w) && !/[a-z][A-Z]/.test(w); });
    return readable ? s : '';
  }

  /* File extension, track number and "Album · 01 " in front of the title */
  function cleanTitle(v, hasAlbum) {
    var s = text(v, 300).replace(EXT, '').trim();
    var dot = s.split(' · ');
    if (dot.length > 1 && dot[dot.length - 1].replace(/^[\d\s.\-]+/, '').length > 2) s = dot[dot.length - 1].trim();
    if (s.indexOf(' ') < 0 && /[_-]/.test(s) && /_/.test(s)) s = s.replace(/_+/g, ' ');
    var t = s.replace(/^(?:0\d|\d{1,2}(?=\.\s)|\d{2}(?=\s?[-_]))\s*[.\-_)]*\s*(?=\S)/, '');
    if (t === s && hasAlbum) t = s.replace(/^(?:1\d|20)\s+(?=\S)/, '');
    return /[^\d\s.\-_]/.test(t) ? t : s;
  }

  /* One search row { name, identifier, metadata, size, created } -> what a music app can show and sort by.
   * kind: 'music' | 'spoken' | 'jingle' | 'unknown' */
  function read(row) {
    row = row || {};
    var m = row.metadata || {}, id = String(row.identifier || ''), publisher = text(row.name, 80);
    var desc = String(m.description || '');
    var f = fields(desc);
    var metaTitle = text(decode(m.title), 300), full = first(f, ['title', 'titel', 'título']);
    /* metadata.title is cut at the byte limit; the description carries the whole one */
    var raw = full && (!metaTitle || full.toLowerCase().indexOf(metaTitle.toLowerCase().slice(0, 12)) === 0) ? full : (metaTitle || full);
    var album = first(f, ['album']);
    var title = cleanTitle(raw, !!album);
    var artist = first(f, ['author', 'artist', 'künstler', 'artista', 'interpret']);
    if (/^[\d\s.\-#]*$/.test(artist)) artist = '';
    var named = !!artist && artist.toLowerCase() !== publisher.toLowerCase();
    if (!named) {
      /* "Louis Armstrong - Cheek to Cheek": the artist is in the title. Not for "Song - Remastered 2012". */
      var p = /^(.{2,60}?)\s+[-–—]\s+(.{2,})$/.exec(title);
      if (p && !VERSION_WORD.test(p[2]) && !JINGLE.test(p[1]) && !SPOKEN.test(title) && !/#\s*\d+$/.test(p[1])) { artist = p[1].trim(); title = p[2].trim(); named = true; }
    }
    var titleKnown = !!title;
    if (!title) { title = cleanTitle(idTitle(id), !!album); titleKnown = !!title; }

    var tags = [];
    function tag(v) { v = text(v, 40).toLowerCase(); if (v && !NO_TAG.test(v) && tags.indexOf(v) < 0) tags.push(v); }
    (Array.isArray(m.tags) ? m.tags : []).forEach(function (x) { tag(decode(x)); });
    [first(f, ['genre', 'category']), first(f, ['mood'])].forEach(function (g) { g.split(/\s*(?:&|,|\/| and )\s*/).forEach(tag); });

    var category = String(m.category || '').toUpperCase(), genre = first(f, ['genre', 'category']);
    var app = MUSIC_ID.test(id), radio = /^nodefm-/i.test(id), size = +row.size || 0, all = title + ' ' + tags.join(' ');
    var kind;
    if (SPOKEN_ID.test(id) || SPOKEN.test(metaTitle + ' ' + title) || /podcast|spoken|audiobook|speech|talk/i.test(genre)) kind = 'spoken';
    else if (JINGLE.test(metaTitle + ' ' + title) || (radio && size && size < 700000)) kind = 'jingle';
    else if (app || radio || category === 'MUSIC') kind = 'music';
    else if (SPOKEN_CATS.indexOf(category) >= 0 || SPOKEN_WEAK.test(all + ' ' + desc) || (size && size < 40000)) kind = 'spoken';
    else kind = titleKnown && HINT.test(all + ' ' + desc) ? 'music' : 'unknown';

    return { name: publisher, identifier: id, title: title.slice(0, 160), titleKnown: titleKnown, artist: (artist || publisher).slice(0, 80),
      artistKnown: named, album: album.slice(0, 120), tags: tags.slice(0, 12), category: category, kind: kind, size: size,
      created: row.created || 0 };
  }

  /* Title and artist from the stored file name, for rows without metadata: "Ian Moss - Tucker's Daughter.mp3" */
  function fromFilename(name) {
    var t = read({ identifier: '', metadata: { title: String(name || '').replace(/^.*[\\/]/, '') } });
    return t.titleKnown && idTitle(t.title.replace(/\s+/g, '_')) ? { title: t.title, artist: t.artistKnown ? t.artist : '' } : null;
  }

  /* At most `max` per publisher and per artist, order kept: one bulk upload must not fill a whole row. */
  function spread(tracks, max) {
    var n = {};
    return (tracks || []).filter(function (t) {
      var a = 'p:' + t.name, b = 'a:' + t.artist;
      if ((n[a] || 0) >= max || (n[b] || 0) >= max) return false;
      n[a] = (n[a] || 0) + 1; n[b] = (n[b] || 0) + 1; return true;
    });
  }

  K.song = { read: read, decode: decode, fields: fields, fromFilename: fromFilename, spread: spread };
})(QKit);
