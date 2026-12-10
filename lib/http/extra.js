'use strict';
// Shared helpers for /api/batch, /api/reset, /api/state and the debug trace (used by server.js and api/*.js).
const engine = require('../core/engine');
const traceOf = (b) => {
  if (!b || typeof b !== 'object' || !b.decision) return [];
  const t = [];
  for (const r of b.matched_rules || []) t.push('matched rule ' + r);
  if (!(b.matched_rules || []).length) t.push('no rule matched');
  for (const [k, v] of Object.entries(b.facts || {})) t.push('fact ' + k + ' = ' + JSON.stringify(v));
  t.push('decision ' + b.decision + ' (' + (b.reason_codes || []).join(', ') + ')');
  return t;
};
async function decide(raw, debug) {
  if (typeof raw !== 'string') return { status: 400, body: { error: 'MALFORMED_JSON' } };
  const { status, body } = await engine.handle(raw);
  if (debug && body && typeof body === 'object') { const t = traceOf(body); if (t.length) body.trace = t; }
  return { status, body };
}
async function batch(raw, debug) {
  if (typeof raw !== 'string') return { status: 400, body: { error: 'MALFORMED_JSON' } };
  let j; try { j = JSON.parse(raw); } catch (e) { return { status: 400, body: { error: 'MALFORMED_JSON' } }; }
  const list = Array.isArray(j) ? j : (j && (j.deliveries || j.events));
  if (!Array.isArray(list)) return { status: 400, body: { error: 'MISSING_FIELD', field: 'deliveries' } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const L = list.slice(0, 5000), results = new Array(L.length);
  const run = async (i) => { const d = L[i]; const ev = d && d.event ? d.event : d; results[i] = await decide(JSON.stringify(ev), debug); };
  let i = 0;
  while (i < L.length) {
    const w = L[i] && L[i].wave;
    if (!w || w === 'seq') { await run(i); i++; continue; }
    // non-"seq" wave (e.g. "ooo"): fire the contiguous group concurrently, 20 ms apart, like the Night 0 replay.
    const ps = []; while (i < L.length && L[i] && L[i].wave && L[i].wave !== 'seq') { ps.push(run(i)); i++; await sleep(20); }
    await Promise.all(ps);
  }
  return { status: 200, body: { count: results.length, results } };
}
const reset = () => { engine._reset(); return { status: 200, body: { status: 'reset' } }; };
const state = () => ({ status: 200, body: { stats: engine.stats(), sessions: engine.snapshot() } });
module.exports = { decide, batch, reset, state, traceOf };
