/* QKit.loudness: the pure part (measurement average and gain). The Web Audio part is checked in a browser by the apps. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const feed = (c, l, s, dt = 0.2) => { for (let t = 0; t < s; t += dt) c.push(l, dt); return c.gain(); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, wanted ${b}`);

test('a quiet film is raised to the target, a loud one lowered', () => {
  const K = load();
  near(feed(K.loudness.controller(), -31, 10), 15, 0.6);
  near(feed(K.loudness.controller(), -9, 10), -7, 0.6);
  near(feed(K.loudness.controller(), -16, 10), 0, 0.6);
});
test('boost and cut are limited', () => {
  const K = load();
  near(feed(K.loudness.controller(), -50, 60), 20, 0.4);
  near(feed(K.loudness.controller(), 3, 60), -14, 0.4);
});
test('silence never pumps the gain up', () => {
  const K = load(), c = K.loudness.controller();
  assert.equal(feed(c, -Infinity, 60), 0);
  assert.equal(feed(c, -65, 60), 0);
  const d = K.loudness.controller(), before = feed(d, -20, 60);
  near(feed(d, -65, 300), before, 0.01, 'a long silent scene changes nothing:');
});
test('dynamics stay: a quiet scene after normal dialogue is not levelled up', () => {
  const K = load(), c = K.loudness.controller(), a = feed(c, -24, 600);
  near(a, 8, 0.6); near(feed(c, -38, 120), a, 0.6, 'whispered scene:');
});
test('after a quiet opening a loud passage brings the gain down within seconds', () => {
  const K = load(), c = K.loudness.controller();
  assert.ok(feed(c, -40, 30) > 15); assert.ok(feed(c, -14, 6) < 5);
});
test('a remembered loudness is there from the first second and is corrected if it was wrong', () => {
  const K = load();
  near(K.loudness.controller({ known: -30 }).gain(), 14, 0.01);
  near(feed(K.loudness.controller({ known: -30 }), -20, 120), 4, 0.6);
  assert.equal(K.loudness.controller({ known: null }).gain(), 0);
});
test('LUFS: a full-scale 1 kHz-like stereo signal; other origins are recognised', () => {
  const K = load({ location: { href: 'http://node.local/render/APP/Test', protocol: 'http:' } });
  near(K.loudness.lufs([0.5, 0.5]), -0.691, 0.001);
  assert.equal(K.loudness.sameOrigin('/arbitrary/VIDEO/a/b'), true);
  assert.equal(K.loudness.sameOrigin('http://elsewhere.org/v.mp4'), false);
});
test('without Web Audio the element is left alone', () => {
  const K = load(), el = { addEventListener() { throw new Error('touched'); } };
  const l = K.loudness.attach(el); l.prime(); l.setEnabled(false); l.reset();
  assert.equal(l.state, 'unsupported');
});
