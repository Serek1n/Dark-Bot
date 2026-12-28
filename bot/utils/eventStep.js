const logger = require('./logger');

async function eventStep(name, run) {
  try { return await run(); }
  catch (err) { logger.warn(`${name}: ${err?.message || String(err)}`); }
}

module.exports = { eventStep };
