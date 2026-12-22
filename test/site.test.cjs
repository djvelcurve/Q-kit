const test = require('node:test');
const assert = require('node:assert');
const load = () => import('../site/qsite.mjs');
const env = (o = {}) => ({ request: () => o.request || null, context: () => o.context || '', lang: () => o.lang || '' });
const web = { protocol: 'https:', pathname: '/Linqs' };

test('site: addresses keep spaces and paths intact', async () => {
  const { appLinks } = await load();
  assert.deepEqual(appLinks('Qortal World', 'venue/cinema'), { hub: 'qortal://APP/Qortal%20World/venue/cinema', web: 'https://qortal.link/app/Qortal%20World/venue/cinema' });
  assert.deepEqual(appLinks('Cooperate', 'projects', '/create'), { hub: 'qortal://APP/Cooperate/projects', web: 'https://qortal.link/app/Cooperate/#/create' });
  assert.deepEqual(appLinks('Linqs'), { hub: 'qortal://APP/Linqs', web: 'https://qortal.link/app/Linqs/' });
});

test('site: a gateway is not a Hub, although it injects qortalRequest', async () => {
  const { inHub } = await load();
  const request = async () => true;
  assert.equal(inHub(env({ context: 'gateway', request }), web), false);
  assert.equal(inHub(env({ context: 'render' }), web), true);
  assert.equal(inHub(env({ request }), web), true);
  assert.equal(inHub(env(), web), false);
  assert.equal(inHub(env(), { protocol: 'http:', pathname: '/render/WEBSITE/Linqs/index.html' }), true);
});

test('site: language of the Hub first, then the browser, then the fallback', async () => {
  const { pickLanguage } = await load();
  const l = ['en', 'de', 'es'];
  assert.equal(pickLanguage(l, 'en', env({ lang: 'es' }), { languages: ['de-DE'] }), 'es');
  assert.equal(pickLanguage(l, 'en', env(), { languages: ['fr-FR', 'de-AT'] }), 'de');
  assert.equal(pickLanguage(l, 'en', env(), { language: 'ja' }), 'en');
});

test('site: opening is only a success when the Hub says so', async () => {
  const { openInHub } = await load();
  const calls = [];
  await openInHub('qortal://APP/Linqs', env({ request: async (m) => { calls.push(m); return true; } }));
  assert.deepEqual(calls, [{ action: 'OPEN_NEW_TAB', qortalLink: 'qortal://APP/Linqs' }]);
  await assert.rejects(openInHub('x', env({ request: async () => ({ error: 'declined' }) })), /OPEN_FAILED/);
  await assert.rejects(openInHub('x', env({ request: () => new Promise(() => {}) }), { timeout: 20 }), /TIMEOUT/);
  await assert.rejects(openInHub('x', env(), { wait: 1, tries: 2 }), /NO_BRIDGE/);
});
