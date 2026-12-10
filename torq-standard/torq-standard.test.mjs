// Test vectors of "Torq Standard: Comments v1", section 16, plus the parts of the
// reference modules that apps rely on. Run: node --test torq-standard/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  subjects, threadKey, nameKey, foreignParentKey, buildDescription, buildBody,
  buildSubjectRecord, bodyGoesOnChain, parseIdentifier, commentIdentifier, newCommentId,
  parseDescription, buildTree, normalizeSubject, deletedDescription,
} from './torq-standard-comments.mjs';
import { parseAppLink, parseManifest, matchRoute, routeResource, buildCard, commentsSubject, isAllowedImage } from './torq-standard-embeds.mjs';

const bytes = (s) => new TextEncoder().encode(s).length;
const video = subjects.qdn('DOCUMENT', 'simon james', 'qtube_vid_example_abc123_metadata');

test('thread keys (section 16)', async () => {
  assert.equal(await threadKey(video), 'b23a0cdd0c20a7ae');
  assert.equal(await threadKey(subjects.qdn('DOCUMENT', 'simon james', 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1')), '863a17ae1dd14cac');
  assert.equal(await threadKey(subjects.qdn('APP', 'torq')), 'c15fec2b66a28b75');
  assert.equal(await threadKey(subjects.tx('3tQ7exampleSignatureBase58')), '2944ae96c8ab58bd');
  assert.equal(await threadKey(subjects.address('QhKg9DUiJViD1Z5aVb9tzmatVvezUTa7pu')), '965e5c417a19d543');
  assert.equal(await threadKey(subjects.name('simon james')), '7be3b17dbd787f4c');
});

test('subjects are normalised: upper-case service, trimmed lower-case name, no "default"', async () => {
  assert.equal(subjects.qdn('document', ' Simon James ', 'qtube_vid_example_abc123_metadata'), video);
  assert.equal(subjects.qdn('APP', 'Torq', 'default'), 'APP:torq');
  assert.equal(normalizeSubject('DOCUMENT:Simon James\nqtube_vid_example_abc123_metadata'), video);
});

test('name keys (section 16)', async () => {
  assert.equal(await nameKey('Simon James'), '435d51c8fc0d6319');
  assert.equal(await nameKey(' simon james'), '435d51c8fc0d6319');
  assert.equal(await nameKey('Bob'), '81b637d8fcd2c6da');
  assert.equal(await nameKey('Alice'), '2bd806c97f0e00af');
});

test('older-comment key (section 16)', async () => {
  assert.equal(await foreignParentKey('DOCUMENT', 'Simon James', 'MhNiRYdzkaP9dz-Tj2WBN-AAAAAAAAAAAAAA-BBBBBBBBBBBBBBB-v1'), '4d0cbd60e43a');
});

test('description, body and subject record of the example answer (section 16)', async () => {
  const text = 'Great video!\nThe part at 3:10 is my favourite.';
  const description = buildDescription({ answersKey: await nameKey('Simon James'), text });
  assert.equal(description, '~tqc1~~r:435d51c8fc0d6319~\nGreat video!\nThe part at 3:10 is my favourite.');
  assert.equal(bytes(description), 73);
  const body = buildBody({ text });
  assert.equal(body, '{"tqc":1,"text":"Great video!\\nThe part at 3:10 is my favourite."}');
  assert.equal(bytes(body), 66);
  assert.ok(bodyGoesOnChain(body));
  const record = buildSubjectRecord(video, 'b23a0cdd0c20a7ae');
  assert.equal(record.identifier, 'tqc1-b23a0cdd0c20a7ae-subject');
  assert.equal(record.description, '~tqc1~~s~\nDOCUMENT:simon james\nqtube_vid_example_abc123_metadata');
  assert.equal(bytes(record.description), 64);
  assert.equal(bytes(record.body), 77);
});

test('a long text stays within 240 bytes, keeps its start and adds keywords', async () => {
  const text = 'Steps to create an entity relationship diagram: first identify the entities, the things your system keeps track of, like customers, orders and products. Then find the relationships between them and note the cardinality of every relationship. Add the attributes to each entity and mark the keys. Finally draw the diagram, connecting entities through relationships and their cardinality.';
  const d = buildDescription({ answersKey: await nameKey('Bob'), text });
  assert.ok(bytes(d) <= 240, `${bytes(d)} bytes`);
  const meta = parseDescription(d);
  assert.equal(meta.answers, '81b637d8fcd2c6da');
  assert.ok(meta.more);
  assert.ok(meta.text.startsWith('Steps to create an entity relationship diagram'));
  assert.ok(meta.keywords.length > 0);
});

test('identifiers', () => {
  const C = newCommentId();
  assert.match(C, /^[a-z0-9]{12}$/);
  const id = commentIdentifier('b23a0cdd0c20a7ae', '0', C);
  assert.equal(id.length, 36);
  assert.deepEqual(parseIdentifier(id), { S: 'b23a0cdd0c20a7ae', P: '0', C });
  assert.equal(parseIdentifier('tqc1-B23A0CDD0C20A7AE-0-' + C), null);
  assert.equal(deletedDescription(), '~tqc1~~x~');
});

test('buildTree: order, answers, deleted rows, case-different identifiers', () => {
  const S = 'b23a0cdd0c20a7ae';
  const rows = [
    { name: 'bob', identifier: `tqc1-${S}-aaaaaaaaaaaa-bbbbbbbbbbbb`, created: 3, size: 80, metadata: { description: '~tqc1~~r:x~\nanswer' } },
    { name: 'alice', identifier: `tqc1-${S}-0-aaaaaaaaaaaa`, created: 2, size: 80, metadata: { description: '~tqc1~\nfirst' } },
    { name: 'carol', identifier: `tqc1-${S}-0-cccccccccccc`, created: 4, size: 32, metadata: { description: '~tqc1~~x~' } },
    { name: 'eve', identifier: `TQC1-${S}-0-dddddddddddd`, created: 5, size: 80, metadata: { description: '~tqc1~\nwrong case' } },
    { name: 'alice', identifier: `tqc1-${S}-subject`, created: 2, size: 77, metadata: { description: '~tqc1~~s~\nx' } },
  ];
  const tree = buildTree(rows, S);
  assert.equal(tree.hasSubjectRecord, true);
  assert.equal(tree.count, 2);
  assert.equal(tree.comments.length, 2);
  assert.equal(tree.comments[0].text, 'first');
  assert.equal(tree.comments[0].replies[0].text, 'answer');
  assert.equal(tree.comments[1].deleted, true);
});

test('embeds: link parsing, route matching, card and comment subject', () => {
  const manifest = parseManifest(JSON.stringify({
    tqe: 1,
    routes: [{
      path: 'video/{name}/{id}',
      resource: { service: 'DOCUMENT', name: '{name}', identifier: ['{id}_metadata', '{id}'] },
      card: 'video',
      fields: { title: '$.title', text: '$.fullDescription' },
      comments: true,
    }, { path: 'channel/{name}', card: 'profile', fields: { title: '{name}' }, comments: 'name:{name}' }],
  }));
  const link = parseAppLink('qortal://APP/Q-Tube/video/simon%20james/qtube_vid_example_abc123?x=1');
  assert.deepEqual(link, { service: 'APP', app: 'Q-Tube', segments: ['video', 'simon james', 'qtube_vid_example_abc123'] });
  const { route, vars } = matchRoute(manifest.routes, link.segments, link.service);
  const res = routeResource(route, vars);
  assert.deepEqual(res.identifiers, ['qtube_vid_example_abc123_metadata', 'qtube_vid_example_abc123']);
  const card = buildCard(route, vars, { json: { title: 'Hello', fullDescription: '<b>x</b>' } });
  assert.equal(card.title, 'Hello');
  assert.equal(card.kind, 'video');
  assert.equal(commentsSubject(route, vars, { service: 'DOCUMENT', name: 'simon james', identifier: res.identifiers[0] }), video);
  const ch = matchRoute(manifest.routes, ['channel', 'Simon James'], 'APP');
  assert.equal(commentsSubject(ch.route, ch.vars), 'name:simon james');
  assert.equal(isAllowedImage('https://example.com/a.png'), false);
  assert.equal(isAllowedImage('qortal://THUMBNAIL/simon/x'), true);
});
