// Vercel entry: all logic lives in lib/handlers.js (shared with server.js).
const { dispatch } = require('../lib/handlers');
module.exports = (req, res) => dispatch(req, res, 'compile');
module.exports.config = { api: { bodyParser: false } };
