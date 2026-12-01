import json, sys, io, random, math
import numpy as np, cv2, zxingcpp, cairosvg
from urllib.parse import urlsplit, parse_qsl, unquote
from PIL import Image
random.seed(1)
codes = json.load(open(sys.argv[1]))
fails = 0; total = 0; vmax = 0
def degrade(img, kind):
    h, w = img.shape
    if kind == 'clean': return img
    if kind == 'small':   # ~2 px per module, like a phone at arm's length
        return cv2.resize(img, (w // 3, h // 3), interpolation=cv2.INTER_AREA)
    if kind == 'rotate':
        M = cv2.getRotationMatrix2D((w / 2, h / 2), random.uniform(10, 40), 0.62)
        return cv2.warpAffine(img, M, (w, h), borderValue=255)
    if kind == 'perspective':
        d = w * 0.12
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        dst = np.float32([[random.uniform(0, d), random.uniform(0, d)], [w - random.uniform(0, d), random.uniform(0, d)], [w - random.uniform(0, d), h - random.uniform(0, d)], [random.uniform(0, d), h - random.uniform(0, d)]])
        return cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=255)
    if kind == 'blur_noise':
        b = cv2.GaussianBlur(img, (5, 5), 1.2).astype(np.int16)
        b += np.random.default_rng(0).integers(-40, 40, b.shape, dtype=np.int16)
        return np.clip(b, 0, 255).astype(np.uint8)
    if kind == 'low_contrast':
        return (img.astype(np.float32) * 0.45 + 90).astype(np.uint8)
for c in codes:
    png = cairosvg.svg2png(bytestring=c['svg'].encode(), output_width=900, output_height=900)
    img = np.array(Image.open(io.BytesIO(png)).convert('L'))
    kinds = ['clean', 'small', 'rotate', 'perspective', 'blur_noise', 'low_contrast'] if c['version'] <= 15 else ['clean', 'rotate', 'low_contrast']
    vmax = max(vmax, c['version'])
    for kind in kinds:
        total += 1
        res = zxingcpp.read_barcodes(degrade(img, kind), formats=zxingcpp.BarcodeFormat.QRCode)
        txt = res[0].text if res else None
        if txt != c['uri']:
            fails += 1; print('FAIL', kind, c['coin'], c['ecc'], len(c['uri']), (txt or '')[:40]); continue
        # independent decoding of the URI with Python's urllib
        if c['coin'] != 'QORT':
            u = urlsplit(txt); q = dict(parse_qsl(u.query, keep_blank_values=True))
            assert q.get('amount') == c['amount'], (q, c['amount'])
            if c['coin'] == 'ARRR': assert q.get('memo', '') == c['memo'], (q.get('memo'), c['memo'])
            else:
                assert q.get('label', '') == c['label'] and q.get('message', '') == c['message']
print(f'max version {vmax}; {total} scans of {len(codes)} payment codes, {fails} failed')
sys.exit(1 if fails else 0)
