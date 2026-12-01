"""Browser test of kit/qr-kasse: enters addresses and an article, generates codes for several coins, photographs the
QR code on screen and decodes it with ZXing, checks warnings, language switch, a simulated Web NFC tag and the export.
Needs: pip install playwright zxing-cpp numpy pillow; python -m playwright install chromium"""
import io, json, os, sys, numpy as np, zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file://' + os.path.join(ROOT, 'qr-kasse', 'index.html')
F = json.load(open(os.path.join(ROOT, 'test', 'fixtures', 'addresses.json')))
ARRR = 'zs14sk0j58tl0pp3geamszpyc376em6uuvrezhsr2zuxmnefryx6nptjwl7rydtr9rdn73e6da36gv'
BTC = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
QORT = next(v['address'] for v in F['valid'] if v['coin'] == 'QORT')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
ok = 0
def check(cond, what):
    global ok
    if not cond: raise SystemExit('FAIL: ' + what)
    ok += 1; print('ok', what)

def scan(page):
    png = page.locator('#qr svg').screenshot()
    img = np.array(Image.open(io.BytesIO(png)).convert('L'))
    res = zxingcpp.read_barcodes(img, formats=zxingcpp.BarcodeFormat.QRCode)
    return res[0].text if res else None

NFC_STUB = """
window.__nfc = [];
window.NDEFReader = function () { this.write = async (msg, opts) => { window.__nfc.push(msg); }; };
"""
with sync_playwright() as p:
    b = p.chromium.launch()
    for nfc in (False, True):
        ctx = b.new_context(viewport={'width': 390, 'height': 844} if nfc else {'width': 1100, 'height': 1000}, accept_downloads=True, locale='de-DE')
        if nfc: ctx.add_init_script(NFC_STUB)
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.goto(URL)
        page.wait_for_selector('#a-ARRR')
        check(page.locator('#mode').inner_text() == 'demo', 'opened directly the page runs in demo mode')
        check(page.locator('#qr').inner_text().startswith('Wähle'), 'without address it asks for a coin')

        page.fill('#a-BTC', BTC[:-1] + 'q')
        check('Prüfsumme' in page.locator('#st-BTC').inner_text(), 'typo in BTC address is reported as checksum error')
        check(page.locator('#coins button[data-coin=BTC]').is_disabled(), 'coin with invalid address cannot be picked')
        page.fill('#a-BTC', BTC)
        check('SegWit' in page.locator('#st-BTC').inner_text(), 'valid SegWit address recognised')
        page.fill('#a-ARRR', ARRR)
        page.fill('#a-QORT', QORT)

        # article
        page.fill('#iTitle', 'Kaffee <b>groß</b>')
        page.fill('#iSku', 'K-1')
        page.fill('#iMemo', 'Art. {sku} · Beleg {ref}')
        page.fill('#ip-ARRR', '12,5')
        page.fill('#ip-BTC', '0.0001')
        page.fill('#ip-LTC', '1.123456789')
        check('Ungültig' in page.locator('#ips-LTC').inner_text(), '9 decimals are rejected in the price form')
        page.click('#iSave')
        check(page.locator('#ips-LTC').inner_text() != '', 'form is not saved while a price is invalid')
        page.fill('#ip-LTC', '')
        page.click('#iSave')
        check(page.locator('#items tr').count() == 1 and '<b>' in page.locator('#items').inner_text(), 'article saved, HTML in the title shown as text')

        page.click('#coins button[data-coin=ARRR]')
        page.select_option('#item', label='Kaffee <b>groß</b> (K-1)')
        check(page.input_value('#amount') == '12.5', 'price of the article filled in')
        check(any('Platzhalter' in li for li in page.locator('#notes li').all_inner_texts()), 'open {ref} placeholder is flagged')
        page.fill('#ref', 'R-2026-0042')
        uri = page.locator('#uri').inner_text()
        check(uri == f'pirate:{ARRR}?amount=12.5&memo=Art.%20K-1%20%C2%B7%20Beleg%20R-2026-0042', 'ARRR URI exact: ' + uri)
        check(scan(page) == uri, 'QR on screen decodes to the URI (ARRR)')
        notes = page.locator('#notes li').all_inner_texts()
        check(any('Nachricht auf der Blockchain' in n for n in notes), 'ARRR: memo is prefilled')
        check(page.locator('#sum').inner_text() == '12.5 ARRR', 'amount shown under the code')

        page.click('#coins button[data-coin=BTC]')
        uri = page.locator('#uri').inner_text()
        check(uri == f'bitcoin:{BTC}?amount=0.0001&message=Art.%20K-1%20%C2%B7%20Beleg%20R-2026-0042', 'BTC URI exact')
        check(any('überträgt keine Nachricht' in n for n in page.locator('#notes li').all_inner_texts()), 'BTC: memo-not-on-chain warning')
        page.check('#tagOn'); page.fill('#tag', '42')
        check(page.locator('#uri').inner_text().startswith(f'bitcoin:{BTC}?amount=0.00010042'), 'unique amount applied')
        page.click('#nextTag')
        check('amount=0.00010043' in page.locator('#uri').inner_text(), 'next tag increments')
        check(scan(page) == page.locator('#uri').inner_text(), 'QR on screen decodes to the URI (BTC)')
        page.uncheck('#tagOn')

        page.click('#coins button[data-coin=QORT]')
        check(page.locator('#uri').inner_text() == QORT, 'QORT code holds the bare address')
        check(any('kein Wallet-Linkformat' in n for n in page.locator('#notes li').all_inner_texts()), 'QORT: no-prefill warning')
        check(scan(page) == QORT, 'QR on screen decodes to the QORT address')

        page.click('#coins button[data-coin=ARRR]')
        page.fill('#amount', 'abc')
        check('Ungültiger Betrag' in page.locator('#amountSt').inner_text() and page.locator('#copy').is_disabled(), 'invalid amount blocks output')
        page.fill('#amount', '1')
        page.fill('#memo', 'ä' * 257)
        check('514 von 512' in page.locator('#memoSt').inner_text() and page.locator('#png').is_disabled(), 'memo over 512 bytes blocks output')
        page.fill('#memo', 'x' * 400)
        check(any('sehr dicht' in n for n in page.locator('#notes li').all_inner_texts()), 'dense code warning')
        check(scan(page) == page.locator('#uri').inner_text(), 'dense code still decodes on screen')
        page.fill('#memo', 'R-1')

        if nfc:
            check(not page.locator('#nfc').is_disabled(), 'NFC button active when Web NFC exists')
            page.click('#nfc')
            page.wait_for_function('window.__nfc.length > 0')
            rec = page.evaluate('window.__nfc[0]')
            check(rec == {'records': [{'recordType': 'url', 'data': page.locator('#uri').inner_text()}]}, 'NFC tag gets one url record with the URI')
            check('NTAG213' in page.locator('#nfcSt').inner_text() or 'geschrieben' in page.locator('#nfcSt').inner_text(), 'NFC status shown')
        else:
            check(page.locator('#nfc').is_disabled() and 'NFC Tools' in page.locator('#nfcSt').inner_text(), 'without Web NFC the button is off and the alternative explained')
            page.click('details summary')
            with page.expect_download() as d:
                page.click('#export')
            data = json.loads(open(d.value.path()).read())
            check(data['format'] == 'qkit-pricelist' and data['items'][0]['prices'] == {'ARRR': '12.5', 'BTC': '0.0001'} and data['addresses']['ARRR'] == ARRR, 'export holds items and addresses')
            with page.expect_download() as d:
                page.click('#png')
            img = np.array(Image.open(d.value.path()).convert('L'))
            res = zxingcpp.read_barcodes(img, formats=zxingcpp.BarcodeFormat.QRCode)
            check(res and res[0].text == page.locator('#uri').inner_text(), 'downloaded PNG decodes to the URI')
            with page.expect_download() as d:
                page.click('#svgBtn')
            check(open(d.value.path()).read().startswith('<svg'), 'SVG download')

        page.select_option('#lang', 'en')
        check(page.locator('h2').first.inner_text().lower() == 'payment' and 'Back up' in page.locator('details summary').inner_text(), 'language switch to English')
        page.reload(); page.wait_for_selector('#a-ARRR')
        check(page.input_value('#a-ARRR') == ARRR and page.locator('#items tr').count() == 1, 'addresses and price list survive a reload')
        check(page.locator('h2').first.inner_text().lower() == 'payment', 'chosen language remembered')
        page.fill('#iTitle', 'Wegwerf'); page.fill('#ip-QORT', '1'); page.click('#iSave')
        check(page.locator('#items tr').count() == 2, 'second article added')
        delbtn = page.locator('#items [data-del]').nth(1)
        delbtn.click()
        check(page.locator('#items tr').count() == 2 and 'löschen' in delbtn.inner_text().lower() or 'delete' in delbtn.inner_text().lower(), 'first click only arms delete')
        delbtn.click()
        check(page.locator('#items tr').count() == 1, 'second click deletes')
        if SHOTS:
            page.select_option('#lang', 'de')
            page.click('#coins button[data-coin=ARRR]')
            page.select_option('#item', index=1); page.fill('#ref', 'R-2026-0042')
            page.screenshot(path=os.path.join(SHOTS, 'qr-kasse-%s.png' % ('mobil' if nfc else 'desktop')), full_page=not nfc)
        check(not errors, 'no script errors: ' + '; '.join(errors))
        ctx.close()
    b.close()
print(ok, 'checks passed')
