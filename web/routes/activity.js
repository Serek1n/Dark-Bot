const router = require('express').Router();
const db = require('../../db');
const predictions = require('../../bot/modules/predictions');
const records = require('../../bot/utils/records');
const { PermissionFlagsBits: P } = require('discord.js');

async function member(req, res, next) {
  const { guildId } = req.params;
  if (!req.user?.id || !req.isAuthenticated?.() || !/^\d{15,25}$/.test(guildId)) return res.sendStatus(403);
  const guild = require('../botBridge').getClient()?.guilds.cache.get(guildId);
  const user = await guild?.members.fetch({ user: req.user.id, force: true }).catch(() => null);
  if (!user || !await records.get(guildId, 'activity')) return res.sendStatus(403);
  res.locals.member = user;
  res.set('Cache-Control', 'no-store');
  next();
}
router.get('/:guildId', member, async (req, res) => {
  const { guildId } = req.params;
  const { member } = res.locals;
  const settings = await db.GuildSettings.findByPk(guildId);
  const mc = require('../../bot/utils/moduleConfig');
  const scope = mc.scopeOf(settings, 'groups');
  const cards = settings?.groupsEnabled ? await db.BoardCard.findAll({ where: { guildId }, order: [['updatedAt','DESC']], limit: 50 }) : [];
  const visible = cards.filter((card) => {
    const ch = member.guild.channels.cache.get(card.channelId);
    return ch && !ch.isThread?.() && ch.permissionsFor(member).has([P.ViewChannel,P.ReadMessageHistory]) &&
      mc.scopeAllows(scope, { channelId: ch.id, roles: [...member.roles.cache.keys()] }).ok;
  });
  const markets = await db.GuildRecord.findAll({ where: { guildId, kind: 'prediction' }, order: [['createdAt','DESC']], limit: 15 });
  res.removeHeader('X-Frame-Options');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors https://discord.com https://*.discord.com; form-action 'self'");
  res.render('activity', { cards: visible, markets, balance: await records.get(guildId,'practice',member.id) ?? 1000 });
});
router.post('/:guildId', member, async (req, res) => {
  const { guildId } = req.params;
  const { member } = res.locals;
  const { action, key, title, side, stake, hours } = req.body;
  if (action !== 'bet' && member.id !== member.guild.ownerId) return res.sendStatus(403);
  if (action !== 'open' && typeof key !== 'string') return res.sendStatus(400);
  try {
    if (action === 'open') await predictions.open(guildId, title, Date.now() + Number(hours) * 3600000);
    else if (action === 'bet') await predictions.bet(guildId, key, member.id, side, Number(stake));
    else if (action === 'settle') await predictions.settle(guildId, key, side);
    else return res.sendStatus(400);
  } catch (e) { if (e instanceof RangeError) return res.sendStatus(409); throw e; }
  res.redirect('/activity/' + guildId);
});
module.exports = router;
