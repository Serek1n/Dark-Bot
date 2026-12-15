// A line in the log for every change made through the panel: who, where, what. Never the form contents
// (they can hold links of webhooks or other secrets).
// The key settings (punishments, automod, the look, the mini-games, the access) are also kept whole before and after each
// change, for «Журнал изменений» with «Было → Стало» and the restore (web/utils/configHistory.js).
const logger = require('../../bot/utils/logger');

const DASH = /^\/dashboard\/(\d{15,25})(\/.*)?$/;

async function panelAudit(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const path = String(req.originalUrl || req.url || '').split('?')[0].replace(/(webhooks\/)\d+/, '$1<id>');
  const m = DASH.exec(path);
  // the state before: only for a signed-in person on a server's page (an anonymous request is refused later anyway)
  let before = null;
  if (m && req.user) {
    try { before = await require('../utils/configHistory').snapshot(m[1]); } catch (err) { logger.warn(`Config snapshot failed: ${err.message}`); }
  }
  res.on('finish', () => {
    logger.info(`Panel: user=${req.user?.id || '-'} ${req.method} ${path} -> ${res.statusCode}`);
    if (!m || !req.access || res.statusCode >= 400) return;
    // a change made with delegated rights (not the owner or an administrator) goes into the server's panel log too, and so
    // does every change made by an owner of the bot (BOT_OWNER_IDS): the server sees that someone from outside changed it
    const byBotOwner = Boolean(req.guildAccess?.viaOwnerOverride);
    if (byBotOwner || (!req.access.full && !/^\/access/.test(m[2] || ''))) {
      require('../utils/audit').record(m[1], req.user?.id || null, 'change', `${byBotOwner ? 'Владелец бота: ' : ''}${req.method} ${m[2] || '/'}`).catch(() => {});
    }
    if (before) {
      const H = require('../utils/configHistory');
      H.snapshot(m[1]).then((after) => H.recordChanges(m[1], req.user?.id || null, before, after, { rollbackOfId: req.rollbackOf || null, path: m[2] || '/' }))
        .catch((err) => logger.warn(`Config history not saved: ${err.message}`));
    }
  });
  next();
}

module.exports = { panelAudit };
