// Verifies lib/store.js Redis REST plumbing against an in-process fake Upstash (EVAL emulates the monotonic CAS semantics;
// the Lua text itself is NOT executed here — only a real Redis/Upstash can do that).
const http = require('http');
const kv = new Map(); const log = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => b += c); req.on('end', () => {
  if (req.headers.authorization !== 'Bearer tk') { res.statusCode = 401; return res.end('{"error":"no"}'); }
  const body = JSON.parse(b); const run = (a) => { log.push(a[0]); switch (a[0]) {
    case 'GET': return { result: kv.has(a[1]) ? kv.get(a[1]) : null };
    case 'EXPIRE': return { result: kv.has(a[1]) ? 1 : 0 };
    case 'EVAL': { const k = a[3], cur = kv.get(k); if (cur && JSON.parse(cur).next > Number(a[5])) return { result: 0 }; kv.set(k, a[4]); return { result: 1 }; }
    case 'SCAN': return { result: ['0', [...kv.keys()].filter((k) => k.startsWith('nw:'))] };
    case 'DEL': a.slice(1).forEach((k) => kv.delete(k)); return { result: a.length - 1 };
  } };
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(req.url === '/multi-exec' ? body.map(run) : run(body)));
}); });
srv.listen(0, async () => {
  process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:' + srv.address().port; process.env.UPSTASH_REDIS_REST_TOKEN = 'tk';
  const store = require('../lib/store'); let f = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
  ok(store.enabled && store.mode === 'redis', 'store in redis mode');
  await Promise.all(Array.from({ length: 30 }, (_, i) => store.save('S1', { next: i + 1, v: i })));
  ok((await store.load('S1')).next === 30, 'redis: 30 concurrent saves, newest wins');
  ok((await store.save('S1', { next: 3 })) === false, 'redis: stale save rejected');
  ok(await store.load('nope') === null, 'redis: missing key -> null');
  await store.clear(); ok(kv.size === 0 && log.includes('SCAN') && log.includes('DEL'), 'redis: clear() SCAN+DEL');
  srv.close(); process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:1';
  ok((await store.load('x')) === null && (await store.save('x', { next: 1 })) === false, 'redis down -> load null / save false, no throw');
  console.log(f ? 'FAILED' : 'redis plumbing tests passed'); process.exit(f ? 1 : 0);
});
