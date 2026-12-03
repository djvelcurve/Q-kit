/* QKit.vault: private data on the user's own name (DOCUMENT_PRIVATE, encrypted for the own key). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, fakeFetch } = require('./helpers.cjs');

const ACC = { address: 'QAddr1', publicKey: 'PubKey1111111111111111111111111111' };

function fakeHub(store) {
  const calls = [];
  const bridge = async (req) => {
    calls.push(req);
    switch (req.action) {
      case 'GET_USER_ACCOUNT': return ACC;
      case 'PUBLISH_QDN_RESOURCE': store[req.identifier] = 'ENC:' + req.data64; return { signature: 'sig' };
      case 'DECRYPT_DATA': return Buffer.from(req.encryptedData, 'base64').toString().replace(/^ENC:/, '');
      case 'FETCH_QDN_RESOURCE': return store[req.identifier] ? Buffer.from(store[req.identifier]).toString('base64') : { error: 'not found' };
      default: return null;
    }
  };
  bridge.calls = calls;
  return bridge;
}
const routes = (store) => ({
  '/names/address/QAddr1': [{ name: 'Shahin' }],
  '/names/primary/QAddr1': { name: 'Shahin' },
  '/arbitrary/DOCUMENT_PRIVATE/Shahin/': (p) => {
    const id = decodeURIComponent(p.split('/')[4].split('?')[0]);
    return store[id] ? Buffer.from(store[id]).toString('base64') : 404;
  }
});

test('save encrypts for the own key under the app prefix; load decrypts it back', async () => {
  const store = {};
  const bridge = fakeHub(store);
  const K = load({ bridge, fetch: fakeFetch(routes(store)) });
  K.configure({ app: 'hoerbar', prefix: 'hoerbar_' });
  await K.bridge.detect();
  await K.identity.connect();
  const r = await K.vault.save('lib', { books: [{ id: 'a', pos: 3 }] }, { title: 'Hoerbar library' });
  assert.equal(r.identifier, 'hoerbar_lib');
  const pub = bridge.calls.find((c) => c.action === 'PUBLISH_QDN_RESOURCE');
  assert.equal(pub.service, 'DOCUMENT_PRIVATE');
  assert.equal(pub.encrypt, true);
  assert.deepEqual(Array.from(pub.publicKeys), [ACC.publicKey]);
  assert.equal(pub.name, 'Shahin');
  assert.equal(pub.title, 'Hoerbar library');
  // the stored blob is "encrypted": fake format ENC:<data64>, served base64 by the API
  const back = await K.vault.load('lib');
  assert.deepEqual(JSON.parse(JSON.stringify(back)), { books: [{ id: 'a', pos: 3 }] });
});

test('raw base64 payloads, explicit identifiers, and null when nothing is stored', async () => {
  const store = {};
  const K = load({ bridge: fakeHub(store), fetch: fakeFetch(routes(store)) });
  K.configure({ app: 'hoerbar', prefix: 'hoerbar_' });
  await K.bridge.detect();
  await K.identity.connect();
  await K.vault.save('book_x1', null, { data64: 'AAECAwQFBgcICQoLDA0ODw==' });
  assert.equal(await K.vault.load('book_x1', { raw: true }), 'AAECAwQFBgcICQoLDA0ODw==');
  await K.vault.save(null, 'plain text', { identifier: 'qadence_lib' });
  assert.equal(await K.vault.load(null, { identifier: 'qadence_lib' }), 'plain text');
  assert.equal(await K.vault.load('missing'), null);
});

test('without the Hub or without connecting, vault refuses with clear codes', async () => {
  const K = load({ fetch: fakeFetch({}) });
  K.configure({ demo: false });
  await K.bridge.detect();
  await assert.rejects(K.vault.save('lib', {}), (e) => e.code === 'NO_BRIDGE');
  await assert.rejects(K.vault.load('lib'), (e) => e.code === 'NO_BRIDGE');
  const K2 = load({ bridge: fakeHub({}), fetch: fakeFetch({}) });
  await K2.bridge.detect();
  await assert.rejects(K2.vault.save('lib', {}), (e) => e.code === 'NO_ACCOUNT');
});
