// E2E: boots server.js, checks static + all 6 API endpoints, invalid date, 30-concurrent burst, Vercel-vs-Render parity, LLM hardening.
process.env.RESET_TOKEN = 't0k'; process.env.ANTHROPIC_API_KEY = 'test-key';
const { spawn } = require('child_process'), path = require('path'), fs = require('fs'), { Readable } = require('stream');
const ROOT = path.join(__dirname, '..'), PORT = 3917, B = 'http://127.0.0.1:' + PORT;
const night = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/night0.json')));
let fail = 0, pass = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); c ? pass++ : fail++; };
const J = async (m, p, body, h) => { const r = await fetch(B + p, { method: m, headers: Object.assign(body !== undefined ? { 'content-type': 'application/json' } : {}, h || {}), body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return { s: r.status, j, t, r }; };
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];

function viaVercel(method, url, headers, body) {
  const name = (/^\/api\/([^/]+)$/.exec(url.split('?')[0]) || [])[1] || (url.startsWith('/health') ? 'health' : url.startsWith('/decide') ? 'decide' : null);
  const file = name && fs.existsSync(path.join(ROOT, 'api', name + '.js')) && name !== 'notfound' ? name : 'notfound';
  return new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(body)] : []); req.method = method; req.url = url; req.headers = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const h = {}; const res = { statusCode: 200, headersSent: false, setHeader: (k, v) => { h[k.toLowerCase()] = v; }, end: (b) => resolve({ s: res.statusCode, t: b ? String(b) : '', h }) };
    require('../api/' + file)(req, res);
  });
}

(async () => {
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, { PORT: String(PORT), UPSTASH_REDIS_REST_URL: '', KV_REST_API_URL: '' }), stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch (e) {} await new Promise((r) => setTimeout(r, 100)); }
    // ---- static
    for (const [p, ct] of [['/', 'text/html'], ['/styles.css', 'text/css'], ['/app.js', 'javascript'], ['/night0.json', 'application/json']]) { const r = await J('GET', p); ok(r.s === 200 && (r.r.headers.get('content-type') || '').includes(ct), 'static ' + p + ' 200 ' + ct); }
    ok((await J('GET', '/..%2f..%2fserver.js')).s === 404, 'static path traversal blocked');
    // ---- 1 health
    let r = await J('GET', '/api/health'); ok(r.s === 200 && r.t === '{"status":"ok"}', 'GET /api/health');
    r = await J('GET', '/health'); ok(r.s === 200 && r.j.status === 'ok', 'GET /health alias');
    ok((await J('OPTIONS', '/api/decide')).s === 204, 'OPTIONS 204 + CORS');
    r = await J('GET', '/api/decide'); ok(r.s === 405 && r.r.headers.get('access-control-allow-origin') === '*', 'GET /api/decide -> 405 w/ CORS');
    r = await J('GET', '/api/nope'); ok(r.s === 404 && r.j.error === 'NOT_FOUND', 'unknown /api/* -> JSON 404');
    // ---- 2 compile
    r = await J('POST', '/api/compile', { text: 'Hold the transfer if the amount is more than 5000 taka and stop checking' });
    ok(r.s === 200 && r.j && ('when' in r.j && 'then' in r.j && 'stop' in r.j), 'POST /api/compile 200 -> keys ' + Object.keys(r.j || {}).join(','));
    ok((await J('POST', '/api/compile', '{bad')).s === 400, 'compile malformed -> 400');
    // ---- 3 decide (+ strict default, debug via query and header)
    await J('POST', '/api/reset', {}, { 'x-reset-token': 't0k' });
    const D = night.deliveries.map((d) => d.event);
    ok((await J('POST', '/api/decide', D[0])).s === 200, 'decide SESSION_START 200');
    for (const i of [1, 2, 3, 4]) await J('POST', '/api/decide', D[i]);
    const plain = await J('POST', '/api/decide', D[5]);
    ok(plain.s === 200 && plain.j.decision && plain.j.trace === undefined, 'decide default has NO trace (decision=' + plain.j.decision + ')');
    const q = await J('POST', '/api/decide?debug=true', D[5]); ok(Array.isArray(q.j.trace) && q.j.trace.length > 0, 'decide ?debug=true adds trace');
    const hd = await J('POST', '/api/decide', D[5], { 'X-Debug': 'true' }); ok(Array.isArray(hd.j.trace), 'decide X-Debug: true adds trace');
    // ---- invalid date
    const bad = Object.assign({}, D[1], { seq: 99, ts: '2026-02-30T10:00:00+06:00' });
    r = await J('POST', '/api/decide', bad); ok(r.s === 400 && r.j.error, 'invalid date -> 400 ' + (r.j && r.j.error));
    ok((await J('POST', '/api/decide', '{nope')).s === 400, 'malformed JSON -> 400');
    // ---- 5 state
    r = await J('GET', '/api/state'); ok(r.s === 200 && r.j.stats && r.j.sessions.length === 1, 'GET /api/state lists 1 session');
    // ---- 6 reset (token)
    ok((await J('POST', '/api/reset', {})).s === 401, 'reset without RESET_TOKEN -> 401');
    r = await J('POST', '/api/reset', {}, { authorization: 'Bearer t0k' }); ok(r.s === 200 && r.j.status === 'reset', 'reset with token 200');
    ok((await J('GET', '/api/state')).j.sessions.length === 0, 'state empty after reset');
    // ---- 4 batch
    r = await J('POST', '/api/batch', { deliveries: night.deliveries });
    ok(r.s === 200 && r.j.count === 7 && r.j.results.every((x, i) => x.status === night.deliveries[i].status && x.body.decision === night.deliveries[i].body.decision), 'POST /api/batch 7 results match Night 0');
    ok((await J('POST', '/api/batch', '{}')).s === 400, 'batch missing deliveries -> 400');
    await J('POST', '/api/reset', {}, { 'x-reset-token': 't0k' });
    // ---- 30-concurrent same-account burst (balance must equal 1,000,000 - 30*1000; each seq k sees exactly 1e6-1000*(k-1))
    const start = JSON.parse(JSON.stringify(D[0])); start.session_id = 'S-BURST'; start.config.accounts[0].balance = 1000000; start.config.rules = { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };
    r = await J('POST', '/api/decide', start); ok(r.s === 200, 'burst SESSION_START ' + r.s + (r.j && r.j.error ? ' ' + r.j.error : ''));
    const evs = []; for (let k = 2; k <= 31; k++) evs.push(Object.assign({}, D[5], { session_id: 'S-BURST', seq: k, amount: 1000, ts: '2026-12-10T23:' + String(10 + k).padStart(2, '0') + ':00+06:00', received_at: '2026-12-10T23:' + String(10 + k).padStart(2, '0') + ':01+06:00' }));
    evs.sort(() => Math.random() - 0.5);
    const lat = []; const t0 = Date.now();
    const out = await Promise.all(evs.map(async (e) => { const t = Date.now(); const x = await J('POST', '/api/decide', e); lat.push(Date.now() - t); return { seq: e.seq, x }; }));
    const wall = Date.now() - t0;
    ok(out.every((o) => o.x.s === 200 && o.x.j.decision === 'APPROVE'), 'burst: 30/30 HTTP 200 APPROVE');
    ok(out.every((o) => o.x.j.balance_after === 1000000 - 1000 * (o.seq - 1)), 'burst: no lost updates (each seq saw exact serial balance)');
    const st = (await J('GET', '/api/state')).j.sessions.find((s) => s.session_id === 'S-BURST');
    ok(st && st.balances && Object.values(st.balances)[0] === 970000, 'burst: final balance 970000');
    console.log('METRIC burst30 wall=' + wall + 'ms p50=' + pct(lat, 0.5) + 'ms p95=' + pct(lat, 0.95) + 'ms max=' + Math.max(...lat) + 'ms');
    // ---- Vercel (api/*.js) vs Render (server.js) parity: identical status + body + CORS
    const cases = [['GET', '/api/health'], ['GET', '/health'], ['OPTIONS', '/api/decide'], ['POST', '/api/health'], ['GET', '/api/decide'], ['GET', '/api/batch'], ['POST', '/api/state'], ['GET', '/api/reset'], ['GET', '/api/nope'], ['GET', '/api/health/x'],
      ['POST', '/api/compile', {}, '{"text":"Hold if amount is more than 5000 taka"}'], ['POST', '/api/compile', {}, '{bad'], ['POST', '/api/decide', {}, '{bad'], ['POST', '/api/decide', {}, JSON.stringify(bad)], ['POST', '/api/batch', {}, '{}'], ['POST', '/api/batch', {}, '{x'], ['POST', '/api/reset', {}, '{}'], ['POST', '/api/reset', { 'x-reset-token': 'wrong' }, '{}']];
    let par = 0; for (const [m, u, h, b] of cases) { const a = await J(m, u, b, h), v = await viaVercel(m, u, h, b); const same = a.s === v.s && a.t === v.t && a.r.headers.get('access-control-allow-origin') === v.h['access-control-allow-origin']; if (same) par++; else console.log('  parity diff', m, u, a.s, v.s, a.t.slice(0, 60), v.t.slice(0, 60)); }
    ok(par === cases.length, 'Vercel==Render parity ' + par + '/' + cases.length + ' cases');
    // ---- vercel.json routes
    const vj = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json')));
    ok(['health', 'compile', 'decide', 'batch', 'state', 'reset', 'notfound'].every((n) => fs.existsSync(path.join(ROOT, 'api', n + '.js'))) && vj.rewrites.some((x) => x.source === '/api/:path*'), 'vercel.json: 6 api files + catch-all 404 rewrite present');
    // ---- store (memory) atomic monotonic guard + LLM hardening
    const store = require('../lib/store'); await store.clear();
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.save('k', { next: i + 1 }))); ok((await store.load('k')).next === 30 && !(await store.save('k', { next: 5 })), 'store: monotonic CAS (stale write rejected)');
    const llm = require('../lib/llm'); const P = llm.parseModelOutput;
    const rule = { when: { fact: 'event.amount', op: 'gte', value: 5000 }, then: { decision: 'HOLD', reason: 'NONE', freeze: true }, stop: true };
    ok(P('```json\n' + JSON.stringify(rule) + '\n```') && P('Here: ```' + JSON.stringify(rule) + '```').then.freeze === false, 'llm: strips ```json fences, freeze only on DECLINE');
    ok(P('nonsense') === null && P('{"when":{"fact":"x","op":"bogus","value":1},"then":{"decision":"HOLD"},"stop":true}') === null && P('{"when":{"fact":"x","op":"eq","value":1},"then":{"decision":"MAYBE"},"stop":true}') === null, 'llm: schema validation rejects bad output');
    const realFetch = global.fetch;
    global.fetch = async () => ({ ok: true, json: async () => ({ content: [{ text: '```json\n' + JSON.stringify(rule) + '\n```' }] }) }); ok((await llm.compileRule('x')) !== null, 'llm: mocked fenced response accepted');
    global.fetch = async () => { throw new Error('boom'); }; ok((await llm.compileRule('x')) === null, 'llm: network error -> null (no throw)');
    global.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }); ok((await llm.compileRule('x')) === null, 'llm: HTTP 500 -> null');
    global.fetch = (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted'))));
    const t1 = Date.now(); const hung = await llm.compileRule('x'); const dt = Date.now() - t1; global.fetch = realFetch;
    ok(hung === null && dt >= 3400 && dt < 4200, 'llm: hung upstream aborted at ' + dt + 'ms (limit 3500) -> null');
  } catch (e) { console.error(e); fail++; }
  child.kill();
  console.log('\nE2E ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
