/* QSite – the small shared layer for landing pages (service WEBSITE) that lead into a Q-App.
 *
 * A landing page is opened in three places, and a plain link works in only one of them:
 *   - Hub / Go (`render`):   qortal:// must go through OPEN_NEW_TAB, https:// is blocked
 *   - public gateway:        the page gets a qortalRequest too, but nobody answers it; https:// is right
 *   - ordinary web server:   https:// is right
 * QSite decides once and wires every link. No dependencies, no storage, no request on load.
 */

const enc = encodeURIComponent;
/** Both addresses of an app, with an optional path inside it ('venue/cinema'). `hash` ('/create') replaces the path
 *  on the web only: a qortal:// link loses everything after "#" in the Hub. */
export function appLinks(name, path = '', hash = '') {
  const tail = String(path).replace(/^\/+/, '').split('/').filter(Boolean).map(enc).join('/');
  return {
    hub: 'qortal://APP/' + enc(name) + (tail ? '/' + tail : ''),
    web: 'https://qortal.link/app/' + enc(name) + '/' + (hash ? '#' + hash : tail),
  };
}

/* qortalRequest and _qdn… are lexical globals (const), so they are missing on window. */
const lexical = {
  request: () => (typeof qortalRequest === 'function' ? qortalRequest : null),
  context: () => (typeof _qdnContext === 'string' ? _qdnContext : ''),
  lang: () => (typeof _qdnLang === 'string' ? _qdnLang : ''),
};

/** Is the page shown by a Qortal UI that opens apps itself? A gateway is not, although it injects qortalRequest. */
export function inHub(env = lexical, loc = globalThis.location) {
  const c = env.context();
  if (c === 'gateway') return false;
  return c === 'render' || loc?.protocol === 'qortal:' || /\/render\/WEBSITE\//i.test(loc?.pathname || '') || !!env.request();
}

/** First supported language: the Hub's, then the browser's, then the fallback. */
export function pickLanguage(supported, fallback = 'en', env = lexical, nav = globalThis.navigator) {
  const wanted = [env.lang(), ...(nav?.languages || [nav?.language || ''])];
  for (const w of wanted) {
    const l = String(w || '').slice(0, 2).toLowerCase();
    if (supported.includes(l)) return l;
  }
  return fallback;
}

/** Ask the Hub to open a link in a new tab. Rejects when that cannot be confirmed. */
export async function openInHub(link, env = lexical, { timeout = 8000, wait = 100, tries = 20 } = {}) {
  for (let i = 0; !env.request() && i < tries; i++) await new Promise((r) => setTimeout(r, wait));
  const send = env.request();
  if (!send) throw Error('NO_BRIDGE');
  let timer;
  try {
    const r = await Promise.race([
      send({ action: 'OPEN_NEW_TAB', qortalLink: link }),
      new Promise((_, no) => { timer = setTimeout(() => no(Error('TIMEOUT')), timeout); }),
    ]);
    if (r === false || r?.error || r?.success === false) throw Error('OPEN_FAILED');
  } finally { clearTimeout(timer); }
}

/* ---- texts: the page is written in one language, the others come as { lang: { key: html } } ----
 * <h1 data-t="hero">Every name has an island</h1>            text (may contain markup from your own dictionary)
 * <input data-t-attr="placeholder:name_ph,aria-label:name">   attributes
 * Only pass your own strings. Visitor input never belongs in a dictionary. */
export function createTexts(dict, { base = 'en', root = document } = {}) {
  const attrs = (el) => el.dataset.tAttr.split(',').map((p) => p.split(':'));
  const own = { ...(dict[base] || {}) };
  for (const el of root.querySelectorAll('[data-t]')) own[el.dataset.t] ??= el.innerHTML;
  for (const el of root.querySelectorAll('[data-t-attr]')) for (const [a, k] of attrs(el)) own[k] ??= el.getAttribute(a);
  const all = { ...dict, [base]: own };
  let lang = base;
  const t = (key, vars) => {
    const s = all[lang]?.[key] ?? own[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
  };
  return {
    t,
    get lang() { return lang; },
    langs: [base, ...Object.keys(dict).filter((l) => l !== base)],
    missing: (l) => Object.keys(own).filter((k) => !(k in all[l])),
    set(l) {
      lang = all[l] ? l : base;
      const doc = root.documentElement;
      if (doc) doc.lang = lang;
      for (const el of root.querySelectorAll('[data-t]')) el.innerHTML = t(el.dataset.t);
      for (const el of root.querySelectorAll('[data-t-attr]')) for (const [a, k] of attrs(el)) el.setAttribute(a, t(k));
      if (own.title && doc) document.title = t('title');
    },
  };
}

const NOTICE = {
  en: ['The app did not report back. If no tab opened, use the direct link or search Apps for “{app}”.', 'Direct link', 'Close'],
  de: ['Die App hat sich nicht gemeldet. Falls kein Tab aufging, nimm den Direktlink oder suche unter Apps nach „{app}“.', 'Direktlink', 'Schließen'],
  es: ['La app no ha respondido. Si no se abrió ninguna pestaña, usa el enlace directo o busca «{app}» en Apps.', 'Enlace directo', 'Cerrar'],
};

/** Wire every <a data-open> (value = path inside the app, data-hash = hash route for the web, data-app = another app). A failed start shows a notice with the direct link. */
export function wireLinks(app, { root = document, lang = () => 'en', env = lexical, before } = {}) {
  let busy = false, box = null;
  const hub = () => inHub(env);
  const hide = () => { box?.remove(); box = null; };
  function notice(link) {
    hide();
    const [text, direct, close] = NOTICE[lang()] || NOTICE.en;
    box = document.createElement('aside');
    box.className = 'qs-notice';
    box.setAttribute('role', 'alert');
    const p = document.createElement('p'), a = document.createElement('a'), b = document.createElement('button');
    p.textContent = text.replace('{app}', app);
    // Only a second, deliberate click uses the host's own link handler: a late answer could otherwise open two tabs.
    a.href = link; a.textContent = direct;
    b.type = 'button'; b.textContent = close; b.onclick = hide;
    box.append(p, a, b);
    document.body.append(box);
  }
  async function click(e) {
    const a = e.currentTarget;
    e.stopPropagation(); // the host blocks https:// clicks at document level, also on gateways
    before?.(a);
    if (!hub()) return;
    e.preventDefault();
    if (busy) return;
    busy = true; hide();
    a.setAttribute('aria-busy', 'true');
    try { await openInHub(a.href, env); } catch { notice(a.href); } finally { busy = false; a.removeAttribute('aria-busy'); }
  }
  const wire = (a) => {
    const l = appLinks(a.dataset.app || app, a.dataset.open, a.dataset.hash);
    a.href = hub() ? l.hub : l.web;
    a.addEventListener('click', click);
  };
  root.querySelectorAll('a[data-open]').forEach(wire);
  return { wire, hub };
}

/** Links within the page. The node puts a <base> into the page, so a bare "#faq" could load another address. */
export function wireAnchors(root = document) {
  for (const a of root.querySelectorAll('a[href^="#"]')) a.addEventListener('click', (e) => {
    const target = document.getElementById(a.getAttribute('href').slice(1));
    e.preventDefault(); e.stopPropagation();
    if (!target) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  });
}
