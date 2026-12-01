/* Loads a fresh QKit into an isolated context, with whatever environment a test wants to simulate. */
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '..', 'qkit.js'), 'utf8');

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

/* opts.bridge: function used as qortalRequest, declared the way the node does it (top-level const, NOT on window).
 * opts.windowBridge: same, but as a window property (older UIs).
 * opts.fetch: fetch implementation; omit for "no node reachable".
 * opts.globals: e.g. { _qdnLang: 'de' } */
function load(opts = {}) {
  const sandbox = {
    console, setTimeout, clearTimeout, TextEncoder, TextDecoder, URL, URLSearchParams, AbortController, Blob,
    btoa, atob, crypto: globalThis.crypto, Promise,
    location: opts.location || { href: 'http://node.local/render/APP/Test', protocol: 'http:' },
    localStorage: opts.localStorage || memoryStorage(),
    navigator: { language: opts.navLang || 'en-US' },
    module: { exports: {} }
  };
  if (opts.fetch) sandbox.fetch = opts.fetch;
  if (opts.windowBridge) sandbox.window = { qortalRequest: opts.windowBridge };
  const ctx = vm.createContext(sandbox);
  if (opts.bridge) { sandbox.__qr = opts.bridge; vm.runInContext('const qortalRequest = __qr;', ctx); }
  for (const [k, v] of Object.entries(opts.globals || {})) { sandbox.__v = v; vm.runInContext(`const ${k} = __v;`, ctx); }
  vm.runInContext(code, ctx);
  return sandbox.module.exports;
}

/* A tiny fake node: answers /blocks/height plus whatever routes are given. */
function fakeFetch(routes = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const p = String(url);
    if (p === '/blocks/height') return { ok: true, status: 200, text: async () => '2000000' };
    for (const [prefix, body] of Object.entries(routes)) {
      if (p.startsWith(prefix)) {
        const val = typeof body === 'function' ? body(p) : body;
        if (val === 404) return { ok: false, status: 404, text: async () => 'not found' };
        return { ok: true, status: 200, text: async () => (typeof val === 'string' ? val : JSON.stringify(val)) };
      }
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };
  fn.calls = calls;
  return fn;
}

module.exports = { load, fakeFetch, memoryStorage };
