const { getGuild } = require('../discordApi');
const { memberInfo } = require('./access');

async function canManageProviders(req, guild, { fresh = false } = {}) {
  const userId = req.user?.id;
  if (!guild || !userId) return false;
  if (guild.owner_id === userId) return true;
  // Discord administrator rights are required for server-wide external processing.
  return Boolean((await memberInfo(req.params.guildId, userId, { fresh }))?.admin);
}

async function requireProviderManager(req, res, next) {
  const guild = await getGuild(req.params.guildId);
  if (!await canManageProviders(req, guild, { fresh: true })) {
    return res.status(403).render('error', { message: 'Подключать ИИ API может владелец или администратор этого сервера Discord.' });
  }
  return next();
}

module.exports = { canManageProviders, requireProviderManager };
