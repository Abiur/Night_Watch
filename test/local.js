// Verifies the in-browser engine bundle (public/engine-local.js) reproduces Night 0 exactly, like the server does.
const fs = require('fs'), path = require('path'), vm = require('vm');
const code = fs.readFileSync(path.join(__dirname, '../public/engine-local.js'), 'utf8');
const win = {}; vm.runInNewContext(code, { window: win, TextEncoder, console, setTimeout, clearTimeout, setInterval, clearInterval, URL, AbortController, Date, JSON }); const L = win.NWLocal;
const night = JSON.parse(fs.readFileSync(path.join(__dirname, '../problem_set/Night_Watch_Night_0.json')));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
(async () => {
  let pass = 0, fail = 0;
  const h = await L.call('GET', '/api/health'); (h.status === 200 && h.data.status === 'ok') ? pass++ : fail++;
  const b = await L.call('POST', '/api/batch', JSON.stringify({ deliveries: night.deliveries }));
  night.deliveries.forEach((d, i) => { const r = b.data.results[i]; let ok = r.status === d.status;
    for (const k of Object.keys(d.body || {})) { if (k === 'explanation') continue; if (!eq(d.body[k], r.body[k])) ok = false; }
    ok ? pass++ : (fail++, console.log('FAIL seq', d.event.seq)); });
  const c = await L.call('POST', '/api/compile', JSON.stringify({ text: night.rules || 'If the amount is 50000 or more then decline.' })); (c.status === 200 ? pass++ : fail++);
  const s = await L.call('GET', '/api/state'); (s.status === 200 ? pass++ : fail++);
  const n = await L.call('GET', '/api/nope'); (n.status === 404 ? pass++ : fail++);
  const m = await L.call('GET', '/api/decide'); (m.status === 405 ? pass++ : fail++);
  const x = await L.call('POST', '/api/reset', '{}'); (x.status === 200 ? pass++ : fail++);
  console.log(`local engine: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
