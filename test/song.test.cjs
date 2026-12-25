/* QKit.song: readable titles, real artists, tags and "is this music?" — fixtures are real rows from QDN, 2026-12-25. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const S = load().song;
const row = (name, identifier, title, description, size = 6e6) => ({ name, identifier, size, metadata: title === undefined ? undefined : { title, description } });

test('percent-encoded Q-Music descriptions become readable', () => {
  const t = S.read(row('Stonecrow', 'enjoymusic_song_06_smash_n_grab_7d7342d0', "06 Smash 'N' Grab", "title=06%20Smash%20'N'%20Grab;author=AC%2FDC;album=Black%20Ice;genre=Rock;language=Australian"));
  assert.equal(t.title, "Smash 'N' Grab"); assert.equal(t.artist, 'AC/DC'); assert.equal(t.artistKnown, true);
  assert.equal(t.album, 'Black Ice'); assert.deepEqual([...t.tags], ['rock']); assert.equal(t.kind, 'music');
});
test('track number in the title goes, numbers that belong to it stay', () => {
  const q = (title, album) => S.read(row('Stonecrow', 'enjoymusic_song_x', title, `title=${title};author=X Y${album ? ';album=A' : ''}`)).title;
  assert.equal(q('10 80 MPH blues', true), '80 MPH blues');
  assert.equal(q('12. Sadeness (Meditation)'), 'Sadeness (Meditation)');
  assert.equal(q('05-enigma-northern_lights'), 'enigma-northern lights');
  assert.equal(q('99 Luftballons', true), '99 Luftballons');
  assert.equal(q('7 Seconds'), '7 Seconds');
  assert.equal(q('1999'), '1999');
});
test('a track number in the artist field is not an artist', () => {
  const t = S.read(row('AgoristMarket', 'enjoymusic_song_take_a_pebble_2012_r_nBv7lAOg', 'Take a Pebble (2012 Remastered Version)', 'title=Take a Pebble (2012 Remastered Version);author=02;genre=Rock & Metal;mood=Progressive Rock;notes=x'));
  assert.equal(t.artist, 'AgoristMarket'); assert.equal(t.artistKnown, false);
  assert.deepEqual([...t.tags], ['rock', 'metal', 'progressive rock']);
});
test('album prefix, file extension and uploader as author', () => {
  const t = S.read(row('Simon James', 'enjoymusic_song_the_very_best_of_lou_5a13cbe1', 'The Very Best Of Louis Armstrong (2003) — CD1 · 02 Louis Armstrong - Cheek to',
    'title=The%20Very%20Best%20Of%20Louis%20Armstrong%20(2003)%20%E2%80%94%20CD1%20%C2%B7%2002%20Louis%20Armstrong%20-%20Cheek%20to%20Cheek.mp3;author=Simon%20James;album=Louis%20Armstrong'));
  assert.equal(t.artist, 'Louis Armstrong'); assert.equal(t.title, 'Cheek to Cheek');
});
test('"Song - Remastered" is not split into artist and title', () => {
  const t = S.read(row('NodeFM', 'nodefm-audio-1', 'Heaven - Live at Lowlands'));
  assert.equal(t.title, 'Heaven - Live at Lowlands'); assert.equal(t.artist, 'NodeFM');
});
test('values cut inside an escape and plain percent signs survive', () => {
  assert.equal(S.decode('Caf%C3%A9'), 'Café'); assert.equal(S.decode('Caf%C3'), 'Caf'); assert.equal(S.decode('A%20B%2'), 'A B');
  assert.equal(S.decode('100% Pure'), '100% Pure');
});
test('talk and station jingles are not music, songs from music apps stay', () => {
  const k = (...a) => S.read(row(...a)).kind;
  assert.equal(k('WINNER', 'enjoymusic_podcast_the_winner_cast_131', 'The Winner Cast #131 - Community'), 'spoken');
  assert.equal(k('igorcoin', 'earbump_song_first_english_podcas_lqlJjbUp', 'First english podcast', 'v=earbump1;genre=Other;author=Igorcoin'), 'spoken');
  assert.equal(k('A3Podcast', 'qpodcasts-episode-8dc2db91-4106-audio'), 'spoken');
  assert.equal(k('iffi vaba mees', 'nodefm-audio-d0fe2e91', 'Jingle - 9'), 'jingle');
  assert.equal(k('igorcoin', 'nodefm-submission-audio-a2651658', 'Victory FM – sinu võit', undefined, 523552), 'jingle');
  assert.equal(k('NodeFM', 'nodefm-audio-c917aa97', 'Eins Zwei Polizei'), 'music');
  assert.equal(k('X', 'enjoymusic_song_the_test_1', 'The Test', 'title=The Test;author=The Chemical Brothers'), 'music');
  assert.equal(k('X', 'abc_talk', 'Interview mit Ana'), 'spoken');
});
test('random identifiers without metadata give no fake title', () => {
  const t = S.read(row('Rhythms of Health', '7l1NGsWiY0SgPb-vOFLiZ-FLtUYOl~iwQaY2-s57K2Nwwo8bXEcp-v1'));
  assert.equal(t.titleKnown, false); assert.equal(t.title, ''); assert.equal(t.kind, 'unknown');
  assert.equal(S.read(row('N', 'nodefm-audio-d0fe2e91-f854-4c77-aa58-2865f58860a0')).titleKnown, false);
  assert.equal(S.read(row('Stonecrow', 'pub-q-manager-whiskey_man')).title, 'whiskey man');
  assert.equal(S.read(row('DJ Velcurve', 'earbump_song_reggaeton_mix_1_ZOVRVerk')).title, 'reggaeton mix 1');
});
test('fromFilename and spread', () => {
  assert.deepEqual({ ...S.fromFilename("03 - Ian Moss - Tucker's Daughter.mp3") }, { title: "Tucker's Daughter", artist: 'Ian Moss' });
  assert.equal(S.fromFilename('a8f3Qz91.mp3'), null);
  const l = S.spread([1, 2, 3, 4].map((i) => ({ name: 'NodeFM', artist: 'NodeFM', i })).concat({ name: 'B', artist: 'B' }), 2);
  assert.equal(l.length, 3);
});
test('empty and hostile rows never throw', () => {
  for (const r of [null, {}, { metadata: { title: 5, tags: 'x', description: {} } }, { identifier: 'x', metadata: { description: 'title=%E0%A4%A;author=%' } }]) S.read(r);
});
