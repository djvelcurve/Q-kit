# QKit – a shared Qortal layer for Q-Apps

**English** · [Deutsch](README.de.md)

A toolkit for everything that otherwise gets rewritten in every Q-App: bridge detection, account and names,
reading/publishing on QDN, sending coins, language/theme, toasts, demo mode. Deliberately **not** a UI kit – layout and
design stay with each app.

Version 0.24.0 (`music.play`/`ready`: `onStep` tells how much of a track is loaded; `music.stream` plays MP3s of any size after the first piece) · action list taken from the Qortal Hub source on 2026-12-15 · see [REFERENZ.md](REFERENZ.md) (German).
No dependencies, MIT licensed.

## Intent-driven UX

All Q-Apps using this ecosystem should follow the [QKit UX Standard](UX-STANDARD.md): one clear action per intent, immediate truthful feedback, safe transaction lifecycles and progressive disclosure. It is a behavior standard, not a visual UI kit.

## Adding it to an app

Q-Apps are usually a single `index.html`, so the kit is embedded into that file at build time:

```html
<head>
  ...
  <!-- qkit:start -->
  <!-- qkit:end -->
</head>
```

```sh
node build.mjs inject path/to/my-app/index.html                       # all modules (~60 KiB)
node build.mjs inject path/to/my-app/index.html --modules qdn,pay,ui  # only what you need, dependencies come along
```

The command only replaces what is between the markers and can be run as often as you like – that is how an app is moved
to a new kit version. Without Node, copy `qkit.js` into a `<script>` block. For Vite or other bundled apps, include
`qkit.js` as a file – it also exports `QKit` via `module.exports`.

## Getting started

```js
const mode = await QKit.init({
  app: 'hammerblock',
  prefix: 'hb_',            // prefix of all QDN identifiers of this app
  storagePrefix: 'hb:',     // prefix for localStorage
  langs: ['en', 'de', 'es'], defaultLang: 'en',
  i18n: { en: { hello: 'Hello {name}' }, de: { hello: 'Hallo {name}' } }
});
// mode: 'hub' | 'web' | 'demo' | 'offline'
```

| Mode | Meaning | Read | Write |
|---|---|---|---|
| `hub` | running inside a Qortal UI (Hub, Go, extension) | yes | yes |
| `web` | no UI, but a node is reachable (visitor without account), or a public gateway (`_qdnContext === 'gateway'`; check `bridge.apiOk`) | yes | no |
| `demo` | neither (local file, plain browser) or `?demo=1` | in memory | in memory |
| `offline` | like `demo`, but the demo module is missing or `demo: false` | no | no |

## Modules

| Module | Contents |
|---|---|
| `core` | `QKit.init`, `configure`, `on`/`emit`, errors with a fixed `.code` |
| `bridge` | `detect`, `api(path)` (Core API, relative), `request(payload, timeout)` (qortalRequest with timeout), `ctx()`, `capabilities()`/`supports()`/`need()`, `env()`, host events |
| `util` | `html` (tagged template), `esc`, `sha256` (synchronous), Base64 (UTF-8 safe), `store`, `randomId`, `sameName`, amounts (`toUnits`/`fromUnits`/`formatAmount`), `pool` |
| `identity` | `connect`, `resume`, `me`, `setActiveName`, `isMine`, `requireName`, `avatarUrl`, `nameInfo`, `registerName` |
| `qdn` | `ident`, `search`, `fetch`, `read` (with validation), `loadAll`, `publish`, `publishMany`, `status`, `saveMine`/`loadMine` |
| `pay` | `COINS`, `usable`, `balance`, `address`, `send` (with `memo` for ARRR), `history` (recent QORT payments of an address from the Core API, no dialog) |
| `payonce` | `pay.once` (one payment per intent: unclear answers are reconciled with the chain or asked about, never repeated silently), `pay.attempt` (state after a reload), `pay.forget` (order delivered), `pay.outcome` (does an error prove that nothing was sent?) |
| `social` | `groupsOf`, `isMember`, `joinGroup`, `sendChat`, `sendMail` (Q-Mail to a name – Q-Chat from Q-Apps is sent without confirmation and does not reach Reticulum Q-Chat), `inbox` (incoming Q-Mails of a name: sender and time, without decrypting – for a mailbox badge), `link`, `openTab`, `openUser` |
| `quitter` | The social format of Quitter, which Torq reads too (salted-hash identifiers, recomputed without qapp-core): `mentions`, `replies`, `followers`, `following` + `isFollowed`, `postsBy`, `reactions` (likes and reposts on one's latest posts), `notifyFilters` (Hub notification filters per kind), `postLink`, plus the building blocks `hash`, `postPrefix`, `replyPrefix`, `mentionTag`, `replyTag`, `followId`, `likeId`, `repostPrefix` |
| `crypto` | `encryptFor`, `decrypt`, `encryptForGroup`, `decryptFromGroup` (option `refreshCache`; a group key the UI could not download yet – typical in Qortal Go – is fetched once and the request retried), `prepareGroupKey`, `isKeyDownloadError`; group results are checked to be base64 |
| `song` | One audio search row → readable title, real artist, genre tags and `kind` (`music`, `spoken`, `jingle`, `unknown`): `read`; also `decode`, `fields`, `fromFilename`, `spread` (at most n per publisher and artist). Understands Ear-Bump, Q-Music 2.x (percent-encoded), Q-Podcasts and NodeFM. |
| `music` | Playlists readable by Qadence, Q-Music and Ear-Bump: `searchPlaylists`, `loadPlaylist`, `parsePlaylist`, `buildPlaylist`, `publishPlaylist`, `songRef`, `appOf`; playing large files: `ready` (waits as long as the node makes progress), `play` (with fallback for a wrong content type; `onStep` reports percent while the node fetches, the player buffers or the whole file is downloaded; also falls back when a player neither starts nor fails), `mimeFix`, `blobUrl`; `stream(ctx, out, track, { loop })` (MP3 in pieces through Web Audio, joined without a gap: starts after about 0.4 MB, works with a wrong file name such as `Mix.png`, keeps only a few pieces in memory; returns `pause`, `resume`, `stop`, `position`; rejects `UNSUPPORTED` for other formats, use `play` then; test: `test/extra/stream_test.py`), `mp3Frames`; `resumer` (remembers the position in long tracks such as DJ mixes, locally); `qadenceLibrary` (the user's private Qadence playlists and likes); listening together: `jamState`, `jamEncode`, `jamDecode`, `jamPosition` – one open object (song, position, moment) that travels as a listen-along link today and over a real-time channel later |
| `fitclub` | The Fitness Club weekly challenge for other apps: `week`, `challenge` (snapshot → plan → rotation, identical to the club), `normLib`, `builtin`, `membership` (token, group, `pending`, `invited`), `library` (members; the library stays private), showcase of the running week only for everyone (`showcaseResource` – bundle it with `disableEncrypt` –, `readShowcase` – only by group admins –, `showcaseState`), `myResult`, `saveResult` (new weekly total, encrypted for the Challenges group; `request` option for apps that queue their dialogs; an answer with an error rejects), joining (`isAdmin`, `joinRequests` of token holders, `invite`, `join`), `overview` (everything for a small card: members with their total, others the showcase or `ch: null` for a teaser), `addTo`, `step`, `appLink`, `buyLink` |
| `vault` | Private data on the user's own name, encrypted for the own key (DOCUMENT_PRIVATE): `save`, `load` (JSON, text or `raw` base64), `info` – backups that are recognised on every device |
| `i18n` | `load`, `t`, `setLang`, `follow` (follow the UI language again), `following`, `apply` (`data-i18n`, `data-i18n-attr`); `browserLang: false` in the config ignores the browser language |
| `theme` | `init`, `set`, `toggle` → `<html data-theme>` |
| `ui` | `toast`, `busy`, `errorText`; dialogs `confirm`, `prompt`, `alert` (promise-based, themed via `--qk-dlg-*` CSS variables) – use them instead of the native ones: the desktop Hub runs on Electron, which has no `prompt()`, and sandboxed frames may block all three |
| `next` | newer Hub capabilities: `notify.*`, `saveFile` (streaming with fallback), `rns.*`, `sessionPermissions`, `call` |
| `demo` | in-memory node and UI; `QKit.bridge.demo.seed([...])`, `.handle('ACTION', fn)` |
| `actions` | `QKit.ACTIONS.list` (123) and `.recent` (27 since September 2026) |
| `qr` | QR encoder without dependencies: `encode`, `svg`, `toCanvas`, `capacity` (byte mode, UTF-8, version 1–40, level L/M/Q/H) |
| `payreq` | Payment QR codes for all wallet coins: `build`, `parse`, `validateAddress` (with checksum), `detect`, `forItem` (price list), `fill` (memo template), `tagAmount`/`readTag`, `qr`, `qrSize`, `pay`, `nfc.*` |
| `network` | The network as a node sees it, at country level: `read` (peers, recently seen peers, Reticulum mesh peers, newest block, online minters), `geo.parse` (IP → country table), `summarize` (countries/continents, placeless mesh nodes, `mode`, network-wide `minterLevels`; no addresses), `watch`, `gosper`/`gosperClusters`/`gosperRadius` (aperture-7 hex fractal) |
| `video` | Fitting a video under an upload limit with the least visible loss: `plan` (keep / remux / encode, bitrate, frame size, quality grade), `retry` (after an encoder overshoot), `refBitrate`, `codecOf`, `LIMITS`; Q-Tube format: `qtube.publish`, `qtube.publishBatch` (several videos + playlist, one confirmation), `qtube.newPlaylist`, `qtube.extendPlaylist`, `qtube.myPlaylists`, `qtube.resources`, `qtube.metadata`, `qtube.parse`, `qtube.CATEGORIES`, `qtube.SUBCATEGORIES` |
| `loudness` | Even loudness for `<video>`/`<audio>`: `attach(el, { known, onMeasure })` → `prime()` (call it in a click), `setEnabled`, `reset`, `gain`; pure part: `controller` |
| `verify` | Evidence instead of success messages: `protocol` (criteria with method, expectation, observation and status PASS/FAIL/NOT_RUN/BLOCKED/N/A, overall result, `markdown` report), `qdn` (round trip after a publish: accepted → in a block → listed → READY → fresh read matches → no duplicates), `diff`, `signaturesOf`, `history` |
| `widget` | Home widgets for Qortal Hub 3.1 and Qortal GO: `start` (reads theme and language from the address, no request, no waiting), `size`/`info` (`GO_WIDGET_*`, only asked inside a widget), `account({ quiet })` (never greets people with a dialog on its own unless the last answer came without one), `open(path, { name, reuse })` (the full app; `reuse` shows the tab that is already open instead of adding one), `view(names)`/`setView(name)` (what the user picked in a widget with several views, remembered per published identifier; until then `go-widget-progress` starts with `progress`, so one file can fill two places on Home), `every` (pauses while not visible, at least 30 s), events `widget:theme`, `widget:lang`, `widget:visible` |

Landing pages (`WEBSITE`) that lead into an app: [site/](site/README.md) opens the app correctly in the Hub, on gateways and on the web, and handles languages.

## Common patterns

```js
// Account
const me = await QKit.identity.connect();          // { address, names, name, primary }

// Load a list – always validate foreign content, QDN is open to everyone
const lots = await QKit.qdn.loadAll({ identifier: 'hb_lot_' }, (d, res) =>
  QKit.util.isStr(d.title, 120) ? { title: d.title, seller: res.name } : null);

// Publish (JSON), and image + JSON with a single confirmation
await QKit.qdn.publish({ identifier: QKit.qdn.ident('lot', id), data: lot });
await QKit.qdn.publishMany([{ service: 'IMAGE', identifier: QKit.qdn.ident('img', id), file }, { identifier: QKit.qdn.ident('lot', id), data: lot }]);

// Cloud save / backup under the user's own name
await QKit.qdn.saveMine('save', state);
const state = await QKit.qdn.loadMine('save');

// Pay. once() instead of send(): SEND_COIN can also end with "nobody knows" (time limit, closed page, PAYMENT_OUTCOME_UNKNOWN).
try {
  const r = await QKit.pay.once({ coin: 'QORT', recipient: 'Alice', amount: '5', label: '@Alice' });   // tip: may be repeated
  // r.already: an earlier unclear payment was found on the chain, nothing was sent again
} catch (e) {
  if (e.code === 'UNCERTAIN') await QKit.ui.alert(e.message);   // not "failed": the next attempt looks first
}
// Owed only once (order, payout): give it a key and keep it until it has been delivered
await QKit.pay.once({ coin, recipient, amount, key: 'order:' + id, keep: true });
QKit.pay.forget({ from: me.address, key: 'order:' + id });

// Payment QR: the customer's wallet opens with address, amount and (ARRR only) memo
const req = QKit.payreq.build({ coin: 'ARRR', address: 'zs1…', amount: '12.5', memo: 'Receipt R-2026-0042' });
el.innerHTML = QKit.payreq.qr(req);                 // SVG; req.warnings e.g. ['QR_DENSE'], req.prefill { amount, memo }

// Handle errors the same way everywhere
try { ... } catch (e) { QKit.ui.toast(QKit.ui.errorText(e), { type: 'err' }); }  // translated via i18n key err.<CODE>
if (await QKit.ui.confirm('Delete "Tides"?', { okLabel: 'Delete', danger: true })) remove();  // Cancel has focus
const title = await QKit.ui.prompt('New title', book.title);  // string, or null when cancelled

// Only use a new capability if the UI has it
await QKit.bridge.capabilities();
if (QKit.bridge.supports('NOTIFICATION_ADD')) { ... }
```

Error codes: `NO_BRIDGE`, `NO_API`, `TIMEOUT`, `DECLINED`, `UNSUPPORTED`, `PUBLIC_NODE`, `NO_ACCOUNT`, `NO_NAME`,
`INVALID`, `HTTP`, `UNAVAILABLE`, `ABORTED`, `ERROR`.

## Payment QR codes and the QR till

`payreq` creates payment links in the formats the wallets themselves read (checked against their source code on 2026-11-29):

| Coin | Link | Prefilled |
|---|---|---|
| BTC, LTC, DOGE, DGB, RVN | `bitcoin:` `litecoin:` `dogecoin:` `digibyte:` `raven:` (BIP 21) | address, amount; memo only as a note for the payer (`message`) |
| ARRR | `pirate:<zs1…|pirate1…>?amount=…&memo=…` (Stashi, PirateWallet-Lite; memo as percent-encoded text, max. 512 bytes) | address, amount, memo on chain |
| QORT | no link format exists → address only | address |

- **Matching payments without a memo:** `tagAmount('12.5', 42)` → `12.50000042`; `readTag(received, price)` returns the tag.
- **Address check** with Base58Check/Bech32 checksum and network, so typos never make it onto a printout. `zs1…` (Sapling)
  and `pirate1…` (Ironwood, since 3 October 2026) are both valid for ARRR. The warning `ARRR_IRONWOOD` is a note, not a reason to
  refuse: the payer needs Qortal Core 6.2.0 or newer. `pay.send` and `pay.once` ask the node first (`pay.reachable(coin, address)`)
  and say so before anything is sent.
- **Warnings** in `req.warnings`: `NO_PREFILL`, `MEMO_NOT_ON_CHAIN`, `ARRR_IRONWOOD`, `QR_DENSE` (above version 15, hard to read
  when printed), `QR_TOO_LONG`, and for `forItem` also `MEMO_PLACEHOLDER`.
- **NFC:** `nfc.write(req)` writes the link to a tag via Web NFC (Chrome/Android only, page opened directly – not inside the
  Hub iframe). `nfc.size(uri)` tells you which tag is big enough (NTAG213: 144 bytes, NTAG215: 504). Tapping opens the wallet on
  Android if it knows the link format; iPhones do not open wallet links from tags.

`qr-kasse/index.html` is a ready-made generator built on this: receiving addresses, price list with memo template
(`Art. {sku} · Beleg {ref}`), QR as SVG/PNG/print, NFC, backup as JSON or under your own name (QDN). Runs in the Hub, via a
gateway link and as a local file (`npm run qr-page` re-embeds the kit). Its interface is currently German.

## Music: one playlist format for all music apps

Checked against the apps' source code (Dec. 2026). All three use service `PLAYLIST` and a JSON body with `songs`:

| App | Identifier | Song entry | Cover |
|---|---|---|---|
| Ear-Bump | `earbump_playlist_*` | `name`, `service`, `identifier`, `title`, `artist` | `image` as data URI in the JSON |
| Q-Music 2.x | `enjoymusic_playlist_*` (older `qmusic_playlist_*`) | `identifier`, `publisher`, `title`, `artist` | `THUMBNAIL` under the same identifier |
| Qadence | `qadence_playlist_*` | both spellings: `name` + `publisher`, `artist` + `author`, `service: 'AUDIO'` | optional `image` |

`buildPlaylist` writes every song in both spellings so every reader finds its field; app-specific fields
(e.g. Qadence `members`) are added via `extra`. `parsePlaylist` reads all formats plus old Qadence playlists
(`JSON` · `qadence-pl-*` with `tracks`). Q-Music currently only reads `enjoymusic_playlist_` and `earbump_playlist_` – for
Qadence playlists to show up there, Q-Music needs to add `qadence_playlist_` to its prefix list.

```js
const rows = await QKit.music.searchPlaylists();                 // all formats, newest first
const pl = await QKit.music.loadPlaylist(rows[0]);              // { owner, identifier, app, title, cover, tracks: [{ name, identifier, title, artist }] }
await QKit.music.play(audioEl, pl.tracks[0], { onProgress: (p) => show(p + ' %') });
const pos = QKit.music.resumer({ key: 'my-app:music-pos' }); pos.attach(audioEl, () => currentTrack);  // long tracks: remember position
pos.apply(audioEl, track);                                       // after starting: continue there
const mine = await QKit.music.qadenceLibrary();                 // private Qadence playlists (Hub, decryption)
await QKit.music.publishPlaylist({ id: 'k3', title: 'Leg Day', tracks: pl.tracks, extra: { app: 'my-app' } });
```

## Network: the node's view, country level only

```js
const geo = QKit.network.geo.parse(await (await fetch('ip-country.bin')).arrayBuffer());
const snap = await QKit.network.read();                 // GET /peers, /peers/known, /peers/reticulum, /blocks/last, /addresses/online/levels
const view = QKit.network.summarize(snap, geo);         // { countries, continents, totals, block, minters } — no addresses
const cells = QKit.network.gosper(view.countries[0].connected);   // [{ x, y, digits }] on a hex lattice, unit = 1 cell
```

- All four endpoints are public reads of Qortal Core; each may fail on its own (gateways, hosted UIs) and the snapshot
  says which ones answered (`available`). Pass `get` to use your own fetch.
- IP addresses only exist inside `read()`'s snapshot so that `summarize()` can place them; the summary contains none.
  Private, loopback and link-local addresses are never placed; host names cannot be resolved and count as unlocated.
- `geo/ip-country.bin` (~240 KB, ~87 KB gzipped): IPv4 per /16, mixed /16 refined to /20; IPv6 per /24 (coarser), one
  point per country (centre of its largest land area) and its continent. Data: NRO via
  [ip-location-db](https://github.com/sapics/ip-location-db) (CC BY 4.0 — show "Country data: NRO (CC BY 4.0)" in the
  app). Regenerate with `node geo/build-geo.mjs --ip <unpacked @ip-location-db/geo-whois-asn-country> --tools <node_modules>`.
- **Reticulum:** `read()` also asks `/peers/reticulum` (Core with the Reticulum mesh). Mesh peers carry no IP — only a
  destination hash, link status (ACTIVE/PENDING/HANDSHAKE/STALE/CLOSED), aspect (BASE/DATA) and round-trip time. They are
  merged per node (`nodeId`, else link id; DATA links counted separately) and skipped if the same node is already
  connected via IP. `summarize()` returns them, with IP peers that cannot be placed (host names, LAN), as `placeless`
  (best links first: active before pending before stale, then by RTT — no hash), plus `mesh` counts and `mode`:
  `'geo'` (everything placed), `'mixed'`, or `'symbolic'` (nothing placeable — a pure mesh network). Apps should then
  draw a symbolic picture instead of pretending to know where nodes are.
- `gosper(n)`: base-7 digits of the index pick the cell, with 2+ω as the base in Eisenstein integers — 7 cells form a
  flower, 7 flowers a bigger one, and no two cells ever overlap. `gosperClusters(n, level)` gives the flower centres for
  drawing the nested outlines (rotated by `level × 19.1°`).

## Video: under the limit, not into mush

Limits from the source code (Dec. 2026): Qortal Core caps every resource at 2 GiB, service `VIDEO` has no lower limit;
Q-Tube accepts up to 2 GiB − 1 byte and rejects HEVC and MKV. `plan` only decides, the app encodes (e.g. WebCodecs):

```js
const p = QKit.video.plan({ size, duration, width, height, fps, videoCodec: 'hvc1.1.6', audioCodec: 'mp4a.40.2', audioBitrate, container: 'mov' },
  { limit: QKit.video.LIMITS.QTUBE, codec: 'avc' });
// p.action: 'keep' (fits and plays everywhere) | 'remux' (copy the picture into MP4) | 'encode'
// p.width/height/videoBitrate/audio/estSize/grade ('excellent' … 'low'), p.reasons, p.warnings (HDR, LOW_QUALITY)
const next = QKit.video.retry(p, src, opts, actualBytes);   // null when it fits, otherwise a lower, constant bitrate
await QKit.video.qtube.publish({ name, title, description, category: 17, cover, extracts, file: { name, type, size }, duration, blob });
```

- Never larger than needed: the bitrate is capped by what the source holds (in H.264 terms, via codec efficiency) and by
  twice YouTube's upload recommendation for that frame size – with `slim: true` by once that recommendation, which shrinks
  bloated phone recordings without visible loss.
- The frame only gets smaller when the budget runs short: below a minimum of bits per pixel (H.264 0.055, AV1 0.03) a
  smaller, clean picture beats a large, blocky one.
- `qtube.publish` writes the same two resources as Q-Tube (`DOCUMENT <id>_metadata` + `VIDEO <id>`, tag `qtube_vid_`) with
  one confirmation; the file is handed over natively, without base64.
- `qtube.publishBatch({ name, videos, titlePrefix, playlist })` is Q-Tube's batch upload: every video plus, optionally, a new
  playlist (`{ mode: 'new', title, description, cover, category, subcategory }` – Q-Tube requires title, description and
  cover) or an existing one (`{ mode: 'existing', identifier }`, read and extended, other fields untouched, no duplicates)
  in one `PUBLISH_MULTIPLE_QDN_RESOURCES`. Playlists list videos by their metadata DOCUMENT and share the 5-character code.
  Subcategories exist only for Movies, Series, Education and Anime; others are dropped.

## Loudness: quiet uploads without reaching for the remote

```js
const l = QKit.loudness.attach(video, { known: stored, onMeasure: (lufs) => store(lufs) });
button.onclick = () => { l.prime(); video.play(); };   // browsers only start audio after a gesture
l.reset(storedForNextFilm);                            // before a new src
```

Measures like ITU-R BS.1770 and moves one slow gain towards -16 LUFS (up to +20 / -14 dB). Whispering stays quieter than
shouting; a limiter only catches peaks. The element's own volume slider keeps working. Media from another origin and browsers
without Web Audio are left untouched. AirPlay does not carry processed sound: call `destroy()` and replace the element.

## Verify: evidence instead of success messages

On Qortal, "saved" can mean several things, and each is its own piece of evidence. A UI that accepted a publish has not
put it in a block; a node that lists the new time may still serve the old file (Fascicle ran into exactly that before 1.4.4).
`verify.qdn` checks them one by one after a publish and writes a protocol:

| Criterion | How | Passes when |
|---|---|---|
| `submitted` | the answer of the `publish` function | no error, no `false`, no `{ error }` |
| `confirmed` | `GET /transactions/signature/<sig>` (signature from the answer) | `blockHeight > 0` – optional unless `confirmRequired` |
| `listed` | search by name + service + identifier | a version from after the start (± `skew`) |
| `available` | `/arbitrary/resource/status/…?build=true` | `READY` |
| `content` | fresh read (private data: base64 + your `decode`) | equal to `expect` (`diff`, `ignore` paths) or your check function |
| `unique` | search by `prefix` (optional) | at most `maxNew` new resources |

```js
const res = await QKit.verify.qdn({
  service: 'JSON', identifier: QKit.qdn.ident('save'),
  publish: () => QKit.qdn.saveMine('save', state),      // the module itself never publishes
  expect: state, ignore: ['savedAt'],
  prefix: 'myapp_save', maxNew: 1                         // optional duplicate check
});
res.overall;                       // 'verified' | 'partial' | 'unverified' | 'blocked'
// private data: service 'DOCUMENT_PRIVATE', decode: async (b64) => { const d = await QKit.crypto.decrypt(b64); return JSON.parse(QKit.util.utf8b64(typeof d === 'string' ? d : d.data)); }

// Any other check, same protocol and report:
const p = QKit.verify.protocol('Checkout', { level: 'raised' });
p.add('total', 'Total matches the price list', { expected: '12.50 QORT' });
await p.check('total', () => ({ ok: sum === '12.50000000', observed: sum }));
await QKit.verify.qdn({ protocol: p, service: 'JSON', identifier, expect: order });   // adds its rows to p
console.log(p.finish() && p.markdown('en'));
```

- **Only "verified" when every required criterion passed.** A missing, skipped or timed-out check is `NOT_RUN` or
  `BLOCKED`, never a pass. Without `expect` the content check stays `NOT_RUN`: a read alone proves nothing.
- `BLOCKED` = could not be done (declined, unsupported, no bridge, timeout – check again later); `FAIL` = disproved.
- **Demo is not live:** in demo mode the protocol says `scope: 'demo'` and the report names it. The demo node has no blocks
  (`confirmed` is `N/A`).
- **No payloads in reports:** only sizes, field counts and the first differing path with shortened values.
- **Costs:** the module only reads. Every real publish costs a fee and goes through the app's own `publish` function
  and the user's confirmation – do not publish just to test.
- `finish()` stores the result in `history()` (last 20, in memory) and emits `verified`.
- Not yet measured against a real Hub: whether `PUBLISH_QDN_RESOURCE` answers with a signature in every Qortal UI. Without
  one, `confirmed` stays `NOT_RUN` with that reason.

## Torq Standard: shared comments and link cards

`torq-standard/` holds the [Torq Standard](torq-standard/torq-standard.md) (draft v1, 2026-12-09): **comments** (`tqc1`,
one COMMENT thread per item that Torq and every other app read and write) and **link cards** (`tqe1`, a JSON manifest
under the app's name that turns `qortal://APP/{name}/{path}` links into cards in Torq).

- `torq-standard-comments.mjs`, `torq-standard-embeds.mjs`: Torq's reference modules, **unchanged**. Their keys are
  checked against the test vectors of the spec (section 16) in `torq-standard.test.mjs`.
- `tqc-client.mjs`: the glue an app needs on top – `readThread(subject)` (one Core API search, bodies only where the
  description says so; works without the bridge), `commentRequest` / `editRequest` / `deleteRequest` (qortalRequest
  payloads; the first comment of a thread also carries the subject record), `fitsOnChain(text)` for the comment box,
  `manifestRequest(appName, manifest)` and `readManifest(appName)`.

These are ES modules for apps with a bundler (Vite); they are not part of `qkit.js`.

```js
import { subjects } from '../../kit/torq-standard/torq-standard-comments.mjs'
import { readThread, commentRequest } from '../../kit/torq-standard/tqc-client.mjs'

const subject = subjects.qdn('DOCUMENT', ownerName, identifier)   // the resource that IS the item
const thread = await readThread(subject, { owner: ownerName })
const req = await commentRequest({ myName, subject, text, subjectOwner: ownerName, hasSubjectRecord: thread.hasSubjectRecord })
await qortalRequest(req)
```

Rules from the spec: comment text and card fields are plain text, never HTML; pictures only from Qortal; never set a
title; send the description on every publish. COMMENT refuses encrypted data, so private content keeps its own format.

## Rules the kit enforces

- `qortalRequest` is looked up as an identifier, not only on `window` (inside the Hub, `window.qortalRequest` is empty).
- No host is hard-coded; reads only use relative paths, with the bridge as fallback.
- Every bridge request has a timeout, because the Hub never answers unknown actions.
- Whether an action exists is decided by `SHOW_ACTIONS` at runtime, not by the bundled list.
- Amounts are calculated in whole units (BigInt, 8 decimal places).

## Development

```sh
npm test                              # builds qkit.js and runs 231 tests
bash test/extra/run.sh                # additionally: QR against a reference encoder, real scanners, distorted camera images
python3 test/extra/qr-kasse-ui.py     # browser test of the QR till (Playwright)
node build.mjs list                   # modules and dependencies
node update-actions.mjs <hub-clone>   # regenerate the action list from the Qortal Hub source
npm run check-page                    # rebuild the test page
npm run qr-page                       # rebuild the QR till
```

`pruefseite/index.html` is a small Q-App for testing in the Hub preview: it shows mode, environment and which actions the
running UI actually offers – including ones the kit does not know yet.

The source is `src/`; `qkit.js` is the build output and is checked in so apps can use it without Node.

## License

MIT – see [LICENSE](LICENSE).

## UX contract and bug feedback

All Q-Apps follow the [QKit UX Contract](UX-CONTRACT.md). Use `QKit.ux.action(button, {run, verify, labels, onState})` for single-flight actions. Supply `verify` for confirmed success and reconcile uncertain results before retrying. Bind an existing app-styled button:

```js
QKit.ux.bindReport(document.querySelector('#report-bug'), {
  app: 'Fascicle', version: '1.23.5'
});
```

The recipient is the host-injected published Qortal name (`_qdnName`), not the developer or the active account. Q-Mail resolves the current owner and public key at send time, so name transfers require no app update. Legacy `to` and `supportName` are ignored for bug reports. If the publication context is missing or not an APP/WEBSITE, do not send or guess a recipient. The user previews and confirms an encrypted Q-Mail. Only app/version/QKit/mode and their own text are included. Accepted publish means submitted, not delivered. Build with `--modules ux`. Existing apps require integration and rebuild.


### Apps with a bridge of their own

An app that only needs one kit module does not have to move its whole bridge. `ready` runs `init` once, on first need:

```js
await QKit.ready({ app: 'myapp', prefix: 'myapp_', storagePrefix: 'myapp:', demo: false });
await QKit.social.sendMail({ from: myName, to: 'Alice', subject: 'Hello', text: '…' });
QKit.ux.autoReport({ app: 'My App', version: '1.2.0', init: { app: 'myapp', demo: false } });  // any <button data-qk-report>, also rendered later
```
