// Concurrency/ordering load test over real HTTP: BASE=http://localhost:3000 node test/load.js
// 6 nights in parallel, each night's 30 money events fired shuffled+concurrent; checks the ledger is exactly sequential.
const BASE = process.env.BASE || 'http://localhost:3000';
const post = (b) => fetch(BASE + '/decide', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ s: r.status, b: await r.json() }));
const pad = (n) => String(n).padStart(2, '0');
const cust = { id: 'C-1', segment: 'GENERAL', age_band: '26-35', account_age_days: 900, last_active_days: 1, avg_monthly_out: 50000, home_geo: 'Dhaka' };
async function night(k) {
  const sid = 'LOAD-' + k + '-' + Date.now(); const ts = (i) => `2026-12-10T22:${pad(Math.floor(i / 60))}:${pad(i % 60)}+06:00`;
  const rules = { version: 'R', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };
  let r = await post({ session_id: sid, seq: 1, type: 'SESSION_START', ts: ts(0), received_at: ts(0), config: { night_start: ts(0), night_end: ts(0), hold_capacity_per_hour: 2, gap_timeout_ms: 1500, accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 1000 }], rules } });
  if (r.s !== 200) throw new Error('start ' + r.s);
  const evs = []; for (let i = 0; i < 30; i++) evs.push({ session_id: sid, seq: 2 + i, type: 'BILL_PAY', ts: ts(1 + i), received_at: ts(1 + i), customer: cust, account_id: 'A-1', amount: 100, biller_category: 'ELECTRICITY' });
  for (let i = evs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [evs[i], evs[j]] = [evs[j], evs[i]]; }
  const res = await Promise.all(evs.map((e) => post(e).then((x) => [e.seq, x])));
  res.sort((a, b) => a[0] - b[0]);
  let bad = 0; res.forEach(([seq, x], i) => { const want = 1000 - 100 * (i + 1); if (x.s !== 200 || (i < 10 ? x.b.balance_after !== want || x.b.decision !== 'APPROVE' : x.b.decision !== 'DECLINE')) bad++; });
  return bad;
}
(async () => { const t = Date.now(); const bad = (await Promise.all([1, 2, 3, 4, 5, 6].map(night))).reduce((a, b) => a + b, 0); console.log(bad ? `FAIL: ${bad} wrong answers` : `ok: 6 parallel nights x 30 shuffled events correct in ${Date.now() - t} ms`); process.exit(bad ? 1 : 0); })();
