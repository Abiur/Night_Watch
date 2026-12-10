'use strict';
/**
 * Rule-English -> exact rule compiler (Rule Language §1.7 conventions).
 * Pipeline:  quotes -> outcome extraction -> protection of lists/parentheses -> structural tokenizer
 *            -> recursive group parser -> clause (leaf) lexicon.
 * Anything the parser is unsure about sets `uncertain`; the caller may then ask the optional LLM fallback.
 */
const { KEYWORDS } = require('./keywords');
const llm = require('../infra/llm');

const SEG = { student: 'STUDENT', students: 'STUDENT', salaried: 'SALARIED', business: 'BUSINESS', elderly: 'ELDERLY', 'expat family': 'EXPAT_FAMILY', expat: 'EXPAT_FAMILY', general: 'GENERAL' };
const RAILS = ['npsb', 'beftn', 'rtgs', 'internal'];
const REASONS = {
  'account takeover': 'ACCOUNT_TAKEOVER', 'mule activity': 'MULE_ACTIVITY', 'social engineering scam': 'SOCIAL_ENGINEERING_SCAM',
  'card testing': 'CARD_TESTING', 'dormant reactivation': 'DORMANT_REACTIVATION',
};

/* ------------------------------------------------------------- preprocessing */
function preprocess(text) {
  const info = { uncertain: false, notes: [] };
  let t = String(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const Q = [];
  t = t.replace(/"([^"]*)"/g, (_, q) => { Q.push(q); return ` §${Q.length - 1}§ `; });

  // ---- outcome
  let decision = null; let reason = null; let freeze = false; let stop = null;
  const decs = [];
  t = t.replace(/\b(approve|hold|decline)\s+it\b(?:\s*\(for the analysts\)|\s+for the analysts)?/gi, (m, d) => { decs.push(d.toUpperCase()); return ' ¤ '; });
  if (decs.length) decision = decs[0]; if (decs.length > 1) { info.uncertain = true; info.notes.push('multiple decisions'); }
  t = t.replace(/\b(?:as|for)\s+(?:an?\s+)?(account takeover|mule activity|social engineering scam|card testing|dormant reactivation)\b|\bwith no fraud reason\b/gi,
    (m, r) => { reason = r ? REASONS[r.toLowerCase()] : 'NONE'; return ' ¤ '; });
  t = t.replace(/\bfreeze the account\b/gi, () => { freeze = true; return ' ¤ '; });
  t = t.replace(/(?:do not|don't)\s+check any further rules|\bkeep checking the rest\b/gi, (m) => { stop = !/keep/i.test(m); return ' ¤ '; });
  if (decision === null) { info.uncertain = true; info.notes.push('no decision'); }
  if (stop === null) { info.notes.push('no stop flag'); stop = false; }
  if (reason === null) { reason = 'NONE'; info.notes.push('no reason'); }
  if (decision !== 'DECLINE') freeze = false;

  t = t.replace(/,?\s*\b(including|counting)\s+(this|the current)\s+(\w+)/gi, ' $1 $2 $3');
  t = t.replace(/(\b(?:including|counting)\s+(?:this|the current)\s+\w+)\s*,\s*(?=(?:is|are|was|were|equals?)\b)/gi, '$1 ');
  // ---- protect parentheses (content joined with a middle dot so it is never split)
  t = t.replace(/\(([^)]*)\)/g, (m, inner) => ' (' + inner.replace(/\s*(?:,|;|\band\b|\bor\b)\s*/gi, '·') + ') ');
  // outgoing-payments enumerations without parentheses
  t = t.replace(/transfers?,\s*(?:an?\s+)?mfs cash-?outs?,\s*(?:an?\s+)?card payments?,?\s*(?:or|and)\s*(?:an?\s+)?bill payments?/gi, 'transfers·mfs cash-outs·card payments·bill payments');
  t = t.replace(/\b(transfers?|logins?|mfs cash-?outs?)\s+(?:or|and)\s+(transfers?|logins?|mfs cash-?outs?)\b/gi, '$1·$2');
  t = t.replace(/\bor more\b/gi, 'ormore').replace(/\bor less\b/gi, 'orless').replace(/\bmissing or null\b/gi, 'missing_or_null');

  // ---- empty groups
  t = t.replace(/(?:all|every one) of an empty list of conditions(?: (?:are|is) met)?(?:, which is always true)?/gi, ' #T# ');
  t = t.replace(/(?:any|one) of an empty list of conditions(?: (?:is|are) met)?(?:, which is never true)?/gi, ' #F# ');

  // ---- list operators
  const L = [];
  const ITEM = '(?:§\\d+§|-?\\d+|true|false|null|(?!SIM\\b|MFS\\b|BDT\\b)[A-Z][A-Z_]+\\+?|\\b(?:student|salaried|business|elderly|general|online|pos)\\b)';
  const SEP = '(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or)\\s+|\\s*;\\s*)';
  const opOf = (w) => (/none/i.test(w) ? 'not_in' : /contains/i.test(w) ? 'contains_any' : 'in');
  t = t.replace(/(is one of|is none of|contains any of)(?: these)?(?:,? ignoring case)?\s+an empty list(?: of \w+)?(?:,? which is (?:never|always) true)?/gi,
    (m, w) => { L.push({ op: opOf(w), values: [] }); return ` #l${L.length - 1}# `; });
  const listRe = new RegExp(`(is one of|is none of|contains any of)(?: these)?(?:,? ignoring case)?\\s*:?\\s*(${ITEM}(?:${SEP}${ITEM})*)`, 'g');
  t = t.replace(listRe, (m, w, items) => {
    const vals = []; const re = new RegExp(ITEM, 'g'); let x;
    while ((x = re.exec(items))) {
      const it = x[0];
      if (/^§\d+§$/.test(it)) vals.push(Q[+it.slice(1, -1)]);
      else if (/^-?\d+$/.test(it)) vals.push(Number(it));
      else if (it === 'true') vals.push(true); else if (it === 'false') vals.push(false); else if (it === 'null') vals.push(null);
      else vals.push(it);
    }
    L.push({ op: opOf(w), values: vals }); return ` #l${L.length - 1}# `;
  });
  // ---- plain-word enum alternations: "NPSB or BEFTN", "student or elderly"
  t = t.replace(/\b(?:npsb|beftn|rtgs|internal)\b(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:npsb|beftn|rtgs|internal)\b)+/gi, (m) => {
    const v = m.match(/npsb|beftn|rtgs|internal/gi).map((x) => x.toUpperCase());
    L.push({ op: 'in', values: v, en: 'rail' }); return ` #l${L.length - 1}# `;
  });
  t = t.replace(/\b(?:student|salaried|business|elderly|general)s?\b(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:student|salaried|business|elderly|general)s?\b)+/gi, (m) => {
    const v = m.match(/student|salaried|business|elderly|general/gi).map((x) => SEG[x.toLowerCase()]);
    L.push({ op: 'in', values: v, en: 'segment' }); return ` #l${L.length - 1}# `;
  });
  return { t, Q, L, info, outcome: { decision: decision || 'APPROVE', reason, freeze, stop } };
}

/* ------------------------------------------------------------- tokenizer + group parser */
const STRUCT = new RegExp([
  '(?<not>it is not the case that)',
  '(?<ontop>on top of (?:both|all|any|either|each)(?: of)? (?:those|these|them|that)|on top of (?:that|those|these|them|this|all that))',
  '(?<allof>(?:all|every one|each) of (?:these|the following)(?: (?:is|are) (?:true|met)| hold| apply)?\\s*:?)',
  '(?<anyof>(?:any one|any|at least one|one) of (?:these|the following)(?: (?:is|are) true| holds?| applies| apply)?\\s*:?)',
  '(?<nth>(?:two|three|four|five|six|\\d+) (?:things|conditions|checks)(?: all)?(?: (?:come together|hold|are true|are met|apply|are all true))?\\s*:?)',
  '(?<both>\\bboth\\b)', '(?<either>\\beither\\b)',
  '(?<and>,?\\s*\\band\\b)', '(?<or>,?\\s*\\bor\\b)', '(?<sep>[,;:])', '(?<out>¤)', '(?<end>\\.)',
  '(?<fill>\\b(?:if|when|whenever|once|then|that matches|come together|in that case|so)\\b)',
].join('|'), 'gi');
const NUMW = { two: 2, three: 3, four: 4, five: 5, six: 6 };

function tokenize(s) {
  const toks = []; let last = 0; let m;
  STRUCT.lastIndex = 0;
  const pushC = (str) => { const c = str.trim(); if (c && /[a-z0-9§#]/i.test(c)) toks.push({ t: 'C', s: c }); };
  while ((m = STRUCT.exec(s))) {
    pushC(s.slice(last, m.index));
    const g = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    if (g === 'nth') { const w = m[0].toLowerCase().match(/^(\w+)/)[1]; toks.push({ t: 'NTH', n: NUMW[w] || Number(w) }); }
    else if (g !== 'fill') toks.push({ t: g.toUpperCase() });
    last = m.index + m[0].length;
    if (m[0].length === 0) STRUCT.lastIndex++;
  }
  pushC(s.slice(last));
  return toks;
}

function parseGroups(toks, leafFn, info) {
  let p = 0;
  const peek = () => toks[p];
  const isSep = (t) => t && (t.t === 'AND' || t.t === 'OR' || t.t === 'SEP' || t.t === 'ONTOP');
  const isEnd = (t) => !t || t.t === 'OUT' || t.t === 'END';
  const skipSeps = () => { let sawOr = false; let sawAnd = false; while (isSep(peek())) { if (peek().t === 'OR') sawOr = true; else if (peek().t === 'AND' || peek().t === 'ONTOP') sawAnd = true; p++; } return { sawOr, sawAnd }; };
  function unit() {
    skipSeps();
    const t = peek();
    if (!t || isEnd(t)) { info.uncertain = true; info.notes.push('dangling structure'); return { all: [] }; }
    p++;
    if (t.t === 'C') return leafFn(t.s);
    if (t.t === 'NOT') { return { not: unit() }; }
    if (t.t === 'BOTH') { const a = unit(); skipSeps(); const b = unit(); return { all: [a, b] }; }
    if (t.t === 'EITHER') { const a = unit(); skipSeps(); const b = unit(); return { any: [a, b] }; }
    if (t.t === 'ALLOF' || t.t === 'ANYOF' || t.t === 'NTH') {
      const items = []; const max = t.t === 'NTH' ? t.n : Infinity;
      for (;;) { skipSeps(); if (isEnd(peek()) || items.length >= max) break; items.push(unit()); }
      return t.t === 'ANYOF' ? { any: items } : { all: items };
    }
    if (t.t === 'OUT' || t.t === 'END') return { all: [] };
    info.uncertain = true; return { all: [] };
  }
  const parts = []; let anyOr = false; let anyAnd = false;
  for (;;) {
    while (peek() && (isEnd(peek()) || isSep(peek()))) { const x = peek(); if (x.t === 'OR') anyOr = true; if (x.t === 'AND' || x.t === 'ONTOP') anyAnd = true; p++; }
    if (!peek()) break;
    parts.push(unit());
  }
  if (!parts.length) return { all: [] };
  if (parts.length === 1) return parts[0];
  if (anyOr && !anyAnd) return { any: parts };
  if (anyOr && anyAnd) { info.uncertain = true; info.notes.push('mixed and/or'); }
  return { all: parts };
}

/* ------------------------------------------------------------- clause lexicon */
function numCmp(s) {
  let m;
  if ((m = s.match(/(?:is not equal to|is something other than|isn't|other than)\s+(?:the number\s+)?(-?\d+)/))) return { op: 'neq', value: +m[1] };
  if ((m = s.match(/(?:at least|no fewer than)\s+(-?\d+)/))) return { op: 'gte', value: +m[1] };
  if ((m = s.match(/(-?\d+)\s*(?:taka|times?|minutes?|days?|percent|%|hours?)?\s*(?:old\s*)?(?:ago\s*)?ormore\b/))) return { op: 'gte', value: +m[1] };
  if ((m = s.match(/(?:no more than|at most)\s+(-?\d+)/))) return { op: 'lte', value: +m[1] };
  if ((m = s.match(/(-?\d+)\s*(?:taka|times?|minutes?|days?|percent|%|hours?)?\s*(?:old\s*)?(?:ago\s*)?orless\b/))) return { op: 'lte', value: +m[1] };
  if ((m = s.match(/more than\s+(-?\d+)/))) return { op: 'gt', value: +m[1] };
  if ((m = s.match(/less than\s+(-?\d+)/))) return { op: 'lt', value: +m[1] };
  if ((m = s.match(/(?:is|are|was|were|equals?|equal to|exactly|of)\s+(?:the number\s+)?(-?\d+)/))) return { op: 'eq', value: +m[1] };
  if ((m = s.match(/(-?\d+)/))) return { op: 'eq', value: +m[1] };
  return null;
}
function literal(s, Q) { // explicit typed literal: "equals the number 1", "the string "7000"", true/false/null
  let m;
  const neg = /is not equal to|is something other than|isn't/.test(s);
  if ((m = s.match(/(?:the string)\s+§(\d+)§/))) return { op: neg ? 'neq' : 'eq', value: Q[+m[1]] };
  if ((m = s.match(/(?:equals?|equal to|is|is not equal to|is something other than)\s+the number\s+(-?\d+)/))) return { op: neg ? 'neq' : 'eq', value: +m[1] };
  if ((m = s.match(/(?:equals?|equal to|is|is not equal to|is something other than)\s+(true|false|null)\b/))) return { op: neg ? 'neq' : 'eq', value: m[1] === 'null' ? null : m[1] === 'true' };
  return null;
}
function strCmp(s, Q) {
  let m;
  if ((m = s.match(/(?:is not equal to|is something other than|isn't|other than|is not|not)\s+§(\d+)§/))) return { op: 'neq', value: Q[+m[1]] };
  if ((m = s.match(/§(\d+)§/))) return { op: 'eq', value: Q[+m[1]] };
  return null;
}
function byWin(map, N, fallback) { return N != null && map[N] ? map[N] : `f.${fallback}_${N}m`; }

function parseClause(raw, Q, L) {
  let s = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (s === '#t#') return { all: [] };
  if (s === '#f#') return { any: [] };
  let tok = null;
  s = s.replace(/#l(\d+)#/, (m, i) => { tok = L[+i]; return ' '; });
  let miss = false;
  if (/missing_or_null/.test(s)) { miss = true; s = s.replace(/(?:is )?missing_or_null/, ' '); }
  let N = null;
  s = s.replace(/(?:(?:in|within|during|over)\s+)?the\s+(?:last\s+|past\s+|previous\s+|preceding\s+)?(\d+)\s+minutes?(?:\s+(?:before|prior to)\s+(?:this|the current)\s+\w+)?/, (m, n) => {
    if (/before|prior|last|past|previous|preceding/.test(m)) { N = +n; return ' '; } return m;
  });
  let incl = false;
  s = s.replace(/(?:including|counting|plus)\s+(?:this|the current)\s+\w+|\bwith\s+(?:this|the current)\s+(?:one|event|payment|transfer|transaction|request|cash-?out)\b(?!\s+(?:card|device|account))|(?:this|the current)\s+\w+\s+(?:included|also counts|counts too)|\balso counts\b/, () => { incl = true; return ' '; });
  const has = (re) => re.test(s);
  const mins = N === null && has(/\d+\s*minutes?/);
  const quoted = has(/§\d+§/);
  const finish = (fact, kind, defBool) => {
    if (tok) {
      let op = tok.op;
      if (tok.en && /\bnot\b|other than|neither/.test(s)) op = 'not_in';
      return { fact, op, value: tok.values };
    }
    if (miss) return { fact, op: 'is_missing', value: null };
    const lit = literal(s, Q); if (lit) return { fact, ...lit };
    if (kind === 'bool') return { fact, op: 'eq', value: defBool };
    if (kind === 'str') { const c = strCmp(s, Q); if (c) return { fact, ...c }; return { fact, op: 'eq', value: null, _bad: true }; }
    const c = numCmp(s.replace(/§\d+§/g, ' ')); if (c) return { fact, ...c };
    return { fact, op: 'gte', value: 1, _bad: true };
  };
  const neg = has(/\bnever\b|\bno\b|hasn't|has not|have not|haven't|not had|\bnot\b/);

  /* ---- counterparty built-ins ---- */
  if (N !== null && has(/\b(?:total|sum|combined|altogether|add(?:s)? up|amounts?)\b/) && has(/new payees?|never paid|not paid|first[- ]time|never been paid|had never/) && has(/transfers?/)) return finish(byWin({ 90: 'f.out_new_sum_90m' }, N, 'out_new_sum'), 'num');
  if (has(/confirmed|fraudster/) && has(/payee|analyst|recipient/)) return finish('counterparty.confirmed_fraud', 'bool', !has(/\bnot\b|never|hasn't|has not|isn't/));
  if (has(/\bbeneficiar/) && has(/ago|minutes|since|added|saved/)) {
    if (has(/never|not been added|hasn't been|no beneficiary/)) return { fact: 'counterparty.mins_since_beneficiary_add', op: 'is_missing', value: null };
    return finish('counterparty.mins_since_beneficiary_add', 'num');
  }
  if (has(/first (?:paid|seen|sent)|first payment|first time/) && has(/\bdays?\b/) && !has(/active/)) return finish('counterparty.first_seen_days', 'num');
  if (has(/never paid|not paid (?:them |this payee |the payee )?before|hasn't paid|never been paid|new payee|first[- ]time payee|payee is new|payee .*new\b|never sent .*before|haven't paid|have not paid|payee they have never/)
      && !has(/not a new|not new|isn't new/)) return finish('counterparty.is_new', 'bool', true);
  if (has(/(?:has|have|had|already|previously)\s+paid.*before|paid (?:this payee |them )?before|not a new payee|payee is not new|isn't new|known payee|not new/)) return finish('counterparty.is_new', 'bool', false);
  if (has(/\bwhether the payee is new\b|\bpayee is new\b|payee being new/)) return finish('counterparty.is_new', 'bool', true);

  /* ---- minutes-since features ---- */
  if (has(/\bsim\b/)) { if (has(/never|no sim|not had|hasn't|has not/) && !mins) return { fact: 'f.mins_since_sim_swap', op: 'is_missing', value: null }; return finish('f.mins_since_sim_swap', 'num'); }
  if (has(/\bpassword\b/)) {
    if (quoted || has(/method|via|through/)) return finish('f.last_reset_method', 'str');
    if (has(/never|no password|hasn't|has not/) && !mins) return { fact: 'f.mins_since_reset', op: 'is_missing', value: null };
    return finish('f.mins_since_reset', 'num');
  }
  if (has(/device/) && has(/changed|change|switched|moved/) && !has(/same device|different devices|distinct devices/)) {
    if (quoted && has(/new device|moved to|switched to|changed to/)) return finish('f.new_device', 'str');
    if (has(/never|no device change|hasn't|has not/) && !mins) return { fact: 'f.mins_since_device_change', op: 'is_missing', value: null };
    return finish('f.mins_since_device_change', 'num');
  }
  if (has(/(?:last|latest|most recent|previous)\s+(?:successful|successfully)|logged in successfully|successful login/) && (mins || has(/never/))) {
    if (has(/never/) && !mins) return { fact: 'f.mins_since_login', op: 'is_missing', value: null };
    return finish('f.mins_since_login', 'num');
  }
  if (has(/(?:last|latest|most recent).*fail|failed.*(?:minutes ago|since)|fail.*ago/) && mins && N === null) return finish('f.mins_since_fail', 'num');
  if (has(/(?:last|latest|most recent|previous)\s+(?:outgoing\s+)?(?:payment|transfer|transaction|cash)|since (?:the|its) last|last sent/) && !has(/\bmemo\b/)) {
    if (has(/\bno\b|never|hasn't|has not/) && !mins) return { fact: 'f.mins_since_out', op: 'is_missing', value: null };
    return finish('f.mins_since_out', 'num');
  }
  if (has(/\bmemo\b/) && has(/latest|last|previous|earlier|most recent/)) return finish(has(/cash-?out/) ? 'f.last_out_memo' : 'f.last_memo', 'str');

  /* ---- windowed aggregates ---- */
  if (has(/fail(?:ed|ure|ures)?\b.*log ?in|log ?in.*fail|failed login|unsuccessful log/)) {
    if (has(/same device|that device|this device|the device/)) return finish(byWin({ 30: 'f.dev_fail_30m' }, N, 'dev_fail'), 'num');
    return finish(byWin({ 25: 'f.failed_25m', 20: 'f.failed_logins_20m', 30: 'f.failed_logins_30m', 45: 'f.failed_logins_45m', 60: 'f.failed_logins_60m' }, N, 'failed_logins'), 'num');
  }
  if (has(/different devices?|distinct devices?|number of devices|devices? (?:used|logged)/)) return finish(byWin({ 60: 'f.devices_60m' }, N, 'devices'), 'num');
  if (has(/device/) && has(/different (?:customers?|people|users)|distinct (?:customers?|people|users)|customers?|people/) && has(/different|distinct|number/)) return finish(byWin({ 60: 'f.dev_people_60m' }, N, 'dev_people'), 'num');
  if (has(/device/) && has(/10000/)) { s = s.replace(/(?:of )?(?:at least )?10000(?: taka)?(?: ormore)?/, ' '); return finish(byWin({ 60: 'f.dev_big_60m' }, N, 'dev_big'), 'num'); }
  if (has(/agents?/) && has(/different|distinct|number of/)) return finish(byWin({ 90: 'f.agents_90m' }, N, 'agents'), 'num');
  if (has(/(?:different|distinct)\s+(?:accounts|senders|payers|customers|people)|\bsenders?\b|\bpayers?\b/) && has(/payee|recipient|same account|receiv/)) {
    const m = incl ? { 15: 'f.senders_15m', 60: 'f.senders_to_cp_60m', 30: 'f.cp_senders_30m' } : { 60: 'f.payers_60m' };
    return finish(byWin(m, N, incl ? 'senders_incl' : 'payers'), 'num');
  }
  const sumish = has(/\b(?:total|sum|combined|altogether|worth|add(?:s)? up|amounts)\b/) || (N !== null && has(/outgoing|payments?·|transfers·/) && has(/\btaka\b|\b(?:sent|spent|paid|moved)\b.*\d{4,}/) && !has(/\bnumber\b|\bcount\b|\btimes\b/));
  if (sumish) {
    if (has(/login/)) return finish(byWin({ 60: 'f.cust_amt_60m' }, N, 'cust_amt'), 'num');
    if (has(/new payees?|never paid|not paid|first[- ]time/)) return finish(byWin({ 90: 'f.out_new_sum_90m' }, N, 'out_new_sum'), 'num');
    if (incl && N === 30) return finish('f.out_sum_30m_inc', 'num');
    return finish(byWin({ 15: 'f.out_sum_15m', 30: 'f.out_sum_30m', 60: 'f.out_sum_60m', 90: 'f.out_sum_90m' }, N, 'out_sum'), 'num');
  }
  if (has(/\b(?:largest|biggest|highest|maximum|max)\b/)) {
    if (has(/card/)) return finish(incl || N === 120 ? 'f.card_max_120m' : byWin({ 30: 'f.card_max_30m' }, N, 'card_max'), 'num');
    if (has(/cash-?out/)) return finish(byWin({ 45: 'f.cash_max_45m' }, N, 'cash_max'), 'num');
    return finish(byWin({ 60: 'f.tr_max_60m' }, N, 'tr_max'), 'num');
  }
  if (has(/outgoing|transfers?·|payments?·/) && N !== null) {
    if (N === 60) return finish('f.out_cnt_60m', 'num');
    return finish(byWin({ 10: 'f.out_count_10m', 15: 'f.out_count_15m', 20: 'f.out_count_20m', 25: 'f.out_count_25m', 30: 'f.out_count_30m' }, N, 'out_count'), 'num');
  }
  if (has(/card/) && has(/\b100\b/) && has(/payments?|transactions?/)) { s = s.replace(/(?:of )?(?:at most )?100(?: taka)?(?: orless)?/, ' '); return finish(byWin({ 10: 'f.small_card_10m' }, N, 'small_card'), 'num'); }
  if (has(/card payments?|card transactions?|same card|with (?:the|this) card/) && has(/\bnumber\b|\bmade\b|\bhas\b|\bhad\b|already|payments?|times/) && !has(/\bonline\b|point of sale|merchant/)) {
    return finish(byWin({ 5: 'f.card_cnt_5m', 10: 'f.card_count_10m', 15: 'f.card_txn_15m', 30: 'f.card_30m' }, N, 'card_count'), 'num');
  }
  if (has(/bill payments?\b|bills\b/) && N !== null && !has(/transfers·/)) return finish(byWin({ 20: 'f.bills_20m' }, N, 'bills'), 'num');
  if (has(/cash-?outs?/) && N !== null && !has(/transfers·|cash-?outs?·/)) {
    if (N === 60) return finish('f.cash_count_60m', 'num');
    if (N === 10) return finish('f.cashouts_10m', 'num');
    return finish(`f.cashouts_${N}m`, 'num');
  }
  if (has(/outgoing|payments?|transfers·|cash-?outs?·/) && N !== null) {
    if (N === 60) return finish('f.out_cnt_60m', 'num');
    return finish(byWin({ 10: 'f.out_count_10m', 15: 'f.out_count_15m', 20: 'f.out_count_20m', 25: 'f.out_count_25m', 30: 'f.out_count_30m' }, N, 'out_count'), 'num');
  }

  /* ---- built-ins ---- */
  if (has(/percent|%/) && has(/monthly/)) return finish('txn.amount_pct_of_monthly_avg', 'num');
  if (has(/\bbalance\b|could still spend|can still spend|available funds/)) return finish('account.balance', 'num');
  if (has(/\bhour\b|o'clock|dhaka (?:clock|time)/) && !has(/minutes/)) return finish('txn.hour', 'num');
  if (has(/usual|home/) && has(/\b(?:city|district|place|geo|location)\b/) && !quoted) return finish('txn.geo_is_home', 'bool', !has(/\bnot\b|away|outside|different|other than|isn't|elsewhere/));
  if (has(/\b(?:made|done|sent|happened|located)\s+(?:from|in|at)\s+(?:the\s+)?(?:customer's\s+)?(?:usual|home)/)) return finish('txn.geo_is_home', 'bool', !has(/\bnot\b|away|outside|different|other than|isn't|elsewhere/));

  /* ---- event fields ---- */
  if (has(/home (?:city|geo|district|location)|usual (?:city|district|location)/) && quoted) return finish('event.customer.home_geo', 'str');
  if (has(/\bamount\b|\bworth\b|payment of|transfer of/) && !has(/monthly/)) return finish('event.amount', 'num');
  if (tok && tok.en === 'rail' || has(/\b(?:npsb|beftn|rtgs)\b|\brail\b|sent (?:by|over|via) internal|internal (?:transfer|rail)/)) {
    if (tok) return finish('event.rail', 'str');
    const w = RAILS.find((r) => has(new RegExp('\\b' + r + '\\b')));
    if (w) return { fact: 'event.rail', op: has(/\bnot\b|other than|isn't|anything but/) ? 'neq' : 'eq', value: w.toUpperCase() };
  }
  if (tok && tok.en === 'segment' || has(/\b(?:student|salaried|business|elderly|expat family|expat|general)s?\b/) && has(/customer|segment/)) {
    if (tok) return finish('event.customer.segment', 'str');
    const k = Object.keys(SEG).find((x) => has(new RegExp('\\b' + x + '\\b')));
    if (k) return { fact: 'event.customer.segment', op: has(/\bnot\b|other than|isn't/) ? 'neq' : 'eq', value: SEG[k] };
  }
  if (has(/\bage\b|aged|years old/) && !has(/account age|days old|manage|message|average/)) {
    let m;
    if ((m = s.match(/(\d\d)\s*(?:to|-|–)\s*(\d\d)/))) return { fact: 'event.customer.age_band', op: has(/\bnot\b|other than/) ? 'neq' : 'eq', value: `${m[1]}-${m[2]}` };
    if (has(/60\s*(?:ormore|\+)|60 or older|sixty/)) return { fact: 'event.customer.age_band', op: has(/\bnot\b|other than/) ? 'neq' : 'eq', value: '60+' };
    if (tok) return finish('event.customer.age_band', 'str');
  }
  if (has(/account (?:is|was|age)|days old|opened/) && has(/\bdays?\b|old/) && !has(/active/)) return finish('event.customer.account_age_days', 'num');
  if (has(/last active|inactive|dormant for|since .*active|active .* days/) ) return finish('event.customer.last_active_days', 'num');
  if (has(/average monthly|monthly average|avg monthly/)) return finish('event.customer.avg_monthly_out', 'num');
  if (has(/\bmemo\b|\bnote\b|\bwrote\b/)) return finish('event.memo', 'str');
  if (has(/payee'?s? bank|bank of the payee|payee .*bank/)) return finish('event.counterparty.bank', 'str');
  if (has(/payee'?s? name|name of the payee|payee .*name/)) return finish('event.counterparty.name', 'str');
  if (has(/payee'?s? account|account of the payee|payee account|payee .*account/) && quoted) return finish('event.counterparty.account_id', 'str');
  if (has(/\b(?:payee|recipient)\b/) && quoted) { // bare "the payee is something other than \"..\"": resolve by the shape of the quoted value
    const qi = s.match(/§(\d+)§/); const qv = qi ? String(Q[+qi[1]]) : '';
    if (/^[AX]-/.test(qv)) return finish('event.counterparty.account_id', 'str');
    if (/\b(?:bank|plc|ltd|limited)\b/i.test(qv)) return finish('event.counterparty.bank', 'str');
    return finish('event.counterparty.name', 'str');
  }
  if (has(/\bagent\b/) && quoted) return finish('event.agent_id', 'str');
  if (has(/merchant/) && has(/countr/)) return finish('event.merchant.country', 'str');
  if (has(/merchant/) && has(/categor|sells|selling|type/)) return finish('event.merchant.category', 'str');
  if (has(/merchant/) && quoted) return finish('event.merchant.id', 'str');
  if (has(/\bonline\b|point of sale|\bpos\b|in[- ]person|card[- ]present/) && has(/card|used|entered|entry|mode|paid|payment/)) {
    const v = has(/online/) ? 'ONLINE' : 'POS';
    return { fact: 'event.entry_mode', op: has(/\bnot\b|other than|isn't/) ? 'neq' : 'eq', value: v };
  }
  if (has(/\bcard\b/) && quoted) return finish('event.card_id', 'str');
  if (has(/biller|bill (?:category|type)|kind of bill|bill is for|paying a/) ) return finish('event.biller_category', 'str');
  if (has(/\bdevice\b/) && quoted) return finish('event.device_id', 'str');
  if (has(/\b(?:geo|place|city|district|location)\b|made (?:from|in)|\bfrom\b/) && quoted) return finish('event.geo', 'str');
  if (has(/source country|sent from abroad|remittance/) && quoted) return finish('event.source_country', 'str');
  if (has(/\bsalary\b|paid by/) && quoted) return finish('event.source', 'str');
  const typeM = s.match(/(?:^|\bis |\bit's |\bit is |\bthis is |\ban? )(transfer|mfs cash-?out|card payment|bill payment)\b/);
  if (typeM) {
    const ty = { transfer: 'TRANSFER', 'card payment': 'CARD_TXN', 'bill payment': 'BILL_PAY' }[typeM[1]] || 'MFS_CASHOUT';
    return { fact: 'event.type', op: neg ? 'neq' : 'eq', value: ty };
  }
  return { fact: '__unknown__', op: 'eq', value: null, _bad: true };
}

/* ------------------------------------------------------------- rule / ruleset */
function collectFacts(c, set) {
  if (!c) return;
  if (c.all) c.all.forEach((x) => collectFacts(x, set));
  else if (c.any) c.any.forEach((x) => collectFacts(x, set));
  else if (c.not) collectFacts(c.not, set);
  else if (c.fact && KEYWORDS.has(c.fact) && !c.fact.startsWith('event.')) set.add(c.fact);
}
function clean(c) { // strip internal flags
  if (c.all) return { all: c.all.map(clean) };
  if (c.any) return { any: c.any.map(clean) };
  if (c.not) return { not: clean(c.not) };
  return { fact: c.fact, op: c.op, value: c.value };
}
function compileRuleText(text) {
  const { t, Q, L, info, outcome } = preprocess(text);
  const toks = tokenize(t.toLowerCase());
  const leaves = [];
  let prevFact = null;
  const leafFn = (s) => {
    // elided subject: "... is 1 or more and 4 or less" -> the second comparison reuses the first one's fact
    const em = prevFact && /^\s*(-?\d+)\s*(?:taka|minutes?|percent|times?)?\s*or\s*(less|more)\s*$/i.exec(s.replace(/orless/i, 'or less').replace(/ormore/i, 'or more'));
    if (em) { const l = { fact: prevFact, op: em[2].toLowerCase() === 'less' ? 'lte' : 'gte', value: +em[1] }; leaves.push(l); return l; }
    const l = parseClause(s, Q, L); if (l && l.fact && !l._bad) prevFact = l.fact; leaves.push(l); if (l._bad) { info.uncertain = true; info.notes.push('unparsed clause: ' + s); } return l; };
  const when = parseGroups(toks, leafFn, info);
  if (!leaves.length) { info.uncertain = true; info.notes.push('no condition found'); }
  return { when: clean(when), then: { decision: outcome.decision, reason: outcome.reason, freeze: outcome.freeze }, stop: outcome.stop, uncertain: info.uncertain, notes: info.notes };
}

const cache = new Map();
async function compileRule(text) {
  if (cache.has(text)) return cache.get(text);
  let r = compileRuleText(text);
  if (r.uncertain && llm.available) {
    try { const x = await llm.compileRule(text); if (x) r = Object.assign({}, x, { uncertain: false, notes: ['llm'] }); } catch (e) { /* keep heuristic */ }
  }
  cache.set(text, r);
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return r;
}

async function compileRuleset(rs) {
  if (!rs || typeof rs !== 'object' || !Array.isArray(rs.rules)) return { ok: false };
  const rules = [];
  const compiled = await Promise.all(rs.rules.map(async (r) => (typeof r.text === 'string' ? compileRule(r.text) : null)));
  rs.rules.forEach((r, i) => {
    const c = compiled[i];
    if (!c || typeof r.id !== 'string') return;
    rules.push({ id: r.id, priority: Number.isFinite(r.priority) ? r.priority : 0, enabled: r.enabled !== false, when: c.when, then: c.then, stop: c.stop, notes: c.notes });
  });
  rules.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const set = new Set();
  rules.forEach((r) => { if (r.enabled) collectFacts(r.when, set); });
  const def = rs.default && rs.default.decision ? rs.default : { decision: 'APPROVE', reason: 'NONE' };
  return { ok: true, ruleset: { version: rs.version, default: def, rules }, factKeys: [...set] };
}

module.exports = { compileRuleset, compileRuleText, parseClause };
