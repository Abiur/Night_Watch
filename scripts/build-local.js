// Rebuilds public/engine-local.js (browser copy of the engine). Needs: npm i --no-save esbuild
const path = require('path');
const root = path.join(__dirname, '..');
require('esbuild').build({
  entryPoints: [path.join(root, 'lib/browser/entry.js')], bundle: true, minify: true, platform: 'browser', target: 'es2019',
  format: 'iife', outfile: path.join(root, 'public/engine-local.js'),
  alias: { crypto: path.join(root, 'lib/browser/crypto-shim.js') },
  define: { 'process.env.ANTHROPIC_API_KEY': 'undefined', 'process.env.LLM_MODEL': 'undefined', 'process.env.UPSTASH_REDIS_REST_URL': 'undefined', 'process.env.UPSTASH_REDIS_REST_TOKEN': 'undefined', 'process.env.KV_REST_API_URL': 'undefined', 'process.env.KV_REST_API_TOKEN': 'undefined', 'process.env.RESET_TOKEN': 'undefined' },
  inject: [path.join(root, 'lib/browser/process-shim.js')],
}).then(() => console.log('built public/engine-local.js')).catch(() => process.exit(1));
