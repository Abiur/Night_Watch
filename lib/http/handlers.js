'use strict';
// SINGLE source of truth for every /api route, CORS, JSON parsing, 404/405. Used by server.js (Render/Docker)
// and by every api/*.js (Vercel) so both hosts run byte-identical routing code.
const crypto = require('crypto');
const engine = require('../core/engine'), extra = require('./extra'), store = require('../infra/store');
const { compileRuleText } = require('../core/compiler');

const MAX_BODY = 2 * 1024 * 1024;
// Small bounded LRU-like cache: deterministic compilation output is keyed by exact rule text.
const AST_CACHE = new Map(), AST_CACHE_MAX = 256;
function cachedCompile(text) { const key = crypto.createHash('sha256').update(text).digest('hex'); if (AST_CACHE.has(key)) { const v = AST_CACHE.get(key); AST_CACHE.delete(key); AST_CACHE.set(key, v); return JSON.parse(v); } const result = compileRuleText(text); AST_CACHE.set(key, JSON.stringify(result)); if (AST_CACHE.size > AST_CACHE_MAX) AST_CACHE.delete(AST_CACHE.keys().next().value); return result; }
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type,x-debug,x-reset-token,authorization',
  'access-control-allow-methods': 'GET,HEAD,POST,OPTIONS',
  'access-control-max-age': '86400',
};
const cors = (res) => { for (const k in CORS) res.setHeader(k, CORS[k]); };
const send = (res, status, obj) => {
  res.statusCode = status; res.setHeader('content-type', 'application/json');
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
};

function readBody(req) {
  if (req.body !== undefined && req.readableEnded) return Promise.resolve(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
  return new Promise((resolve) => {
    const chunks = []; let n = 0, dead = false;
    req.on('data', (c) => { if (dead) return; n += c.length; if (n > MAX_BODY) { dead = true; chunks.length = 0; resolve(null); } else chunks.push(c); });
    req.on('end', () => { if (!dead) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', () => { if (!dead) { dead = true; resolve(''); } });
  });
}

const pathOf = (url) => { try { return new URL(url || '/', 'http://x').pathname; } catch (e) { return '/'; } };
const ALIAS = new Map([['/health', 'health'], ['/decide', 'decide']]);
const nameOf = (p) => { if (ALIAS.has(p)) return ALIAS.get(p); const m = /^\/api\/([^/]+)\/?$/.exec(p); return m ? m[1] : null; };
const isApi = (p) => nameOf(p) !== null || p === '/api' || p.startsWith('/api/');
const isDebug = (req, u) => u.searchParams.get('debug') === 'true' || String((req.headers || {})['x-debug'] || '').toLowerCase() === 'true';

function tokenOk(req, u) {
  const want = process.env.RESET_TOKEN; if (!want) return true;
  const h = req.headers || {};
  const got = String(h['x-reset-token'] || ((/^Bearer\s+(.+)$/i.exec(h.authorization || '') || [])[1]) || u.searchParams.get('token') || '');
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const ROUTES = new Map([
  ['health', { m: ['GET', 'HEAD'], fn: async (req, res) => send(res, 200, '{"status":"ok"}') }],
  ['compile', { m: ['POST'], fn: async (req, res) => {
    const raw = await readBody(req);
    try {
      if (raw === null || typeof raw !== 'string') throw new Error('body');
      const j = JSON.parse(raw);
      if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.text !== 'string') throw new Error('bad');
      return send(res, 200, cachedCompile(j.text));
    } catch (e) { return send(res, 400, { error: 'bad request' }); }
  } }],
  ['decide', { m: ['POST'], fn: async (req, res, u) => {
    const raw = await readBody(req); if (raw === null || typeof raw !== 'string') return send(res, 400, { error: 'MALFORMED_JSON' });
    const r = await extra.decide(raw, isDebug(req, u)); return send(res, r.status, r.body);
  } }],
  ['batch', { m: ['POST'], fn: async (req, res, u) => {
    const raw = await readBody(req); if (raw === null || typeof raw !== 'string') return send(res, 400, { error: 'MALFORMED_JSON' });
    const r = await extra.batch(raw, isDebug(req, u)); return send(res, r.status, r.body);
  } }],
  ['state', { m: ['GET', 'HEAD'], fn: async (req, res) => { const r = extra.state(); return send(res, r.status, r.body); } }],
  ['reset', { m: ['POST'], fn: async (req, res, u) => {
    if (!tokenOk(req, u)) return send(res, 401, { error: 'UNAUTHORIZED' });
    const r = extra.reset(); await store.clear(); return send(res, r.status, r.body);
  } }],
]);

// forced: route name when called from api/<name>.js; '__404__' from api/notfound.js; undefined -> derive from URL (server.js)
async function dispatch(req, res, forced) {
  try {
    cors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    const u = new URL(req.url || '/', 'http://x');
    const name = forced === undefined ? nameOf(u.pathname) : forced;
    const r = name && ROUTES.get(name);
    if (!r) return send(res, 404, { error: 'NOT_FOUND' });
    if (!r.m.includes(req.method)) { res.setHeader('allow', r.m.join(', ')); return send(res, 405, { error: 'METHOD_NOT_ALLOWED' }); }
    return await r.fn(req, res, u);
  } catch (e) {
    console.error('handler error', e);
    if (!res.headersSent) return send(res, 500, { error: 'INTERNAL' });
    try { res.end(); } catch (e2) { /* ignore */ }
  }
}
module.exports = { dispatch, cors, send, pathOf, nameOf, isApi, readBody, ROUTES, AST_CACHE };
