# Qortal-Stand für Q-Apps (12.11.2026)

Grundlage: Quellcode von `Qortal/Qortal-Hub` (master, Commit 112d0c4 vom 08.11.2026), die Dokumente in dessen
`docs/`, die Release-Seite von `Qortal/qortal` sowie die Messungen am laufenden Hub vom September 2026.

**Wichtig:** Der Abschnitt „Neu“ beschreibt den Quellcode-Stand. Ob ein veröffentlichtes Hub-Release das alles schon
enthält, ist nicht geprüft (die Versionsnummer im Quellcode steht weiter auf 3.0.3). Verlässlich ist nur
`SHOW_ACTIONS` im laufenden UI – dafür ist die Prüfseite da.

## Versionen

- Qortal Core: 6.1.9 ist weiterhin das neueste Release.
- Qortal Hub: Quellcode nennt 3.0.3; master ist seither deutlich weitergegangen (siehe unten).
- Offizielle Hilfsbibliothek `qapp-core` 1.0.80 (npm, React 19, TypeScript) und `qapp-templates` (React-Vorlage) –
  für React-Apps eine Alternative, für Single-File-HTML nicht nutzbar. QKit deckt denselben Zweck ohne Framework ab.

## Actions: 123 statt 96

Seit der Messung vom 05.09.2026 sind 27 dazugekommen, keine ist entfallen. Vollständige Liste: `src/actions.js`.

| Gruppe | Actions | Wofür | Im Kit |
|---|---|---|---|
| Benachrichtigungen | `NOTIFICATION_PERMISSION`, `_HAS_PERMISSION`, `_ADD`, `_GET`, `_REMOVE`, `_MARK_SEEN` | Das UI benachrichtigt, wenn eine passende QDN-Ressource publiziert wird (Filter wie bei der QDN-Suche, Text mindestens auf Englisch, Link ins App) | `next.notify.*` |
| Datei speichern (Streaming) | `FILE_SAVE_OPEN`, `_WRITE`, `_FINISH`, `_ABORT` | Große Downloads ohne ganze Datei im Speicher; 256-KiB-Blöcke, bis 8 GiB, nur Desktop | `next.saveFile` |
| Reticulum | `RNS_REQUEST`, `RNS_CONNECT`, `RNS_SEND`, `RNS_CLOSE` | App spricht mit einem eigenen Backend über Reticulum, ohne HTTP-Host; nur Desktop | `next.rns.*` |
| Private Kanäle | `PRIVATE_CHANNEL_OPEN`, `_SEND`, `_STATUS`, `_CLOSE` | Privater Datenkanal zum App-Backend | `next.call` |
| Echtzeit-Medien (MoQ) | `MOQ_SESSION_OPEN`, `_CLOSE`, `_METRICS`, `MOQ_TRACK_SUBSCRIBE`, `MOQ_OBJECT_PUBLISH` | Mehrspurige Echtzeit-Übertragung (Audio/Video/Daten) | `next.call` |
| Bildschirm | `SCREEN_CAPTURE_SELECT` | Auswahl einer Bildschirmquelle | `next.call` |
| Identitätsnachweis | `SIGN_QAPP_IDENTITY` | Signierter Nachweis gegenüber einem App-Backend, wer der Nutzer ist | `next.call` |
| Profil | `OPEN_USER_LOOKUP` | Öffnet die Profilansicht zu Name/Adresse | `social.openUser` |
| Abos | `UPDATE_SUBSCRIPTIONS` | Nur für die App „Subscriptions“ zugelassen | – |

Damit ist die Aussage vom September überholt, es gebe keine Benachrichtigungs-Action.

## Was das für Apps öffnet

- **Benachrichtigungen:** Nutzer zurückholen, ohne dass die App offen ist. Auslöser ist immer eine QDN-Publikation
  (neuer Eintrag, neues Gebot, neue Aufgabe).
- **Streaming-Speichern:** große Downloads ohne Speicherproblem.
- **Reticulum-Backend:** der Weg zu dem, was die CSP bisher verbietet – ein eigener Dienst ist erreichbar, ohne
  einen Host freizuschalten. Das Backend ist ein Python-Prozess mit Reticulum; Beispiel im Hub-Repo unter
  `examples/qapp-reticulum`.
- **MoQ / private Kanäle:** Grundlage für Live-Funktionen (Bewegung, Stimme, gemeinsames Hören). Vertrag noch in
  Bewegung, deshalb im Kit nur als abgesicherter Durchgriff.
- **App-Gebühr beim Publizieren:** `PUBLISH_QDN_RESOURCE` und `PUBLISH_MULTIPLE_QDN_RESOURCES` kennen `appFee` und
  `appFeeRecipient` – eine Gebühr an den App-Betreiber ohne zweite Transaktion.
- **Dateien nativ übergeben:** `file`/`blob` müssen nicht mehr in Base64 gewandelt werden; der Hub überträgt sie in
  Blöcken. Bestehende `data64`-Aufrufe funktionieren weiter.

## Sitzungs-Freigaben

`SESSION_PERMISSIONS` nimmt eine Liste von Actions und fragt einmal statt bei jedem Aufruf. Zulässig u. a.:
`PUBLISH_QDN_RESOURCE`, `PUBLISH_MULTIPLE_QDN_RESOURCES`, `GET_USER_ACCOUNT`, `JOIN_GROUP`, `GET_USER_WALLET`,
`GET_WALLET_BALANCE`, `GET_USER_WALLET_INFO`, `GET_USER_WALLET_TRANSACTIONS`, `GET_LIST_ITEMS`, `LOCK_TAB`,
`CREATE_GROUP`, Gruppenverwaltung, Fremdmünz-Server. `SEND_COIN` ist nicht dabei – Zahlungen brauchen immer eine
Bestätigung. Die Freigabe gilt pro Tab und Sitzung.

## Nachrichten vom Host an die App

Per `postMessage`, im Kit als `QKit.on('host:<ACTION>', fn)`:
`THEME_CHANGED` (`theme`), `LANGUAGE_CHANGED` (`language`), `NAVIGATE_TO_PATH` (`path`), `PUBLISH_STATUS`,
`QDN_RESOURCE_DISPLAYED`, `RNS_MESSAGE`, `RNS_CONNECTION_STATE`, `PRIVATE_CHANNEL_MESSAGE`, `MOQ_OBJECT`, `MOQ_ERROR`.

## Weiter gültig (September-Messung)

- `qortalRequest` ist eine `const`, kein `window`-Eigenschaft; Kontextwerte `_qdnName`, `_qdnService`,
  `_qdnIdentifier`, `_qdnPath`, `_qdnBase`, `_qdnTheme`, `_qdnLang`, `_qdnContext`.
  `_qdnContext` ist `render` in der Qortal-Oberfläche und `gateway` auf öffentlichen Gateways. Dort ist `qortalRequest`
  ebenfalls vorhanden, aber ohne Oberfläche dahinter. `q-apps-gateway.js` im Core beantwortet `GET_USER_ACCOUNT`,
  Veröffentlichen, `SEND_COIN`, `SEND_CHAT_MESSAGE`, `JOIN_GROUP`, `DEPLOY_AT`, `GET_WALLET_BALANCE` und die Listen-Actions mit
  einem Fehler und legt dabei ein eigenes englisches Hinweisfenster über die Seite (Quellcode 6.1.9, am 17.12.2026 auf
  qortal.link gesehen). Ist die Qortal-Erweiterung installiert, schweigt es und überlässt ihr die Antwort. Alle anderen
  Oberflächen-Actions laufen ins Timeout von `q-apps.js` (30 s, bei einigen Minuten bis 60 Minuten). Folge: dort beim Start
  nichts anfragen. Lesen geht.
- Unbekannte Actions werden nie beantwortet (Timeout statt Fehler).
- An öffentlichen Nodes scheitern node-gebundene Actions; `IS_USING_PUBLIC_NODE` und `WHICH_UI` klären die Umgebung.
- CSP je Umgebung verschieden – nur relative Pfade sind überall sicher; keine externen Skripte, Schriften, APIs.
- Im Desktop-Hub laufen Q-Apps inzwischen in eigenen, getrennten Webviews (eigener Speicherbereich je App);
  Browser und Mobil nutzen weiter den iframe. Browser-WebRTC ist in den Desktop-Webviews gesperrt.

## Liste aktuell halten

```sh
git clone --depth 1 https://github.com/Qortal/Qortal-Hub /tmp/hub
node kit/update-actions.mjs /tmp/hub && (cd kit && npm test && npm run check-page)
```

Meldet die Prüfseite im Hub Actions, die das Kit nicht kennt, ist es Zeit dafür.

## Hub 3.1.0 (Release vom 19.12.2026, Tag `v3.1.0`, d34becb)

- **Actions:** weiterhin 123. Dazu kommen `GO_WIDGET_INFO` und `GO_WIDGET_SET_SIZE`, die nur in einem Home-Widget antworten.
- **Home-Widgets** (`docs/home-widgets.md`): `APP` mit Tag `go-widget` und Kennung `go-widget-…`, gleicher Vertrag in Qortal GO.
  Nur lesen und Apps öffnen. Speicher ist je App-Name getrennt, ein Widget sieht also den lokalen Stand seiner App nur unter
  demselben Namen.
  Kit-Baustein: `QKit.widget`.
  - Größe: Nutzer ziehen Widgets frei. In der Widget-Leiste Zeilen von 40 px mit 12 px Abstand (2 bis 14 hoch, Start 386 × 248 px),
    als eigenes Fenster auf Home von etwa 120 × 80 px bis über die ganze Breite. Also jede Form zeichnen können.
  - Dasselbe Widget (Name + Kennung) geht nur einmal auf Home. Für zwei Plätze dieselbe Datei unter einer zweiten Kennung veröffentlichen
    (`QKit.widget.view`).
- **Offenen Tab wiederverwenden:** `OPEN_NEW_TAB` öffnet jedes Mal einen neuen Tab, außer mit `navigateIfAlreadyOpen: true`. Dann zeigt
  der Hub den offenen und schickt ihm `{action:'NAVIGATE_TO_PATH', path}`. Antwortet die App nicht binnen einer Sekunde mit
  `window.parent.postMessage({action:'NAVIGATION_SUCCESS', path}, '*')`, lädt der Hub den Tab unter diesem Pfad neu. Im Link gehört
  vor den Anker ein Schrägstrich (`qortal://APP/Name/#ziel`), sonst zählt der Anker zum Namen.
- **App-Seiten** (`docs/app-pages.md`): `JSON qhub_app_page_v1_APP`, Screenshots `IMAGE qhub_app_shots_v1_APP`, Bewertungen und Rezensionen.
- **App-Budgets** (`docs/app-budgets.md`): Freigabe ohne Dialog bis zu einem QORT-Betrag, nur für Ressourcen, die es noch nicht gibt.
