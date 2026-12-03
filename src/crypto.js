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

  /* Encrypt for all members of a group (isAdmins: only its admins).
   * opts.refreshCache: let the UI reload the group key first (after a key rotation, or when it has none cached yet). */
  function encryptForGroup(groupId, data, isAdmins, opts) {
    var p = { action: 'ENCRYPT_QORTAL_GROUP_DATA', data64: to64(data), groupId: Number(groupId) };
    if (isAdmins) p.isAdmins = true;
    if (opts && opts.refreshCache) p.refreshCache = true;
    return B.request(p, 120000);
  }
  function decryptFromGroup(groupId, data64, isAdmins, opts) {
    var p = { action: 'DECRYPT_QORTAL_GROUP_DATA', data64: data64, groupId: Number(groupId) };
    if (isAdmins) p.isAdmins = true;
    if (opts && opts.refreshCache) p.refreshCache = true;
    return B.request(p, 120000);
  }

  K.crypto = { encryptFor: encryptFor, decrypt: decrypt, encryptForGroup: encryptForGroup, decryptFromGroup: decryptFromGroup };
})(QKit);
