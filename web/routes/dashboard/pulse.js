const router = require('express').Router();
const { rateLimit } = require('../../middleware/rateLimit');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { getSettings } = require('../../utils/common');
const pulse = require('../../../bot/modules/pulse');
const records = require('../../../bot/utils/records');
const limit = rateLimit({ windowMs: 60000, max: 40 });

const manual = rateLimit({ windowMs: 60000, max: 4, key: req => req.params.guildId });
function filtersOf(query) {
  const filters = {};
  for (const key of ['tab', 'state', 'section', 'category', 'level']) {
    if (typeof query[key] === 'string' && /^[a-z0-9-]{1,60}$/.test(query[key])) filters[key] = query[key];
  }
  return filters;
}

router.post('/layout', limit, async (req, res) => {
  const { layout } = req.body;
  if (!['classic','dusk'].includes(layout)) return res.sendStatus(400);
  await records.set('0', 'pulse_layout', req.user.id, { layout });
  res.sendStatus(204);
});

router.get('/:guildId/pulse', ensureGuildAccess, async (req, res) => {
  const id = req.params.guildId;
  const [guild, settings] = await Promise.all([getGuild(id), getSettings(id)]);
  const live = require('../../botBridge').getClient()?.guilds?.cache?.get(id);
  const snapshot = await pulse.refresh(live, settings).catch(() => null);
  const data = await pulse.view(id, req.user.id, res.locals.access, snapshot);
  res.render('dashboard/pulse', { guild, settings, active: 'pulse', pulse: data, filters: filtersOf(req.query) });
});

async function renderFeed(req, res) {
  const { guildId } = req.params;
  const { id } = req.user;
  const access = res.locals.access;
  let notifications = await pulse.view(guildId, id, access);
  if (req.method === 'POST') {
    const { action, id: noticeId } = req.body || {};
    if (action !== 'all' && action !== 'read') return res.sendStatus(400);
    if (action === 'read' && !notifications.feed.some(item => item.id === noticeId)) return res.sendStatus(404);
    await pulse.update(guildId, id, action, { id: noticeId }, notifications.feed);
    notifications = await pulse.view(guildId, id, access);
  }
  res.set('Cache-Control', 'private, no-store');
  const unreadOnly = req.query.view === 'unread';
  res.render('partials/pulse-feed', { notifications, guildId, unreadOnly });
}
router.get('/:guildId/pulse/feed', ensureGuildAccess, limit, renderFeed);
router.post('/:guildId/pulse/feed', ensureGuildAccess, limit, renderFeed);

router.post('/:guildId/pulse', ensureGuildAccess, limit, async (req, res) => {
  const id = req.params.guildId;
  const query = new URLSearchParams(filtersOf(req.query)).toString();
  const back = '/dashboard/' + id + '/pulse' + (query ? '?' + query : '');
  if (req.body.action === 'refresh') {
    return manual(req, res, async () => {
      try {
        const guild = require('../../botBridge').getClient()?.guilds?.cache?.get(id);
        const snapshot = await pulse.refresh(guild, await getSettings(id), null, { force: true });
        if (snapshot) return res.redirect(back);
      } catch (err) {
        require('../../../bot/utils/logger').warn('Pulse refresh failed', id, err.name);
      }
      return res.status(503).render('error', { message: 'Не удалось обновить диагностику. Проверьте подключение бота.' });
    });
  }
  if (!['all','read','clear','prefs'].includes(req.body.action)) return res.sendStatus(400);
  const { feed } = await pulse.view(id, req.user.id, res.locals.access);
  await pulse.update(id, req.user.id, req.body.action, req.body, feed);
  res.redirect(back);
});
module.exports = router;
