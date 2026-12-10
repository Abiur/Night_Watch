'use strict';
// Session persistence. Upstash Redis (REST) when UPSTASH_REDIS_REST_URL/TOKEN (or KV_REST_API_*) are set, otherwise an
// in-memory Map with IDENTICAL semantics:
//  - save() is an atomic compare-and-set (Lua EVAL on Redis): a snapshot is written only if its S.next is >= the stored
//    one, so a slow/stale writer (another instance, concurrent request) can never overwrite newer state (no lost updates).
//  - load() is one atomic MULTI/EXEC (GET + EXPIRE) so TTL is refreshed together with the read.
//  - clear() removes every nw:* key (used by POST /api/reset).
// Every Redis call has a 2 s abort timeout and never throws: on failure load()->null, save()->false.
const URL_ = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/$/, '');
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const enabled = !!(URL_ && TOKEN);
const PFX = 'nw:', TTL = 86400, TIMEOUT_MS = 2000;
const SAVE_LUA = "local c=redis.call('GET',KEYS[1]) if c then local ok,o=pcall(cjson.decode,c) " +
  "if ok and type(o)=='table' and tonumber(o.next) and tonumber(o.next)>tonumber(ARGV[2]) then redis.call('EXPIRE',KEYS[1],ARGV[3]) return 0 end end " +
  "redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[3]) return 1";

const mem = new Map(); // id -> { json, next, exp }
async function call(path, body) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(URL_ + path, { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json();
  } finally { clearTimeout(to); }
}
async function load(id) {
  try {
    if (!enabled) { const m = mem.get(id); if (!m || m.exp < Date.now()) { mem.delete(id); return null; } m.exp = Date.now() + TTL * 1000; return JSON.parse(m.json); }
    const out = await call('/multi-exec', [['GET', PFX + id], ['EXPIRE', PFX + id, String(TTL)]]);
    const v = Array.isArray(out) && out[0] && out[0].result; return v ? JSON.parse(v) : null;
  } catch (e) { return null; }
}
async function save(id, S) {
  try {
    const json = JSON.stringify(S), next = Number.isFinite(S && S.next) ? S.next : 0;
    if (!enabled) { const m = mem.get(id); if (m && m.next > next) return false; mem.set(id, { json, next, exp: Date.now() + TTL * 1000 }); return true; }
    const out = await call('', ['EVAL', SAVE_LUA, '1', PFX + id, json, String(next), String(TTL)]);
    return out && out.result === 1;
  } catch (e) { return false; }
}
async function clear() {
  try {
    mem.clear();
    if (!enabled) return true;
    let cursor = '0';
    do {
      const r = await call('', ['SCAN', cursor, 'MATCH', PFX + '*', 'COUNT', '500']);
      const [next, keys] = r.result || ['0', []]; cursor = String(next);
      if (keys.length) await call('', ['DEL', ...keys]);
    } while (cursor !== '0');
    return true;
  } catch (e) { return false; }
}
module.exports = { enabled, load, save, clear, mode: enabled ? 'redis' : 'memory' };
