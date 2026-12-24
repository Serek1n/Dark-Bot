const { getGuild } = require('../discordApi');
const { rateLimit } = require('../middleware/rateLimit');

async function onlyOwner(req, res, next) {
  const guild = await getGuild(req.params.guildId);
  if (!guild?.owner_id || guild.owner_id !== req.user?.id) return res.sendStatus(403);
  return next();
}

function probeHandlers(probe, page, anchor = '') {
  return [
    onlyOwner,
    rateLimit({ windowMs: 60_000, max: 3, key: (req) => req.params.guildId }),
    async (req, res) => {
      try {
        if (await probe(req.params.guildId)) return res.redirect(`/dashboard/${req.params.guildId}/${page}?aitested=1${anchor}`);
      } catch {
        // The provider may include credentials or submitted text in raw errors.
      }
      return res.status(400).render('error', { message: 'ИИ-проверка не прошла. Проверьте сохранённый ключ, модель и остаток суточного лимита.' });
    }
  ];
}

module.exports = { probeHandlers };
