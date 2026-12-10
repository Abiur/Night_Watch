// Catch-all for unknown /api/* paths (vercel.json rewrite) -> same JSON 404 as server.js.
const { dispatch } = require('../lib/handlers');
module.exports = (req, res) => dispatch(req, res, '__404__');
module.exports.config = { api: { bodyParser: false } };
