// Vercel entry: all logic lives in lib/handlers.js (shared with server.js).
const { dispatch } = require('../lib/handlers');
module.exports = (req, res) => dispatch(req, res, 'health');
module.exports.config = { api: { bodyParser: false } };
