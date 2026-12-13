/* ---- social.js ---- */
/* Groups, chat and navigation inside the Qortal UI. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  async function groupsOf(address) {
    try {
      var r = await B.api('/groups/member/' + U.enc(address));
      return Array.isArray(r) ? r : [];
    } catch (e) { return []; }
  }

  async function isMember(groupId, address) {
    var addr = address || (K.identity && K.identity.me && K.identity.me.address);
    if (!addr) return false;
    var list = await groupsOf(addr);
    return list.some(function (g) { return Number(g.groupId) === Number(groupId); });
  }

  function joinGroup(groupId) { return B.request({ action: 'JOIN_GROUP', groupId: Number(groupId) }); }

  /* Send a chat message to a group (groupId) or a person (recipient: address or name). */
  function sendChat(opts) {
    var p = { action: 'SEND_CHAT_MESSAGE', message: String(opts.message) };
    if (opts.groupId != null) p.groupId = Number(opts.groupId);
    else if (opts.recipient) p.recipient = opts.recipient;
    else throw K.error('INVALID', 'sendChat needs groupId or recipient');
    return B.request(p);
  }

  /* ---- Q-Mail ----
   * A private message to a registered name, in the format of Qortal's Q-Mail (MAIL_PRIVATE, encrypted for the
   * recipient). Unlike SEND_CHAT_MESSAGE from a Q-App, which goes out as an unconfirmed transaction and does not
   * reach Reticulum-based Q-Chat, a mail is an ordinary QDN publish and lands in the recipient's Q-Mail inbox.
   * Needs a registered name on the sender's side. Format: github.com/Qortal/q-mail, src/utils/mailCompose.ts. */
  function mailId(recipientName, recipientAddress, sendId) {
    return '_mail_qortal_qmail_' + String(recipientName).slice(0, 20) + '_' + String(recipientAddress).slice(-6) + '_mail_' + sendId;
  }
  /* Plain text -> the Quill 1 HTML Q-Mail renders: one <p> per line, <p><br></p> for an empty line. */
  function mailHtml(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n').map(function (line) {
      return line.trim() ? '<p>' + U.esc(line) + '</p>' : '<p><br></p>';
    }).join('');
  }
  function sendId() {
    var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', out = '';
    for (var i = 0; i < 12; i++) out += abc[Math.floor(Math.random() * abc.length)];
    return out;
  }
  /* sendMail({ to: name, subject, text, from? }) – from defaults to the active name. One confirmation in the UI. */
  async function sendMail(opts) {
    opts = opts || {};
    var me = K.identity && K.identity.me;
    var from = opts.from || (me && me.name);
    if (!from) throw K.error('NO_NAME', 'Q-Mail needs a registered name');
    var info = await K.identity.nameInfo(opts.to);
    if (!info || !info.owner) throw K.error('INVALID', 'unknown recipient ' + opts.to);
    var key = await K.identity.publicKeyOf(info.owner);
    if (!key) throw K.error('INVALID', 'recipient has no public key yet');
    var recipient = info.name || opts.to;
    var mail = {
      subject: String(opts.subject || '').slice(0, 200), createdAt: Date.now(), version: 1, attachments: [],
      textContentV2: opts.html || mailHtml(opts.text), generalData: { thread: [], threadV2: [] },
      recipient: recipient, to: [recipient], cc: []
    };
    return B.request({ action: 'PUBLISH_QDN_RESOURCE', name: from, service: 'MAIL_PRIVATE', identifier: mailId(recipient, info.owner, sendId()),
      data64: U.b64utf8(JSON.stringify(mail)), encrypt: true, publicKeys: [key] }, 120000);
  }

  /* Incoming Q-Mails of one or more names – who wrote and when, without decrypting anything. Every mail to a name is
   * a MAIL_PRIVATE resource whose identifier starts with the recipient's name and address suffix (see mailId), so a
   * prefix search on the Core API finds them. Reading the content stays with Q-Mail.
   * inbox(['Alice'], 'Q…', { since, limit }) -> [{ from, to, at, identifier }], newest first. since (ms) keeps only
   * newer mails. Throws only when no name could be searched at all (e.g. no Core API). */
  async function inbox(names, address, opts) {
    opts = opts || {};
    var list = [].concat(names || []).filter(function (n) { return typeof n === 'string' && n; }).slice(0, 10);
    if (!list.length || !address) return [];
    var since = Number(opts.since) || 0;
    var limit = Math.min(Math.max(Math.floor(Number(opts.limit)) || 20, 1), 100);
    var out = [], seen = {}, failed = 0, lastErr = null;
    for (var i = 0; i < list.length; i++) {
      var prefix = mailId(list[i], address, '');
      var rows;
      try {
        rows = await B.api('/arbitrary/resources/search?service=MAIL_PRIVATE&identifier=' + U.enc(prefix) +
          '&prefix=true&mode=ALL&excludeblocked=true&reverse=true&limit=' + limit);
      } catch (e) { failed++; lastErr = e; continue; }
      (Array.isArray(rows) ? rows : []).forEach(function (r) {
        if (!r || typeof r.identifier !== 'string' || r.identifier.indexOf(prefix) !== 0 || typeof r.name !== 'string') return;
        var key = r.name + '/' + r.identifier;
        if (seen[key]) return;
        seen[key] = true;
        var at = Number(r.created) || 0;
        if (at <= since) return;
        out.push({ from: r.name, to: list[i], at: at, identifier: r.identifier });
      });
    }
    if (failed === list.length) throw lastErr || K.error('NO_API', 'inbox: Core API not reachable');
    out.sort(function (a, b) { return b.at - a.at; });
    return out.slice(0, limit);
  }

  /* qortal:// link to a resource, e.g. link('APP', 'NETFLIQS') or link('WEBSITE', 'Intro', null, 'docs').
   * Name, identifier and each path segment are percent-encoded: link('APP', 'Linqs', 'Simon James')
   * gives qortal://APP/Linqs/Simon%20James – a raw space would cut the link off in posts and chats. */
  function link(service, name, identifier, path) {
    var l = 'qortal://' + service + '/' + encodeURIComponent(String(name));
    if (identifier) l += '/' + encodeURIComponent(String(identifier));
    if (path) l += '/' + String(path).replace(/^\/+/, '').split('/').map(function (x) { return encodeURIComponent(x); }).join('/');
    return l;
  }

  /* Open another app or site in a new tab of the UI. Outside a UI the caller should fall back to a normal link. */
  function openTab(qortalLink) { return B.request({ action: 'OPEN_NEW_TAB', qortalLink: qortalLink }, 15000); }

  /* Opens the UI's profile drawer for a name or address (newer UIs only). */
  async function openUser(user) {
    await B.need('OPEN_USER_LOOKUP');
    return B.request({ action: 'OPEN_USER_LOOKUP', user: user }, 15000);
  }

  K.social = { groupsOf: groupsOf, isMember: isMember, joinGroup: joinGroup, sendChat: sendChat, sendMail: sendMail, inbox: inbox, mailId: mailId, mailHtml: mailHtml, link: link, openTab: openTab, openUser: openUser };
})(QKit);
