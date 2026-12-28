const { getGuild } = require('../discordApi');
const { memberInfo, MemberLookupError } = require('./access');

async function canManageProviders(req, guild, { fresh = false } = {}) {
  const userId = req.user?.id;
  if (!guild || !userId) return false;
  if (guild.owner_id === userId) return true;
  // Discord administrator rights are required for server-wide external processing.
  try {
    return Boolean((await memberInfo(req.params.guildId, userId, { fresh }))?.admin);
  } catch (err) {
    if (!fresh && err instanceof MemberLookupError) return false;
    throw err;
  }
}

async function requireProviderManager(req, res, next) {
  const guild = await getGuild(req.params.guildId);
  try {
    if (!await canManageProviders(req, guild, { fresh: true })) {
      return res.status(403).render('error', { message: 'Подключать ИИ API может владелец или администратор этого сервера Discord.' });
    }
  } catch (err) {
    if (err instanceof MemberLookupError) return res.status(503).render('error', { message: 'Discord не подтвердил права на сервере. Повторите попытку позже.' });
    return next(err);
  }
  return next();
}

module.exports = { canManageProviders, requireProviderManager };
