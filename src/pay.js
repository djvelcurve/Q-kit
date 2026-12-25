/* ---- pay.js ---- */
/* Coins the Qortal wallet supports, balances and sending. Amounts are decimal strings; math is done in BigInt units. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  var COINS = {
    QORT: { name: 'Qortal', chain: null },
    BTC: { name: 'Bitcoin', chain: 'BITCOIN' },
    LTC: { name: 'Litecoin', chain: 'LITECOIN' },
    DOGE: { name: 'Dogecoin', chain: 'DOGECOIN' },
    DGB: { name: 'DigiByte', chain: 'DIGIBYTE' },
    RVN: { name: 'Ravencoin', chain: 'RAVENCOIN' },
    ARRR: { name: 'Pirate Chain', chain: 'PIRATECHAIN' }
  };
  var LIST = Object.keys(COINS);

  function check(coin) {
    if (!COINS[coin]) throw K.error('INVALID', 'Unknown coin: ' + coin);
    return coin;
  }

  /* Foreign coins need their wallet loaded once in the UI before they work; ARRR does not work through
   * public gateway nodes. Returns { ok, reason } so the UI can explain instead of failing late. */
  async function usable(coin) {
    check(coin);
    if (!B.canWrite) return { ok: false, reason: 'NO_BRIDGE' };
    if (coin === 'ARRR') {
      var e = await B.env();
      if (e.publicNode) return { ok: false, reason: 'PUBLIC_NODE' };
    }
    return { ok: true, reason: null };
  }

  /* Balance of the connected user as a decimal string. */
  async function balance(coin) {
    check(coin);
    if (coin === 'QORT' && K.identity && K.identity.me) {
      try {
        var r = await B.api('/addresses/balance/' + U.enc(K.identity.me.address));
        return String(r);
      } catch (e) { /* fall through to the bridge */ }
    }
    var b = await B.request({ action: 'GET_WALLET_BALANCE', coin: coin }, 120000);
    return String(b && typeof b === 'object' ? (b.balance != null ? b.balance : b.value) : b);
  }

  /* The user's receiving address for a coin. */
  async function address(coin) {
    check(coin);
    if (coin === 'QORT' && K.identity && K.identity.me) return K.identity.me.address;
    var w = await B.request({ action: 'GET_USER_WALLET', coin: coin }, 120000);
    return w && (w.address || w);
  }

  /* Can the payer's node send to this address? Only ARRR needs the question: since 3 October 2026 there are two kinds of
   * addresses, zs1… (Sapling) and pirate1… (Ironwood). Qortal Core sends to pirate1… from 6.2.0 on; older versions refuse
   * it after the user has confirmed. The same release added a public check, so its answer also tells the version.
   * Resolves true. Throws INVALID or UNSUPPORTED (.reason: CORE_OUTDATED | NODE_SILENT) with a readable message; nothing
   * has been sent then. opts.api: own async (path) => parsed answer, for apps that do not use the kit's bridge. */
  var IRONWOOD = {
    en: { old: 'Your Qortal node cannot send to pirate1… addresses yet. Update Qortal Core to 6.2.0 or newer. Nothing was sent.',
      silent: 'Your node did not answer whether it can send to pirate1… addresses. Nothing was sent. Please try again.',
      bad: 'This is not a valid ARRR address. Nothing was sent.' },
    de: { old: 'Deine Qortal-Node kann noch nicht an pirate1…-Adressen senden. Aktualisiere Qortal Core auf 6.2.0 oder neuer. Es wurde nichts gesendet.',
      silent: 'Deine Node hat nicht geantwortet, ob sie an pirate1…-Adressen senden kann. Es wurde nichts gesendet. Versuche es bitte erneut.',
      bad: 'Das ist keine gültige ARRR-Adresse. Es wurde nichts gesendet.' },
    es: { old: 'Tu nodo de Qortal todavía no puede enviar a direcciones pirate1…. Actualiza Qortal Core a la versión 6.2.0 o posterior. No se ha enviado nada.',
      silent: 'Tu nodo no ha respondido si puede enviar a direcciones pirate1…. No se ha enviado nada. Inténtalo de nuevo.',
      bad: 'No es una dirección ARRR válida. No se ha enviado nada.' }
  };
  function ironwoodText(key) {
    var l = String((K.i18n && K.i18n.lang) || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en');
    return (IRONWOOD[l.toLowerCase().split(/[-_]/)[0]] || IRONWOOD.en)[key];
  }
  async function reachable(coin, recipient, opts) {
    var to = String(recipient || '').trim();
    if (coin !== 'ARRR' || !/^pirate1/i.test(to) || B.mode === 'demo') return true;
    var ask = (opts && opts.api) || B.api, answer;
    try { answer = await ask('/crosschain/arrr/validateaddress?address=' + U.enc(to)); }
    catch (e) {
      var old = e && (e.status === 404 || e.status === 405);
      throw K.error('UNSUPPORTED', ironwoodText(old ? 'old' : 'silent'), { reason: old ? 'CORE_OUTDATED' : 'NODE_SILENT' });
    }
    if (answer === true || answer === 'true') return true;
    if (answer === false || answer === 'false') throw K.error('INVALID', ironwoodText('bad'), { field: 'recipient' });
    throw K.error('UNSUPPORTED', ironwoodText('old'), { reason: 'CORE_OUTDATED' });
  }

  /* Send coins. amount is a decimal string or number; it is normalised to 8 decimals. memo: ARRR only.
   * The user confirms in the UI. Resolves with the UI's result (transaction data). */
  async function send(opts) {
    check(opts.coin);
    var units = U.toUnits(opts.amount);
    if (units == null || units <= 0n) throw K.error('INVALID', 'Invalid amount');
    if (!opts.recipient) throw K.error('INVALID', 'Missing recipient');
    var payload = { action: 'SEND_COIN', coin: opts.coin, recipient: opts.recipient, amount: U.fromUnits(units) };
    if (opts.fee != null) payload.fee = opts.fee;
    /* Only Pirate Chain carries a memo (the Hub reads data.memo for ARRR alone; at most 512 bytes UTF-8). */
    if (opts.memo != null && opts.memo !== '') {
      if (opts.coin !== 'ARRR') throw K.error('INVALID', 'Only ARRR payments can carry a memo', { field: 'memo' });
      if (new TextEncoder().encode(String(opts.memo)).length > 512) throw K.error('INVALID', 'Memo longer than 512 bytes', { field: 'memo' });
      payload.memo = String(opts.memo);
    }
    await reachable(opts.coin, opts.recipient);
    var res = await B.request(payload);
    K.emit('paid', { coin: opts.coin, recipient: opts.recipient, amount: payload.amount, result: res });
    return res;
  }

  /* Recent QORT payments of an address, read from the Core API (no dialog, also without a UI):
   * history('Q…', { limit }) -> [{ dir: 'in'|'out'|'self', amount: '1.5', from, to, at, signature, confirmed }],
   * newest first. Unconfirmed payments are included (confirmed: false). */
  async function history(addr, opts) {
    opts = opts || {};
    if (!addr) throw K.error('INVALID', 'history needs an address');
    var limit = Math.min(Math.max(Math.floor(Number(opts.limit)) || 20, 1), 100);
    var r = await B.api('/transactions/search?txType=PAYMENT&address=' + U.enc(addr) + '&confirmationStatus=BOTH&limit=' + limit + '&reverse=true');
    var out = [];
    (Array.isArray(r) ? r : []).forEach(function (tx) {
      if (!tx || tx.type !== 'PAYMENT') return;
      var units = U.toUnits(tx.amount);
      if (units == null) return;
      var from = String(tx.creatorAddress || ''), to = String(tx.recipient || '');
      out.push({
        dir: from === addr && to === addr ? 'self' : to === addr ? 'in' : 'out',
        amount: U.formatAmount(units), from: from, to: to, at: Number(tx.timestamp) || 0,
        signature: String(tx.signature || ''), confirmed: tx.blockHeight != null
      });
    });
    out.sort(function (a, b) { return b.at - a.at; });
    return out;
  }

  K.pay = { COINS: COINS, LIST: LIST, usable: usable, balance: balance, address: address, reachable: reachable, send: send, history: history };
})(QKit);
