/* ---- crypto.js ---- */
/* Encryption through the UI's wallet. Keys never reach the app. Payloads are base64 strings. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  function to64(data) {
    if (typeof data === 'string') return U.b64utf8(data);
    if (data instanceof Uint8Array) return U.bytesToB64(data);
    return U.b64utf8(JSON.stringify(data));
  }

  /* Encrypt for one or more recipients by public key (the sender can always decrypt too). */
  function encryptFor(publicKeys, data) {
    return B.request({ action: 'ENCRYPT_DATA', data64: to64(data), publicKeys: [].concat(publicKeys || []) });
  }
  /* Decrypt something encrypted for the current user. Returns base64; use K.util.utf8b64 for text. */
  function decrypt(encryptedData, publicKey) {
    var p = { action: 'DECRYPT_DATA', encryptedData: encryptedData };
    if (publicKey) p.publicKey = publicKey;
    return B.request(p);
  }

  /* ---------- group keys ----------
   * Qortal Go decodes the group-key download without checking the HTTP status, so a key the node has not fetched yet
   * ("Data unavailable") surfaces as an InvalidCharacterError instead of a clear error. Then: ask the node to build the
   * key resource (the newest `symmetric-qchat-group-<id>` of a current admin), wait until it is READY, and retry with
   * refreshCache. Same approach as the Fitness Club app. */
  function isKeyDownloadError(e) {
    var m = String((e && (e.message || e.error)) || e || '');
    return (e && e.name === 'InvalidCharacterError') || /invalid characters?|not correctly encoded|data unavailable|unable to (get|fetch|retrieve).*key|group key|no.*key found/i.test(m);
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function prepareGroupKey(groupId) {
    var identifier = 'symmetric-qchat-group-' + Number(groupId);
    var adm = await B.api('/groups/members/' + Number(groupId) + '?onlyAdmins=true&limit=0');
    var names = (adm && Array.isArray(adm.members) ? adm.members : [])
      .filter(function (m) { return m && m.isAdmin === true && typeof m.primaryName === 'string' && m.primaryName.trim(); })
      .map(function (m) { return m.primaryName; });
    if (!names.length) throw K.error('UNAVAILABLE', 'No admin names for group ' + groupId);
    var q = '/arbitrary/resources/search?service=DOCUMENT_PRIVATE&identifier=' + U.enc(identifier) + '&prefix=false&exactmatchnames=true&mode=ALL&limit=50&reverse=true' +
      names.map(function (n) { return '&name=' + U.enc(n); }).join('');
    var hits = await B.api(q);
    var hit = (Array.isArray(hits) ? hits : [])
      .filter(function (h) { return h && h.service === 'DOCUMENT_PRIVATE' && h.identifier === identifier && names.indexOf(h.name) >= 0; })
      .sort(function (a, b) { return (b.updated || b.created || 0) - (a.updated || a.created || 0); })[0];
    if (!hit) throw K.error('UNAVAILABLE', 'No key for group ' + groupId);
    var res = { name: hit.name, service: 'DOCUMENT_PRIVATE', identifier: identifier };
    for (var i = 0; i < 12; i++) {
      var st;
      try { st = await B.request(Object.assign({ action: 'GET_QDN_RESOURCE_STATUS', build: true }, res), 20000); } catch (e) { break; }
      var state = st && (st.status || st.id);
      if (!state || state === 'READY') break;
      if (i === 11) throw K.error('UNAVAILABLE', 'Key for group ' + groupId + ' not ready');
      await sleep(2000);
    }
    await B.request(Object.assign({ action: 'FETCH_QDN_RESOURCE', encoding: 'base64', rebuild: false }, res), 60000);
  }
  async function groupRequest(p) {
    try { return await B.request(p, 120000); }
    catch (e) {
      if (!isKeyDownloadError(e)) {
        if (p.refreshCache) throw e;
        return await B.request(Object.assign({}, p, { refreshCache: true }), 120000); // a stale cached key, after a rotation
      }
      await prepareGroupKey(p.groupId);
      return await B.request(Object.assign({}, p, { refreshCache: true }), 120000);
    }
  }
  function checked64(out) {
    var v = typeof out === 'string' ? out : out && out.data64;
    if (typeof v !== 'string' || !v.length || !/^[A-Za-z0-9+/=\s]+$/.test(v)) throw K.error('INVALID', 'The UI returned no valid data');
    return v.replace(/\s+/g, '');
  }

  /* Encrypt for all members of a group (isAdmins: only its admins). Returns base64.
   * opts.refreshCache: let the UI reload the group key first (after a key rotation, or when it has none cached yet).
   * A missing key is fetched once and the request retried (see prepareGroupKey). */
  async function encryptForGroup(groupId, data, isAdmins, opts) {
    var p = { action: 'ENCRYPT_QORTAL_GROUP_DATA', data64: to64(data), groupId: Number(groupId) };
    if (isAdmins) p.isAdmins = true;
    if (opts && opts.refreshCache) p.refreshCache = true;
    return checked64(await groupRequest(p));
  }
  /* Decrypt group data. Returns base64 (K.util.utf8b64 for text). */
  async function decryptFromGroup(groupId, data64, isAdmins, opts) {
    var p = { action: 'DECRYPT_QORTAL_GROUP_DATA', data64: data64, groupId: Number(groupId) };
    if (isAdmins) p.isAdmins = true;
    if (opts && opts.refreshCache) p.refreshCache = true;
    return checked64(await groupRequest(p));
  }

  K.crypto = { encryptFor: encryptFor, decrypt: decrypt, encryptForGroup: encryptForGroup, decryptFromGroup: decryptFromGroup, prepareGroupKey: prepareGroupKey, isKeyDownloadError: isKeyDownloadError };
})(QKit);
