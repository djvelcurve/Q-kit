// Reference helpers for "Torq Standard: Embeds v1" (tqe1). Plain ES module.
import { normalizeSubject, subjects } from './torq-standard-comments.mjs';

export const MANIFEST_SERVICE = 'JSON';
export const MANIFEST_IDENTIFIER = 'tqe1';
export const CARD_KINDS = ['video', 'audio', 'image', 'article', 'product', 'profile', 'event', 'item'];
const LIMITS = { title: 120, text: 300, kicker: 40, badge: 24, author: 40 };
const IMAGE_SERVICES = new Set(['IMAGE', 'THUMBNAIL']);

/**
 * `qortal://APP/{app}/{path}` or `qortal://WEBSITE/{name}/{path}` ->
 * { service, app, segments }, or null for other links.
 */
export function parseAppLink(link) {
  const m = /^qortal:\/\/(APP|WEBSITE)\/([^/?#]+)\/?([^?#]*)/i.exec(String(link ?? '').trim());
  if (!m) return null;
  const decode = (s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  return {
    service: m[1].toUpperCase(),
    app: decode(m[2]),
    segments: m[3].split('/').filter(Boolean).map(decode),
  };
}

/** A route with `service` set speaks only for that kind of link. */
const routeServes = (route, service) =>
  !service || typeof route.service !== 'string' || ['', service].includes(route.service.trim().toUpperCase());

/** A manifest's routes, keeping only well-formed ones; null when it isn't a tqe1 manifest. */
export function parseManifest(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || value.tqe !== 1 || !Array.isArray(value.routes)) return null;
  const routes = value.routes.filter(
    (r) => r && typeof r.path === 'string' && (!r.resource || typeof r.resource === 'object'),
  );
  return { routes };
}

const decodeSegment = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
const pathSegments = (path) => path.split('/').filter(Boolean).map(decodeSegment);

/** The first route matching the link's segments, with its variables. Pass the link's service to skip routes kept to the other kind. */
export function matchRoute(routes, segments, service) {
  for (const route of routes) {
    if (!routeServes(route, service)) continue;
    const pattern = pathSegments(route.path);
    const vars = {};
    let ok = true;
    for (let i = 0; i < pattern.length && ok; i += 1) {
      const p = pattern[i];
      const rest = /^\{(\w+)\*\}$/.exec(p);
      if (rest && i === pattern.length - 1) {
        // A last {var*} takes the rest of the path, one segment or more;
        // too short a path tries the next route.
        if (segments.length <= i) {
          ok = false;
          break;
        }
        vars[rest[1]] = segments.slice(i).join('/');
        return { route, vars };
      }
      const one = /^\{(\w+)\}$/.exec(p);
      if (i >= segments.length) ok = false;
      else if (one) vars[one[1]] = segments[i];
      else if (p !== segments[i]) ok = false;
    }
    if (ok && pattern.length === segments.length) return { route, vars };
  }
  return null;
}

/** "{id}_metadata" with { id: 'abc' } -> "abc_metadata". Unknown variables leave the template unusable. */
export function fillTemplate(template, vars) {
  if (typeof template !== 'string') return null;
  let missing = false;
  const out = template.replace(/\{(\w+)\}/g, (_, key) => {
    if (vars[key] === undefined) missing = true;
    return vars[key] ?? '';
  });
  return missing ? null : out;
}

/** The resource a route points at: service, name and the identifiers to try in order. */
export function routeResource(route, vars) {
  const r = route.resource;
  if (!r) return null;
  const service = fillTemplate(r.service, vars);
  const name = fillTemplate(r.name, vars);
  const ids = (Array.isArray(r.identifier) ? r.identifier : [r.identifier ?? 'default'])
    .map((t) => fillTemplate(t, vars))
    .filter(Boolean);
  return service && name && ids.length ? { service: service.toUpperCase(), name, identifiers: ids } : null;
}

function jsonPath(json, path) {
  let value = json;
  for (const key of path.slice(2).split('.').filter(Boolean)) {
    if (value === null || typeof value !== 'object') return undefined;
    value = value[/^\d+$/.test(key) && Array.isArray(value) ? Number(key) : key];
  }
  return value;
}

/** A field value from "$.path" in the resource's JSON, or a template of route variables. */
export function readField(spec, json, vars) {
  if (typeof spec !== 'string') return undefined;
  return spec.startsWith('$.') ? jsonPath(json, spec) : fillTemplate(spec, vars) ?? undefined;
}

/** Pictures only from Qortal: data URLs of common types, or IMAGE/THUMBNAIL resources. */
export function isAllowedImage(value) {
  if (typeof value !== 'string') return false;
  if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return true;
  const m = /^qortal:\/\/([A-Z_]+)\/[^/]+\/[^/]+/.exec(value);
  return Boolean(m && IMAGE_SERVICES.has(m[1]));
}

const clip = (value, max) => {
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

/**
 * The card for a matched route. json: the resource's JSON (or null), metadata: its QDN
 * metadata ({ title, description }), thumbnail: a THUMBNAIL link that exists, if any.
 */
export function buildCard(route, vars, { json = null, metadata = null, thumbnail = null, name = null } = {}) {
  const fields = route.fields || {};
  const text = (key) => {
    const value = readField(fields[key], json, vars);
    return typeof value === 'string' && value.trim() ? clip(value, LIMITS[key]) : null;
  };
  const image = readField(fields.image, json, vars);
  const duration = Number(readField(fields.duration, json, vars));
  return {
    kind: CARD_KINDS.includes(route.card) ? route.card : 'item',
    title: text('title') || (metadata?.title ? clip(metadata.title, LIMITS.title) : null),
    text: text('text') || (metadata?.description ? clip(metadata.description, LIMITS.text) : null),
    image: isAllowedImage(image) ? image : thumbnail,
    kicker: text('kicker'),
    badge: text('badge'),
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
    author: text('author') || name,
  };
}

/** The comment thread's subject (Comments standard, section 2), or null. */
export function commentsSubject(route, vars, resource) {
  if (route.comments === true) {
    return resource ? subjects.qdn(resource.service, resource.name, resource.identifier) : null;
  }
  return typeof route.comments === 'string' ? normalizeSubject(fillTemplate(route.comments, vars)) : null;
}
