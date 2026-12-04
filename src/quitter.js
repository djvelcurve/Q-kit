/* ---- quitter.js ---- */
/* The social format of Quitter, which Torq reads as well: posts, replies, mentions, follows, likes and reposts are
 * DOCUMENT resources whose identifiers and descriptions carry salted hashes (qapp-core identifierOperations, app
 * "quitter"). Recomputed here without qapp-core and checked against the Quitter source (github.com/Qortal/Quitter:
 * qapp-config.ts, utils/postQdn.ts, hooks/useNotifications.ts, hooks/useMentionNotificationRegistration.ts) and the
 * post prefix seen on QDN, 04.12.2026.
 *
 *   hash(word, n)        safeBase64(base64(SHA-256(salt + word))).slice(0, n)
 *   post (root)          <hash(quitter,14)>-<hash(POST,6)>-<hash(ROOT,14)>-…      mention: description ~@<hash(name)>~
 *   reply                <hash(quitter,14)>-<hash(REPLY,6)>-…                     description ~rply<hash(parent author)>~
 *   follow               <hash(follow,14)><hash(target,14)>, published by the follower; unfollow = 32-byte placeholder
 *   like                 <hash(like,14)><hash(post identifier,14)>
 *   repost               <hash(quitter,14)>-<hash(REPOST,6)>-<hash(post identifier,14)>-…
 *
 * Readers use the Core API (no dialog) and return [{ type, from, at, identifier }], newest first, without the user's own
 * resources. notifyFilters() gives Hub notification filters (next.notify.subscribe) for each kind. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  var SALT = '6hMqDBxky6j1G2wZEHgIiOeApj3x3CP8LQwg0Ok0RVc=';
  var APP = 'quitter';
  var DELETED_SIZE = 32; /* qapp-core "deletes" by publishing a placeholder of this size */

  var memo = {};
  function hash(word, n) {
    n = n || 14;
    var key = n + ':' + word;
    if (memo[key]) return memo[key];
    var b64 = U.bytesToB64(U.sha256(new TextEncoder().encode(SALT + String(word))));
    var out = b64.replace(/\+/g, '.').replace(/\//g, '~').replace(/_/g, '!').replace(/=+$/, '').slice(0, n);
    memo[key] = out;
    return out;
  }
  /* buildSearchPrefix(entity, parent) of qapp-core: parent null → fourteen zeros, '' → none */
  function prefix(entity, parent) {
    var p = hash(APP, 14) + '-' + hash(entity, 6) + '-';
    if (parent === null) return p + '00000000000000-';
    return parent ? p + hash(parent, 14) + '-' : p;
  }
  var nameHash = function (name) { return hash(String(name), 14); };
  var postPrefix = function () { return prefix('POST', 'ROOT'); };
  var replyPrefix = function () { return prefix('REPLY', ''); };
  var mentionTag = function (name) { return '~@' + nameHash(name) + '~'; };
  var replyTag = function (name) { return '~rply' + nameHash(name) + '~'; };
  var followId = function (target) { return hash('follow', 14) + (target ? nameHash(target) : ''); };
  var likeId = function (postIdentifier) { return hash('like', 14) + hash(postIdentifier, 14); };
  var repostPrefix = function (postIdentifier) { return prefix('REPOST', postIdentifier); };

  async function search(p) {
    var q = ['service=DOCUMENT', 'mode=ALL', 'excludeblocked=true', 'reverse=true', 'limit=' + (p.limit || 20)];
    if (p.identifier) q.push('identifier=' + U.enc(p.identifier));
    if (p.prefix) q.push('prefix=true');
    if (p.description) q.push('description=' + U.enc(p.description));
    if (p.after) q.push('after=' + Math.floor(p.after));
    (p.names || []).forEach(function (n) { q.push('name=' + U.enc(n)); });
    if (p.names && p.names.length) q.push('exactmatchnames=true');
    var rows = await B.api('/arbitrary/resources/search?' + q.join('&'), 25000);
    return (Array.isArray(rows) ? rows : []).filter(function (r) {
      return r && typeof r.name === 'string' && typeof r.identifier === 'string' && r.size !== DELETED_SIZE;
    });
  }
  function items(rows, type, opts) {
    var me = opts.me ? String(opts.me).toLowerCase() : null;
    var since = Number(opts.since) || 0;
    var seen = {}, out = [];
    rows.forEach(function (r) {
      var key = r.name + '/' + r.identifier;
      if (seen[key]) return;
      seen[key] = true;
      if (me && r.name.toLowerCase() === me) return;
      var at = Number(r.created) || 0;
      if (at <= since) return;
      out.push({ type: type, from: r.name, at: at, identifier: r.identifier });
    });
    out.sort(function (a, b) { return b.at - a.at; });
    return out;
  }
  var lim = function (o, d) { return Math.min(Math.max(Math.floor(Number(o && o.limit)) || d, 1), 100); };

  /* Posts that mention name (in the description, the way Quitter tags them). */
  async function mentions(name, opts) {
    opts = opts || {};
    var rows = await search({ identifier: postPrefix(), prefix: true, description: mentionTag(name), limit: lim(opts, 20), after: opts.since });
    return items(rows, 'mention', { me: name, since: opts.since });
  }
  /* Replies to posts of name. */
  async function replies(name, opts) {
    opts = opts || {};
    var rows = await search({ identifier: replyPrefix(), prefix: true, description: replyTag(name), limit: lim(opts, 20), after: opts.since });
    return items(rows, 'reply', { me: name, since: opts.since });
  }
  /* Who started following name. */
  async function followers(name, opts) {
    opts = opts || {};
    var rows = await search({ identifier: followId(name), prefix: true, limit: lim(opts, 20), after: opts.since });
    return items(rows, 'follower', { me: name, since: opts.since });
  }
  /* Whom name follows – as name hashes (the names themselves are not on QDN). Use isFollowed(set, other). */
  async function following(name) {
    var head = hash('follow', 14);
    var rows = await search({ identifier: head, prefix: true, names: [name], limit: 100 });
    var set = {};
    rows.forEach(function (r) { if (r.identifier.indexOf(head) === 0) set[r.identifier.slice(head.length, head.length + 14)] = true; });
    return set;
  }
  function isFollowed(set, other) { return !!(set && set[nameHash(other)]); }
  /* Root posts of the given names. */
  async function postsBy(names, opts) {
    opts = opts || {};
    var list = [].concat(names || []).filter(Boolean).slice(0, 30);
    if (!list.length) return [];
    var rows = await search({ identifier: postPrefix(), prefix: true, names: list, limit: lim(opts, 20), after: opts.since });
    return items(rows, 'post', { me: opts.me, since: opts.since });
  }
  /* Likes and reposts on the latest posts of name (one search per post – keep count small). */
  async function reactions(name, opts) {
    opts = opts || {};
    var own = await search({ identifier: postPrefix(), prefix: true, names: [name], limit: Math.min(Number(opts.posts) || 6, 15) });
    var kinds = opts.kinds || ['like', 'repost'];
    var out = [];
    await U.pool(own, 3, async function (p) {
      if (kinds.indexOf('like') >= 0) {
        var likes = await search({ identifier: likeId(p.identifier), limit: 20, after: opts.since }).catch(function () { return []; });
        items(likes, 'like', { me: name, since: opts.since }).forEach(function (x) { x.post = p.identifier; out.push(x); });
      }
      if (kinds.indexOf('repost') >= 0) {
        var reps = await search({ identifier: repostPrefix(p.identifier), prefix: true, limit: 20, after: opts.since }).catch(function () { return []; });
        items(reps, 'repost', { me: name, since: opts.since }).forEach(function (x) { x.post = p.identifier; out.push(x); });
      }
    });
    out.sort(function (a, b) { return b.at - a.at; });
    return out;
  }

  /* Filters for Hub notifications (QKit.next.notify.subscribe). Likes and reposts cannot be expressed as one filter. */
  var notifyFilters = {
    mention: function (name) { return { service: 'DOCUMENT', identifier: postPrefix(), prefix: true, description: mentionTag(name), excludeBlocked: true, mode: 'ALL' }; },
    reply: function (name) { return { service: 'DOCUMENT', identifier: replyPrefix(), prefix: true, description: replyTag(name), excludeBlocked: true, mode: 'ALL' }; },
    follower: function (name) { return { service: 'DOCUMENT', identifier: followId(name), prefix: true, excludeBlocked: true, mode: 'ALL' }; },
    posts: function (names) { return { service: 'DOCUMENT', identifier: postPrefix(), prefix: true, names: [].concat(names || []), excludeBlocked: true, mode: 'ALL' }; }
  };

  /* Link to a post in Torq or Quitter (both route post/<name>/<identifier>). */
  function postLink(app, name, identifier) {
    return 'qortal://APP/' + (app || 'Torq') + '/post/' + encodeURIComponent(name) + '/' + encodeURIComponent(identifier);
  }

  K.quitter = {
    SALT: SALT, hash: hash, prefix: prefix, nameHash: nameHash, postPrefix: postPrefix, replyPrefix: replyPrefix,
    mentionTag: mentionTag, replyTag: replyTag, followId: followId, likeId: likeId, repostPrefix: repostPrefix,
    mentions: mentions, replies: replies, followers: followers, following: following, isFollowed: isFollowed,
    postsBy: postsBy, reactions: reactions, notifyFilters: notifyFilters, postLink: postLink
  };
})(QKit);
