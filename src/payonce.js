/* ---- payonce.js ---- */
/* Payments that are never made twice by accident.
 *
 * SEND_COIN has three outcomes, not two: sent, not sent, and unknown. Unknown is real: the host stops waiting after five
 * minutes although its dialog may still lead to a payment, the page can be closed in between, and since version 3.1 the
 * Hub says so itself (code PAYMENT_OUTCOME_UNKNOWN). An app that shows "failed" and enables its button again invites
 * people to pay twice. once() writes the attempt down before it asks, and on the next attempt it looks first:
 *   - found on the chain (QORT)  -> reports it as sent, no second request
 *   - not found, or another coin -> asks the user, with "don't pay" as the default
 *
 *   const r = await QKit.pay.once({ coin: 'QORT', recipient: 'Alice', amount: '5' });
 *   r.already ? 'That payment had gone through.' : 'Thank you!';
 */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge, P = K.pay;
  var DAY = 86400000, PAGE = 100, PAGES = 5;
  var running = new Map(), memory = new Map();

  var WORDS = {
    en: { unclear: 'No clear answer about {a}. It may have been sent. Nothing is paid twice: try again and the app looks first.',
      ask: 'Your payment of {a} to {to} ({when}) had no clear result.', none: 'It is not visible on the chain right now.',
      unread: 'It cannot be checked right now.', wallet: 'Payments in {c} can only be checked in your wallet.',
      warn: 'Only pay again if it is missing from your wallet history. Otherwise you pay twice.', again: 'Pay again', no: 'Don’t pay',
      name: 'This name is not registered: {n}' },
    de: { unclear: 'Keine klare Antwort zu {a}. Die Zahlung kann gesendet sein. Doppelt gezahlt wird nichts: Versuche es erneut, die App sieht zuerst nach.',
      ask: 'Deine Zahlung von {a} an {to} ({when}) hatte kein klares Ergebnis.', none: 'Auf der Chain ist sie gerade nicht zu sehen.',
      unread: 'Sie lässt sich gerade nicht prüfen.', wallet: 'Zahlungen in {c} kannst du nur in deiner Wallet prüfen.',
      warn: 'Zahle nur erneut, wenn sie in deinem Wallet-Verlauf fehlt. Sonst zahlst du doppelt.', again: 'Erneut zahlen', no: 'Nicht zahlen',
      name: 'Dieser Name ist nicht registriert: {n}' },
    es: { unclear: 'No hay una respuesta clara sobre {a}. Puede que se haya enviado. No se paga dos veces: inténtalo de nuevo y la aplicación lo comprueba primero.',
      ask: 'Tu pago de {a} a {to} ({when}) no tuvo un resultado claro.', none: 'Ahora mismo no aparece en la cadena.',
      unread: 'Ahora mismo no se puede comprobar.', wallet: 'Los pagos en {c} solo se pueden comprobar en tu cartera.',
      warn: 'Paga de nuevo solo si no aparece en el historial de tu cartera. Si no, pagarás dos veces.', again: 'Pagar de nuevo', no: 'No pagar',
      name: 'Este nombre no está registrado: {n}' }
  };
  function lang() {
    var l = String((K.i18n && K.i18n.lang) || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en');
    return l.toLowerCase().split(/[-_]/)[0];
  }
  function say(key, vars) {
    return (WORDS[lang()] || WORDS.en)[key].replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? vars[k] : m; });
  }

  /* ---- journal: one entry per open or kept payment ---- */
  function read(key) { return U.store.get(key, null) || memory.get(key) || null; }
  function write(key, rec) {
    U.store.set(key, rec);
    var kept = U.store.get(key, null);
    // Without storage (private mode) the protection still holds until the page is closed.
    if (kept && kept.at === rec.at && kept.state === rec.state) memory.delete(key); else memory.set(key, rec);
  }
  function drop(key) { U.store.remove(key); memory.delete(key); }
  function seen() { var s = U.store.get('pay.seen', []); return Array.isArray(s) ? s : []; }
  function remember(sig) { if (sig) U.store.set('pay.seen', [sig].concat(seen()).slice(0, 40)); }

  /* What an error of SEND_COIN proves: 'declined' and 'notsent' are certain, everything else is 'unknown'.
   * The Hub words its errors in the user's language, so only its own phrases count as proof. */
  var NOT_SENT = new RegExp(['insufficient funds', 'unzureichende mittel', 'fondos insuficientes', 'fonds insuffisants', 'fondi insufficienti',
    'fundos insuficientes', 'недостаточно средств', '残高不足', '资金不足', 'ebapiisavad vahendid',
    'missing fields?', 'prepare this payment safely', 'nicht sicher vorbereitet', 'preparar este pago', 'préparer ce paiement',
    'preparare questo pagamento', 'preparar este pagamento', 'безопасно подготовить', '安全に準備', '安全地准备', 'turvaliselt ette valmistada',
    'spendable funds changed', 'mittel haben sich geändert', 'fondos disponibles han', 'fonds disponibles ont', 'fondi disponibili sono',
    'fundos disponíveis mudaram', 'средства изменились', '資金が変更', '资金已发生变化', 'vahendid on muutunud',
    'no new payment was sent', 'keine neue zahlung gesendet'].join('|'), 'i');
  var CERTAIN = { NO_BRIDGE: 1, INVALID: 1, PUBLIC_NODE: 1, UNSUPPORTED: 1, NO_ACCOUNT: 1, HUB_LOCKED: 1 };
  function outcome(err) {
    var e = B.normalizeError(err);
    if (e.code === 'DECLINED') return 'declined';
    if (e.code === 'UNCERTAIN' || e.code === 'TIMEOUT') return 'unknown';
    if (CERTAIN[e.code] || CERTAIN[e.host]) return 'notsent';
    return NOT_SENT.test(e.message) ? 'notsent' : 'unknown';
  }

  /* Signature or transaction id in whatever shape a UI answers. */
  function signatureOf(res) {
    if (!res) return null;
    if (typeof res === 'string') return res;
    var d = res.data && typeof res.data === 'object' ? res.data : {};
    return res.signature || d.signature || res.txid || res.txId || res.txHash || res.transactionHash || res.hash || d.txid || null;
  }

  /* Looks for the payment an entry describes. { tx } | { none: true } | { unread: true }. QORT only: other chains are not
   * readable here. Payments this app already knows about are skipped, so an earlier equal tip is not mistaken for this one. */
  async function find(rec) {
    if (rec.coin !== 'QORT') return { unread: true };
    var known = seen(), want = U.toUnits(rec.amount), since = rec.at - 60000;
    try {
      for (var page = 0; page < PAGES; page++) {
        var list = await B.api('/transactions/search?txType=PAYMENT&address=' + U.enc(rec.from) + '&confirmationStatus=BOTH&limit=' + PAGE +
          '&offset=' + page * PAGE + '&reverse=true');
        if (!Array.isArray(list)) return { unread: true };
        for (var i = 0; i < list.length; i++) {
          var tx = list[i];
          if (tx && tx.type === 'PAYMENT' && tx.creatorAddress === rec.from && tx.recipient === rec.to && Number(tx.timestamp) >= since &&
            U.toUnits(tx.amount) === want && known.indexOf(tx.signature) < 0) return { tx: tx };
        }
        if (list.length < PAGE || Number((list[list.length - 1] || {}).timestamp) < since) return { none: true };
      }
    } catch (e) { /* node not reachable */ }
    return { unread: true };
  }

  /* Some UIs answer without a signature. On the QORT chain it can be looked up. */
  async function sign(rec) {
    var look = rec.coin === 'QORT' ? await find(rec) : {};
    if (look.tx) rec.signature = look.tx.signature;
  }

  function pretty(rec) { return U.formatAmount(U.toUnits(rec.amount)) + ' ' + rec.coin; }
  function when(at) {
    try { return new Date(at).toLocaleString(lang(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return new Date(at).toISOString().slice(0, 16).replace('T', ' '); }
  }
  function question(rec, look) {
    return say('ask', { a: pretty(rec), to: rec.label || rec.to.slice(0, 8) + '…' + rec.to.slice(-4), when: when(rec.at) }) + '\n\n' +
      (rec.coin !== 'QORT' ? say('wallet', { c: rec.coin }) : say(look.none ? 'none' : 'unread')) + ' ' + say('warn');
  }

  /* QORT goes to an address. A name is looked up once, here, so that the same address is paid and searched for. */
  async function resolve(coin, recipient) {
    var r = String(recipient || '').trim();
    if (!r) throw K.error('INVALID', 'Missing recipient');
    if (coin !== 'QORT' || /^[QA][1-9A-HJ-NP-Za-km-z]{32,33}$/.test(r)) return r;
    var n;
    try { n = await B.api('/names/' + U.enc(r)); } catch (e) { if (e.status !== 404) throw e; }
    if (!n || !n.owner) throw K.error('INVALID', say('name', { n: r }), { field: 'recipient' });
    return n.owner;
  }

  async function run(key, o, rec) {
    var old = read(key);
    if (old && old.state === 'sent') {
      if (!old.signature) { await sign(old); write(key, old); }
      return result(old, true);
    }
    if (old) {
      var look = await find(old);
      if (look.tx) {
        remember(look.tx.signature);
        var done = Object.assign({}, old, { state: 'sent', signature: look.tx.signature, at: Number(look.tx.timestamp) || old.at });
        if (o.keep) write(key, done); else drop(key);
        // The same amount again is the attempt the user is repeating. Another amount is a new payment.
        if (o.keep || old.amount === rec.amount) return result(done, true);
        old = null;
      } else if (look.none ? Date.now() - old.at > 25 * 3600000 : Date.now() - old.at > 30 * DAY && !o.keep) {
        old = null;   // a QORT transaction expires after 24 hours: absent by then means never sent
      } else {
        var ask = o.ask || function (text) { return K.ui.confirm(text, { okLabel: say('again'), cancelLabel: say('no'), danger: true }); };
        if (!await ask(question(old, look), old)) throw K.error('DECLINED', 'User declined request', { open: true });
      }
    }
    write(key, rec);
    var payload = { coin: rec.coin, recipient: rec.to, amount: rec.amount, memo: o.memo, fee: o.fee };
    var res;
    try {
      if (o.send) await P.reachable(rec.coin, rec.to);
      res = o.send ? await o.send(Object.assign({ action: 'SEND_COIN' }, JSON.parse(JSON.stringify(payload)))) : await P.send(payload);
      if (res && typeof res === 'object' && res.error) throw res;
    } catch (err) {
      if (outcome(err) !== 'unknown') {
        // This attempt sent nothing. An older one that is still open stays open.
        if (old) write(key, old); else drop(key);
        throw B.normalizeError(err);
      }
      for (var i = 0; i < 3; i++) {
        var late = await find(rec);
        if (late.tx) { res = late.tx; break; }
        if (rec.coin !== 'QORT' || i === 2) throw K.error('UNCERTAIN', say('unclear', { a: pretty(rec) }), { cause: err, payment: rec });
        await U.sleep(o.wait == null ? 2500 : o.wait);
      }
    }
    var sent = Object.assign({}, rec, { state: 'sent', signature: signatureOf(res) });
    if (!sent.signature) await sign(sent);
    remember(sent.signature);
    if (o.keep) write(key, sent); else drop(key);
    return result(sent, false, res);
  }
  function result(rec, already, raw) {
    return { state: 'sent', already: already, coin: rec.coin, amount: rec.amount, recipient: rec.to, signature: rec.signature || null, at: rec.at, result: raw };
  }

  /* once({ coin, recipient, amount, key, keep, label, memo, fee, from, send, ask, init })
   *   recipient  address; for QORT also a registered name
   *   key        what is being paid for, e.g. 'auction:' + id. Default: coin and recipient, which suits tips
   *   keep       true when it is owed only once (an order, a payout): a sent payment is remembered and returned again,
   *              until forget({ from, key }) says that the order is complete
   *   label      how the recipient is called in the question, e.g. '@Alice'
   *   from       the user's address, if the app knows it already
   *   send       own transport for apps with a bridge of their own: async (payload) => answer
   *   ask        own dialog: async (text, payment) => true to pay again
   * Resolves { state: 'sent', already, signature, amount, recipient, at, result }.
   * Throws DECLINED or another error when nothing was sent, UNCERTAIN (with a readable message) when nobody can tell. */
  async function once(o) {
    if (!o || !P.COINS[o.coin]) throw K.error('INVALID', 'Unknown coin: ' + (o && o.coin));
    var units = U.toUnits(o.amount);
    if (units == null || units <= 0n) throw K.error('INVALID', 'Invalid amount');
    if (B.mode === 'unknown') await K.ready(o.init);
    if (!o.send && !B.canWrite) throw K.error('NO_BRIDGE', 'qortalRequest is not available here');
    var to = await resolve(o.coin, o.recipient);
    var me = K.identity && K.identity.me;
    var from = o.from || (me && me.address);
    if (!from) { var acc = await B.request({ action: 'GET_USER_ACCOUNT' }); from = acc && acc.address; }
    if (!from) throw K.error('NO_ACCOUNT', 'No account');
    var key = 'pay.once:' + JSON.stringify([from, o.key || [o.coin, to]]);
    if (running.has(key)) return running.get(key);
    var rec = { state: 'open', coin: o.coin, amount: U.fromUnits(units), to: to, from: from, at: Date.now(), label: o.label ? String(o.label).slice(0, 80) : '' };
    function go() { return run(key, o, rec); }
    // The lock also covers a second tab of the same app.
    var locks = typeof navigator !== 'undefined' && navigator.locks;
    var p = locks && locks.request ? locks.request(U.store ? K.config.storagePrefix + key : key, go) : go();
    running.set(key, p);
    try { return await p; } finally { running.delete(key); }
  }

  /* The entry for a key: null, or { state: 'open' | 'sent', amount, coin, at, signature }. For showing the state after a reload. */
  function entry(o) { return 'pay.once:' + JSON.stringify([o.from, o.key || [o.coin, o.recipient]]); }
  function attempt(o) { return read(entry(o)); }
  /* Ends a kept payment once what was paid for has been delivered, so that the next order under the same key can be paid. An
   * open entry stays: nobody knows yet whether that money is gone. */
  function forget(o) { var r = attempt(o); if (r && r.state === 'sent') drop(entry(o)); }

  P.once = once;
  P.attempt = attempt;
  P.forget = forget;
  P.outcome = outcome;
})(QKit);
