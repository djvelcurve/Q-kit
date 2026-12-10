// Reference helpers for "Torq Standard: Comments v1" (tqc1).
// Plain ES module: works in Q-Apps (browser) and in Node 18+ (global WebCrypto).
const enc = new TextEncoder();
const bytes = (text) => enc.encode(text).length;
export const DESCRIPTION_MAX_BYTES = 240;
export const ON_CHAIN_MAX_BYTES = 239;
export const START_BYTES = 160; // how much of a long text the description keeps
export const SUBJECT_MAX_BYTES = 200;
export const DELETED_DATA64 = 'RA=='; // one byte, "D": Core lists it as size 32
const MAX_MENTIONS = 3;
const MAX_TAGS = 3;
const MAX_TAG_BYTES = 24;

async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const lowerName = (name) => String(name ?? '').trim().toLowerCase();
const ownIdentifier = (identifier) =>
  typeof identifier === 'string' && identifier.trim() !== '' && identifier !== 'default'
    ? identifier
    : null;

/** The thing a thread is about. A QDN subject is the text Hub hashes for app reviews. */
export const subjects = {
  qdn: (service, name, identifier) => {
    const id = ownIdentifier(identifier);
    return `${String(service).toUpperCase()}:${lowerName(name)}${id ? `\n${id}` : ''}`;
  },
  tx: (signature) => `tx:${signature}`,
  block: (height) => `block:${height}`,
  address: (address) => `address:${address}`,
  name: (name) => `name:${lowerName(name)}`,
  group: (groupId) => `group:${groupId}`,
  app: (appName, key) => `app:${lowerName(appName)}:${key}`,
};

/**
 * A subject from a template or typed by hand, put in the form of section 2. Lower-case kinds
 * (tx, block, address, group, name, app) are kinds; anything else is a QDN service.
 */
export function normalizeSubject(raw) {
  const m = /^([A-Za-z_]+):([\s\S]*)$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const [, kind, rest] = m;
  if (['tx', 'block', 'address', 'group'].includes(kind)) return rest.trim() ? `${kind}:${rest.trim()}` : null;
  if (kind === 'name') return rest.trim() ? subjects.name(rest) : null;
  if (kind === 'app') {
    const colon = rest.indexOf(':');
    return colon > 0 && rest.slice(colon + 1) ? subjects.app(rest.slice(0, colon), rest.slice(colon + 1)) : null;
  }
  const nl = rest.indexOf('\n');
  const name = nl === -1 ? rest : rest.slice(0, nl);
  return name.trim() ? subjects.qdn(kind, name, nl === -1 ? null : rest.slice(nl + 1)) : null;
}

export const threadKey = async (subject) => (await sha256hex(subject)).slice(0, 16);
export const nameKey = async (name) => (await sha256hex(lowerName(name))).slice(0, 16);
/** P for an answer to a comment in another format (an older Torq reply, a Q-Tube comment). */
export const foreignParentKey = async (service, name, identifier) =>
  (await sha256hex(subjects.qdn(service, name, identifier))).slice(0, 12);

/** 12 random characters from a-z0-9, without modulo bias. */
export function newCommentId() {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const out = [];
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 252 && out.length < 12) out.push(abc[b % 36]);
    }
  }
  return out.join('');
}

export const commentIdentifier = (S, P, C) => `tqc1-${S}-${P || '0'}-${C}`;
export const ownerIdentifier = (S) => `tqc1-${S}-owner`;
export const subjectIdentifier = (S) => `tqc1-${S}-subject`;
const ID_RE = /^tqc1-([0-9a-f]{16})-(0|[a-z0-9]{12})-([a-z0-9]{12})$/;
export function parseIdentifier(identifier) {
  const m = ID_RE.exec(identifier || '');
  return m ? { S: m[1], P: m[2], C: m[3] } : null;
}

function cutToBytes(text, maxBytes) {
  let out = '';
  let used = 0;
  for (const ch of text) {
    const size = bytes(ch);
    if (used + size > maxBytes) return { text: out, cut: true };
    out += ch;
    used += size;
  }
  return { text: out, cut: false };
}

/** Cut at a whole character; step back to a space if one is near, so no word is cut in two. */
function startOf(text, maxBytes) {
  const { text: start, cut } = cutToBytes(text, maxBytes);
  if (!cut) return start;
  const space = start.search(/\s\S*$/);
  return space > 0 && bytes(start.slice(space)) <= 24 ? start.slice(0, space) : start;
}

/** A hashtag as a token value: no '#', lower case, no '~' or spaces, at most 24 bytes. */
export function tagToken(raw) {
  const tag = String(raw ?? '').trim().replace(/^#+/, '').toLowerCase().replace(/[~\s]+/g, '');
  return tag && bytes(tag) <= MAX_TAG_BYTES ? tag : null;
}

// Keywords: which words a writer picks is up to the writer. Readers never show them and
// searches only look for words, so apps don't have to agree. This is the rule Torq uses.
const COMMON_WORDS = new Set(
  `a about above after again against all also am an and any are aren as at be because been before
  being below between both but by can could did didn do does doesn doing don done down during each else
  even ever every few for from further get gets got had has hasn have haven having he her here hers
  herself him himself his how i if in into is isn it its itself just let lets like ll me more most much
  must my myself no nor not now of off on once one only or other our ours ourselves out over own re
  really same she should so some still such than that thats the their theirs them themselves then there
  theres these they this those through to too under until up us very was wasn we were weren what when
  where which while who whom why will with won would yes yet you your yours yourself yourselves ve im ive
  id youre cant dont wont isnt yeah lol okay ok thanks thank please https http www com org net html htm utm`
    .split(/\s+/)
    .filter(Boolean),
);
const DENSE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const isKeyword = (word) => {
  if (!word || COMMON_WORDS.has(word)) return false;
  if (/^\d+$/.test(word)) return word.length >= 4;
  return [...word].length >= (DENSE_SCRIPT.test(word) ? 2 : 3);
};
function wordsOf(text) {
  const segments =
    typeof Intl !== 'undefined' && Intl.Segmenter
      ? [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)]
          .filter((s) => s.isWordLike)
          .map((s) => s.segment)
      : text.match(/[\p{L}\p{M}\p{N}'’._]+/gu) || [];
  const found = new Map();
  for (const segment of segments) {
    for (const part of segment.split(/['’._]+/)) {
      const word = part.toLowerCase();
      if (!isKeyword(word)) continue;
      const entry = found.get(word) || { n: 0, at: found.size };
      entry.n += 1;
      found.set(word, entry);
    }
  }
  return found;
}

/**
 * Words from the text that search can't see yet, most frequent first, then longest, within maxBytes.
 * Search matches "contains", so a word inside another picked word or inside `searchable` is skipped.
 */
export function pickKeywords(text, searchable, maxBytes) {
  if (maxBytes <= 0) return '';
  const seen = String(searchable ?? '').toLowerCase();
  const found = wordsOf(String(text ?? ''));
  let words = [...found.keys()].filter((w) => !seen.includes(w));
  words = words.filter((w) => !words.some((other) => other !== w && other.includes(w)));
  words.sort(
    (a, b) => found.get(b).n - found.get(a).n || bytes(b) - bytes(a) || found.get(a).at - found.get(b).at,
  );
  const out = [];
  let used = 0;
  for (const word of words) {
    const cost = bytes(word) + (out.length ? 1 : 0);
    if (used + cost <= maxBytes) {
      out.push(word);
      used += cost;
    }
  }
  return out.join(' ');
}

/**
 * First line: tokens. Then a line break and the text. A text that doesn't fit keeps its first
 * 160 bytes or so, and the rest of the 240 bytes holds keywords from the remainder (~k:…~).
 */
export function buildDescription({ answersKey, mentionKeys = [], tags = [], hasMedia = false, text = '' }) {
  const tokens = ['~tqc1~'];
  if (answersKey) tokens.push(`~r:${answersKey}~`);
  for (const key of mentionKeys.slice(0, MAX_MENTIONS)) tokens.push(`~@:${key}~`);
  for (const tag of tags.map(tagToken).filter(Boolean).slice(0, MAX_TAGS)) tokens.push(`~t:${tag}~`);
  if (hasMedia) tokens.push('~m~');
  const body = String(text ?? '').trim();
  const head = tokens.join('');
  if (bytes(head) + 1 + bytes(body) <= DESCRIPTION_MAX_BYTES) return body ? `${head}\n${body}` : head;
  const cutHead = `${head}~+~`;
  const room = DESCRIPTION_MAX_BYTES - bytes(cutHead) - 1;
  const start = startOf(body, Math.min(START_BYTES, room));
  const keywords = pickKeywords(body, `${cutHead}\n${start}`, room - bytes(start) - 4); // 4: ~k: and ~
  if (!keywords) return `${cutHead}\n${startOf(body, room)}`;
  return `${cutHead}~k:${keywords}~\n${start}`;
}

export const deletedDescription = () => '~tqc1~~x~';

/** Tokens are read from the first line only; the text may hold anything. */
export function parseDescription(description) {
  const value = typeof description === 'string' ? description : '';
  if (!value.startsWith('~tqc1~')) return null;
  const nl = value.indexOf('\n');
  const head = nl === -1 ? value : value.slice(0, nl);
  const tokens = head.match(/~[^~]+~/g) || [];
  const values = (prefix) =>
    tokens.filter((t) => t.startsWith(`~${prefix}`)).map((t) => t.slice(prefix.length + 1, -1));
  return {
    answers: values('r:')[0] || null,
    mentions: values('@:'),
    tags: values('t:'),
    keywords: (values('k:')[0] || '').split(' ').filter(Boolean),
    hasMedia: tokens.includes('~m~'),
    more: tokens.includes('~+~'),
    deleted: tokens.includes('~x~'),
    subjectRecord: tokens.includes('~s~'),
    hidden: values('h:'),
    pinned: values('pin:'),
    locked: tokens.includes('~lock~'),
    text: nl === -1 ? '' : value.slice(nl + 1),
  };
}

/** The body: as small as possible, so short comments go on the chain itself. */
export function buildBody({ text, parent, media, edited, extras }) {
  return JSON.stringify({
    tqc: 1,
    text: String(text ?? '').trim(),
    ...(parent ? { parent } : {}),
    ...(media?.length ? { media } : {}),
    ...(edited ? { edited } : {}),
    ...(extras || {}),
  });
}

/** True when Core will keep this body inside the transaction (on the chain). */
export const bodyGoesOnChain = (body) => bytes(body) <= ON_CHAIN_MAX_BYTES;

/** The thread's subject record: lets anyone who finds a comment learn what it is about. */
export function buildSubjectRecord(subject, S) {
  if (bytes(subject) > SUBJECT_MAX_BYTES) throw new Error('Subject over 200 bytes');
  return {
    identifier: subjectIdentifier(S),
    description: `~tqc1~~s~\n${subject}`,
    body: JSON.stringify({ tqc: 1, subject }),
  };
}

/** The subject from a thread's rows, checked against S. Any name's record will do. */
export async function subjectFromRows(rows, S) {
  for (const row of rows) {
    if (row.identifier !== subjectIdentifier(S)) continue;
    const meta = parseDescription(row.metadata?.description);
    if (meta?.subjectRecord && meta.text && (await threadKey(meta.text)) === S) return meta.text;
  }
  return null; // none yet, or its metadata hasn't arrived: read the body ({"tqc":1,"subject":…})
}

/** SEARCH_QDN_RESOURCES for a whole thread (every level, the owner's and subject records too). */
export const threadSearch = (S) => ({
  action: 'SEARCH_QDN_RESOURCES',
  service: 'COMMENT',
  identifier: `tqc1-${S}-`,
  prefix: true,
  mode: 'ALL',
  includeMetadata: true,
  excludeBlocked: true,
  limit: 0,
});

/**
 * Turn one thread search into a tree.
 * rows: search results with metadata. owner: the subject's publisher name, if any.
 * foreignParents: optional Map of foreignParentKey -> comment of another format.
 */
export function buildTree(rows, S, { owner = null, foreignParents = null } = {}) {
  const prefix = `tqc1-${S}-`;
  let ownerRecord = null;
  let hasSubjectRecord = false;
  const byC = new Map();
  const nodes = [];
  for (const row of [...rows].sort((a, b) => (a.created || 0) - (b.created || 0))) {
    const identifier = row.identifier || '';
    if (!identifier.startsWith(prefix)) continue; // searches ignore case; identifiers don't
    if (identifier === subjectIdentifier(S)) {
      hasSubjectRecord = true;
      continue;
    }
    if (identifier === ownerIdentifier(S)) {
      if (owner && lowerName(row.name) === lowerName(owner)) ownerRecord = parseDescription(row.metadata?.description);
      continue;
    }
    const id = parseIdentifier(identifier);
    if (!id) continue;
    const meta = parseDescription(row.metadata?.description);
    const deleted = (row.size ?? Infinity) <= 32 || Boolean(meta?.deleted);
    const node = {
      name: row.name,
      identifier,
      ...id,
      created: row.created,
      updated: row.updated ?? null,
      deleted,
      onChain: (row.size ?? Infinity) <= 256,
      text: deleted ? '' : meta?.text ?? null,
      needsBody: !deleted && (!meta || meta.more || meta.hasMedia),
      replies: [],
    };
    if (!byC.has(id.C)) byC.set(id.C, node); // the earliest comment owns its id
    nodes.push(node);
  }
  const top = [];
  const order = new Map(nodes.map((node, i) => [node, i]));
  for (const node of nodes) {
    const own = node.P === '0' ? null : byC.get(node.P);
    const foreign = node.P === '0' || own ? null : foreignParents?.get(node.P);
    // Only under an earlier comment, so two answers can't hide each other.
    if (own && order.get(own) < order.get(node)) (own.replies ||= []).push(node);
    else if (foreign) (foreign.replies ||= []).push(node);
    else top.push(node); // on the subject, or its parent is gone
  }
  const hidden = new Set(ownerRecord?.hidden || []);
  for (const node of nodes) node.hiddenByOwner = hidden.has(node.C);
  return {
    comments: top,
    count: nodes.filter((n) => !n.deleted).length,
    hasSubjectRecord,
    pinned: ownerRecord?.pinned || [],
    locked: Boolean(ownerRecord?.locked),
  };
}
