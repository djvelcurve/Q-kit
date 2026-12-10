import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  commentRequest, deleteRequest, editRequest, readThread, threadSearchUrl, mentionedNames,
  manifestRequest, fitsOnChain, utf8ToBase64,
} from './tqc-client.mjs';
import { threadKey, nameKey, subjects, parseDescription } from './torq-standard-comments.mjs';

const subject = subjects.qdn('DOCUMENT', 'Alice', 'coop_offer_offer_x_1');
const b64ToText = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

test('thread search asks for COMMENT, mode ALL, prefix, metadata', async () => {
  const url = threadSearchUrl(await threadKey(subject));
  for (const part of ['service=COMMENT', 'mode=ALL', 'prefix=true', 'includemetadata=true', 'excludeblocked=true', 'limit=0']) {
    assert.ok(url.includes(part), part);
  }
});

test('first comment publishes the subject record in the same request', async () => {
  const req = await commentRequest({ myName: 'Bob', subject, text: 'Tausche gern gegen Eier', subjectOwner: 'Alice' });
  assert.equal(req.action, 'PUBLISH_MULTIPLE_QDN_RESOURCES');
  assert.equal(req.resources.length, 2);
  const [comment, record] = req.resources;
  const S = await threadKey(subject);
  assert.match(comment.identifier, new RegExp(`^tqc1-${S}-0-[a-z0-9]{12}$`));
  assert.equal(comment.service, 'COMMENT');
  assert.equal(comment.title, undefined);
  const meta = parseDescription(comment.description);
  assert.equal(meta.answers, await nameKey('Alice'));
  assert.equal(meta.text, 'Tausche gern gegen Eier');
  assert.deepEqual(JSON.parse(b64ToText(comment.data64)), { tqc: 1, text: 'Tausche gern gegen Eier' });
  assert.equal(record.identifier, `tqc1-${S}-subject`);
  assert.ok(req.onChain);
});

test('an answer points at its parent and alerts the parent author; mentions are tokens', async () => {
  const req = await commentRequest({
    myName: 'Bob', subject, text: 'Danke @Alice und @{carol smith}!', parent: { C: 'aaaaaaaaaaaa', name: 'Dave' }, hasSubjectRecord: true,
  });
  assert.equal(req.resources.length, 1);
  assert.ok(req.resources[0].identifier.includes('-aaaaaaaaaaaa-'));
  const meta = parseDescription(req.resources[0].description);
  assert.equal(meta.answers, await nameKey('Dave'));
  assert.deepEqual(meta.mentions, [await nameKey('Alice'), await nameKey('carol smith')]);
  assert.deepEqual(mentionedNames('@a @A @b @c @d'), ['a', 'b', 'c']);
});

test('edit and delete keep the identifier and always send a description', async () => {
  const del = deleteRequest({ myName: 'Bob', identifier: 'tqc1-x' });
  assert.equal(del.data64, 'RA==');
  assert.equal(del.description, '~tqc1~~x~');
  const ed = await editRequest({ myName: 'Bob', identifier: 'tqc1-x', text: 'neu' });
  assert.equal(JSON.parse(b64ToText(ed.data64)).text, 'neu');
  assert.ok(JSON.parse(b64ToText(ed.data64)).edited > 0);
  assert.ok(ed.description.startsWith('~tqc1~'));
});

test('readThread builds the tree and fetches only bodies that need it', async () => {
  const S = await threadKey(subject);
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.startsWith('/arbitrary/resources/search')) {
      return { ok: true, json: async () => [
        { name: 'Bob', identifier: `tqc1-${S}-0-aaaaaaaaaaaa`, created: 1, size: 70, metadata: { description: '~tqc1~\nkurz' } },
        { name: 'Eve', identifier: `tqc1-${S}-0-bbbbbbbbbbbb`, created: 2, size: 400, metadata: { description: '~tqc1~~+~\nlang…' } },
      ] };
    }
    return { ok: true, text: async () => JSON.stringify({ tqc: 1, text: 'lang und vollständig' }) };
  };
  const thread = await readThread(subject, { fetchFn });
  assert.equal(thread.count, 2);
  assert.equal(thread.comments[0].text, 'kurz');
  assert.equal(thread.comments[1].text, 'lang und vollständig');
  assert.equal(calls.filter((u) => u.startsWith('/arbitrary/COMMENT/')).length, 1);
});

test('manifest request and on-chain check', () => {
  const req = manifestRequest('Cooperate', { tqe: 1, routes: [{ path: 'offer/{name}/{id}', card: 'product' }] });
  assert.equal(req.service, 'JSON');
  assert.equal(req.identifier, 'tqe1');
  assert.throws(() => manifestRequest('Cooperate', { routes: [] }));
  assert.equal(fitsOnChain('kurz'), true);
  assert.equal(fitsOnChain('x'.repeat(300)), false);
  assert.equal(utf8ToBase64('ä'), 'w6Q=');
});
