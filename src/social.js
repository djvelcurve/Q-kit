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

  /* qortal:// link to a resource, e.g. link('APP', 'NETFLIQS') or link('WEBSITE', 'Intro', null, 'docs'). */
  function link(service, name, identifier, path) {
    var l = 'qortal://' + service + '/' + name;
    if (identifier) l += '/' + identifier;
    if (path) l += '/' + String(path).replace(/^\/+/, '');
    return l;
  }

  /* Open another app or site in a new tab of the UI. Outside a UI the caller should fall back to a normal link. */
  function openTab(qortalLink) { return B.request({ action: 'OPEN_NEW_TAB', qortalLink: qortalLink }, 15000); }

  /* Opens the UI's profile drawer for a name or address (newer UIs only). */
  async function openUser(user) {
    await B.need('OPEN_USER_LOOKUP');
    return B.request({ action: 'OPEN_USER_LOOKUP', user: user }, 15000);
  }

  K.social = { groupsOf: groupsOf, isMember: isMember, joinGroup: joinGroup, sendChat: sendChat, sendMail: sendMail, mailId: mailId, mailHtml: mailHtml, link: link, openTab: openTab, openUser: openUser };
})(QKit);
