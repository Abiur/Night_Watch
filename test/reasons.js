'use strict';
// Clarification: reason_codes come only from matched rules whose decision equals the winning decision.
const assert = require('assert'), h = require('../lib/http/extra');
const fmt = (ms) => new Date(ms + 216e5).toISOString().slice(0, 19) + '+06:00';
const C = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', avg_monthly_out: 30000, home_geo: 'Dhaka', account_age_days: 900, last_active_days: 1 };
(async () => {
  const sid = 'RS-' + Date.now(), t = fmt(Date.parse('2026-12-10T23:00:00+06:00'));
  const rules = { version: 'R', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [
    { id: 'R-HOLD', priority: 10, enabled: true, text: "If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest." },
    { id: 'R-DECL', priority: 20, enabled: true, text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, then decline it as a mule activity, and keep checking the rest." } ] };
  const send = (seq, ev) => h.decide(JSON.stringify(Object.assign({ session_id: sid, seq, received_at: t, ts: t }, ev)), true);
  await send(1, { type: 'SESSION_START', config: { night_start: t, night_end: t, hold_capacity_per_hour: 5, gap_timeout_ms: 500, accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules } });
  const login = (seq) => send(seq, { type: 'LOGIN', customer: C, device_id: 'D', geo: 'Dhaka', success: false });
  await login(2); await login(3); await send(4, { type: 'SIM_SWAP', customer: C });
  const tx = (seq, first) => send(seq, { type: 'TRANSFER', customer: C, account_id: 'A-1', amount: 1200, rail: 'NPSB', device_id: 'D', geo: 'Dhaka', counterparty: { account_id: 'X' + seq, bank: 'B', name: 'N', first_seen: first } });
  const r1 = await tx(5, '2026-01-01'); // known payee: only R-HOLD matches
  assert.strictEqual(r1.body.decision, 'HOLD'); assert.deepStrictEqual(r1.body.reason_codes, ['ACCOUNT_TAKEOVER']);
  const r2 = await tx(6, null); // both match: DECLINE wins, HOLD reason must NOT appear
  assert.strictEqual(r2.body.decision, 'DECLINE'); assert.deepStrictEqual(r2.body.matched_rules.sort(), ['R-DECL', 'R-HOLD']);
  assert.deepStrictEqual(r2.body.reason_codes, ['MULE_ACTIVITY']);
  // duplicate delivery: same session/seq/payload, different received_at -> identical stored result
  const dup = await h.decide(JSON.stringify({ session_id: sid, seq: 6, received_at: fmt(Date.parse('2026-12-10T23:05:00+06:00')), ts: t, type: 'TRANSFER', customer: C, account_id: 'A-1', amount: 1200, rail: 'NPSB', device_id: 'D', geo: 'Dhaka', counterparty: { account_id: 'X6', bank: 'B', name: 'N', first_seen: null } }), true);
  assert.strictEqual(dup.status, 200); assert.strictEqual(dup.body.decision, 'DECLINE');
  console.log('ok   reason_codes only from winning-decision rules; duplicate returns same result');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
