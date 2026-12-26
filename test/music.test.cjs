/* QKit.music: playlists all three music apps can read, reliable playback helpers, the private Qadence library. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fakeFetch } = require('./helpers.cjs');

// Bodies in the shape each app publishes (from their source code, Dec 2026)
const EARBUMP = { title: 'Gym Playlist', description: 'x', image: 'data:image/webp;base64,UklGRpoEAABXRUJQ',
  songs: [{ name: 'DJ Velcurve', service: 'AUDIO', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk', title: 'Reggaeton Mix 1', artist: 'DJ Velcurve' }] };
const QMUSIC = { title: 'Petrol Head', description: '', publishedDate: '2026-06-07',
  songs: [{ identifier: 'enjoymusic_song_tuckers_daughter_ab12cd34', publisher: 'Stonecrow', title: "Tucker's Daughter", artist: 'Ian Moss' }] };
const QADENCE_OLD = { app: 'qadence', v: 1, kind: 'playlist', id: 'abc', title: 'Alt', members: ['Ana'], updated: 5,
  tracks: [{ name: 'artist3', identifier: 'earbump_song_track_3', title: 'Track 3', artist: 'artist3', tags: ['x'] }] };

test('parsePlaylist reads Ear-Bump, Q-Music 2.x and old Qadence bodies', async () => {
  const K = load();
  const eb = K.music.parsePlaylist(EARBUMP, { name: 'Fit.NatyGarcia', identifier: 'earbump_playlist_gym_playlist_ytQEurQN' });
  assert.equal(eb.app, 'Ear-Bump');
  assert.equal(eb.image, EARBUMP.image);
  assert.deepEqual({ ...eb.tracks[0] }, { name: 'DJ Velcurve', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk', title: 'Reggaeton Mix 1', artist: 'DJ Velcurve' });

  const qm = K.music.parsePlaylist(JSON.stringify(QMUSIC), { name: 'Stonecrow', identifier: 'enjoymusic_playlist_petrol_head_188e974f' });
  assert.equal(qm.app, 'Q-Music');
  assert.equal(qm.tracks[0].name, 'Stonecrow', 'publisher is the song owner in Q-Music');
  assert.equal(qm.cover, '/arbitrary/THUMBNAIL/Stonecrow/enjoymusic_playlist_petrol_head_188e974f?async=true');
  assert.equal(qm.updated, Date.parse('2026-06-07'));

  const old = K.music.parsePlaylist(QADENCE_OLD, { name: 'Shahin', identifier: 'qadence-pl-abc' });
  assert.equal(old.app, 'Qadence');
  assert.deepEqual(Array.from(old.members), ['Ana']);
  assert.equal(old.tracks.length, 1);

  assert.equal(K.music.parsePlaylist({ title: 'no songs' }), null);
  assert.equal(K.music.parsePlaylist({ songs: [{ service: 'VIDEO', name: 'a', identifier: 'b' }, { identifier: 'x' }] }).tracks.length, 0, 'non-audio and owner-less refs are dropped');
  assert.equal(K.music.parsePlaylist({ songs: [], image: 'data:image/svg+xml;base64,PHN2Zz4=' }).image, null, 'no SVG/HTML covers');
});

test('buildPlaylist writes both spellings so Ear-Bump and Q-Music readers find every song', async () => {
  const K = load();
  const d = K.music.buildPlaylist({ title: 'Leg Day', tracks: [{ name: 'DJ Velcurve', identifier: 'earbump_song_uptempo_hardcore_mix_TxLzsbni', title: 'Uptempo Hardcore Mix 2', artist: 'DJ Velcurve' }], extra: { app: 'qadence', v: 2, id: 'k3', members: [] } });
  const s = d.songs[0];
  // Ear-Bump reads name/service/identifier/title/artist; Q-Music reads identifier/name|publisher/title/author|artist
  assert.equal(s.name, 'DJ Velcurve'); assert.equal(s.publisher, 'DJ Velcurve'); assert.equal(s.service, 'AUDIO');
  assert.equal(s.artist, 'DJ Velcurve'); assert.equal(s.author, 'DJ Velcurve');
  assert.equal(d.app, 'qadence'); assert.match(d.publishedDate, /^\d{4}-\d\d-\d\dT/);
  const back = K.music.parsePlaylist(d, { name: 'Shahin', identifier: 'qadence_playlist_k3' });
  assert.equal(back.app, 'Qadence'); assert.equal(back.tracks[0].title, 'Uptempo Hardcore Mix 2');
  assert.throws(() => K.music.buildPlaylist({ title: 'Leer', tracks: [] }), { code: 'INVALID' });
  assert.throws(() => K.music.buildPlaylist({ title: '', tracks: d.songs }), { code: 'INVALID' });
});

test('publishPlaylist publishes service PLAYLIST under qadence_playlist_<id>', async () => {
  const sent = [];
  const K = load({ fetch: fakeFetch(), bridge: async (p) => { sent.push(p); return true; } });
  await K.bridge.detect();
  const id = await K.music.publishPlaylist({ id: 'k3', name: 'Shahin', title: 'Leg Day', tracks: [{ name: 'a', identifier: 'earbump_song_x' }] });
  assert.equal(id, 'qadence_playlist_k3');
  const req = sent.at(-1);
  assert.equal(req.action, 'PUBLISH_QDN_RESOURCE'); assert.equal(req.service, 'PLAYLIST'); assert.equal(req.title, 'Leg Day');
  const body = JSON.parse(Buffer.from(req.data64, 'base64').toString('utf8'));
  assert.equal(body.songs[0].publisher, 'a');
  await assert.rejects(K.music.publishPlaylist({ id: 'bad id!', name: 'S', title: 't', tracks: [{ name: 'a', identifier: 'b' }] }), { code: 'INVALID' });
});

test('searchPlaylists merges all prefixes, drops foreign identifiers, newest first; loadPlaylist parses', async () => {
  const f = fakeFetch({
    '/arbitrary/resources/search': (u) => {
      if (u.includes('identifier=enjoymusic_playlist_')) return [{ name: 'Stonecrow', identifier: 'enjoymusic_playlist_petrol_head_188e974f', created: 3 }, { name: 'Spam', identifier: 'other_thing', created: 9 }];
      if (u.includes('identifier=earbump_playlist_')) return [{ name: 'Fit.NatyGarcia', identifier: 'earbump_playlist_gym_playlist_ytQEurQN', created: 2, updated: 4 }];
      return [];
    },
    '/arbitrary/PLAYLIST/Stonecrow/': QMUSIC
  });
  const K = load({ fetch: f });
  await K.bridge.detect();
  const rows = await K.music.searchPlaylists();
  assert.deepEqual(Array.from(rows, (r) => r.identifier), ['earbump_playlist_gym_playlist_ytQEurQN', 'enjoymusic_playlist_petrol_head_188e974f']);
  assert.ok(f.calls.some((u) => u.includes('identifier=qadence_playlist_')) && f.calls.some((u) => u.includes('service=PLAYLIST')));
  const pl = await K.music.loadPlaylist(rows[1]);
  assert.equal(pl.title, 'Petrol Head'); assert.equal(pl.tracks[0].artist, 'Ian Moss');
});

test('ready waits while the node makes progress and gives up only after a stall', async () => {
  let n = 0;
  const seq = [{ status: 'DOWNLOADING', localChunkCount: 10, percentLoaded: 3 }, { status: 'DOWNLOADING', localChunkCount: 120, percentLoaded: 39 }, { status: 'BUILDING', localChunkCount: 310, percentLoaded: 100 }, { status: 'READY' }];
  const K = load({ fetch: fakeFetch({ '/arbitrary/resource/status/AUDIO/': () => seq[Math.min(n++, 3)] }) });
  await K.bridge.detect();
  const seen = [];
  const url = await K.music.ready({ name: 'DJ Velcurve', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk' }, { poll: 1, onProgress: (p) => seen.push(p) });
  assert.equal(url, '/arbitrary/AUDIO/DJ%20Velcurve/earbump_song_reggaeton_mix_1_ZOVRVerk');
  assert.deepEqual(seen, [3, 39, 100]);

  const K2 = load({ fetch: fakeFetch({ '/arbitrary/resource/status/AUDIO/': { status: 'DOWNLOADING', localChunkCount: 5, percentLoaded: 2 } }) });
  await K2.bridge.detect();
  await assert.rejects(K2.music.ready({ name: 'a', identifier: 'b' }, { poll: 5, stall: 40 }), { code: 'UNAVAILABLE' });
  const K3 = load({ fetch: fakeFetch({ '/arbitrary/resource/status/AUDIO/': { status: 'NOT_PUBLISHED' } }) });
  await K3.bridge.detect();
  await assert.rejects(K3.music.ready({ name: 'a', identifier: 'b' }, { poll: 1 }), { code: 'UNAVAILABLE' });
});

test('onStep tells how much is loaded: chunks on the node, then the file itself when its type is wrong', async () => {
  const seq = [{ status: 'DOWNLOADING', localChunkCount: 0 }, { status: 'DOWNLOADING', localChunkCount: 5, totalChunkCount: 40 }, { status: 'DOWNLOADING', localChunkCount: 20, totalChunkCount: 40, percentLoaded: 50 }, { status: 'READY' }];
  let n = 0, aborted = false;
  const base = fakeFetch({ '/arbitrary/resource/status/AUDIO/': () => seq[Math.min(n++, 3)], '/arbitrary/resource/properties/AUDIO/': { filename: 'Mix.png', mimeType: 'audio/mpeg' } });
  const file = (len) => async (url, o) => {
    if (!String(url).startsWith('/arbitrary/AUDIO/')) return base(url, o);
    const parts = [40, 40, 20]; let i = 0;
    return { ok: true, status: 200, headers: { get: (h) => (h === 'content-length' ? len : null) }, body: { getReader: () => ({ read: async () => { await new Promise((r) => setTimeout(r, 260)); return i < 3 ? { done: false, value: new Uint8Array(parts[i++]) } : { done: true }; } }) } };
  };
  const el = () => ({ src: '', duration: NaN, buffered: { length: 0 }, play() { return this.src.startsWith('blob:') ? Promise.resolve() : new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('bad type'), { name: 'NotSupportedError' })), 20)); } });
  const run = async (len, size) => { n = 0; const K = load({ fetch: file(len) }); await K.bridge.detect(); const steps = [], a = el(); await K.music.play(a, { name: 'DJ Velcurve', identifier: 'mix' }, { poll: 1, size, onStep: (s) => steps.push(s) }); return { steps, a }; };
  const { steps, a } = await run('100');
  assert.match(a.src, /^blob:/);
  assert.deepEqual(steps.filter((s) => s.step === 'node').slice(0, 3).map((s) => s.percent), [null, 12.5, 50]);
  assert.ok(steps.some((s) => s.step === 'buffer' && s.percent === null));
  assert.deepEqual(steps.filter((s) => s.step === 'download').map((s) => s.percent), [40, 80, 100]);
  // no content-length: the size from the search row helps, without it the percentage stays unknown
  assert.deepEqual((await run(null, 200)).steps.filter((s) => s.step === 'download').map((s) => s.percent), [20, 40, 50]);
  assert.ok((await run(null)).steps.filter((s) => s.step === 'download').every((s) => s.percent === null && s.loaded > 0));
});

test('the loading state is read even if the node did not answer when the app started', async () => {
  let awake = false, n = 0;
  const inner = fakeFetch({ '/arbitrary/resource/status/AUDIO/': () => (n++ < 2 ? { status: 'DOWNLOADING', localChunkCount: 1, totalChunkCount: 2 } : { status: 'READY' }) });
  const K = load({ fetch: async (u, o) => { if (!awake) throw new Error('down'); return inner(u, o); } });
  K.configure({ demo: false }); await K.bridge.detect(); awake = true; const seen = [];
  assert.equal(await K.music.ready({ name: 'a', identifier: 'b' }, { poll: 1, onStep: (s) => seen.push(s.percent) }), '/arbitrary/AUDIO/a/b');
  assert.deepEqual(seen, [50, 50]);
});

test('while the player waits, play() reports the node or the buffered start, and stops reporting afterwards', async () => {
  let st = null;
  const K = load({ fetch: fakeFetch({ '/arbitrary/resource/status/AUDIO/': () => st || { status: undefined } }) });
  await K.bridge.detect();
  const steps = []; let go;
  const a = { src: '', duration: 3600, buffered: { length: 1, end: () => 90 }, play: () => new Promise((r) => (go = r)) };
  const p = K.music.play(a, { name: 'a', identifier: 'b' }, { poll: 2, onStep: (s) => steps.push(s) });
  await new Promise((r) => setTimeout(r, 30)); st = { status: 'DOWNLOADING', localChunkCount: 1, totalChunkCount: 4 };
  await new Promise((r) => setTimeout(r, 30)); go(); await p; const len = steps.length;
  assert.ok(steps.some((s) => s.step === 'buffer' && s.percent === 2.5)); assert.equal(steps.at(-1).step, 'node'); assert.equal(steps.at(-1).percent, 25);
  await new Promise((r) => setTimeout(r, 30)); assert.equal(steps.length, len);
});

test('a player that neither starts nor fails on a wrong file type gets the typed file after a while', async () => {
  const run = async (filename) => {
    const base = fakeFetch({ '/arbitrary/resource/status/AUDIO/': { status: 'READY' }, '/arbitrary/resource/properties/AUDIO/': { filename, mimeType: 'audio/mpeg' } });
    const K = load({ fetch: async (u, o) => (String(u).startsWith('/arbitrary/AUDIO/') ? { ok: true, status: 200, headers: { get: () => null }, blob: async () => new Blob(['x']) } : base(u, o)) });
    await K.bridge.detect();
    const a = { src: '', readyState: 0, play() { return this.src.startsWith('blob:') ? Promise.resolve() : new Promise(() => {}); } };
    return Promise.race([K.music.play(a, { name: 'a', identifier: 'b' }, { patience: 20 }), new Promise((r) => setTimeout(() => r('still waiting'), 300))]);
  };
  assert.match(await run('Mix.png'), /^blob:/);
  assert.equal(await run('Mix.mp3'), 'still waiting', 'a slow node is no reason to give up');
});

test('mp3Frames finds the frames, skips the info frame and is not fooled by stray sync bytes', async () => {
  const K = load(), len = 417, frame = (pad) => { const f = new Uint8Array(len + pad); f.set([0xFF, 0xFB, 0x90 | (pad << 1), 0]); return f; }; // 128 kbit/s, 44100 Hz
  const info = frame(0); info.set([0x49, 0x6E, 0x66, 0x6F], 36);
  const junk = new Uint8Array(50); junk.set([0xFF, 0xFB, 0x90, 0], 10);
  const all = Buffer.concat([junk, info, frame(1), frame(0), frame(1), frame(0), frame(0).slice(0, 100)]);
  const r = K.music.mp3Frames(new Uint8Array(all));
  assert.deepEqual(Array.from(r.at), [467, 885, 1302, 1720]); assert.equal(r.end, 2137); assert.equal(r.rate, 44100);
  assert.equal(K.music.mp3Frames(new Uint8Array(5000).fill(255)).at.length, 0);
});

test('mimeFix spots audio stored under a non-audio file name (Reggaeton_Mix_1.png)', async () => {
  const K = load({ fetch: fakeFetch({
    '/arbitrary/resource/properties/AUDIO/DJ%20Velcurve/earbump_song_reggaeton': { filename: 'Reggaeton_Mix_1.png', mimeType: 'audio/mpeg' },
    '/arbitrary/resource/properties/AUDIO/DJ%20Velcurve/ok': { filename: 'Mix.mp3', mimeType: 'audio/mpeg' }
  }) });
  await K.bridge.detect();
  assert.equal(await K.music.mimeFix({ name: 'DJ Velcurve', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk' }), 'audio/mpeg');
  assert.equal(await K.music.mimeFix({ name: 'DJ Velcurve', identifier: 'ok' }), null);
  assert.equal(await K.music.mimeFix({ name: 'x', identifier: 'missing' }), null);
});

test('qadenceLibrary decrypts the private Qadence library of the signed-in user', async () => {
  const lib = { app: 'qadence', kind: 'library', v: 1, savedAt: 42, liked: ['DJ Velcurve/earbump_song_x'],
    playlists: [{ id: 'k3', title: 'Leg Day', updated: 7, members: [], tracks: [{ name: 'DJ Velcurve', identifier: 'earbump_song_x', title: 'X', artist: 'DJ Velcurve' }] }] };
  const enc = Buffer.from('ENC:' + JSON.stringify(lib)).toString('base64');
  const K = load({
    fetch: fakeFetch({ '/arbitrary/DOCUMENT_PRIVATE/Shahin/qadence_lib': enc }),
    bridge: async (p) => {
      if (p.action === 'DECRYPT_DATA') return Buffer.from(Buffer.from(p.encryptedData, 'base64').toString('utf8').slice(4)).toString('base64');
      return null;
    }
  });
  await K.bridge.detect();
  const r = await K.music.qadenceLibrary('Shahin');
  assert.equal(r.savedAt, 42);
  assert.equal(r.playlists[0].title, 'Leg Day'); assert.equal(r.playlists[0].id, 'k3'); assert.equal(r.playlists[0].tracks[0].name, 'DJ Velcurve');
  assert.deepEqual({ ...r.liked[0] }, { name: 'DJ Velcurve', identifier: 'earbump_song_x' });

  const K2 = load({ fetch: fakeFetch() });
  await K2.bridge.detect();
  await assert.rejects(K2.music.qadenceLibrary('Shahin'), { code: 'NO_BRIDGE' });
});

test('resumer remembers where long tracks were left, per song, and ignores short ones', async () => {
  const { memoryStorage } = require('./helpers.cjs');
  const store = memoryStorage();
  const K = load({ localStorage: store });
  const r = K.music.resumer({ key: 'app:music-pos', max: 2 });
  const mix = { name: 'DJ Velcurve', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk' };
  r.save(mix, 306.7, 3600);
  assert.equal(r.get(mix), 306);
  assert.match(store.getItem('app:music-pos'), /"DJ Velcurve\/earbump_song_reggaeton_mix_1_ZOVRVerk":\{"s":306/);
  r.save({ name: 'a', identifier: 'short' }, 120, 200);       // 3:20 song: never remembered
  assert.equal(r.get({ name: 'a', identifier: 'short' }), 0);
  r.save(mix, 3590, 3600);                                       // last 30 s: start over next time
  assert.equal(r.get(mix), 0);
  r.save(mix, 900, 3600); r.save({ name: 'b', identifier: 'x' }, 700, 3000); r.save({ name: 'c', identifier: 'y' }, 800, 3000);
  assert.equal(r.get(mix), 0, 'oldest dropped beyond max');
  // attach/apply with a fake media element
  const listeners = {};
  const el = { src: 'x', currentTime: 1200, duration: 3600, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } };
  const detach = r.attach(el, () => mix);
  listeners.pause();
  assert.equal(r.get(mix), 1200);
  const el2 = { currentTime: 0, duration: 3600 };
  assert.equal(r.apply(el2, mix), 1200); assert.equal(el2.currentTime, 1200);
  listeners.ended();
  assert.equal(r.get(mix), 0, 'forgotten when the mix ran to the end');
  detach(); assert.equal(Object.keys(listeners).length, 0);
});

test('jam format: a listen-along link survives the round trip and lands where the sender is now', async () => {
  const K = load();
  const track = { name: 'DJ Velcurve', identifier: 'earbump_song_reggaeton_mix_1_ZOVRVerk', title: 'Reggaeton Mix 1', artist: 'DJ Velcurve' };
  const s = K.music.jamState({ track, pos: 754.8, at: 1000000, playing: true, from: 'Shahin' });
  assert.equal(s.pos, 754);
  const param = K.music.jamEncode(s);
  assert.match(param, /^[A-Za-z0-9_-]+$/, 'URL-safe');
  const got = K.music.jamDecode(param);
  assert.equal(got.name, 'DJ Velcurve');
  assert.equal(got.identifier, track.identifier);
  assert.equal(got.from, 'Shahin');
  assert.equal(K.music.jamPosition(got, 1000000 + 30000, 3600), 784, '30 s later the sender is 30 s further');
  assert.equal(K.music.jamPosition({ ...got, playing: false }, 1000000 + 30000, 3600), 754, 'paused stays');
  assert.equal(K.music.jamPosition(got, 1000000 + 7 * 3600e3, 3600), 754, 'old links start where they were shared');
  assert.equal(K.music.jamPosition(got, 1000000 + 3000e3, 3600), 754, 'never beyond the end');
});

test('jam format rejects junk and unsafe references', async () => {
  const K = load();
  assert.equal(K.music.jamDecode('not-base64-json'), null);
  assert.equal(K.music.jamDecode(''), null);
  assert.equal(K.music.jamDecode({ v: 2, name: 'a', identifier: 'b' }), null, 'unknown version');
  assert.equal(K.music.jamDecode({ v: 1, name: 'a/../b', identifier: 'x' }), null, 'no path tricks');
  assert.equal(K.music.jamDecode({ v: 1, name: 'a', identifier: 'x', service: 'VIDEO' }), null, 'audio only');
  assert.equal(K.music.jamState({ track: { title: 'no owner' } }), null);
  assert.equal(K.music.jamDecode('x'.repeat(3000)), null, 'size limit');
});
