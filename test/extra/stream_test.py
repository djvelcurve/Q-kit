"""QKit.music.stream in a real browser: the pieces are joined without a gap. Compares the joined sound, sample by sample, with the
same MP3 decoded in one go (constant and variable bitrate, with and without a cover in the ID3 tag). Needs ffmpeg and Playwright.
   python3 kit/test/extra/stream_test.py"""
import json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
KIT = (Path(__file__).resolve().parents[2] / 'qkit.js').read_text()
SEC = 95
tmp = Path(tempfile.mkdtemp())
def ff(*a): subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *map(str, a)], check=True)
# a steady tone plus a slow sweep: every click, gap or jump in time shows
ton = f"aevalsrc='0.3*sin(2*PI*220*t)+0.25*sin(2*PI*(300+20*t)*t)|0.3*sin(2*PI*330*t)+0.2*sin(2*PI*(900-3*t)*t)':s=44100:d={SEC}"
ff('-f', 'lavfi', '-i', 'color=red:s=900x900:d=0.04', '-frames:v', 1, tmp / 'c.png')
ff('-f', 'lavfi', '-i', ton, '-b:a', '320k', tmp / 'cbr.mp3')
ff('-f', 'lavfi', '-i', ton, '-q:a', 3, tmp / 'vbr.mp3')
ff('-i', tmp / 'cbr.mp3', '-i', tmp / 'c.png', '-map', 0, '-map', 1, '-c', 'copy', '-id3v2_version', 3, tmp / 'cover.mp3')
ff('-f', 'lavfi', '-i', ton, '-ar', 22050, '-b:a', '64k', tmp / 'mpeg2.mp3')
FILES = {k: (tmp / f'{k}.mp3').read_bytes() for k in ('cbr', 'vbr', 'cover', 'mpeg2')}
FILES['noise'] = os.urandom(900000)
asked, fails = [], []
def check(ok, text):
    print('PASS' if ok else 'FAIL', text, flush=True)
    if not ok: fails.append(text)
def answer(route):
    path = route.request.url.split('test', 1)[1]
    if path == '/': return route.fulfill(content_type='text/html', body='<script>' + KIT.replace('</script', '<\\/script') + '</script>')
    if '/resource/status/' in path: return route.fulfill(content_type='application/json', body=json.dumps(dict(status='READY')))
    if path.startswith('/arbitrary/AUDIO/'):
        body, rng = FILES[path.rsplit('/', 1)[1]], route.request.headers.get('range')
        if not rng: return route.fulfill(content_type='image/png', body=body)
        a, b = (int(x) for x in rng.replace('bytes=', '').split('-')); asked.append(b - a + 1)
        if b >= len(body): return route.abort() # the node promises the full length and then breaks off (Qortal core, ArbitraryResource.download)
        return route.fulfill(status=206, headers={'content-type': 'image/png', 'content-range': f'bytes {a}-{b}/{len(body)}'}, body=body[a:b + 1])
    return route.fulfill(status=404, body='{}')
JS = """async ([id, piece, sec]) => {
  const all = await (await fetch('/arbitrary/AUDIO/x/' + id)).arrayBuffer(), rate = 44100, ctx = new OfflineAudioContext(2, (sec + 1) * rate, rate);
  const whole = await ctx.decodeAudioData(all), seen = [];
  const s = await QKit.music.stream(ctx, ctx.destination, { name: 'x', identifier: id }, { piece, ahead: 1e9, onStep: (o) => seen.push(o.step) });
  let n = -1; while (n !== s.pieces) { n = s.pieces; await new Promise((r) => setTimeout(r, 1700)); }
  const got = (await ctx.startRendering()).getChannelData(0), ref = whole.getChannelData(0);
  // the browser may hide the encoder delay when it sees the whole file: find the constant shift first
  const err = (o, a, b, st) => { let e = 0, c = 0; for (let i = a; i < b; i += st) { const d = got[i + o] - ref[i]; e += d * d; c++; } return Math.sqrt(e / c); };
  let best = 0, low = 9; for (let o = 0; o < 6000; o++) { const e = err(o, 200000, 202000, 3); if (e < low) { low = e; best = o; } }
  let max = 0, where = 0; for (let i = 6000; i < Math.min(ref.length, got.length - best) - 4000; i++) { const d = Math.abs(got[i + best] - ref[i]); if (d > max) { max = d; where = i / rate; } }
  return { pieces: n, shift: best, max, where, seconds: whole.duration, seen };
}"""
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get('CHROME'), args=['--autoplay-policy=no-user-gesture-required'])
    p = b.new_page(); p.set_default_timeout(120000); p.route('**/*', answer); p.goto('http://kit.test/')
    for id, piece in (('cbr', 262144), ('vbr', 90000), ('cover', 262144), ('mpeg2', 65536)):
        r = p.evaluate(JS, [id, piece, SEC]); check(r['pieces'] >= 6 and r['max'] < 0.02, f"{id}: {r['pieces']} pieces joined, largest difference to the whole file {r['max']:.4f} at {r['where']:.1f} s (shift {r['shift']} samples)")
    e = p.evaluate("()=>QKit.music.stream(new AudioContext(),null,{name:'x',identifier:'noise'}).then(()=>'played',e=>e.code)"); check(e == 'UNSUPPORTED', f'a file that is no MP3 is refused ({e})')
    # live: starts after the first piece, pause and resume keep the position, stop ends the requests, loop goes on
    asked.clear()
    r = p.evaluate("""async()=>{const w=(ms)=>new Promise((r)=>setTimeout(r,ms)),c=new AudioContext(),a=c.createAnalyser(),d=new Float32Array(2048);a.fftSize=2048;a.connect(c.destination);
      const level=()=>{a.getFloatTimeDomainData(d);return Math.max(...d)};const s=await QKit.music.stream(c,a,{name:'x',identifier:'cbr'},{ahead:15});await w(1500);const on=level(),p1=s.position;
      s.pause();await w(400);const off=level(),p2=s.position;await w(400);const p3=s.position;s.resume();await w(700);const again=level(),p4=s.position;s.stop();await w(300);return{on,off,again,p1,p2,p3,p4,end:level()}}""")
    check(r['on'] > .1 and r['off'] == 0 and r['p2'] == r['p3'] and r['again'] > .1 and .4 < r['p4'] - r['p3'] < 1.2 and r['end'] == 0, f'play, pause, resume, stop {r}')
    check(sum(asked) < 2_200_000, f'only the start was fetched: {sum(asked) / 1e6:.1f} of {len(FILES["cbr"]) / 1e6:.1f} MB')
    r = p.evaluate("""async()=>{const c=new OfflineAudioContext(2,250*44100,44100),s=await QKit.music.stream(c,c.destination,{name:'x',identifier:'mpeg2'},{ahead:220,loop:true});await new Promise((r)=>setTimeout(r,7000));s.pieces;
      const o=(await c.startRendering()).getChannelData(0);let hole=0,run=0;for(let i=8000;i<215*44100;i++){run=Math.abs(o[i])<1e-4?run+1:0;hole=Math.max(hole,run)}return hole/44100}"""); check(r < .2, f'loop: goes on from the start, longest silence {r * 1000:.0f} ms')
    b.close()
print('ALL OK' if not fails else f'{len(fails)} FAILED'); sys.exit(bool(fails))
