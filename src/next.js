/* ---- next.js ---- */
/* Newer UI capabilities ("open doors"). Everything here is capability-gated: each call first checks SHOW_ACTIONS
 * and throws UNSUPPORTED on UIs that do not offer it, so an app can show a fallback instead of hanging.
 * Signatures follow the Qortal-Hub source (see REFERENZ.md); where the Hub's contract is still moving
 * (private channels, MoQ, screen capture) only a gated pass-through is offered rather than an invented wrapper. */
(function (K) {
  'use strict';
  var B = K.bridge;

  async function gated(action, payload, timeout) {
    await B.need(action);
    return B.request(Object.assign({ action: action }, payload || {}), timeout);
  }

  /* ---- notifications: the UI notifies the user when a matching QDN resource is published ---- */
  var notify = {
    hasPermission: function () { return gated('NOTIFICATION_HAS_PERMISSION', null, 15000); },
    /* Shows the permission dialog. Must be granted before subscribe(). */
    requestPermission: function () { return gated('NOTIFICATION_PERMISSION'); },
    /* items: [{ id, link, filters, message: { en, de, ... }, image }]
     * filters use QDN search keys: service, identifier, prefix, names, query, title, description, keywords,
     * defaultResource, followedOnly, excludeBlocked, after, before, mode. message.en is mandatory. */
    subscribe: function (items) {
      var notifications = [].concat(items || []).map(function (it) {
        if (!it || !it.id || !it.link || !it.filters || !it.message || !it.message.en) {
          throw K.error('INVALID', 'Notification needs id, link, filters and message.en');
        }
        var n = { notificationId: String(it.id), link: it.link, filters: it.filters, message: it.message };
        if (it.image) n.image = it.image;
        return n;
      });
      return gated('NOTIFICATION_ADD', { notifications: notifications });
    },
    /* Without ids: removes all subscriptions of this app. */
    unsubscribe: function (ids) { return gated('NOTIFICATION_REMOVE', ids && ids.length ? { notificationIds: ids } : {}); },
    list: function () { return gated('NOTIFICATION_GET', null, 15000); },
    markSeen: function (ids) { return gated('NOTIFICATION_MARK_SEEN', { notificationIds: [].concat(ids || []) }, 15000); }
  };

  /* ---- saving files to disk ---- */
  var CHUNK = 256 * 1024;
  /* Saves a Blob. Uses the streaming API when the UI has it (constant memory, desktop only),
   * otherwise the classic SAVE_FILE. Resolves with { streamed: boolean }. */
  async function saveFile(blob, filename) {
    await B.capabilities();
    if (B.supports('FILE_SAVE_OPEN')) {
      var opened = await B.request({ action: 'FILE_SAVE_OPEN', filename: filename, size: blob.size }, 330000);
      var saveId = opened && opened.saveId;
      if (!saveId) throw K.error('ERROR', 'FILE_SAVE_OPEN returned no saveId');
      try {
        for (var offset = 0; offset < blob.size; offset += CHUNK) {
          var data = new Uint8Array(await blob.slice(offset, offset + CHUNK).arrayBuffer());
          await B.request({ action: 'FILE_SAVE_WRITE', saveId: saveId, offset: offset, data: data }, 60000); // never pipeline writes
        }
        await B.request({ action: 'FILE_SAVE_FINISH', saveId: saveId }, 60000);
        return { streamed: true };
      } catch (e) {
        try { await B.request({ action: 'FILE_SAVE_ABORT', saveId: saveId }, 15000); } catch (x) { /* already gone */ }
        throw e;
      }
    }
    var legacy = { action: 'SAVE_FILE', blob: blob, filename: filename };
    if (blob.type) legacy.mimeType = blob.type;
    await B.request(legacy);
    return { streamed: false };
  }

  /* ---- Reticulum: talk to an app backend without any HTTP host (desktop only) ----
   * Incoming data arrives as events: K.on('host:RNS_MESSAGE', fn), K.on('host:RNS_CONNECTION_STATE', fn). */
  var rns = {
    request: function (destination, path, payload, opts) {
      var requestId = (opts && opts.requestId) || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : K.util.randomId(24));
      return gated('RNS_REQUEST', Object.assign({ destination: destination, path: path, payload: payload, requestId: requestId }, opts || {}));
    },
    connect: function (destination) { return gated('RNS_CONNECT', { destination: destination }); },
    send: function (connectionId, payload) { return gated('RNS_SEND', { connectionId: connectionId, payload: payload }); },
    close: function (connectionId) { return gated('RNS_CLOSE', { connectionId: connectionId }, 15000); }
  };

  /* ---- session permissions: one dialog instead of one per action, for this tab's session ---- */
  function sessionPermissions(permissions) { return gated('SESSION_PERMISSIONS', { permissions: [].concat(permissions || []) }); }

  /* Gated pass-through for anything else in K.ACTIONS.recent (PRIVATE_CHANNEL_*, MOQ_*, SCREEN_CAPTURE_SELECT,
   * SIGN_QAPP_IDENTITY). Call an action without parameters once: the UI's answer names the mandatory fields. */
  function call(action, payload, timeout) { return gated(action, payload, timeout); }

  K.next = { notify: notify, saveFile: saveFile, rns: rns, sessionPermissions: sessionPermissions, call: call };
})(QKit);
