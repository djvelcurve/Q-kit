// Thin client for the Torq Standard (tqc1 comments, tqe1 link cards) on top of the
// unchanged reference modules. Plain ES module without dependencies, for apps with a bundler
// (Vite, Rollup) – the reference modules stay as Torq ships them, this file holds the glue:
//   reading a thread through the Core API (works without the Hub bridge, also on a gateway),
//   building the qortalRequest payloads for writing, editing and deleting a comment,
//   and the request that publishes an app's link-card manifest.
// Nothing here publishes on its own: callers hand the payloads to qortalRequest, where the
// user confirms as usual.
import {
  threadKey, nameKey, buildDescription, buildBody, buildSubjectRecord, commentIdentifier,
  newCommentId, buildTree, deletedDescription, DELETED_DATA64, bodyGoesOnChain,
} from './torq-standard-comments.mjs';
import { parseManifest, MANIFEST_SERVICE, MANIFEST_IDENTIFIER } from './torq-standard-embeds.mjs';

export const COMMENT_TEXT_MAX = 2000; // an app choice, not part of the standard

export function utf8ToBase64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Core API search for a whole thread (section 7). */
export function threadSearchUrl(S) {
  return `/arbitrary/resources/search?service=COMMENT&identifier=${encodeURIComponent(`tqc1-${S}-`)}` +
    '&prefix=true&mode=ALL&includemetadata=true&excludeblocked=true&limit=0';
}

/** "@name" and "@{name with space}" in a text, as Torq writes mentions. At most three. */
export function mentionedNames(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/@\{([^}\n]{1,40})\}|@([\p{L}\p{N}_.-]{1,40})/gu)) {
    const name = (m[1] || m[2]).trim();
    if (name && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
    if (out.length === 3) break;
  }
  return out;
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function readBody(fetchFn, node) {
  try {
    const res = await fetchFn(`/arbitrary/COMMENT/${encodeURIComponent(node.name)}/${encodeURIComponent(node.identifier)}`);
    if (!res.ok) return;
    const raw = await res.text();
    let body = null;
    try { body = JSON.parse(raw); } catch { body = null; }
    if (body && typeof body.text === 'string') {
      node.text = body.text;
      node.media = Array.isArray(body.media) ? body.media : [];
    }
  } catch {
    /* keep the description's text; a body that has not arrived is not an error */
  }
}

/**
 * One thread: one search, then bodies only where the description says so (section 7).
 * owner: the subject's publisher (applies their -owner record). fetchFn defaults to fetch.
 */
export async function readThread(subject, { owner = null, fetchFn = globalThis.fetch, bodies = true } = {}) {
  const S = await threadKey(subject);
  const rows = await getJson(fetchFn, threadSearchUrl(S));
  const tree = buildTree(Array.isArray(rows) ? rows : [], S, { owner });
  if (bodies) {
    const pending = [];
    const walk = (nodes) => nodes.forEach((n) => { if (n.needsBody) pending.push(n); walk(n.replies || []); });
    walk(tree.comments);
    await Promise.all(pending.slice(0, 50).map((n) => readBody(fetchFn, n)));
  }
  return { S, subject, ...tree };
}

/** Number of comments in a thread that aren't deleted (section 12). */
export async function countThread(subject, { fetchFn = globalThis.fetch } = {}) {
  const S = await threadKey(subject);
  const rows = await getJson(fetchFn, threadSearchUrl(S));
  return buildTree(Array.isArray(rows) ? rows : [], S).count;
}

/**
 * PUBLISH_MULTIPLE_QDN_RESOURCES payload for a new comment (sections 4, 5, 6, 8).
 * parent: null for a comment on the subject, or { C, name } of the comment it answers.
 * subjectOwner: the subject's publisher, who gets the ~r:~ alert for top-level comments.
 */
export async function commentRequest({ myName, subject, text, parent = null, subjectOwner = null, hasSubjectRecord = false, tags = [] }) {
  if (!myName) throw new Error('A registered name is needed to comment');
  const clean = String(text ?? '').trim();
  if (!clean) throw new Error('Empty comment');
  const S = await threadKey(subject);
  const answersName = parent ? parent.name : subjectOwner;
  const mentionKeys = await Promise.all(
    mentionedNames(clean).filter((n) => n.toLowerCase() !== String(myName).toLowerCase()).map(nameKey),
  );
  const identifier = commentIdentifier(S, parent ? parent.C : '0', newCommentId());
  const body = buildBody({ text: clean });
  const resources = [{
    service: 'COMMENT',
    name: myName,
    identifier,
    data64: utf8ToBase64(body),
    description: buildDescription({
      answersKey: answersName ? await nameKey(answersName) : null,
      mentionKeys,
      tags,
      text: clean,
    }),
  }];
  if (!hasSubjectRecord) {
    const record = buildSubjectRecord(subject, S);
    resources.push({ service: 'COMMENT', name: myName, identifier: record.identifier, data64: utf8ToBase64(record.body), description: record.description });
  }
  return { action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources, identifier, onChain: bodyGoesOnChain(body) };
}

/** Edit: same identifier, new body with `edited`, new description (section 8). */
export async function editRequest({ myName, identifier, text, answersName = null }) {
  const clean = String(text ?? '').trim();
  return {
    action: 'PUBLISH_QDN_RESOURCE',
    service: 'COMMENT',
    name: myName,
    identifier,
    data64: utf8ToBase64(buildBody({ text: clean, edited: Date.now() })),
    description: buildDescription({ answersKey: answersName ? await nameKey(answersName) : null, text: clean }),
  };
}

/** Delete: one byte and ~tqc1~~x~ under the same identifier (section 8). */
export function deleteRequest({ myName, identifier }) {
  return { action: 'PUBLISH_QDN_RESOURCE', service: 'COMMENT', name: myName, identifier, data64: DELETED_DATA64, description: deletedDescription() };
}

/** True while the body for this text would be stored on the chain (comment box, section 9). */
export function fitsOnChain(text) {
  return bodyGoesOnChain(buildBody({ text }));
}

/** PUBLISH_QDN_RESOURCE payload for an app's link-card manifest (Embeds, section 2). */
export function manifestRequest(appName, manifest) {
  if (!parseManifest(manifest)) throw new Error('Not a tqe1 manifest');
  return {
    action: 'PUBLISH_QDN_RESOURCE',
    service: MANIFEST_SERVICE,
    name: appName,
    identifier: MANIFEST_IDENTIFIER,
    data64: utf8ToBase64(JSON.stringify(manifest)),
  };
}

/** The manifest currently published under a name, or null. */
export async function readManifest(appName, { fetchFn = globalThis.fetch } = {}) {
  try {
    const res = await fetchFn(`/arbitrary/${MANIFEST_SERVICE}/${encodeURIComponent(appName)}/${MANIFEST_IDENTIFIER}`);
    if (!res.ok) return null;
    return parseManifest(await res.text());
  } catch {
    return null;
  }
}
