'use strict';
// In-browser copy of the Night Watch backend. Bundled to public/engine-local.js (npm run build:local).
// Used automatically by the UI when no server is reachable (opened from file://, static hosting, backend down).
// Same engine + compiler + routing semantics as lib/http/handlers.js, no network involved.
const extra = require('../http/extra');
const { compileRuleText } = require('../core/compiler');
const json = (status, body) => ({ status, data: body });
const NAMES = { '/health': 'health', '/decide': 'decide' };
function nameOf(p) { if (NAMES[p]) return NAMES[p]; const m = /^\/api\/([^/]+)\/?$/.exec(p); return m ? m[1] : null; }
async function call(method, path, bodyStr, debug) {
  method = String(method || 'GET').toUpperCase();
  const name = nameOf(String(path).split('?')[0]);
  const want = { health: ['GET', 'HEAD'], compile: ['POST'], decide: ['POST'], batch: ['POST'], state: ['GET', 'HEAD'], reset: ['POST'] }[name];
  if (!want) return json(404, { error: 'NOT_FOUND' });
  if (want.indexOf(method) < 0) return json(405, { error: 'METHOD_NOT_ALLOWED' });
  try {
    if (name === 'health') return json(200, { status: 'ok', mode: 'local' });
    if (name === 'state') { const r = extra.state(); return json(r.status, r.body); }
    if (name === 'reset') { const r = extra.reset(); return json(r.status, r.body); }
    const raw = typeof bodyStr === 'string' ? bodyStr : (bodyStr == null ? '' : JSON.stringify(bodyStr));
    if (name === 'compile') {
      try { const j = JSON.parse(raw); if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.text !== 'string') throw new Error('bad'); return json(200, compileRuleText(j.text)); }
      catch (e) { return json(400, { error: 'bad request' }); }
    }
    const r = name === 'decide' ? await extra.decide(raw, !!debug) : await extra.batch(raw, !!debug);
    return json(r.status, r.body);
  } catch (e) { return json(500, { error: 'INTERNAL' }); }
}
const api = { call, version: 1 };
if (typeof window !== 'undefined') window.NWLocal = api;
if (typeof module !== 'undefined') module.exports = api;
