#!/usr/bin/env bash
# Extra checks with real scanners (not part of npm test; needs Python and npm packages):
#   pip install qrcodegen zxing-cpp opencv-python-headless pillow cairosvg numpy
#   npm i --no-save jsqr   (in kit/)
# 1. ~930 QR codes, bit for bit against Project Nayuki's reference encoder, decoded with ZXing-C++ and OpenCV
# 2. 300 random codes decoded with jsQR
# 3. ~140 real payment codes of every coin rendered from SVG, degraded like a phone photo (small, rotated,
#    perspective, blur + noise, low contrast), scanned with ZXing and the URI parsed again with Python's urllib
set -euo pipefail
cd "$(dirname "$0")/../.."
node build.mjs >/dev/null
tmp=$(mktemp -d)
node test/extra/qr-dump.cjs "$PWD/qkit.js" "$tmp/codes.json"
python3 test/extra/qr-crosscheck.py "$tmp/codes.json"
NODE_PATH="$PWD/node_modules" node test/extra/qr-jsqr.cjs "$PWD/qkit.js"
node test/extra/pay-dump.cjs "$PWD/qkit.js" "$PWD/test/fixtures/addresses.json" "$tmp/pay.json"
python3 test/extra/pay-scan.py "$tmp/pay.json"
