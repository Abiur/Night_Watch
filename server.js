// Standalone backend (Render / Railway / Fly / Docker / VPS). All /api routing, CORS, JSON parsing and 404/405
// come from lib/handlers.js — the exact same code the Vercel api/*.js entries run. This file only serves static files.
const http = require('http'), fs = require('fs'), path = require('path');
const H = require('./lib/handlers');
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return H.send(res, 404, { error: 'NOT_FOUND' });
  let rel; try { rel = decodeURIComponent(pathname); } catch (e) { return H.send(res, 404, { error: 'NOT_FOUND' }); }
  const f = path.join(PUBLIC, rel === '/' ? 'index.html' : rel);
  if ((f === PUBLIC || f.startsWith(PUBLIC + path.sep)) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.statusCode = 200; res.setHeader('content-type', MIME[path.extname(f)] || 'application/octet-stream');
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(f).pipe(res);
  }
  return H.send(res, 404, { error: 'NOT_FOUND' });
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = H.pathOf(req.url);
    if (H.isApi(pathname)) return await H.dispatch(req, res);
    H.cors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    return serveStatic(req, res, pathname);
  } catch (e) {
    console.error('request error', e);
    if (!res.headersSent) H.send(res, 500, { error: 'INTERNAL' }); else res.end();
  }
});
server.keepAliveTimeout = 65000; server.headersTimeout = 70000; server.requestTimeout = 0;
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log('Night Watch backend on :' + PORT));
process.on('uncaughtException', (e) => console.error('uncaught', e));
process.on('unhandledRejection', (e) => console.error('unhandled', e));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
