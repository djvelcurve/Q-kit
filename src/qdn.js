/* ---- qdn.js ---- */
/* QDN data layer. A resource is name + service + identifier; the app prefix on the identifier is the convention
 * that lets an app find its own data again. QDN is permissionless: anyone can publish under your prefix with THEIR
 * name, so never assume origin and always validate content on the client. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;
  var cache = new Map();
  var MAX_IDENTIFIER = 64;

  /* ident('lot', id) -> '<prefix>lot_<id>'. Only characters that are safe in URLs and identifiers. */
  function ident() {
    var parts = Array.prototype.slice.call(arguments).map(function (p) { return String(p); });
    var id = K.config.prefix + parts.join('_');
    if (!/^[A-Za-z0-9_\-.]+$/.test(id)) throw K.error('INVALID', 'Identifier has unsupported characters: ' + id);
    if (id.length > MAX_IDENTIFIER) throw K.error('INVALID', 'Identifier longer than ' + MAX_IDENTIFIER + ' characters: ' + id);
    return id;
  }

  /* camelCase option -> Core API query parameter */
  var QUERY = {
    service: 'service', query: 'query', identifier: 'identifier', prefix: 'prefix', mode: 'mode',
    exactMatchNames: 'exactmatchnames', default: 'default', limit: 'limit', offset: 'offset', reverse: 'reverse',
    includeStatus: 'includestatus', includeMetadata: 'includemetadata', nameFilter: 'namefilter',
    followedOnly: 'followedonly', excludeBlocked: 'excludeblocked', before: 'before', after: 'after',
    title: 'title', description: 'description', keywords: 'keywords'
  };

  /* Search resources. Defaults to this app's prefix. Reads via the Core API, falls back to the bridge. */
  async function search(params) {
    var p = Object.assign({ mode: 'ALL', service: 'JSON', identifier: K.config.prefix, prefix: true, limit: 100, reverse: true }, params || {});
    var qs = [];
    Object.keys(p).forEach(function (k) {
      if (p[k] == null || k === 'names' || k === 'name') return;
      if (QUERY[k]) qs.push(QUERY[k] + '=' + U.enc(p[k]));
    });
    var names = p.names || (p.name ? [p.name] : []);
    names.forEach(function (n) { qs.push('name=' + U.enc(n)); });
    if (names.length && p.exactMatchNames == null) qs.push('exactmatchnames=true');
    try {
      var r = await B.api('/arbitrary/resources/search?' + qs.join('&'));
      return Array.isArray(r) ? r : [];
    } catch (e) {
      // Without a reachable API, and also when a public gateway times out or fails, the UI's own node may still answer.
      // A 4xx is a real answer about the query and is not retried.
      var clientError = e.code === 'HTTP' && e.status >= 400 && e.status < 500;
      if (!B.canWrite || clientError || B.mode === 'demo') throw e;
      var req = { action: 'SEARCH_QDN_RESOURCES' };
      Object.keys(p).forEach(function (k) { if (p[k] != null && k !== 'names' && k !== 'name') req[k] = p[k]; });
      if (names.length) { req.names = names; if (req.exactMatchNames == null) req.exactMatchNames = true; }
      var b = await B.request(req, 30000);
      return Array.isArray(b) ? b : [];
    }
  }

  function url(service, name, identifier, path) {
    var u = '/arbitrary/' + U.enc(service) + '/' + U.enc(name);
    if (identifier != null && identifier !== '') u += '/' + U.enc(identifier);
    if (path) u += '?filepath=' + U.enc(path);
    return u;
  }

  /* Fetch one resource. Returns parsed JSON for JSON content, text otherwise; null when missing.
   * opts.sig (the resource's latest signature / updated timestamp) makes the cache version-aware. */
  async function fetchOne(service, name, identifier, opts) {
    opts = opts || {};
    var key = service + '/' + String(name).toLowerCase() + '/' + identifier + '@' + (opts.sig || '');
    if (opts.sig && cache.has(key)) return cache.get(key);
    var d;
    try {
      d = await B.api(url(service, name, identifier), opts.timeout);
    } catch (e) {
      if (e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return null;
      if (e.code !== 'NO_API' || !B.canWrite) throw e;
      d = await B.request({ action: 'FETCH_QDN_RESOURCE', service: service, name: name, identifier: identifier }, opts.timeout || 60000);
    }
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { /* keep text */ } }
    if (opts.sig && d != null) cache.set(key, d);
    return d;
  }

  /* Fetch JSON and run it through a validator. validate(data, resource) returns the cleaned object or null.
   * Anything that fails validation is treated as if it did not exist. */
  async function read(resource, validate) {
    var d = await fetchOne(resource.service || 'JSON', resource.name, resource.identifier,
      { sig: resource.latestSignature || resource.updated || resource.created });
    if (!U.isObj(d) && !Array.isArray(d)) return null;
    if (!validate) return d;
    try { return validate(d, resource) || null; } catch (e) { return null; }
  }

  /* The common list pattern: search by prefix, fetch each, validate, drop the invalid. Order follows the search. */
  async function loadAll(params, validate, concurrency) {
    var found = await search(params);
    var items = await U.pool(found, concurrency || 6, async function (res) {
      var data = await read(res, validate);
      return data ? { resource: res, data: data } : null;
    });
    return items.filter(Boolean);
  }

  function resolveName(name) { return name || (K.identity ? K.identity.requireName() : null); }

  function toResource(r) {
    var out = {
      service: r.service || 'JSON',
      identifier: r.identifier,
      name: resolveName(r.name)
    };
    if (!out.name) throw K.error('NO_NAME', 'Publishing needs a registered name');
    if (!out.identifier) throw K.error('INVALID', 'Publishing needs an identifier');
    if (r.file) out.file = r.file;                                   // File/Blob: the Hub transports it natively, no base64 needed
    else if (r.data64) out.data64 = r.data64;
    else if (r.data !== undefined) out.data64 = U.b64utf8(typeof r.data === 'string' ? r.data : JSON.stringify(r.data));
    else throw K.error('INVALID', 'Nothing to publish (data, data64 or file)');
    ['filename', 'title', 'description', 'category', 'tags', 'tag1', 'tag2', 'tag3', 'tag4', 'tag5',
      'encrypt', 'publicKeys', 'appFee', 'appFeeRecipient', 'disableEncrypt'].forEach(function (k) {
      if (r[k] !== undefined) out[k] = r[k];
    });
    return out;
  }

  /* Publish or update one resource. Update = publish again with the same name/service/identifier.
   * The user confirms in a dialog; the promise resolves after the transaction is submitted. */
  async function publish(r) {
    var res = toResource(r);
    var out = await B.request(Object.assign({ action: 'PUBLISH_QDN_RESOURCE' }, res));
    K.emit('published', { resources: [res] });
    return out;
  }

  /* Several resources with one confirmation (e.g. images plus the JSON that references them). */
  async function publishMany(list) {
    var resources = list.map(toResource);
    var out = await B.request({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources: resources });
    K.emit('published', { resources: resources });
    return out;
  }

  /* Availability of a resource on this node (PUBLISHED, DOWNLOADING, READY, ...). New content is often
   * hosted by few nodes, so UIs should show progress instead of an error. */
  async function status(service, name, identifier) {
    try {
      return await B.api('/arbitrary/resource/status/' + U.enc(service) + '/' + U.enc(name) + (identifier ? '/' + U.enc(identifier) : ''));
    } catch (e) {
      if (e.code !== 'NO_API' || !B.canWrite) throw e;
      return B.request({ action: 'GET_QDN_RESOURCE_STATUS', service: service, name: name, identifier: identifier }, 30000);
    }
  }

  /* Per-user app data under the active name: cloud saves, settings, backups recognised on any device. */
  function saveMine(key, data, extra) {
    return publish(Object.assign({ service: 'JSON', identifier: ident(key), data: data }, extra || {}));
  }
  async function loadMine(key, validate) {
    var name = resolveName();
    var d = await fetchOne('JSON', name, ident(key), {});
    if (d == null) return null;
    if (!validate) return d;
    try { return validate(d) || null; } catch (e) { return null; }
  }

  K.qdn = {
    ident: ident, search: search, url: url, fetch: fetchOne, read: read, loadAll: loadAll,
    publish: publish, publishMany: publishMany, status: status, saveMine: saveMine, loadMine: loadMine,
    clearCache: function () { cache.clear(); },
    MAX_IDENTIFIER: MAX_IDENTIFIER
  };
})(QKit);
