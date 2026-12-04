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

  K.pay = { COINS: COINS, LIST: LIST, usable: usable, balance: balance, address: address, send: send, history: history };
})(QKit);
