# QSite – landing pages that lead into a Q-App

A page published as `WEBSITE` is opened in a Hub, on a public gateway or on an ordinary server, and a plain link to the
app works in only one of them. `qsite.mjs` (ES module, no dependencies, no storage, no request on load) handles that.

```html
<h1 data-t="h1">Every name has an island</h1>
<a data-open href="https://qortal.link/app/My%20App/" data-t="go">Open My App</a>
<a data-open="venue/cinema" href="…">Enter the cinema</a>          <!-- a path inside the app -->
<a data-open="projects" data-hash="/create" href="…">Start one</a>  <!-- hash route on the web, path in the Hub -->
```

```js
import { createTexts, pickLanguage, wireLinks, wireAnchors } from './qsite.mjs';
const texts = createTexts({ de: { h1: '…', go: '…' }, es: { … } });   // English is read from the page itself
wireLinks('My App', { lang: () => texts.lang });
wireAnchors();                                                        // "#faq" despite the <base> a node inserts
texts.set(pickLanguage(texts.langs));                                 // Hub language, then browser, then English
```

| Export | What it does |
|---|---|
| `appLinks(name, path, hash)` | `{ hub: 'qortal://APP/…', web: 'https://qortal.link/app/…' }` |
| `inHub()` | true in Hub and Go, false on gateways, which inject `qortalRequest` without answering it |
| `openInHub(link)` | `OPEN_NEW_TAB`, rejects with `NO_BRIDGE`, `TIMEOUT` or `OPEN_FAILED` |
| `wireLinks(app, options)` | wires every `a[data-open]`; one tab per double click; if opening can’t be confirmed, a notice (`.qs-notice`, style it yourself) offers the direct link. `before(a)` runs first |
| `createTexts(dict, options)` | `data-t`, `data-t-attr="placeholder:key"`, `t(key, vars)`, `set(lang)`, `missing(lang)`. Texts are inserted as HTML: never pass visitor input |
| `pickLanguage(list, fallback)`, `wireAnchors()` | see above |

Tests: `node --test test/site.test.cjs`.
