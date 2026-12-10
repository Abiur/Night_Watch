'use strict';
// Optional fallback: only used when the deterministic parser flags a rule as uncertain
// AND ANTHROPIC_API_KEY is set. Hard 3500 ms AbortController timeout; never throws (grader limit is 8s per request).
const { KEYWORDS } = require('../core/keywords');
const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.LLM_MODEL || 'claude-haiku-4-5';
const available = !!KEY;

const SYSTEM = `You compile one spoken bank fraud rule (English) into exact JSON. Output ONLY JSON:
{"when":<cond>,"then":{"decision":"APPROVE|HOLD|DECLINE","reason":"ACCOUNT_TAKEOVER|MULE_ACTIVITY|SOCIAL_ENGINEERING_SCAM|CARD_TESTING|DORMANT_REACTIVATION|NONE","freeze":bool},"stop":bool}
cond = {"fact":keyword,"op":eq|neq|gt|gte|lt|lte|in|not_in|contains_any|is_missing,"value":v} | {"all":[cond]} | {"any":[cond]} | {"not":cond}
Rules: "X or more"/"at least X"=gte, "X or less"/"no more than X"=lte, "more than"=gt, "less than"=lt. "freeze the account" => freeze true (DECLINE only).
"don't check any further rules" => stop true; "keep checking the rest" => stop false. "it is not the case that" wraps the whole following group.
Groups: both..and=all, either..or=any, "all of these"/"N things"=all, "any one of these"=any. Numbers exact. Quoted text exact (case kept). Enums: rails NPSB BEFTN RTGS INTERNAL; segments STUDENT SALARIED BUSINESS ELDERLY EXPAT_FAMILY GENERAL; age bands 18-25 26-35 36-45 46-59 60+; entry modes ONLINE POS.
Facts must be keywords from this list ONLY (anything undefined: use a nonexistent fact name so it reads as missing):
`;

function table() { return [...KEYWORDS].join(' '); }
const NOTES = `Mapping hints: counterparty.is_new = payee never paid before (boolean true). f.mins_since_sim_swap = minutes since SIM swap. f.out_count_{10,15,20,25,30}m / f.out_cnt_60m = number of earlier outgoing payments (transfers, MFS cash-outs, card payments, bill payments) of the account in N minutes before. f.failed_logins_{20,30,45,60}m & f.failed_25m = customer's failed logins in N minutes. f.out_sum_{15,30,60,90}m total outgoing; f.out_sum_30m_inc counts current event too. txn.hour = Dhaka hour. account.balance, txn.geo_is_home, txn.amount_pct_of_monthly_avg, counterparty.{first_seen_days,confirmed_fraud,mins_since_beneficiary_add}. event.<field> = field of the event (event.amount, event.rail, event.memo, event.customer.segment, ...).`;

const OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing']);
const DECS = new Set(['APPROVE', 'HOLD', 'DECLINE']);
const REASONS = new Set(['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION', 'NONE']);
const TIMEOUT_MS = 3500;

function valid(c, d) {
  d = d || 0;
  if (!c || typeof c !== 'object' || Array.isArray(c) || d > 12) return false;
  if ('all' in c) return Array.isArray(c.all) && c.all.length > 0 && c.all.every((x) => valid(x, d + 1));
  if ('any' in c) return Array.isArray(c.any) && c.any.length > 0 && c.any.every((x) => valid(x, d + 1));
  if ('not' in c) return valid(c.not, d + 1);
  return typeof c.fact === 'string' && c.fact.length > 0 && OPS.has(c.op) && (c.op === 'is_missing' || 'value' in c);
}
// Accepts raw model text incl. ```json fences / prose around the object; returns a validated rule or null.
function parseModelOutput(raw) {
  try {
    let s = String(raw || '').trim();
    const m = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
    s = m ? m[1] : s.replace(/^```(?:json)?/i, '').replace(/```\s*$/, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b < a) return null;
    const o = JSON.parse(s.slice(a, b + 1));
    if (!o || typeof o !== 'object' || !valid(o.when) || !o.then || typeof o.then !== 'object') return null;
    if (!DECS.has(o.then.decision) || typeof o.stop !== 'boolean') return null;
    if (o.then.reason !== undefined && !REASONS.has(o.then.reason)) return null;
    return { when: o.when, then: { decision: o.then.decision, reason: o.then.reason || 'NONE', freeze: !!o.then.freeze && o.then.decision === 'DECLINE' }, stop: o.stop };
  } catch (e) { return null; }
}
// Never throws and never blocks longer than TIMEOUT_MS: any error/timeout/bad output -> null (caller keeps heuristic result).
async function compileRule(text) {
  if (!available) return null;
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 900, temperature: 0, system: SYSTEM + table() + '\n' + NOTES, messages: [{ role: 'user', content: String(text) }] }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return parseModelOutput(j && j.content && j.content[0] && j.content[0].text);
  } catch (e) { return null; } finally { clearTimeout(to); }
}
module.exports = { available, compileRule, parseModelOutput, TIMEOUT_MS };
