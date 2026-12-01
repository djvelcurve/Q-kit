"""Reference QR codes from Project Nayuki's qrcodegen (pip install qrcodegen) for the QKit QR tests.
Writes test/fixtures/qr-reference.json: input, options and SHA-256 of the reference module matrix (row by row, one
byte per module). Every version 1-40 at every level, every mask, Unicode and payment URIs."""
import hashlib, json, os, random, base64
from qrcodegen import QrCode, QrSegment
random.seed(4711)
E = {'L': QrCode.Ecc.LOW, 'M': QrCode.Ecc.MEDIUM, 'Q': QrCode.Ecc.QUARTILE, 'H': QrCode.Ecc.HIGH}
out = []
def add(data, ecc, minv=1, maxv=40, mask=-1, boost=True, tag=''):
    q = QrCode.encode_segments([QrSegment.make_bytes(data)], E[ecc], minv, maxv, mask, boost)
    n = q.get_size()
    mods = bytes(1 if q.get_module(x, y) else 0 for y in range(n) for x in range(n))
    out.append({'tag': tag, 'data': base64.b64encode(data).decode(), 'opts': {'ecc': ecc, 'minVersion': minv, 'maxVersion': maxv, 'mask': mask, 'boost': boost},
                'version': q.get_version(), 'mask': q.get_mask(), 'ecc': 'LMQH'[[E['L'], E['M'], E['Q'], E['H']].index(q.get_error_correction_level())],
                'sha256': hashlib.sha256(mods).hexdigest()})
for v in range(1, 41):
    for e in 'LMQH':
        # largest byte count that fits this version (from the reference's own capacity table)
        lo = (QrCode._get_num_data_codewords(v, E[e]) * 8 - 4 - (8 if v < 10 else 16)) // 8
        add(bytes(random.getrandbits(8) for _ in range(lo)), e, v, v, random.randrange(8), False, f'full v{v}{e}')
for m in range(8):
    add('pirate:zs14sk0j58tl0pp3geamszpyc376em6uuvrezhsr2zuxmnefryx6nptjwl7rydtr9rdn73e6da36gv?amount=12.5&memo=Art.%20A-17'.encode(), 'M', mask=m, tag=f'mask{m}')
for t in ['bitcoin:1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa?amount=0.0015&label=Shop', 'Grüße 🏴‍☠️ ÄÖÜß', 'Q', '']:
    for e in 'LMQH': add(t.encode(), e, tag='text')
for i in range(60):
    add(bytes(random.getrandbits(8) for _ in range(random.randrange(400))), random.choice('LMQH'), tag=f'random{i}')
json.dump(out, open(os.path.join(os.path.dirname(__file__), 'fixtures', 'qr-reference.json'), 'w'))
print(len(out), 'reference codes')
