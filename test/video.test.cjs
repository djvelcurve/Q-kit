/* QKit.video: fitting a video under an upload limit, and the Q-Tube publish format. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fakeFetch } = require('./helpers.cjs');

const MB = 1024 * 1024;
// A typical phone clip: 4K/30, H.264, AAC, 10 min, 50 Mbit/s -> ~3.7 GB
const PHONE = { size: 3750 * MB, duration: 600, width: 3840, height: 2160, fps: 30, videoCodec: 'avc1.640033', audioCodec: 'mp4a.40.2', audioBitrate: 192000, container: 'mp4' };

test('a compatible file under the limit is left alone', () => {
  const K = load();
  const p = K.video.plan({ size: 300 * MB, duration: 600, width: 1920, height: 1080, fps: 30, videoCodec: 'avc1.64002a', audioCodec: 'mp4a.40.2', audioBitrate: 128000, container: 'mp4' });
  assert.equal(p.action, 'keep');
  assert.equal(p.estSize, 300 * MB);
  assert.deepEqual(Array.from(p.reasons), []);
});

test('only the container is wrong: remux, picture copied bit for bit', () => {
  const K = load();
  const p = K.video.plan({ size: 800 * MB, duration: 1200, width: 1920, height: 1080, fps: 25, videoCodec: 'avc', audioCodec: 'aac', audioBitrate: 128000, container: 'mkv' });
  assert.equal(p.action, 'remux');
  assert.equal(p.audio, 'copy');
  assert.deepEqual(Array.from(p.reasons), ['CONTAINER']);
  const opus = K.video.plan({ size: 800 * MB, duration: 1200, width: 1920, height: 1080, fps: 25, videoCodec: 'avc', audioCodec: 'opus', audioBitrate: 128000, container: 'webm' });
  assert.equal(opus.action, 'remux');
  assert.equal(opus.audio, 'encode', 'Opus is not safe in MP4 everywhere -> AAC');
});

test('HEVC is re-encoded even when it fits (Q-Tube rejects HEVC), and gets more bits than the source', () => {
  const K = load();
  const p = K.video.plan({ size: 500 * MB, duration: 600, width: 1920, height: 1080, fps: 30, videoCodec: 'hvc1.1.6.L120', audioCodec: 'aac', audioBitrate: 128000, container: 'mov' });
  assert.equal(p.action, 'encode');
  assert.equal(p.codec, 'avc');
  assert.ok(p.reasons.includes('VIDEO_CODEC'));
  assert.ok(p.videoBitrate > p.srcVideoBitrate, 'H.264 needs more bits than HEVC for the same picture');
  assert.ok(p.estSize <= p.limit);
  assert.equal(p.scaled, false);
});

test('too big: aims just under the limit and keeps the full frame while bits per pixel allow it', () => {
  const K = load();
  const p = K.video.plan(PHONE);
  assert.equal(p.action, 'encode');
  assert.ok(p.estSize <= K.video.LIMITS.QTUBE && p.estSize > K.video.LIMITS.QTUBE * 0.9, 'uses the budget');
  assert.equal(p.width, 3840, '~27 Mbit/s are plenty for 4K30');
  assert.equal(p.audio, 'copy');
  assert.equal(p.grade, 'high');
});

test('a long film under a small limit drops to a frame size that still looks clean', () => {
  const K = load();
  const film = { size: 6000 * MB, duration: 7200, width: 1920, height: 1080, fps: 24, videoCodec: 'avc', audioCodec: 'aac', audioBitrate: 256000, container: 'mp4' };
  const p = K.video.plan(film, { limit: 1000 * MB });
  assert.equal(p.action, 'encode');
  assert.ok(p.height < 1080 && p.height >= 480, 'got ' + p.height);
  assert.ok(p.estSize <= 1000 * MB);
  assert.equal(p.width % 2, 0); assert.equal(p.height % 2, 0);
  const av1 = K.video.plan(film, { limit: 1000 * MB, codec: 'av1' });
  assert.ok(av1.height > p.height, 'AV1 keeps a larger frame for the same budget');
});

test('portrait videos are scaled by their short side', () => {
  const K = load();
  const p = K.video.plan({ ...PHONE, width: 2160, height: 3840 }, { limit: 200 * MB });
  assert.ok(p.width < p.height);
  assert.equal(p.width, K.video.scaleTo(2160, 3840, p.width).width);
});

test('slim: a bloated file that fits shrinks to YouTube upload level, a lean one is kept', () => {
  const K = load();
  const fat = { size: 1800 * MB, duration: 300, width: 1920, height: 1080, fps: 30, videoCodec: 'avc', audioCodec: 'aac', audioBitrate: 192000, container: 'mp4' };
  assert.equal(K.video.plan(fat).action, 'keep', 'without slim nothing happens');
  const s = K.video.plan(fat, { slim: true });
  assert.equal(s.action, 'encode');
  assert.ok(Math.abs(s.videoBitrate - 8e6) < 1, 'YouTube 1080p30 reference');
  assert.ok(s.estSize < 400 * MB);
  const lean = { ...fat, size: 330 * MB };
  assert.equal(K.video.plan(lean, { slim: true }).action, 'keep');
});

test('maxShort caps the resolution', () => {
  const K = load();
  const p = K.video.plan({ ...PHONE, size: 900 * MB }, { maxShort: 1080 });
  assert.equal(p.action, 'encode');
  assert.equal(p.height, 1080);
  assert.ok(p.reasons.includes('RESOLUTION'));
});

test('retry lowers the bitrate after an overshoot, null once it fits', () => {
  const K = load();
  const p = K.video.plan(PHONE);
  const r = K.video.retry(p, PHONE, {}, p.limit + 80 * MB);
  assert.ok(r.videoBitrate < p.videoBitrate);
  assert.equal(r.constant, true); assert.equal(r.attempt, 2);
  assert.equal(K.video.retry(p, PHONE, {}, p.limit - 1), null);
});

test('rejects nonsense input', () => {
  const K = load();
  assert.throws(() => K.video.plan({ size: 1, duration: 0, width: 10, height: 10 }), { code: 'INVALID' });
  assert.throws(() => K.video.plan({ size: 10 * MB, duration: 36000, width: 1920, height: 1080, videoCodec: 'hevc', container: 'mp4' }, { limit: 1 * MB }), { code: 'INVALID' });
});

test('codecOf normalizes container and WebCodecs names', () => {
  const K = load();
  const c = K.video.codecOf;
  assert.equal(c('avc1.4d401f'), 'avc'); assert.equal(c('hev1.1.6'), 'hevc'); assert.equal(c('vp09.00.10.08'), 'vp9');
  assert.equal(c('av01.0.08M.08'), 'av1'); assert.equal(c('mp4a.40.2'), 'aac'); assert.equal(c('opus'), 'opus');
});

test('Q-Tube resources match what Q-Tube itself publishes', async () => {
  const sent = [];
  const K = load({ fetch: fakeFetch(), bridge: async (p) => { sent.push(p); return true; } });
  await K.bridge.detect();
  const blob = new Blob(['x'], { type: 'video/mp4' });
  const out = await K.video.qtube.publish({ name: 'Shahin', title: 'Mein Urlaub: Veracruz 4K!', description: 'Tag 1\n\nStrand <3',
    category: 17, cover: 'data:image/webp;base64,UklGRg==', extracts: ['data:image/webp;base64,AAAA', 'javascript:alert(1)'],
    file: { name: 'urlaub.mp4', type: 'video/mp4', size: 1234 }, duration: 61.5, blob });
  const req = sent.at(-1);
  assert.equal(req.action, 'PUBLISH_MULTIPLE_QDN_RESOURCES');
  const [doc, vid] = req.resources;
  assert.match(vid.identifier, /^qtube_vid_mein-urlaub-veracruz-4k_[a-z0-9]{6}$/);
  assert.equal(out.identifier, vid.identifier);
  assert.equal(doc.service, 'DOCUMENT'); assert.equal(doc.identifier, vid.identifier + '_metadata'); assert.equal(doc.filename, 'video_metadata.json');
  assert.equal(vid.service, 'VIDEO'); assert.equal(vid.file, blob); assert.equal(vid.tag1, 'qtube_vid_'); assert.equal(doc.tag1, 'qtube_vid_');
  const body = JSON.parse(Buffer.from(doc.data64, 'base64').toString('utf8'));
  assert.equal(body.version, 1); assert.equal(body.category, 17);
  assert.deepEqual(body.videoReference, { name: 'Shahin', identifier: vid.identifier, service: 'VIDEO' });
  assert.equal(body.htmlDescription, '<p>Tag 1</p><p>Strand &lt;3</p>');
  assert.equal(body.extracts.length, 1, 'only image data URIs');
  assert.equal(body.filename, 'Mein Urlaub Veracruz 4K!.mp4');
  assert.match(doc.description, /^\*\*category:17;subcategory:;code:[a-z0-9]{5}\*\*Tag 1/);
  assert.equal(body.code, /code:([a-z0-9]{5})/.exec(doc.description)[1]);
  assert.equal(body.commentsId, 'qtube_vid__cm_' + vid.identifier.split('_').pop());
  const back = K.video.qtube.parse(body);
  assert.equal(back.identifier, vid.identifier); assert.equal(back.duration, 61.5);
  assert.equal(K.video.qtube.parse({ title: 'x' }), null);
});

test('subcategories only where Q-Tube has them; categories sorted with Other last', () => {
  const K = load();
  const q = K.video.qtube;
  assert.equal(q.CATEGORIES.at(-1).name, 'Other');
  assert.equal(q.CATEGORIES[0].name, 'Animation');
  assert.equal(q.SUBCATEGORIES[1].at(-1).id, 199);
  const m = (category, subcategory) => q.metadata({ name: 'S', title: 't', category, subcategory }).body.subcategory;
  assert.equal(m(1, 106), 106);
  assert.equal(m(1, 401), '', 'Education subcategory under Movies is dropped');
  assert.equal(m(3, 101), '', 'Music has no subcategories');
});

const doc = (req) => JSON.parse(Buffer.from(req.data64, 'base64').toString('utf8'));
const COVER = 'data:image/webp;base64,UklGRg==';

test('batch publish: all videos plus a new playlist with one confirmation, in Q-Tube shape', async () => {
  const sent = [];
  const K = load({ fetch: fakeFetch(), bridge: async (p) => { sent.push(p); return true; } });
  await K.bridge.detect();
  const blob = new Blob(['x'], { type: 'video/mp4' });
  const out = await K.video.qtube.publishBatch({
    name: 'Shahin', titlePrefix: 'Veracruz ',
    videos: [{ title: 'Tag 1', description: 'a', category: 17, blob, file: { name: 'a.mp4', size: 1 } },
      { title: 'Tag 2', description: 'b', category: 17, blob, file: { name: 'b.mp4', size: 1 } }],
    playlist: { mode: 'new', title: 'Mexiko 2026', description: 'Reise', cover: COVER, category: 17 }
  });
  const req = sent.at(-1);
  assert.equal(req.action, 'PUBLISH_MULTIPLE_QDN_RESOURCES');
  assert.deepEqual(Array.from(req.resources, (r) => r.service), ['DOCUMENT', 'VIDEO', 'DOCUMENT', 'VIDEO', 'PLAYLIST']);
  assert.equal(out.identifiers.length, 2);
  assert.match(out.identifiers[0], /^qtube_vid_veracruz-tag-1_/, 'prefix is part of the title');
  const pl = req.resources[4];
  assert.match(pl.identifier, /^qtube_playlist_mexiko-2026_[a-z0-9]{6}$/);
  assert.equal(out.playlist, pl.identifier);
  const body = doc(pl);
  assert.equal(body.version, 1); assert.equal(body.image, COVER); assert.equal(body.category, 17);
  assert.deepEqual(body.videos.map((v) => v.identifier), Array.from(out.identifiers, (i) => i + '_metadata'));
  assert.ok(body.videos.every((v) => v.service === 'DOCUMENT' && v.name === 'Shahin' && /^[a-z0-9]{5}$/.test(v.code)));
  assert.equal(body.videos[0].code, doc(req.resources[0]).code, 'playlist code matches the video metadata');
  assert.match(pl.description, /^\*\*category:17;subcategory:;c:[a-z0-9]{5};c:[a-z0-9]{5};\*\*Reise/);
  assert.equal(body.commentsId, 'qtube_playlist__cm_' + pl.identifier.split('_').pop());
  await assert.rejects(K.video.qtube.publishBatch({ name: 'S', videos: [{ title: 'x', blob }], playlist: { mode: 'new', title: 'p', description: 'd' } }), { code: 'INVALID' }, 'cover required like in Q-Tube');
});

test('adding to an existing playlist keeps its fields and skips videos already in it', async () => {
  const sent = [];
  const existing = { title: 'Alt', version: 1, description: 'x', htmlDescription: '<p>x</p>', image: COVER, category: 4, subcategory: 400,
    commentsId: 'qtube_playlist__cm_abc', videos: [{ identifier: 'qtube_vid_a_1_metadata', service: 'DOCUMENT', name: 'Shahin', code: 'aaaaa' }] };
  const f = fakeFetch({
    '/arbitrary/PLAYLIST/Shahin/qtube_playlist_alt_abc': existing,
    '/arbitrary/resources/search': (u) => (u.includes('service=PLAYLIST') ? [
      { name: 'Shahin', identifier: 'qtube_playlist_alt_abc', metadata: { title: 'Alt' }, updated: 5 },
      { name: 'Other', identifier: 'qtube_playlist_x_1' }, { name: 'Shahin', identifier: 'foreign_thing' }] : [])
  });
  const K = load({ fetch: f, bridge: async (p) => { sent.push(p); return true; } });
  await K.bridge.detect();
  const mine = await K.video.qtube.myPlaylists('Shahin');
  assert.deepEqual(Array.from(mine, (p) => p.identifier), ['qtube_playlist_alt_abc']);
  assert.ok(f.calls.some((u) => u.includes('identifier=qtube_playlist_') && u.includes('name=Shahin')));
  const out = await K.video.qtube.publishBatch({ name: 'Shahin', videos: [{ title: 'Neu', blob: new Blob(['x']) }], playlist: { mode: 'existing', identifier: 'qtube_playlist_alt_abc' } });
  const pl = sent.at(-1).resources[2];
  assert.equal(pl.identifier, 'qtube_playlist_alt_abc');
  const body = doc(pl);
  assert.equal(body.title, 'Alt'); assert.equal(body.subcategory, 400); assert.equal(body.videos.length, 2);
  assert.equal(body.videos[1].identifier, out.identifiers[0] + '_metadata');
  const again = K.video.qtube.extendPlaylist('Shahin', 'qtube_playlist_alt_abc', existing, [existing.videos[0]]);
  assert.equal(again.data.videos.length, 1, 'no duplicates');
  assert.throws(() => K.video.qtube.extendPlaylist('Shahin', 'other_x', existing, []), { code: 'INVALID' });
});
