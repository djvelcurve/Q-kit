/* ---- loudness.js ---- */
/* Even loudness for <video>/<audio>: quiet uploads are raised, loud ones lowered, without squashing the mix.
 *
 * Measures like ITU-R BS.1770 (K-weighting, gated average over what has been played so far) and moves ONE slow gain
 * towards the target. Whispering stays quieter than shouting – this is not a compressor. A limiter only catches peaks.
 *
 *   var l = QKit.loudness.attach(video, { known: -31.5, onMeasure: function (lufs) { remember(lufs); } });
 *   l.prime();             // inside a click/tap: browsers only let audio start after a gesture
 *   l.setEnabled(false);   // original sound, bit for bit
 *
 * While the audio engine is not running, or the media comes from another origin (Web Audio would mute it), the element
 * keeps playing untouched. State: l.state = 'waiting' | 'on' | 'off' | 'foreign' | 'unsupported'. */
(function (K) {
  'use strict';

  var TARGET = -16, MAX_BOOST = 20, MAX_CUT = 14, ABS_GATE = -55, REL_GATE = -10, MIN = -70, STEP = 0.5;

  function db(x) { return 20 * Math.log10(x); }
  function lin(d) { return Math.pow(10, d / 20); }
  /* Mean squares per channel (already K-weighted) -> LUFS */
  function lufs(ms) { var s = 0; for (var i = 0; i < ms.length; i++) s += ms[i]; return s > 0 ? -0.691 + 10 * Math.log10(s) : -Infinity; }

  /* Pure part: feed block loudness, get the gain. opts: { target, maxBoost, maxCut, known } – `known` is the loudness
   * from an earlier playback, so the right level is there from the first second. */
  function controller(opts) {
    opts = opts || {};
    var target = opts.target == null ? TARGET : opts.target;
    var up = opts.maxBoost == null ? MAX_BOOST : opts.maxBoost, down = opts.maxCut == null ? MAX_CUT : opts.maxCut;
    var bins = new Float64Array(Math.ceil((10 - MIN) / STEP)), known = isFinite(opts.known) && opts.known !== null ? +opts.known : null;
    var heard = 0, gain = 0, c = {};
    function want(l) { return Math.max(-down, Math.min(up, target - l)); }
    function mean(from) {
      var e = 0, n = 0;
      for (var i = 0; i < bins.length; i++) {
        var l = MIN + (i + 0.5) * STEP;
        if (l < from || !bins[i]) continue;
        e += bins[i] * Math.pow(10, l / 10); n += bins[i];
      }
      return n ? 10 * Math.log10(e / n) : null;
    }
    if (known !== null) gain = want(known);
    c.integrated = function () { var a = mean(ABS_GATE); return a === null ? null : mean(Math.max(ABS_GATE, a + REL_GATE)); };
    /* loudness of the last dt seconds -> gain in dB */
    c.push = function (l, dt) {
      if (isFinite(l) && l > ABS_GATE) { bins[Math.min(bins.length - 1, Math.floor((l - MIN) / STEP))] += dt; heard += dt; }
      var now = heard >= 1.5 ? c.integrated() : null, aim;
      if (now === null) aim = known === null ? gain : want(known);
      else if (known !== null && heard < 60) aim = want(known + (now - known) * heard / 60);   // trust the memory first
      else aim = want(now);
      var d = aim - gain;
      if (Math.abs(d) < 0.3) return gain;
      var rate = d < 0 ? 12 : heard < 15 ? 6 : 1.5;                                             // dB per second
      gain += Math.max(-rate * dt, Math.min(rate * dt, d));
      return gain;
    };
    c.gain = function () { return gain; };
    c.heard = function () { return heard; };
    return c;
  }

  function sameOrigin(url) {
    try {
      if (typeof window !== 'undefined' && window.origin === 'null') return false;
      var u = new URL(url, location.href);
      return u.protocol === 'blob:' || u.protocol === 'data:' || u.origin === new URL(location.href).origin;
    } catch (e) { return false; }
  }

  /* opts: controller options + { enabled (true), onMeasure(lufs), onState(state) } */
  function attach(el, opts) {
    opts = Object.assign({}, opts || {});
    var AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    var on = opts.enabled !== false, ctx = null, g = null, ctl = controller(opts), timer = null, last = 0, told = 0;
    var api = { state: AC ? 'waiting' : 'unsupported' };
    function state(s) { if (api.state !== s) { api.state = s; if (opts.onState) opts.onState(s); } }

    function build() {
      if (g || !ctx || ctx.state !== 'running' || !on) return;
      var src = el.currentSrc || el.src;
      if (!src) return;
      if (!sameOrigin(src)) { state('foreign'); return; }
      var s = ctx.createMediaElementSource(el);
      g = { src: s, gain: ctx.createGain(), lim: ctx.createDynamicsCompressor(), post: ctx.createGain(), an: [] };
      var shelf = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter(), split = ctx.createChannelSplitter(2);
      shelf.type = 'highshelf'; shelf.frequency.value = 1681.97; shelf.gain.value = 4;
      hp.type = 'highpass'; hp.frequency.value = 38.14; hp.Q.value = -6.02;                      // Q 0.5, given in dB
      /* always two channels, so mono counts the way it is heard: on both speakers */
      shelf.channelCount = 2; shelf.channelCountMode = 'explicit';
      g.tap = shelf; shelf.connect(hp); hp.connect(split);
      for (var i = 0; i < 2; i++) { var a = ctx.createAnalyser(); a.fftSize = 8192; split.connect(a, i); g.an.push(a); }
      g.buf = new Float32Array(8192);
      var T = -3, R = 20;
      g.lim.threshold.value = T; g.lim.knee.value = 0; g.lim.ratio.value = R; g.lim.attack.value = 0.002; g.lim.release.value = 0.2;
      g.post.gain.value = lin(-0.6 * -(T - T / R));                                              // undo the built-in make-up gain
      g.gain.connect(g.lim); g.lim.connect(g.post); g.post.connect(ctx.destination);
      g.gain.gain.value = lin(ctl.gain());
      route();
    }
    function route() {
      if (!g) return;
      g.src.disconnect();
      if (on) { g.src.connect(g.gain); g.src.connect(g.tap); state('on'); }
      else { g.src.connect(ctx.destination); state('off'); }
    }
    function tick() {
      if (!g || !on || el.paused || el.seeking || el.muted || !(el.volume > 0.02)) { last = 0; return; }
      var now = ctx.currentTime, dt = last ? Math.min(1.5, now - last) : 0;
      last = now;
      if (!dt) return;
      var ms = g.an.map(function (a) { a.getFloatTimeDomainData(g.buf); var s = 0; for (var i = 0; i < g.buf.length; i++) s += g.buf[i] * g.buf[i]; return s / g.buf.length; });
      /* the element's own volume slider is applied before Web Audio: take it out, or we would fight the user */
      ctl.push(lufs(ms) - db(el.volume), dt);
      g.gain.gain.setTargetAtTime(lin(ctl.gain()), now, 0.08);
      if (opts.onMeasure && ctl.heard() > 20 && now - told > 10) { told = now; opts.onMeasure(ctl.integrated()); }
    }
    function wake() { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') { var p = ctx.resume(); if (p && p.catch) p.catch(function () {}); } build(); }

    api.prime = function () {
      if (!AC || !on) return;
      if (!ctx) {
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* iOS: ignore the mute switch like a normal video */ }
        try { ctx = new AC({ latencyHint: 'playback' }); } catch (e) { state('unsupported'); return; }
        ctx.onstatechange = build;
      }
      wake();
    };
    /* A new film in the same element: forget the old measurement */
    api.reset = function (known) {
      ctl = controller(Object.assign({}, opts, { known: known == null ? null : known })); last = 0; told = 0;
      if (g) g.gain.gain.setTargetAtTime(lin(ctl.gain()), ctx.currentTime, 0.01);
    };
    api.setEnabled = function (v) { on = !!v; if (g) route(); else if (on) api.prime(); else if (AC) state('off'); };
    api.gain = function () { return g && on ? ctl.gain() : 0; };
    api.integrated = function () { return ctl.integrated(); };
    api.attached = function () { return !!g; };
    /* The element has to be thrown away afterwards: a media element never leaves Web Audio again */
    api.destroy = function () {
      clearInterval(timer); el.removeEventListener('playing', wake); on = false;
      if (ctx) { ctx.onstatechange = null; try { ctx.close(); } catch (e) { /* already closed */ } }
      ctx = g = null; state('off');
    };
    if (AC) { el.addEventListener('playing', wake); timer = setInterval(tick, 200); }
    if (!on) state(AC ? 'off' : 'unsupported');
    return api;
  }

  K.loudness = { TARGET: TARGET, attach: attach, controller: controller, lufs: lufs, sameOrigin: sameOrigin };
})(QKit);
