/* QKit.fitclub: the Fitness Club weekly challenge as other apps see it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fakeFetch } = require('./helpers.cjs');

const ME = 'Qme', ADMIN = 'Qadmin';
const enc = (o) => 'GRP' + Buffer.from(JSON.stringify(o)).toString('base64');
const plain = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
// Group "encryption" of the fake UI: prefix + base64; decrypt hands back the base64 like the Hub does.
const bridge = (log, extra = {}) => async (p) => {
  log.push(p);
  if (extra[p.action]) return extra[p.action](p);
  if (p.action === 'ENCRYPT_QORTAL_GROUP_DATA') return 'GRP' + p.data64;
  if (p.action === 'DECRYPT_QORTAL_GROUP_DATA') { if (!String(p.data64).startsWith('GRP')) throw new Error('bad'); return String(p.data64).slice(3); }
  if (p.action === 'PUBLISH_QDN_RESOURCE') return { signature: 'sig' };
  throw new Error('unexpected ' + p.action);
};
function node({ tokens = 1, member = true, library = null, result = null, show = null, extra = {} } = {}) {
  const wk = load().fitclub.week().key;
  return fakeFetch({
    '/assets/balances': tokens ? [{ address: ME, assetId: 18, assetName: 'Fitness Club', balance: tokens }] : [],
    '/groups/member/': member ? [{ groupId: 868 }, { groupId: 869 }] : [{ groupId: 868 }],
    '/groups/members/869': { members: [{ member: ADMIN, isAdmin: true }] },
    '/names/address/': [{ name: 'ClubAdmin' }],
    '/arbitrary/resources/search': (u) => {
      if (u.includes('identifier=fitnessclub-week-')) return show ? [{ name: show.by || 'ClubAdmin', service: 'DOCUMENT', identifier: 'fitnessclub-week-' + wk, updated: 6 }] : [];
      if (u.includes('identifier=symmetric-qchat-group-869')) return [{ name: 'ClubAdmin', service: 'DOCUMENT_PRIVATE', identifier: 'symmetric-qchat-group-869', updated: 1 }];
      return library ? [{ name: 'ClubAdmin', service: 'DOCUMENT', identifier: 'fitnessclub-library', updated: 5 }] : [];
    },
    '/arbitrary/DOCUMENT/ClubAdmin/fitnessclub-week-': show ? plain(show.doc) : 404,
    '/arbitrary/DOCUMENT/Stranger/fitnessclub-week-': show ? plain(show.doc) : 404,
    '/groups/joinrequests/address/': [],
    '/groups/invites/group/869': [],
    '/groups/invites/': [],
    '/groups/joinrequests/869': [],
    '/arbitrary/DOCUMENT/ClubAdmin/fitnessclub-library': library ? enc(library) : 404,
    '/arbitrary/DOCUMENT/Me/fitnessclub-cr-': (p) => (result ? enc(result) : 404),
    ...extra
  });
}

test('built-in library and rotation match the Fitness Club app exactly', () => {
  const K = load();
  const file = path.join(__dirname, '..', '..', 'apps', 'fitness-club', 'index.html');
  if (fs.existsSync(file)) {   // only in the app monorepo, not in the public kit mirror
    const src = fs.readFileSync(file, 'utf8');
    const raw = eval(/const RAW_LIB = (\[[\s\S]*?\n\]);/.exec(src)[1]);
    assert.equal(JSON.stringify(K.fitclub._raw()), JSON.stringify(raw), 'RAW list differs from apps/fitness-club – copy it over');
    assert.match(src, /key < '2026w40' \? y\*53\+w : weekSerial\(key\)-weekSerial\('2026w40'\)\+2026\*53\+40/, 'rotation rule changed in the club');
  }
  // Known weeks of the club's rotation (computed with the club's own code)
  const lib = K.fitclub.builtin();
  assert.equal(K.fitclub.challenge(lib, '2026w49', 'de').id, K.fitclub.rotation(lib)[(K.fitclub.weekSerial('2026w49') - K.fitclub.weekSerial('2026w40') + 2026 * 53 + 40) % 48].id);
  assert.equal(K.fitclub.challenge(lib, '2026w39', 'en').id, K.fitclub.rotation(lib)[(2026 * 53 + 39) % 48].id);
});

test('weeks are ISO weeks in UTC', () => {
  const K = load();
  assert.equal(K.fitclub.week(new Date('2026-12-02T15:00:00Z')).key, '2026w49');
  assert.equal(K.fitclub.week(new Date('2027-01-01T12:00:00Z')).key, '2026w53');
  assert.equal(K.fitclub.daysLeft(new Date('2026-12-06T10:00:00Z')), 1, 'Sunday is the last day');
  assert.ok(Number.isNaN(K.fitclub.weekSerial('2025w53')), '2025 has no week 53');
});

test('a week resolves to snapshot, then plan, then rotation; texts fall back to English', () => {
  const K = load();
  const lib = K.fitclub.normLib({ challenges: [
    { id: 'a', unit: 'reps', target: 100, cat: 's', t: { en: ['A', 'a'], de: ['A-de', 'a-de'] } },
    { id: 'b', unit: 'min', target: 30, cat: 'e', t: { en: ['B', 'b'] } }
  ], schedule: { '2026w49': 'b' }, snapshots: { '2026w48': { id: 'old', unit: 'km', target: 5, t: { en: ['Old', ''] } } } }, new Date('2026-12-02'));
  assert.equal(K.fitclub.challenge(lib, '2026w49', 'de').title, 'B');
  assert.equal(K.fitclub.challenge(lib, '2026w48', 'de').id, 'old');
  const r = K.fitclub.challenge(lib, '2026w50', 'de');
  assert.ok(['a', 'b'].includes(r.id));
  assert.equal(r.source, 'rotation');
  assert.throws(() => K.fitclub.normLib({ challenges: [{ id: 'x', unit: 'days', target: 9, t: { en: ['X'] } }] }));
});

test('results only count for this week\'s challenge with a sane value', () => {
  const K = load();
  const ch = { id: 'steps-5', week: '2026w49', unit: 'days' };
  assert.equal(K.fitclub.normResult({ week: '2026w49', cid: 'steps-5', value: 3 }, ch).value, 3);
  assert.equal(K.fitclub.normResult({ week: '2026w49', cid: 'steps-5', value: 8 }, ch), null);
  assert.equal(K.fitclub.normResult({ week: '2026w48', cid: 'steps-5', value: 3 }, ch), null);
  assert.equal(K.fitclub.normResult({ week: '2026w49', cid: 'other', value: 3 }, ch), null);
  assert.equal(K.fitclub.addTo(6, 3, 'days'), 7);
  assert.equal(K.fitclub.addTo(12.25, 0.3, 'km'), 12.6);
  assert.equal(K.fitclub.addTo(120, 35, 'reps'), 155);
});

test('overview: no token -> notoken, without asking for groups or the library', async () => {
  const f = node({ tokens: 0 });
  const K = load({ bridge: bridge([]), fetch: f });
  await K.bridge.detect();
  const o = await K.fitclub.overview(ME, 'Me', 'de');
  assert.equal(o.state, 'notoken');
  assert.ok(!f.calls.some(u => u.startsWith('/groups/member/')));
});

test('overview: token but not in the Challenges group -> nomember', async () => {
  const K = load({ bridge: bridge([]), fetch: node({ member: false }) });
  await K.bridge.detect();
  assert.equal((await K.fitclub.overview(ME, 'Me', 'en')).state, 'nomember');
});

test('overview reads the club library and the own total; saveResult publishes the new total encrypted', async () => {
  const wk = (() => { const L = load(); return L.fitclub.week().key; })();
  const library = { challenges: [{ id: 'club-1', unit: 'reps', target: 300, cat: 's', t: { en: ['300 push-ups', 'x'], de: ['300 Liegestütze', 'y'] } }] };
  const log = [];
  const K = load({ bridge: bridge(log), fetch: node({ library, result: { v: 1, week: wk, cid: 'club-1', value: 120, note: 'n', ts: 1 } }) });
  await K.bridge.detect();
  const o = await K.fitclub.overview(ME, 'Me', 'de');
  assert.equal(o.state, 'ok');
  assert.equal(o.source, 'club');
  assert.equal(o.ch.title, '300 Liegestütze');
  assert.equal(o.result.value, 120);

  const queued = [];
  const saved = await K.fitclub.saveResult('Me', o.ch, K.fitclub.addTo(o.result.value, 40, o.ch.unit), o.result.note, { request: async (p) => { queued.push(p); return { signature: 's' }; } });
  assert.equal(saved.value, 160);
  assert.equal(queued.length, 1, 'publish goes through the app\'s own queue');
  assert.equal(queued[0].identifier, 'fitnessclub-cr-' + wk);
  assert.equal(queued[0].service, 'DOCUMENT');
  const body = JSON.parse(Buffer.from(queued[0].data64.slice(3), 'base64').toString());
  assert.deepEqual({ ...body, ts: 0 }, { v: 1, week: wk, cid: 'club-1', value: 160, note: 'n', ts: 0 });
  assert.equal(log.find(p => p.action === 'ENCRYPT_QORTAL_GROUP_DATA').groupId, 869);
});

test('an unreadable own result is reported, not treated as zero', async () => {
  const K = load({ bridge: bridge([], { DECRYPT_QORTAL_GROUP_DATA: async () => { throw new Error('no key'); } }), fetch: node({ result: { v: 1 } }) });
  await K.bridge.detect();
  const o = await K.fitclub.overview(ME, 'Me', 'en');
  assert.equal(o.state, 'ok');
  assert.equal(o.result, null);
  assert.ok(o.resultError);
});

test('a published library that cannot be read is an error, not the built-in fallback', async () => {
  const K = load({ bridge: bridge([], { DECRYPT_QORTAL_GROUP_DATA: async () => { throw new Error('no key'); } }), fetch: node({ library: { challenges: [] } }) });
  await K.bridge.detect();
  await assert.rejects(K.fitclub.library(), { code: 'UNAVAILABLE' });
});

test('a publish answered with an error (instead of rejected) is a failure, also through an app\'s own request function', async () => {
  const wk = load().fitclub.week().key;
  const K = load({ bridge: bridge([]), fetch: node({ library: { challenges: [{ id: 'c', unit: 'reps', target: 10, cat: 's', t: { en: ['C', ''] } }] } }) });
  await K.bridge.detect();
  const ch = { id: 'c', week: wk, unit: 'reps', target: 10 };
  await assert.rejects(K.fitclub.saveResult('Me', ch, 5, '', { request: async () => ({ error: 'Insufficient balance' }) }), { code: 'REJECTED', message: /Insufficient balance/ });
  await assert.rejects(K.fitclub.saveResult('Me', ch, 5, '', { request: async () => false }), { code: 'REJECTED' });
  await assert.rejects(K.fitclub.saveResult('Me', ch, 5, '', { request: async () => undefined }), { code: 'REJECTED' });
});

test('Qortal Go key download error: fetch the group key, then retry with refreshCache', async () => {
  const log = [];
  let first = true;
  const K = load({ bridge: bridge(log, {
    ENCRYPT_QORTAL_GROUP_DATA: async (p) => { if (first) { first = false; const e = new Error("Failed to execute 'atob': The string contains invalid characters."); e.name = 'InvalidCharacterError'; throw e; } return 'GRP' + p.data64; },
    GET_QDN_RESOURCE_STATUS: async () => ({ status: 'READY' }),
    FETCH_QDN_RESOURCE: async () => 'cW9ydGFsR3JvdXBFbmNyeXB0ZWREYXRh'
  }), fetch: node({ extra: { '/groups/members/869': { members: [{ member: ADMIN, isAdmin: true, primaryName: 'ClubAdmin' }] } } }) });
  await K.bridge.detect();
  const out = await K.crypto.encryptForGroup(869, { a: 1 }, false);
  assert.ok(out.startsWith('GRP'));
  const acts = log.map(p => p.action);
  assert.deepEqual(acts, ['ENCRYPT_QORTAL_GROUP_DATA', 'GET_QDN_RESOURCE_STATUS', 'FETCH_QDN_RESOURCE', 'ENCRYPT_QORTAL_GROUP_DATA']);
  assert.equal(log[1].identifier, 'symmetric-qchat-group-869'); assert.equal(log[1].name, 'ClubAdmin');
  assert.equal(log[3].refreshCache, true);
});

test('encryption answering something that is not base64 is an error, not data to publish', async () => {
  const K = load({ bridge: bridge([], { ENCRYPT_QORTAL_GROUP_DATA: async () => 'Error: group key missing' }), fetch: node() });
  await K.bridge.detect();
  await assert.rejects(K.crypto.encryptForGroup(869, { a: 1 }, false), { code: 'INVALID' });
});

const DOC = (wk) => ({ v: 1, kind: 'challenge-week', week: wk, challenge: { id: 'walk-20', unit: 'km', target: 20, cat: 'e', t: { en: ['20 km on foot', ''], de: ['20 km zu Fuß', 'Gehen zählt.'] } } });

test('showcase: only the running week, public inside a bundle, only one challenge', () => {
  const K = load();
  const lib = K.fitclub.normLib({ challenges: [
    { id: 'a', unit: 'reps', target: 100, cat: 's', t: { en: ['A', ''] } }, { id: 'b', unit: 'min', target: 30, cat: 'e', t: { en: ['B', ''] } }
  ], schedule: {} });
  const wk = K.fitclub.week().key;
  const r = K.fitclub.showcaseResource('Me', lib, wk);
  assert.equal(r.identifier, 'fitnessclub-week-' + wk); assert.equal(r.service, 'DOCUMENT'); assert.equal(r.disableEncrypt, true);
  const doc = JSON.parse(Buffer.from(r.data64, 'base64').toString());
  assert.deepEqual(Object.keys(doc).sort(), ['challenge', 'kind', 'v', 'week']);
  assert.equal(doc.challenge.id, K.fitclub.challenge(lib, wk, 'en').id);
  assert.ok(!('challenges' in doc) && !('schedule' in doc), 'never the library');
  assert.throws(() => K.fitclub.showcaseResource('Me', lib, '2099w01'), /running week/);
});

test('no token: the showcase of an admin is shown, a stranger\'s is not; without one ch is null (teaser)', async () => {
  const wk = load().fitclub.week().key;
  const K = load({ bridge: bridge([]), fetch: node({ tokens: 0, show: { doc: DOC(wk) } }) });
  await K.bridge.detect();
  const o = await K.fitclub.overview(ME, 'Me', 'de');
  assert.equal(o.state, 'notoken'); assert.equal(o.canLog, false); assert.equal(o.source, 'showcase'); assert.equal(o.ch.title, '20 km zu Fuß');
  const K2 = load({ bridge: bridge([]), fetch: node({ tokens: 0, show: { doc: DOC(wk), by: 'Stranger' } }) }); await K2.bridge.detect();
  assert.equal((await K2.fitclub.overview(ME, 'Me', 'de')).ch, null, 'a showcase by a non-admin is ignored');
  const K3 = load({ bridge: bridge([]), fetch: node({ tokens: 0 }) }); await K3.bridge.detect();
  const o3 = await K3.fitclub.overview('', null, 'de');
  assert.equal(o3.ch, null); assert.equal(o3.state, 'notoken');
  const K4 = load({ bridge: bridge([]), fetch: node({ tokens: 0, show: { doc: DOC('2026w01') } }) }); await K4.bridge.detect();
  assert.equal((await K4.fitclub.overview(ME, 'Me', 'de')).ch, null, 'another week\'s showcase does not count');
});

test('token without the group: pending and invited are reported', async () => {
  const K = load({ bridge: bridge([]), fetch: node({ member: false, extra: { '/groups/joinrequests/address/': [{ groupId: 869 }], '/groups/invites/': [{ groupId: 869, expiry: Date.now() + 1e6 }] } }) });
  await K.bridge.detect();
  const o = await K.fitclub.overview(ME, 'Me', 'en');
  assert.equal(o.state, 'nomember'); assert.equal(o.pending, true); assert.equal(o.invited, true); assert.equal(o.canLog, false);
});

test('admin: isAdmin, showcaseState, join requests of holders only and not yet invited; invite/join check answers', async () => {
  const wk = load().fitclub.week().key;
  const f = fakeFetch({
    '/groups/members/869': { members: [{ member: ADMIN, isAdmin: true }] },
    '/names/address/': [{ name: 'ClubAdmin' }],
    '/arbitrary/resources/search': (u) => u.includes('fitnessclub-week-') ? [{ name: 'ClubAdmin', service: 'DOCUMENT', identifier: 'fitnessclub-week-' + wk, updated: 1 }] : [],
    '/arbitrary/DOCUMENT/ClubAdmin/fitnessclub-week-': plain(DOC(wk)),
    '/groups/joinrequests/869': [{ joiner: 'Qholder' }, { joiner: 'Qnone' }, { joiner: 'Qinvited' }],
    '/groups/invites/group/869': [{ invitee: 'Qinvited', expiry: Date.now() + 1e6 }],
    '/assets/balances': (u) => u.includes('Qholder') ? [{ address: 'Qholder', assetId: 18, balance: 1 }] : u.includes('Qinvited') ? [{ address: 'Qinvited', assetId: 18, balance: 3 }] : []
  });
  const K = load({ bridge: bridge([]), fetch: f });
  await K.bridge.detect();
  assert.equal(await K.fitclub.isAdmin(ADMIN), true); assert.equal(await K.fitclub.isAdmin(ME), false);
  const lib = K.fitclub.normLib({ challenges: [{ id: 'walk-20', unit: 'km', target: 20, cat: 'e', t: { en: ['x', ''] } }] });
  assert.deepEqual({ ...(await K.fitclub.showcaseState(lib)) }, { exists: true, current: true });
  const lib2 = K.fitclub.normLib({ challenges: [{ id: 'other', unit: 'km', target: 5, cat: 'e', t: { en: ['x', ''] } }] });
  assert.equal((await K.fitclub.showcaseState(lib2)).current, false);
  const reqs = await K.fitclub.joinRequests();
  assert.deepEqual(JSON.parse(JSON.stringify(reqs)), [{ address: 'Qholder', tokens: 1 }]);
  const sent = [];
  await K.fitclub.invite('Qholder', { request: async (p) => { sent.push(p); return { signature: 'x' }; } });
  assert.deepEqual({ ...sent[0] }, { action: 'INVITE_TO_GROUP', groupId: 869, inviteeAddress: 'Qholder', inviteTime: 604800 });
  await assert.rejects(K.fitclub.invite('Qholder', { request: async () => ({ error: 'nope' }) }), { code: 'REJECTED' });
  await assert.rejects(K.fitclub.join({ request: async () => false }), { code: 'REJECTED' });
});

 test('result verification distinguishes stale, matching and newer revisions without writing', async()=>{ const wk=load().fitclub.week().key;const ch={id:'c',week:wk,unit:'days'};const submitted={week:wk,cid:'c',value:4,note:'',ts:20}; const K=load({bridge:bridge([]),fetch:node({result:{...submitted,value:3,ts:10}})});await K.bridge.detect();assert.equal((await K.fitclub.verifyResult('Me',ch,submitted)).status,'pending');assert.equal(K.fitclub.resultStatus(submitted,submitted),'verified');assert.equal(K.fitclub.resultStatus({...submitted,value:2,ts:21},submitted),'superseded');assert.equal(K.fitclub.resultStatus({...submitted,value:3},submitted),'pending');assert.equal(K.fitclub.resultStatus(null,submitted),'pending');});

test('explicit day evidence survives note edits and rejects duplicate or out-of-week dates',()=>{
  const K=load(), wk='2026w50', ch={id:'water',week:wk,unit:'days'};
  const today='2026-12-08', yesterday='2026-12-07', ts=Date.parse(today+'T05:30:00Z');
  const legacy={week:wk,cid:ch.id,value:1,note:'edited',ts};
  assert.equal(K.fitclub.dayEvidence(legacy,today),'unknown');
  assert.equal(K.fitclub.dayEvidence({...legacy,loggedDays:[yesterday]},today),'not-counted');
  assert.equal(K.fitclub.dayEvidence({...legacy,loggedDays:[today]},today),'counted');
  assert.equal(K.fitclub.normResult({...legacy,loggedDays:[today,today],value:2},ch),null);
  assert.equal(K.fitclub.normResult({...legacy,loggedDays:['2026-12-06']},ch),null);
  assert.equal(K.fitclub.normResult({...legacy,loggedDays:[today,yesterday]},ch),null);
  assert.equal(K.fitclub.resultStatus({...legacy,loggedDays:[yesterday]},{...legacy,loggedDays:[today]}),'pending');
  assert.equal(K.fitclub.resultStatus({...legacy,loggedDays:[today]},{...legacy,loggedDays:[today]}),'verified');
});
