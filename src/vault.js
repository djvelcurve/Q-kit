/* ---- vault.js ---- */
/* Private data on the user's own name: encrypted for the user's own key as DOCUMENT_PRIVATE, so only the user can
 * read it — on any device and node. The pattern behind backups in Fascicle, Qadence and Hoerbar, in one place.
 *
 *   await QKit.identity.connect();
 *   await QKit.vault.save('lib', { books: [...] });             // DOCUMENT_PRIVATE <prefix>lib, one confirmation
 *   const lib = await QKit.vault.load('lib');                   // parsed JSON (or text), null when there is none
 *   await QKit.vault.save('book_x1', null, { data64: gz64 });    // binary payloads: pass base64 yourself
 *   const raw = await QKit.vault.load('book_x1', { raw: true }); // decrypted base64
 *
 * Keys go through K.qdn.ident (app prefix, 64 characters max). opts.identifier overrides the full identifier, so
 * apps can keep identifiers they already use. Saving needs the Hub and a name; reading needs the Hub as well,
 * because only the user's wallet can decrypt. Decryption may show a dialog the first time. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;
  var SERVICE = 'DOCUMENT_PRIVATE';

  function idOf(key, opts) { return (opts && opts.identifier) || K.qdn.ident(key); }

  async function myKey() {
    var me = K.identity.me;
    if (!me) throw K.error('NO_ACCOUNT', 'Connect first (QKit.identity.connect)');
    if (me.publicKey) return me.publicKey;
    var pk = await K.identity.publicKeyOf(me.address);
    if (!pk) throw K.error('NO_ACCOUNT', 'No public key for this account yet');
    me.publicKey = pk;
    return pk;
  }

  /* opts: { identifier, data64, title, description, name } */
  async function save(key, data, opts) {
    opts = opts || {};
    if (!B.canWrite) throw K.error('NO_BRIDGE', 'Saving to your name needs the Qortal UI');
    var publicKey = await myKey();
    var r = {
      service: SERVICE, identifier: idOf(key, opts), name: opts.name,
      encrypt: true, publicKeys: [publicKey],
      title: String(opts.title || K.config.app + ' backup').slice(0, 80),
      description: String(opts.description || 'Encrypted, readable only by the owner').slice(0, 240)
    };
    if (opts.data64) r.data64 = opts.data64;
    else r.data = data;
    await K.qdn.publish(r);
    return { identifier: r.identifier, savedAt: Date.now() };
  }

  function b64ish(s) { return typeof s === 'string' && /^[A-Za-z0-9+/=\s]{16,}$/.test(s.trim()); }

  /* The encrypted blob as base64, or null when there is none. Core API first (real 404), then the UI. */
  async function fetchEncrypted(name, identifier, timeout) {
    var path = '/arbitrary/' + SERVICE + '/' + U.enc(name) + '/' + U.enc(identifier) + '?encoding=base64';
    if (B.apiOk) {
      try {
        var txt = await B.api(path, timeout || 60000);
        if (b64ish(txt)) return txt.trim();
      } catch (e) {
        if (e.code === 'HTTP' && e.status === 404) return null;
      }
    }
    if (!B.canWrite) return null;
    try {
      var x = await B.request({ action: 'FETCH_QDN_RESOURCE', name: name, service: SERVICE, identifier: identifier, encoding: 'base64' }, timeout || 90000);
      var s = typeof x === 'string' ? x : x && x.data;
      return b64ish(s) ? s.trim() : null;
    } catch (e) { return null; }
  }

  /* opts: { identifier, name, raw (return decrypted base64), timeout }. Null when nothing is stored. */
  async function load(key, opts) {
    opts = opts || {};
    if (!B.canWrite) throw K.error('NO_BRIDGE', 'Reading your private data needs the Qortal UI');
    var name = opts.name || K.identity.requireName();
    var enc = await fetchEncrypted(name, idOf(key, opts), opts.timeout);
    if (!enc) return null;
    var dec = await K.crypto.decrypt(enc);
    var b64 = typeof dec === 'string' ? dec : dec && dec.data;
    if (typeof b64 !== 'string') return null;
    if (opts.raw) return b64;
    var text;
    try { text = U.utf8b64(b64); } catch (e) { text = b64; }
    try { return JSON.parse(text); } catch (e) { return text; }
  }

  /* Is something stored, without decrypting? Resolves the search row (updated/created timestamps) or null. */
  async function info(key, opts) {
    opts = opts || {};
    var name = opts.name || K.identity.requireName();
    var rows = await K.qdn.search({ service: SERVICE, identifier: idOf(key, opts), prefix: false, names: [name], limit: 1 });
    return rows[0] || null;
  }

  K.vault = { save: save, load: load, info: info, SERVICE: SERVICE };
})(QKit);
