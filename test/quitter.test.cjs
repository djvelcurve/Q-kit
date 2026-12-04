/* Quitter/Torq format: hashes must match what qapp-core computes (values checked against Node's crypto and the post
 * prefix seen on QDN); readers build the right Core queries and skip own and deleted resources. */
const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const { load, fakeFetch } = require('./helpers.cjs');

const SALT = '6hMqDBxky6j1G2wZEHgIiOeApj3x3CP8LQwg0Ok0RVc=';
const ref = (w, n) => nodeCrypto.createHash('sha256').update(SALT + w).digest('base64').replace(/\+/g, '.').replace(/\//g, '~').replace(/_/g, '!').replace(/=+$/, '').slice(0, n);

test('hashes and prefixes match qapp-core and the posts on QDN', () => {
  const K = load();
  assert.equal(K.quitter.postPrefix(), 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-', 'Root-Präfix wie in shared/torq');
  assert.equal(K.quitter.replyPrefix(), 'MhNiRYdzkaP9dz-Tj2WBN-');
  for (const w of ['Lumen', 'nova-river', 'Ünïcødé Name', 'follow']) assert.equal(K.quitter.hash(w, 14), ref(w, 14), w);
  assert.equal(K.quitter.mentionTag('Lumen'), '~@' + ref('Lumen', 14) + '~');
  assert.equal(K.quitter.replyTag('Lumen'), '~rply' + ref('Lumen', 14) + '~');
  assert.equal(K.quitter.followId('Lumen'), ref('follow', 14) + ref('Lumen', 14));
  assert.equal(K.quitter.likeId('POSTID'), ref('like', 14) + ref('POSTID', 14));
  assert.equal(K.quitter.prefix('REPOST', 'POSTID'), ref('quitter', 14) + '-' + ref('REPOST', 6) + '-' + ref('POSTID', 14) + '-');
  assert.equal(K.quitter.prefix('POST', null), ref('quitter', 14) + '-' + ref('POST', 6) + '-00000000000000-');
  assert.equal(K.quitter.postLink('Torq', 'a b', 'X'), 'qortal://APP/Torq/post/a%20b/X');
});

test('mentions and replies search by description tag, skip self, deleted and old ones', async () => {
  const seen = [];
  const f = fakeFetch({
    '/arbitrary/resources/search': (p) => {
      const u = new URL(p, 'http://n');
      seen.push(u.searchParams);
      const desc = u.searchParams.get('description');
      if (desc && desc.startsWith('~@')) return [
        { name: 'Ann', identifier: 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-aaa-v1', created: 3000, size: 400 },
        { name: 'Lumen', identifier: 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-own-v1', created: 4000, size: 400 },
        { name: 'Del', identifier: 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-del-v1', created: 5000, size: 32 },
        { name: 'Old', identifier: 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-old-v1', created: 500, size: 400 }
      ];
      if (desc && desc.startsWith('~rply')) return [{ name: 'Bob', identifier: 'MhNiRYdzkaP9dz-Tj2WBN-x-v1', created: 2000, size: 300 }];
      return [];
    }
  });
  const K = load({ fetch: f });
  await K.bridge.detect();
  const m = await K.quitter.mentions('Lumen', { since: 1000 });
  assert.deepEqual(Array.from(m, (x) => x.type + ':' + x.from), ['mention:Ann']);
  const q = seen.at(-1);
  assert.equal(q.get('service'), 'DOCUMENT');
  assert.equal(q.get('identifier'), K.quitter.postPrefix());
  assert.equal(q.get('prefix'), 'true');
  assert.equal(q.get('description'), K.quitter.mentionTag('Lumen'));
  assert.equal(q.get('after'), '1000');
  const r = await K.quitter.replies('Lumen');
  assert.deepEqual(Array.from(r, (x) => x.from), ['Bob']);
  assert.equal(seen.at(-1).get('identifier'), K.quitter.replyPrefix());
});

test('followers, following hashes, posts of chosen names, reactions on own posts', async () => {
  const K0 = load();
  const head = K0.quitter.hash('follow', 14);
  const f = fakeFetch({
    '/arbitrary/resources/search': (p) => {
      const u = new URL(p, 'http://n');
      const id = u.searchParams.get('identifier');
      const names = u.searchParams.getAll('name');
      if (id === head + K0.quitter.nameHash('Lumen')) return [{ name: 'Fan', identifier: id, created: 10, size: 50 }];
      if (id === head && names[0] === 'Lumen') return [
        { name: 'Lumen', identifier: head + K0.quitter.nameHash('Ann'), created: 5, size: 50 },
        { name: 'Lumen', identifier: head + K0.quitter.nameHash('Gone'), created: 6, size: 32 }
      ];
      if (id === K0.quitter.postPrefix() && names.length) {
        if (names[0] === 'Lumen' && names.length === 1 && u.searchParams.get('limit') === '2') return [{ name: 'Lumen', identifier: 'P1', created: 1, size: 9 }];
        return [{ name: 'Ann', identifier: 'A1', created: 7, size: 9 }];
      }
      if (id === K0.quitter.likeId('P1')) return [{ name: 'Liker', identifier: id, created: 20, size: 9 }, { name: 'Lumen', identifier: id, created: 21, size: 9 }];
      if (id === K0.quitter.repostPrefix('P1')) return [{ name: 'Rep', identifier: id + 'x', created: 30, size: 9 }];
      return [];
    }
  });
  const K = load({ fetch: f });
  await K.bridge.detect();
  assert.deepEqual(Array.from(await K.quitter.followers('Lumen'), (x) => x.from), ['Fan']);
  const set = await K.quitter.following('Lumen');
  assert.equal(K.quitter.isFollowed(set, 'Ann'), true);
  assert.equal(K.quitter.isFollowed(set, 'Gone'), false, 'entfolgt = Platzhalter');
  assert.deepEqual(Array.from(await K.quitter.postsBy(['Ann', 'Cy']), (x) => x.from), ['Ann']);
  assert.deepEqual(Array.from(await K.quitter.postsBy([])), []);
  const re = await K.quitter.reactions('Lumen', { posts: 2 });
  assert.deepEqual(Array.from(re, (x) => x.type + ':' + x.from + ':' + x.post), ['repost:Rep:P1', 'like:Liker:P1']);
});

test('Hub notification filters per kind', () => {
  const K = load();
  const m = K.quitter.notifyFilters.mention('Lumen');
  assert.equal(m.description, K.quitter.mentionTag('Lumen'));
  assert.equal(m.identifier, K.quitter.postPrefix());
  assert.equal(K.quitter.notifyFilters.reply('Lumen').identifier, K.quitter.replyPrefix());
  assert.equal(K.quitter.notifyFilters.follower('Lumen').identifier, K.quitter.followId('Lumen'));
  assert.deepEqual(Array.from(K.quitter.notifyFilters.posts(['A', 'B']).names), ['A', 'B']);
});
