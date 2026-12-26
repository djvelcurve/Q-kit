# QKit – gemeinsame Qortal-Schicht für Q-Apps

[English](README.md) · **Deutsch**

Ein Baukasten für alles, was bisher in jeder App neu geschrieben wurde: Bridge-Erkennung, Konto und Namen,
QDN lesen/publizieren, Coins senden, Sprache/Theme, Toasts, Demo-Modus. Bewusst **kein** UI-Baukasten – Layout und
Design bleiben Sache der einzelnen App.

Stand: 0.24.0 (`music.play`/`ready`: `onStep` meldet, wie viel eines Stücks geladen ist; `music.stream` spielt MP3s jeder Größe nach dem ersten Stück) · Action-Liste aus dem Hub-Quellcode vom 15.12.2026 · siehe [REFERENZ.md](REFERENZ.md).

## Absichtsorientierte Bedienung

Für alle Q-Apps dieses Ökosystems gilt der [QKit UX-Standard](UX-STANDARD.md): eine klare Aktion pro Absicht, sofortige ehrliche Rückmeldung, sichere Transaktionsabläufe und schrittweise Offenlegung von Komplexität. Das ist ein Verhaltensstandard, kein visueller UI-Baukasten.

## Einbinden

Q-Apps sind meist eine einzelne `index.html`. Das Kit wird deshalb beim Bauen in die Datei eingebettet:

```html
<head>
  ...
  <!-- qkit:start -->
  <!-- qkit:end -->
</head>
```

```sh
node kit/build.mjs inject apps/meine-app/index.html                     # alle Module (~60 KiB)
node kit/build.mjs inject apps/meine-app/index.html --modules qdn,pay,ui  # nur Benötigtes, Abhängigkeiten kommen mit
```

Der Befehl ersetzt nur den Bereich zwischen den Markern und kann beliebig oft wiederholt werden (so wird eine App
auf eine neue Kit-Version gehoben). Wer ohne Node arbeitet, kopiert `kit/qkit.js` in einen `<script>`-Block.
Bei Vite-Apps (Cooperate, Q-Dungeon) `qkit.js` als Datei einbinden – es exportiert `QKit` auch per `module.exports`.

## Start

```js
const mode = await QKit.init({
  app: 'hammerblock',
  prefix: 'hb_',            // Präfix aller QDN-Identifier dieser App
  storagePrefix: 'hb:',     // Präfix für localStorage
  langs: ['en', 'de', 'es'], defaultLang: 'en',
  i18n: { en: { hello: 'Hello {name}' }, de: { hello: 'Hallo {name}' } }
});
// mode: 'hub' | 'web' | 'demo' | 'offline'
```

| Modus | Bedeutung | Lesen | Schreiben |
|---|---|---|---|
| `hub` | läuft in einem Qortal-UI (Hub, Go, Erweiterung) | ja | ja |
| `web` | kein UI, aber Node erreichbar (Besucher ohne Konto), oder öffentliches Gateway (`_qdnContext === 'gateway'`; `bridge.apiOk` prüfen) | ja | nein |
| `demo` | weder noch (lokale Datei, normaler Browser) oder `?demo=1` | In-Memory | In-Memory |
| `offline` | wie `demo`, aber Demo-Modul fehlt oder `demo: false` | nein | nein |

## Module

| Modul | Inhalt |
|---|---|
| `core` | `QKit.init`, `configure`, `on`/`emit`, Fehler mit festem `.code` |
| `bridge` | `detect`, `api(path)` (Core-API, relativ), `request(payload, timeout)` (qortalRequest mit Timeout), `ctx()`, `capabilities()`/`supports()`/`need()`, `env()`, Host-Events |
| `util` | `html` (Tagged Template), `esc`, `sha256` (synchron), Base64 (UTF-8-fest), `store`, `randomId`, `sameName`, Beträge (`toUnits`/`fromUnits`/`formatAmount`), `pool` |
| `identity` | `connect`, `resume`, `me`, `setActiveName`, `isMine`, `requireName`, `avatarUrl`, `nameInfo`, `registerName` |
| `qdn` | `ident`, `search`, `fetch`, `read` (mit Validierung), `loadAll`, `publish`, `publishMany`, `status`, `saveMine`/`loadMine` |
| `pay` | `COINS`, `usable`, `balance`, `address`, `send` (mit `memo` für ARRR), `history` (letzte QORT-Zahlungen einer Adresse aus der Core-API, ohne Dialog) |
| `payonce` | `pay.once` (eine Zahlung je Absicht: Unklare Antworten werden mit der Chain abgeglichen oder nachgefragt, nie still wiederholt), `pay.attempt` (Stand nach dem Neuladen), `pay.forget` (Bestellung geliefert), `pay.outcome` (beweist ein Fehler, dass nichts gesendet wurde?) |
| `social` | `groupsOf`, `isMember`, `joinGroup`, `sendChat`, `sendMail` (Q-Mail an einen Namen – Q-Chat aus Q-Apps geht unbestätigt raus und erreicht Reticulum-Q-Chat nicht), `inbox` (eingegangene Q-Mails eines Namens: Absender und Zeit, ohne Entschlüsseln – für einen Briefkasten-Zähler), `link`, `openTab`, `openUser` |
| `quitter` | Das Social-Format von Quitter, das auch Torq liest (Identifier aus gesalzenen Hashes, ohne qapp-core nachgerechnet): `mentions`, `replies`, `followers`, `following` + `isFollowed`, `postsBy`, `reactions` (Likes und Reposts auf die letzten eigenen Beiträge), `notifyFilters` (Filter für Hub-Benachrichtigungen je Art), `postLink`, dazu die Bausteine `hash`, `postPrefix`, `replyPrefix`, `mentionTag`, `replyTag`, `followId`, `likeId`, `repostPrefix` |
| `crypto` | `encryptFor`, `decrypt`, `encryptForGroup`, `decryptFromGroup` (Option `refreshCache`; einen Gruppenschlüssel, den die Oberfläche noch nicht laden konnte – typisch in Qortal Go –, holt es einmal nach und wiederholt die Anfrage), `prepareGroupKey`, `isKeyDownloadError`; Gruppen-Ergebnisse werden auf Base64 geprüft |
| `song` | Ein Audio-Suchtreffer → lesbarer Titel, echter Künstler, Genre-Tags und `kind` (`music`, `spoken`, `jingle`, `unknown`): `read`; dazu `decode`, `fields`, `fromFilename`, `spread` (höchstens n je Hochladendem und Künstler). Versteht Ear-Bump, Q-Music 2.x (%-kodiert), Q-Podcasts und NodeFM. |
| `music` | Playlisten, die Qadence, Q-Music und Ear-Bump lesen: `searchPlaylists`, `loadPlaylist`, `parsePlaylist`, `buildPlaylist`, `publishPlaylist`, `songRef`, `appOf`; Abspielen großer Dateien: `ready` (wartet, solange der Knoten vorankommt), `play` (mit Rückfall bei falschem Content-Type; `onStep` meldet Prozent, während der Knoten holt, der Player puffert oder die ganze Datei geladen wird; auch, wenn ein Player weder startet noch ablehnt), `mimeFix`, `blobUrl`; `stream(ctx, out, track, { loop })` (MP3 in Stücken über Web Audio, nahtlos verbunden: beginnt nach etwa 0,4 MB, auch bei falschem Dateinamen wie `Mix.png`, hält nur wenige Stücke im Speicher; liefert `pause`, `resume`, `stop`, `position`; lehnt andere Formate mit `UNSUPPORTED` ab, dann `play` nehmen; Test: `test/extra/stream_test.py`), `mp3Frames`; `resumer` (merkt sich lokal die Stelle in langen Songs, z. B. DJ-Mixen); `qadenceLibrary` (private Qadence-Playlisten und Likes des Nutzers); gemeinsam hören: `jamState`, `jamEncode`, `jamDecode`, `jamPosition` – ein offenes Objekt (Song, Stelle, Zeitpunkt), heute als Mithören-Link, später über einen Echtzeit-Kanal |
| `fitclub` | Die Wochen-Challenge des Fitness Clubs für andere Apps: `week`, `challenge` (Snapshot → Plan → Rotation, identisch zum Club), `normLib`, `builtin`, `membership` (Token, Gruppe, `pending`, `invited`), `library` (Mitglieder; die Bibliothek bleibt privat), Schaufenster nur der laufenden Woche für alle (`showcaseResource` – gebündelt mit `disableEncrypt` –, `readShowcase` – nur von Gruppen-Admins –, `showcaseState`), `myResult`, `saveResult` (neuer Wochenstand, verschlüsselt für die Challenges-Gruppe; Option `request` für Apps mit eigener Dialog-Warteschlange; eine Antwort mit Fehler wird abgelehnt), Beitritt (`isAdmin`, `joinRequests` von Token-Haltern, `invite`, `join`), `overview` (alles für eine kleine Karte: Mitglieder mit Stand, alle anderen das Schaufenster oder `ch: null` für einen Teaser), `addTo`, `step`, `appLink`, `buyLink` |
| `vault` | Private Daten auf dem eigenen Namen, verschlüsselt für den eigenen Schlüssel (DOCUMENT_PRIVATE): `save`, `load` (JSON, Text oder `raw` base64), `info` – Sicherungen, die jedes Gerät erkennt |
| `i18n` | `load`, `t`, `setLang`, `follow` (wieder der UI-Sprache folgen), `following`, `apply` (`data-i18n`, `data-i18n-attr`); `browserLang: false` in der Konfiguration ignoriert die Browsersprache |
| `theme` | `init`, `set`, `toggle` → `<html data-theme>` |
| `ui` | `toast`, `busy`, `errorText`; Dialoge `confirm`, `prompt`, `alert` (mit Promise, Farben über die CSS-Variablen `--qk-dlg-*`) – statt der eingebauten verwenden: Der Desktop-Hub läuft auf Electron, das kein `prompt()` kennt, und abgeschottete Frames können alle drei sperren |
| `next` | neue Hub-Fähigkeiten: `notify.*`, `saveFile` (Streaming mit Rückfall), `rns.*`, `sessionPermissions`, `call` |
| `demo` | In-Memory-Node und -UI; `QKit.bridge.demo.seed([...])`, `.handle('ACTION', fn)` |
| `actions` | `QKit.ACTIONS.list` (123) und `.recent` (27 seit September) |
| `qr` | QR-Encoder ohne Abhängigkeiten: `encode`, `svg`, `toCanvas`, `capacity` (Byte-Modus, UTF-8, Version 1–40, Stufe L/M/Q/H) |
| `payreq` | Zahlungs-QR für alle Wallet-Coins: `build`, `parse`, `validateAddress` (mit Prüfsumme), `detect`, `forItem` (Preisliste), `fill` (Memo-Vorlage), `tagAmount`/`readTag`, `qr`, `qrSize`, `pay`, `nfc.*` |
| `network` | Das Netz aus Sicht eines Nodes, auf Länderebene: `read` (Peers, kürzlich gesehene Peers, Reticulum-Mesh-Peers, neuester Block, Minter online), `geo.parse` (IP → Land), `summarize` (Länder/Kontinente, Mesh-Nodes ohne Ort, `mode`, netzweite `minterLevels`; keine Adressen), `watch`, `gosper`/`gosperClusters`/`gosperRadius` (Hex-Fraktal mit Apertur 7) |
| `video` | Ein Video mit möglichst wenig sichtbarem Verlust unter ein Upload-Limit bringen: `plan` (behalten / umverpacken / neu kodieren, Bitrate, Bildgröße, Qualitätsstufe), `retry` (nach Überschreitung durch den Encoder), `refBitrate`, `codecOf`, `LIMITS`; Q-Tube-Format: `qtube.publish`, `qtube.publishBatch` (mehrere Videos + Playlist, eine Bestätigung), `qtube.newPlaylist`, `qtube.extendPlaylist`, `qtube.myPlaylists`, `qtube.resources`, `qtube.metadata`, `qtube.parse`, `qtube.CATEGORIES`, `qtube.SUBCATEGORIES` |
| `loudness` | Gleichmäßige Lautstärke für `<video>`/`<audio>`: `attach(el, { known, onMeasure })` → `prime()` (im Klick aufrufen), `setEnabled`, `reset`, `gain`; reine Logik: `controller` |
| `verify` | Nachweis statt Erfolgsmeldung: `protocol` (Kriterien mit Prüfverfahren, Erwartung, Beobachtung und Status PASS/FAIL/NOT_RUN/BLOCKED/N/A, Gesamtstatus, Bericht per `markdown`), `qdn` (Gegenprobe nach dem Veröffentlichen: angenommen → im Block → gelistet → READY → frisch gelesen gleich → keine Duplikate), `diff`, `signaturesOf`, `history` |
| `widget` | Home-Widgets für Qortal Hub 3.1 und Qortal GO: `start` (liest Design und Sprache aus der Adresse, ohne Anfrage und Wartezeit), `size`/`info` (`GO_WIDGET_*`, nur innerhalb eines Widgets), `account({ quiet })` (öffnet von sich aus keinen Dialog, außer die letzte Antwort kam ohne), `open(pfad, { name, reuse })` (die ganze App; `reuse` zeigt den schon offenen Tab, statt einen weiteren zu öffnen), `view(namen)`/`setView(name)` (welche Ansicht der Nutzer in einem Widget mit mehreren gewählt hat, je veröffentlichter Kennung gemerkt; bis dahin beginnt `go-widget-progress` mit `progress`, sodass eine Datei zwei Plätze auf Home füllen kann), `every` (pausiert, wenn nicht sichtbar, mindestens 30 s), Ereignisse `widget:theme`, `widget:lang`, `widget:visible` |

Landing Pages (`WEBSITE`), die in eine App führen: [site/](site/README.md) (englisch) öffnet die App richtig im Hub, auf Gateways und im Web und kümmert sich um die Sprachen.

## Typische Muster

```js
// Konto
const me = await QKit.identity.connect();          // { address, names, name, primary }

// Liste laden – fremde Inhalte immer validieren, QDN ist für jeden offen
const lots = await QKit.qdn.loadAll({ identifier: 'hb_lot_' }, (d, res) =>
  QKit.util.isStr(d.title, 120) ? { title: d.title, seller: res.name } : null);

// Publizieren (JSON) und Bild + JSON mit einer Bestätigung
await QKit.qdn.publish({ identifier: QKit.qdn.ident('lot', id), data: lot });
await QKit.qdn.publishMany([{ service: 'IMAGE', identifier: QKit.qdn.ident('img', id), file }, { identifier: QKit.qdn.ident('lot', id), data: lot }]);

// Cloud-Spielstand / Backup unter dem eigenen Namen
await QKit.qdn.saveMine('save', state);
const state = await QKit.qdn.loadMine('save');

// Zahlen
// once() statt send(): SEND_COIN kann auch mit „weiß niemand“ enden (Zeitgrenze, Seite geschlossen, PAYMENT_OUTCOME_UNKNOWN)
try {
  const r = await QKit.pay.once({ coin: 'QORT', recipient: 'Alice', amount: '5', label: '@Alice' });   // Trinkgeld: darf sich wiederholen
  // r.already: Eine frühere unklare Zahlung stand auf der Chain, es wurde nicht erneut gezahlt
} catch (e) {
  if (e.code === 'UNCERTAIN') await QKit.ui.alert(e.message);   // nicht „fehlgeschlagen“: Der nächste Versuch sieht zuerst nach
}
// Nur einmal geschuldet (Bestellung, Auszahlung): Kennung vergeben und behalten, bis geliefert ist
await QKit.pay.once({ coin, recipient, amount, key: 'order:' + id, keep: true });
QKit.pay.forget({ from: me.address, key: 'order:' + id });

// Zahlungs-QR: Wallet des Kunden öffnet sich mit Adresse, Betrag und (nur ARRR) Memo
const req = QKit.payreq.build({ coin: 'ARRR', address: 'zs1…', amount: '12.5', memo: 'Beleg R-2026-0042' });
el.innerHTML = QKit.payreq.qr(req);                 // SVG; req.warnings z. B. ['QR_DENSE'], req.prefill { amount, memo }

// Fehler einheitlich behandeln
try { ... } catch (e) { QKit.ui.toast(QKit.ui.errorText(e), { type: 'err' }); }  // übersetzt über i18n-Schlüssel err.<CODE>
if (await QKit.ui.confirm('„Tides“ löschen?', { okLabel: 'Löschen', danger: true })) remove();  // Fokus liegt auf Abbrechen
const title = await QKit.ui.prompt('Neuer Titel', book.title);  // Text, oder null bei Abbrechen

// Neue Fähigkeit nur nutzen, wenn das UI sie hat
await QKit.bridge.capabilities();
if (QKit.bridge.supports('NOTIFICATION_ADD')) { ... }
```

Fehlercodes: `NO_BRIDGE`, `NO_API`, `TIMEOUT`, `DECLINED`, `UNSUPPORTED`, `PUBLIC_NODE`, `NO_ACCOUNT`, `NO_NAME`,
`INVALID`, `HTTP`, `UNAVAILABLE`, `ABORTED`, `ERROR`.

## Zahlungs-QR und QR-Kasse

`payreq` erzeugt Zahlungslinks in den Formaten, die die Wallets selbst lesen (geprüft im Quellcode am 29.11.2026):

| Coin | Link | Vorausgefüllt |
|---|---|---|
| BTC, LTC, DOGE, DGB, RVN | `bitcoin:` `litecoin:` `dogecoin:` `digibyte:` `raven:` (BIP 21) | Adresse, Betrag; Memo nur als Notiz beim Zahlenden (`message`) |
| ARRR | `pirate:<zs1…|pirate1…>?amount=…&memo=…` (Stashi, PirateWallet-Lite; Memo als prozentkodierter Text, max. 512 Byte) | Adresse, Betrag, Memo auf der Blockchain |
| QORT | kein Linkformat vorhanden → nur die Adresse | Adresse |

- **Zuordnen ohne Memo:** `tagAmount('12.5', 42)` → `12.50000042`; `readTag(empfangen, preis)` liefert die Kennung zurück.
- **Adressprüfung** mit Base58Check-/Bech32-Prüfsumme und Netz: Tippfehler landen nicht auf dem Ausdruck. Für ARRR sind
  `zs1…` (Sapling) und `pirate1…` (Ironwood, seit 3. Oktober 2026) gültig. Die Warnung `ARRR_IRONWOOD` ist ein Hinweis, kein Grund zum
  Ablehnen: Wer zahlt, braucht Qortal Core 6.2.0 oder neuer. `pay.send` und `pay.once` fragen die Node vorher
  (`pay.reachable(coin, address)`) und sagen es, bevor etwas gesendet wird.
- **Warnungen** in `req.warnings`: `NO_PREFILL`, `MEMO_NOT_ON_CHAIN`, `ARRR_IRONWOOD`, `QR_DENSE` (über Version 15, gedruckt schlecht
  lesbar), `QR_TOO_LONG`, bei `forItem` zusätzlich `MEMO_PLACEHOLDER`.
- **NFC:** `nfc.write(req)` schreibt den Link per Web NFC auf einen Tag (nur Chrome/Android, Seite direkt geöffnet – nicht im
  Hub-iframe). `nfc.size(uri)` sagt, welcher Tag reicht (NTAG213: 144 Byte, NTAG215: 504). Antippen öffnet unter Android die
  Wallet, wenn sie das Linkformat kennt; iPhones öffnen Wallet-Links von Tags nicht.

`qr-kasse/index.html` ist ein fertiger Generator auf dieser Grundlage: Empfangsadressen, Preisliste mit Memo-Vorlage
(`Art. {sku} · Beleg {ref}`), QR als SVG/PNG/Druck, NFC, Sicherung als JSON oder auf dem eigenen Namen (QDN). Läuft im Hub, über
einen Gateway-Link und als lokale Datei (`npm run qr-page` bettet das Kit neu ein).

## Musik: ein Playlist-Format für alle Musik-Apps

Geprüft im Quellcode der Apps (Dez. 2026). Alle drei nutzen Service `PLAYLIST` und einen JSON-Körper mit `songs`:

| App | Identifier | Song-Eintrag | Cover |
|---|---|---|---|
| Ear-Bump | `earbump_playlist_*` | `name`, `service`, `identifier`, `title`, `artist` | `image` als Data-URI im JSON |
| Q-Music 2.x | `enjoymusic_playlist_*` (älter `qmusic_playlist_*`) | `identifier`, `publisher`, `title`, `artist` | `THUMBNAIL` unter demselben Identifier |
| Qadence | `qadence_playlist_*` | beide Schreibweisen: `name` + `publisher`, `artist` + `author`, `service: 'AUDIO'` | optional `image` |

`buildPlaylist` schreibt jeden Song in beiden Schreibweisen, damit jeder Leser sein Feld findet; app-eigene Felder
(z. B. Qadence `members`) kommen über `extra` dazu. `parsePlaylist` liest alle Formate und alte Qadence-Playlisten
(`JSON` · `qadence-pl-*` mit `tracks`). Q-Music liest bisher nur `enjoymusic_playlist_` und `earbump_playlist_` – damit
Qadence-Playlisten dort erscheinen, muss Q-Music `qadence_playlist_` in seine Präfixliste aufnehmen.

```js
const rows = await QKit.music.searchPlaylists();                 // alle Formate, neueste zuerst
const pl = await QKit.music.loadPlaylist(rows[0]);              // { owner, identifier, app, title, cover, tracks: [{ name, identifier, title, artist }] }
await QKit.music.play(audioEl, pl.tracks[0], { onProgress: (p) => show(p + ' %') });
const pos = QKit.music.resumer({ key: 'meine-app:music-pos' }); pos.attach(audioEl, () => currentTrack);  // lange Songs: Stelle merken
pos.apply(audioEl, track);                                       // nach dem Start: dort weiter
const mine = await QKit.music.qadenceLibrary();                 // private Qadence-Playlisten (Hub, Entschlüsseln)
await QKit.music.publishPlaylist({ id: 'k3', title: 'Leg Day', tracks: pl.tracks, extra: { app: 'meine-app' } });
```

## Netz: Sicht des Nodes, nur auf Länderebene

```js
const geo = QKit.network.geo.parse(await (await fetch('ip-country.bin')).arrayBuffer());
const snap = await QKit.network.read();                 // GET /peers, /peers/known, /peers/reticulum, /blocks/last, /addresses/online/levels
const view = QKit.network.summarize(snap, geo);         // { countries, continents, totals, block, minters } — ohne Adressen
const cells = QKit.network.gosper(view.countries[0].connected);   // [{ x, y, digits }] auf einem Hex-Gitter, Einheit = 1 Zelle
```

- Alle vier Endpunkte sind öffentliche Lesezugriffe auf Qortal Core; jeder darf einzeln scheitern (Gateways, gehostete
  Oberflächen), der Snapshot sagt in `available`, welche geantwortet haben. Mit `get` lässt sich ein eigenes fetch nutzen.
- IP-Adressen gibt es nur im Snapshot von `read()`, damit `summarize()` sie zuordnen kann; die Zusammenfassung enthält
  keine. Private, Loopback- und Link-Local-Adressen werden nie zugeordnet; Hostnamen lassen sich nicht auflösen.
- `geo/ip-country.bin` (~240 KB, ~87 KB gepackt): IPv4 je /16, gemischte /16 auf /20 verfeinert; IPv6 je /24 (gröber),
  ein Punkt je Land (Mitte der größten Landfläche) samt Kontinent. Daten: NRO über
  [ip-location-db](https://github.com/sapics/ip-location-db) (CC BY 4.0 — in der App „Länderdaten: NRO (CC BY 4.0)“
  anzeigen). Neu erzeugen mit `node geo/build-geo.mjs --ip <entpacktes @ip-location-db/geo-whois-asn-country> --tools <node_modules>`.
- **Reticulum:** `read()` fragt zusätzlich `/peers/reticulum` ab (Core mit Reticulum-Mesh). Mesh-Peers haben keine IP –
  nur Ziel-Hash, Link-Status (ACTIVE/PENDING/HANDSHAKE/STALE/CLOSED), Aspekt (BASE/DATA) und Laufzeit. Sie werden je Node
  zusammengefasst (`nodeId`, sonst Link-ID; DATA-Links zählen extra) und übersprungen, wenn derselbe Node schon per IP
  verbunden ist. `summarize()` liefert sie zusammen mit nicht zuordenbaren IP-Peers (Hostnamen, LAN) als `placeless`
  (beste Verbindungen zuerst: aktiv vor wartend vor veraltet, dann nach Laufzeit – ohne Hash), dazu `mesh`-Zahlen und
  `mode`: `'geo'` (alles zugeordnet), `'mixed'` oder `'symbolic'` (nichts zuordenbar – reines Mesh-Netz). Apps zeichnen
  dann ein symbolisches Bild, statt Orte vorzutäuschen.
- `gosper(n)`: Die Ziffern des Index zur Basis 7 wählen die Zelle, mit 2+ω als Basis in den Eisenstein-Zahlen — 7 Zellen
  bilden eine Blüte, 7 Blüten eine größere, und nie überlappen zwei Zellen. `gosperClusters(n, level)` liefert die
  Blütenmitten für die verschachtelten Umrisse (gedreht um `level × 19,1°`).

## Video: unters Limit, nicht in den Matsch

Limits aus dem Quellcode (Dez. 2026): Qortal Core begrenzt jede Ressource auf 2 GiB, Service `VIDEO` hat kein kleineres
Limit; Q-Tube nimmt bis 2 GiB − 1 Byte und lehnt HEVC und MKV ab. `plan` entscheidet nur, kodieren tut die App (z. B. WebCodecs):

```js
const p = QKit.video.plan({ size, duration, width, height, fps, videoCodec: 'hvc1.1.6', audioCodec: 'mp4a.40.2', audioBitrate, container: 'mov' },
  { limit: QKit.video.LIMITS.QTUBE, codec: 'avc' });
// p.action: 'keep' (passt und läuft überall) | 'remux' (Bild unverändert in MP4) | 'encode'
const next = QKit.video.retry(p, src, opts, tatsaechlicheBytes);   // null, wenn es passt, sonst niedrigere, konstante Bitrate
await QKit.video.qtube.publish({ name, title, description, category: 17, cover, extracts, file: { name, type, size }, duration, blob });
```

- Nie größer als nötig: Die Bitrate ist begrenzt durch das, was die Quelle hergibt (in H.264-Werten über die Codec-Effizienz),
  und durch das Doppelte der YouTube-Upload-Empfehlung für die Bildgröße – mit `slim: true` durch die Empfehlung selbst. Das
  schrumpft aufgeblähte Handy-Aufnahmen ohne sichtbaren Verlust.
- Das Bild wird nur kleiner, wenn das Budget knapp wird: Unter einer Mindestmenge Bits pro Pixel (H.264 0,055, AV1 0,03) sieht
  ein kleineres, sauberes Bild besser aus als ein großes, blockiges.
- `qtube.publish` schreibt dieselben zwei Ressourcen wie Q-Tube (`DOCUMENT <id>_metadata` + `VIDEO <id>`, Tag `qtube_vid_`)
  mit einer Bestätigung; die Datei wird nativ übergeben, ohne Base64.
- `qtube.publishBatch({ name, videos, titlePrefix, playlist })` ist Q-Tubes Sammel-Upload: alle Videos und optional eine neue
  Playlist (`{ mode: 'new', title, description, cover, category, subcategory }` – Q-Tube verlangt Titel, Beschreibung und
  Cover) oder eine bestehende (`{ mode: 'existing', identifier }`, wird gelesen und ergänzt, übrige Felder bleiben, keine
  Doppelten) in einem `PUBLISH_MULTIPLE_QDN_RESOURCES`. Playlists verweisen auf das Metadaten-DOCUMENT jedes Videos samt
  5-stelligem Code. Unterkategorien gibt es nur bei Movies, Series, Education und Anime; andere werden verworfen.

## Lautstärke: leise Uploads ohne Griff zur Fernbedienung

```js
const l = QKit.loudness.attach(video, { known: gemerkt, onMeasure: (lufs) => merken(lufs) });
knopf.onclick = () => { l.prime(); video.play(); };    // Browser starten Ton nur nach einer Geste
l.reset(gemerktFuerNaechstenFilm);                     // vor einer neuen src
```

Misst nach ITU-R BS.1770 und führt eine einzige, langsame Verstärkung auf -16 LUFS (höchstens +20 / -14 dB). Flüstern bleibt
leiser als Schreien, ein Begrenzer fängt nur Spitzen ab. Der Lautstärkeregler des Elements wirkt weiter. Medien von fremden
Adressen und Browser ohne Web Audio bleiben unberührt. AirPlay überträgt keinen bearbeiteten Ton: `destroy()` aufrufen und das
Element ersetzen.

## Verify: Nachweis statt Erfolgsmeldung

„Gespeichert“ kann auf Qortal mehreres heißen, und jedes ist ein eigener Nachweis. Hat die Oberfläche eine Veröffentlichung
angenommen, steht sie noch in keinem Block; listet der Node die neue Zeit, kann er trotzdem die alte Datei ausliefern (genau
das passierte Fascicle vor 1.4.4). `verify.qdn` prüft nach dem Veröffentlichen eins nach dem anderen und schreibt ein Protokoll:

| Kriterium | Wie | Bestanden, wenn |
|---|---|---|
| `submitted` | Antwort der `publish`-Funktion | kein Fehler, kein `false`, kein `{ error }` |
| `confirmed` | `GET /transactions/signature/<sig>` (Signatur aus der Antwort) | `blockHeight > 0` – optional, außer mit `confirmRequired` |
| `listed` | Suche nach Name + Service + Identifier | eine Version von nach dem Start (± `skew`) |
| `available` | `/arbitrary/resource/status/…?build=true` | `READY` |
| `content` | frisch gelesen (private Daten: base64 + eigenes `decode`) | gleich `expect` (`diff`, Pfade in `ignore`) oder eigene Prüffunktion |
| `unique` | Suche nach `prefix` (optional) | höchstens `maxNew` neue Ressourcen |

```js
const res = await QKit.verify.qdn({
  service: 'JSON', identifier: QKit.qdn.ident('save'),
  publish: () => QKit.qdn.saveMine('save', state),      // das Modul selbst veröffentlicht nie
  expect: state, ignore: ['savedAt'],
  prefix: 'myapp_save', maxNew: 1                         // optional: Duplikate finden
});
res.overall;                       // 'verified' | 'partial' | 'unverified' | 'blocked'
// private Daten: service 'DOCUMENT_PRIVATE', decode: async (b64) => { const d = await QKit.crypto.decrypt(b64); return JSON.parse(QKit.util.utf8b64(typeof d === 'string' ? d : d.data)); }

// Jede andere Prüfung, gleiches Protokoll und gleicher Bericht:
const p = QKit.verify.protocol('Kasse', { level: 'erhöht' });
p.add('total', 'Summe passt zur Preisliste', { expected: '12.50 QORT' });
await p.check('total', () => ({ ok: sum === '12.50000000', observed: sum }));
await QKit.verify.qdn({ protocol: p, service: 'JSON', identifier, expect: order });   // hängt seine Zeilen an p an
console.log(p.finish() && p.markdown('de'));
```

- **„verified“ nur, wenn jedes erforderliche Kriterium bestanden ist.** Eine fehlende, übersprungene oder abgelaufene
  Prüfung ist `NOT_RUN` oder `BLOCKED`, nie bestanden. Ohne `expect` bleibt die Inhaltsprüfung `NOT_RUN`: Lesen allein beweist nichts.
- `BLOCKED` = nicht durchführbar (abgelehnt, nicht unterstützt, keine Bridge, Zeit abgelaufen – später erneut prüfen); `FAIL` = widerlegt.
- **Demo ist nicht live:** im Demo-Modus steht im Protokoll `scope: 'demo'`, der Bericht nennt es. Der Demo-Node kennt keine
  Blöcke (`confirmed` ist `N/A`).
- **Keine Nutzdaten im Bericht:** nur Größen, Feldanzahl und der erste abweichende Pfad mit gekürzten Werten.
- **Kosten:** das Modul liest nur. Jede echte Veröffentlichung kostet eine Gebühr und läuft über die `publish`-Funktion der
  App und die Bestätigung des Nutzers – nicht nur zum Testen veröffentlichen.
- `finish()` legt das Ergebnis in `history()` ab (letzte 20, im Speicher) und sendet `verified`.
- Noch nicht im echten Hub gemessen: ob `PUBLISH_QDN_RESOURCE` in jeder Qortal-Oberfläche mit einer Signatur antwortet. Ohne
  Signatur bleibt `confirmed` mit diesem Grund auf `NOT_RUN`.

## Torq-Standard: gemeinsame Kommentare und Link-Karten

`torq-standard/` enthält den [Torq-Standard](torq-standard/torq-standard.md) (Entwurf v1, 09.12.2026): **Kommentare**
(`tqc1`, ein COMMENT-Thread pro Sache, den Torq und jede andere App lesen und schreiben) und **Link-Karten** (`tqe1`,
ein JSON-Manifest unter dem App-Namen, das Links `qortal://APP/{name}/{pfad}` in Torq als Karte zeigt).

- `torq-standard-comments.mjs`, `torq-standard-embeds.mjs`: die Referenzmodule von Torq, **unverändert**. Ihre Schlüssel
  prüft `torq-standard.test.mjs` gegen die Testvektoren der Spezifikation (Abschnitt 16).
- `tqc-client.mjs`: was eine App darüber braucht – `readThread(subject)` (eine Suche über die Core-API, Inhalte nur, wo
  die Beschreibung es verlangt; geht ohne Bridge), `commentRequest` / `editRequest` / `deleteRequest` (Payloads für
  qortalRequest; der erste Kommentar eines Threads bringt den Subject-Record mit), `fitsOnChain(text)` für das
  Kommentarfeld, `manifestRequest(appName, manifest)` und `readManifest(appName)`.

Das sind ES-Module für Apps mit Bundler (Vite); sie gehören nicht zu `qkit.js`. Beispiel siehe englisches README.

Regeln der Spezifikation: Kommentartext und Kartenfelder nur als Klartext, nie als HTML; Bilder nur aus Qortal; nie einen
Titel setzen; die Beschreibung bei jedem Publish mitsenden. COMMENT nimmt keine verschlüsselten Daten an – private
Inhalte behalten ihr eigenes Format.

## Regeln, die das Kit durchsetzt

- `qortalRequest` wird als Bezeichner gesucht, nicht nur auf `window` (im Hub ist `window.qortalRequest` leer).
- Kein Host ist fest verdrahtet; gelesen wird nur über relative Pfade, mit Rückfall auf die Bridge.
- Jede Bridge-Anfrage hat ein Timeout, weil unbekannte Actions vom Hub nie beantwortet werden.
- Ob eine Action existiert, entscheidet `SHOW_ACTIONS` zur Laufzeit, nicht die mitgelieferte Liste.
- Beträge werden in ganzen Einheiten (BigInt, 8 Nachkommastellen) gerechnet.

## Entwickeln

```sh
cd kit
npm test                              # baut qkit.js und lässt 148 Tests laufen
bash test/extra/run.sh                # zusätzlich: QR gegen Referenz-Encoder, echte Scanner, verfälschte Kamerabilder
python3 test/extra/qr-kasse-ui.py     # Browser-Test der QR-Kasse (Playwright)
node build.mjs list                   # Module und Abhängigkeiten
node update-actions.mjs <Hub-Klon>    # Action-Liste aus dem Hub-Quellcode neu erzeugen
npm run check-page                    # Prüfseite neu bauen
npm run qr-page                       # QR-Kasse neu bauen
```

`pruefseite/index.html` ist eine kleine Q-App zum Testen in der Hub-Vorschau: Sie zeigt Modus, Umgebung und welche
Actions das laufende UI wirklich anbietet – inklusive solcher, die das Kit noch nicht kennt.

Quelle ist `src/`; `qkit.js` ist das Bauergebnis und wird mit eingecheckt, damit Apps es ohne Node nutzen können.
Lizenz: MIT.

## UX-Vertrag und Fehlerberichte

Der [QKit UX Contract](UX-CONTRACT.md) gilt für alle Q-Apps. `QKit.ux.action(button, {run, verify, labels, onState})` verhindert parallele Aktionen; `verify` prüft den Erfolg. Unklare Ergebnisse vor erneuter Publikation prüfen. Einen Button im eigenen App-Stil so anbinden:

```js
QKit.ux.bindReport(document.querySelector('#report-bug'), {
  app: 'Fascicle', version: '1.23.5'
});
```

Empfänger ist der von Qortal bereitgestellte veröffentlichte Name (`_qdnName`), nicht der Entwickler oder das aktive Nutzerkonto. Q-Mail ermittelt beim Senden den aktuellen Eigentümer und öffentlichen Schlüssel. Bei Namensübertragung ist kein App-Update nötig. Alte `to`- und `supportName`-Angaben werden bei Fehlerberichten ignoriert. Ohne gültigen Veröffentlichungskontext nicht senden und keinen Empfänger raten. Nutzer prüfen und bestätigen ihre verschlüsselte Q-Mail; enthalten sind nur App, Version, QKit, Modus und selbst eingegebener Text. Publikation ist keine bestätigte Zustellung. Einbinden mit `--modules ux`. Bestehende Apps separat integrieren und bauen.


### Apps mit eigener Bridge

Wer nur einen Baustein braucht, muss nicht die ganze Anbindung umstellen. `ready` ruft `init` einmal auf, erst bei Bedarf:

```js
await QKit.ready({ app: 'meineapp', prefix: 'meineapp_', storagePrefix: 'meineapp:', demo: false });
await QKit.social.sendMail({ from: meinName, to: 'Alice', subject: 'Hallo', text: '…' });
QKit.ux.autoReport({ app: 'Meine App', version: '1.2.0', init: { app: 'meineapp', demo: false } });  // jeder <button data-qk-report>, auch später gezeichnet
```
