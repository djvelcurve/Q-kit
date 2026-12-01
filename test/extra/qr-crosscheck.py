# Compares every QKit QR code bit for bit with Project Nayuki's reference encoder and decodes it with ZXing-C++ and OpenCV.
import json, sys, base64
from qrcodegen import QrCode, QrSegment
import numpy as np, zxingcpp, cv2
codes = json.load(open(sys.argv[1]))
E = {'L': QrCode.Ecc.LOW, 'M': QrCode.Ecc.MEDIUM, 'Q': QrCode.Ecc.QUARTILE, 'H': QrCode.Ecc.HIGH}
bad = 0; zx_ok = 0; cv_ok = 0; cv_tried = 0
det = cv2.QRCodeDetector()
for c in codes:
    data = base64.b64decode(c['data']); o = c['opts']
    ref = QrCode.encode_segments([QrSegment.make_bytes(data)], E[o.get('ecc', 'M')], o.get('minVersion', 1), o.get('maxVersion', 40), o.get('mask', -1), o.get('boost', True))
    bits = base64.b64decode(c['bits']); n = c['size']
    mine = [[bits[y*n+x] for x in range(n)] for y in range(n)]
    refm = [[1 if ref.get_module(x, y) else 0 for x in range(ref.get_size())] for y in range(ref.get_size())]
    same = ref.get_version() == c['version'] and ref.get_mask() == c['mask'] and mine == refm
    if not same:
        bad += 1; print('MISMATCH', c['tag'], 'ref v', ref.get_version(), 'mask', ref.get_mask(), 'mine v', c['version'], 'mask', c['mask'])
    # render with quiet zone, 4 px per module
    img = np.full(((n + 8) * 4, (n + 8) * 4), 255, np.uint8)
    for y in range(n):
        for x in range(n):
            if mine[y][x]: img[(y+4)*4:(y+5)*4, (x+4)*4:(x+5)*4] = 0
    if not data: zx_ok += 1; continue
    res = zxingcpp.read_barcodes(img, formats=zxingcpp.BarcodeFormat.QRCode)
    if res and res[0].bytes == data: zx_ok += 1
    else: print('ZXING FAIL', c['tag'], len(data), res[0].bytes[:20] if res else None)
    if c['version'] <= 20 and all(32 <= b < 127 for b in data):
        cv_tried += 1
        txt, pts, _ = det.detectAndDecode(img)
        try: ok = txt.encode('utf-8') == data or txt.encode('latin-1') == data
        except Exception: ok = False
        if ok: cv_ok += 1
print(f'{len(codes)} codes: {len(codes)-bad} bit-identical to reference, ZXing decoded {zx_ok}/{len(codes)}, OpenCV {cv_ok}/{cv_tried} (v<=20, text-only reliable)')
sys.exit(1 if bad or zx_ok != len(codes) else 0)
