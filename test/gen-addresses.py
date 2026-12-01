"""Generates address test vectors for payreq with an independent implementation (Python hashlib and the BIP 173/350
reference encoder by Pieter Wuille). Output: test/fixtures/addresses.json. Run: python3 test/gen-addresses.py"""
import hashlib, json, os, random

random.seed(20261129)
B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

def b58check(version, payload):
    raw = bytes([version]) + payload
    raw += hashlib.sha256(hashlib.sha256(raw).digest()).digest()[:4]
    n = int.from_bytes(raw, 'big'); s = ''
    while n: n, r = divmod(n, 58); s = B58[r] + s
    return '1' * (len(raw) - len(raw.lstrip(b'\0'))) + s

# --- reference bech32 (BIP 173 / BIP 350) ---
CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
def polymod(values):
    GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; chk = 1
    for v in values:
        b = chk >> 25; chk = (chk & 0x1ffffff) << 5 ^ v
        for i in range(5): chk ^= GEN[i] if ((b >> i) & 1) else 0
    return chk
def hrp_expand(h): return [ord(x) >> 5 for x in h] + [0] + [ord(x) & 31 for x in h]
def bech32_encode(hrp, data, m=False):
    const = 0x2bc830a3 if m else 1
    pm = polymod(hrp_expand(hrp) + data + [0] * 6) ^ const
    return hrp + '1' + ''.join(CHARSET[d] for d in data + [(pm >> 5 * (5 - i)) & 31 for i in range(6)])
def convertbits(data, f, t, pad=True):
    acc = bits = 0; ret = []; maxv = (1 << t) - 1
    for v in data:
        acc = (acc << f) | v; bits += f
        while bits >= t: bits -= t; ret.append((acc >> bits) & maxv)
    if pad and bits: ret.append((acc << (t - bits)) & maxv)
    return ret
def segwit(hrp, ver, prog): return bech32_encode(hrp, [ver] + convertbits(prog, 8, 5), ver != 0)

rb = lambda n: bytes(random.getrandbits(8) for _ in range(n))
valid, invalid = [], []
def V(coin, addr, typ): valid.append({'coin': coin, 'address': addr, 'type': typ})
def X(coin, addr, reason): invalid.append({'coin': coin, 'address': addr, 'reason': reason})

B58V = {'QORT': [(58, 'qortal')], 'BTC': [(0, 'p2pkh'), (5, 'p2sh')], 'LTC': [(48, 'p2pkh'), (50, 'p2sh'), (5, 'p2sh')],
        'DOGE': [(30, 'p2pkh'), (22, 'p2sh')], 'DGB': [(30, 'p2pkh'), (63, 'p2sh'), (5, 'p2sh')], 'RVN': [(60, 'p2pkh'), (122, 'p2sh')]}
for coin, vs in B58V.items():
    for ver, typ in vs:
        for _ in range(4): V(coin, b58check(ver, rb(20)), typ)
HRP = {'BTC': 'bc', 'LTC': 'ltc', 'DGB': 'dgb'}
for coin, hrp in HRP.items():
    for _ in range(3):
        V(coin, segwit(hrp, 0, rb(20)), 'p2wpkh'); V(coin, segwit(hrp, 0, rb(32)), 'p2wsh'); V(coin, segwit(hrp, 1, rb(32)), 'p2tr')
    V(coin, segwit(hrp, 0, rb(20)).upper(), 'p2wpkh')                       # all upper case is allowed
    X(coin, segwit(hrp, 0, rb(20))[:-1] + 'q', 'CHECKSUM')
    X(coin, bech32_encode(hrp, [0] + convertbits(rb(20), 8, 5), True), 'CHECKSUM')   # v0 with bech32m
    X(coin, bech32_encode(hrp, [1] + convertbits(rb(32), 8, 5), False), 'CHECKSUM')  # v1 with bech32
    X(coin, segwit(hrp, 0, rb(25)), 'LENGTH')
for _ in range(4):
    V('ARRR', bech32_encode('zs', convertbits(rb(43), 8, 5)), 'sapling')
    V('ARRR', bech32_encode('pirate', convertbits(rb(43), 8, 5)), 'ironwood')
X('ARRR', bech32_encode('zs', convertbits(rb(42), 8, 5)), 'LENGTH')
X('ARRR', bech32_encode('ztestsapling', convertbits(rb(43), 8, 5)), 'NETWORK')
X('ARRR', bech32_encode('zs', convertbits(rb(43), 8, 5), True), 'CHECKSUM')
X('ARRR', 'RQ6fb1kUnLA3Ft5i2HjwP8Bk1kzDzrBjrM', 'FORMAT')
# cross-network: an address of one coin offered as another
X('BTC', b58check(48, rb(20)), 'NETWORK'); X('LTC', b58check(0, rb(20)), 'NETWORK'); X('RVN', b58check(30, rb(20)), 'NETWORK')
X('QORT', b58check(23, rb(20)), 'NETWORK')        # AT address: not a payment target here
X('QORT', b58check(58, rb(21)), 'LENGTH')
X('BTC', segwit('tb', 0, rb(20)), 'FORMAT')        # testnet bech32 is not a bc1 address at all
X('LTC', segwit('bc', 0, rb(20)), 'FORMAT')
X('BTC', segwit('ltc', 0, rb(20)), 'FORMAT')
for c in ['QORT', 'BTC', 'DOGE']: X(c, '', 'EMPTY')
X('BTC', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfN0', 'FORMAT')   # '0' is not base58
# single-character typos in base58 addresses must fail the checksum
for coin, vs in B58V.items():
    a = b58check(vs[0][0], rb(20)); i = random.randrange(1, len(a)); ch = random.choice([c for c in B58 if c != a[i]])
    X(coin, a[:i] + ch + a[i + 1:], 'CHECKSUM_OR_NETWORK')
known = [
    ('BTC', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'p2pkh'),                                  # genesis block
    ('BTC', 'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', 'p2wpkh'),                         # BIP 173
    ('BTC', 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3', 'p2wsh'),     # BIP 173
    ('BTC', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0', 'p2tr'),      # BIP 350
    ('ARRR', 'zs14sk0j58tl0pp3geamszpyc376em6uuvrezhsr2zuxmnefryx6nptjwl7rydtr9rdn73e6da36gv', 'sapling'),
]
for c, a, t in known: V(c, a, t)
for c, a, r in [('BTC', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5', 'CHECKSUM'),          # BIP 173 invalid
                ('BTC', 'BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P', 'LENGTH'),
                ('BTC', 'bc1zw508d6qejxtdg4y5r3zarvaryvqyzf3du', 'LENGTH'),
                ('BTC', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd', 'CHECKSUM'),  # BIP 350 invalid
                ('BTC', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3T4', 'CHECKSUM')]:   # mixed case
    X(c, a, r)
json.dump({'valid': valid, 'invalid': invalid}, open(os.path.join(os.path.dirname(__file__), 'fixtures', 'addresses.json'), 'w'), indent=1)
print(len(valid), 'valid,', len(invalid), 'invalid')
