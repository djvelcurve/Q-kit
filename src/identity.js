/* ---- identity.js ---- */
/* Account, names, active name, avatar. One address can own several names; the app works under one "active" name. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;
  var me = null;

  async function namesOf(address) {
    try {
      var r = await B.api('/names/address/' + U.enc(address));
      return (Array.isArray(r) ? r : []).map(function (n) { return n && n.name; }).filter(Boolean);
    } catch (e) {
      if (!B.canWrite) return [];
      try {
        var b = await B.request({ action: 'GET_ACCOUNT_NAMES', address: address }, 15000);
        return (Array.isArray(b) ? b : []).map(function (n) { return n && n.name; }).filter(Boolean);
      } catch (x) { return []; }
    }
  }

  async function primaryOf(address) {
    try {
      var p = await B.api('/names/primary/' + U.enc(address));
      return p && p.name ? p.name : null;
    } catch (e) {
      if (!B.canWrite) return null;
      try {
        var b = await B.request({ action: 'GET_PRIMARY_NAME', address: address }, 15000);
        return typeof b === 'string' ? (b || null) : (b && b.name) || null;
      } catch (x) { return null; }
    }
  }

  async function refresh(acc) {
    acc = acc || me;
    if (!acc) return null;
    var list = await namesOf(acc.address);
    var primary = await primaryOf(acc.address);
    var active = U.store.get('name:' + acc.address, null);
    if (!list.some(function (n) { return U.sameName(n, active); })) {
      active = (primary && list.find(function (n) { return U.sameName(n, primary); })) || list[0] || null;
    }
    me = { address: acc.address, publicKey: acc.publicKey || null, names: list, name: active, primary: primary };
    K.emit('identity', me);
    return me;
  }

  /* Asks the UI for the account (the user may see a permission dialog the first time). */
  async function connect() {
    var acc = await B.request({ action: 'GET_USER_ACCOUNT' });
    if (!acc || !acc.address) throw K.error('NO_ACCOUNT', 'No account returned');
    U.store.set('connected', true);
    return refresh(acc);
  }

  /* Reconnect quietly on load if the user connected before. Returns null instead of throwing. */
  async function resume() {
    if (!B.canWrite || !U.store.get('connected', false)) return null;
    try { return await connect(); } catch (e) { return null; }
  }

  function disconnect() { me = null; U.store.set('connected', false); K.emit('identity', null); }

  function setActiveName(name) {
    if (!me) return;
    var hit = me.names.find(function (n) { return U.sameName(n, name); });
    if (!hit) throw K.error('NO_NAME', 'Name does not belong to this account');
    me.name = hit;
    U.store.set('name:' + me.address, hit);
    K.emit('identity', me);
  }

  function isMine(name) { return !!(me && me.names.some(function (n) { return U.sameName(n, name); })); }

  /* Throws a clear error when an action needs a registered name (publishing always does). */
  function requireName() {
    if (!me) throw K.error('NO_ACCOUNT', 'Not connected');
    if (!me.name) throw K.error('NO_NAME', 'This account has no registered name');
    return me.name;
  }

  /* Avatars live at a fixed place: service THUMBNAIL, identifier qortal_avatar. Usable directly as <img src>. */
  function avatarUrl(name) { return '/arbitrary/THUMBNAIL/' + U.enc(name) + '/qortal_avatar?async=true'; }

  /* Public key of an address (exists once the account has sent a transaction). */
  async function publicKeyOf(address) {
    try {
      var r = await B.api('/addresses/publickey/' + U.enc(address));
      if (typeof r === 'string' && r.trim().length > 20) return r.trim();
    } catch (e) { /* fall back to the UI */ }
    if (!B.canWrite) return null;
    try { var a = await B.request({ action: 'GET_ACCOUNT_DATA', address: address }, 20000); return (a && a.publicKey) || null; }
    catch (e) { return null; }
  }

  async function nameInfo(name) {
    try { return await B.api('/names/' + U.enc(name)); }
    catch (e) {
      if (e && e.code === 'HTTP') return null;
      if (!B.canWrite) return null;
      try { return await B.request({ action: 'GET_NAME_DATA', name: name }, 15000); } catch (x) { return null; }
    }
  }

  /* Opens the UI's registration flow. The name is only usable after the transaction confirms. */
  function registerName(name, description) {
    return B.request({ action: 'REGISTER_NAME', name: name, description: description || '' });
  }

  K.identity = { publicKeyOf: publicKeyOf,
    connect: connect, resume: resume, disconnect: disconnect, refresh: refresh,
    setActiveName: setActiveName, isMine: isMine, requireName: requireName,
    avatarUrl: avatarUrl, nameInfo: nameInfo, namesOf: namesOf, primaryOf: primaryOf, registerName: registerName,
    get me() { return me; }
  };
})(QKit);
