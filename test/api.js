// Tests /api/batch (+wave), /api/state, /api/reset and debug trace via lib/extra.
const fs = require('fs'), path = require('path');
const extra = require('../lib/extra'), engine = require('../lib/engine');
const night = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/night0.json')));
let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
(async () => {
  engine._reset();
  const r = await extra.batch(JSON.stringify({ deliveries: night.deliveries }), true);
  ok(r.status === 200 && r.body.count === 7, 'batch returns 7 results');
  const match = r.body.results.every((x, i) => x.status === night.deliveries[i].status && x.body.decision === night.deliveries[i].body.decision);
  ok(match, 'batch matches Night 0 expected status+decision (incl. ooo wave)');
  ok(Array.isArray(r.body.results[5].body.trace) && r.body.results[5].body.trace.length > 0, 'debug trace present on TRANSFER');
  ok((await extra.batch('{bad')).status === 400, 'batch malformed JSON -> 400');
  ok((await extra.batch('{}')).status === 400, 'batch missing deliveries -> 400');
  const st = extra.state().body; ok(st.sessions.length === 1 && st.stats.sessions === 1, 'state lists the session');
  ok((await extra.decide('{"session_id":"x","seq":1,"type":"LOGIN"}', true)).body.trace === undefined, 'no trace on error bodies');
  ok(extra.reset().body.status === 'reset' && extra.state().body.sessions.length === 0, 'reset clears sessions');
  console.log(fail ? '\nFAILED' : '\nall api tests passed'); process.exit(fail ? 1 : 0);
})();
