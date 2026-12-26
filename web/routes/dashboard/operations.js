const router = require('express').Router();
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles } = require('../../discordApi');
const { getSettings } = require('../../utils/common');
const db = require('../../../db');
const records = require('../../../bot/utils/records');
const studio = require('../../../bot/modules/studio');
const providers = require('../../../bot/modules/providers');
const signatures = require('../../../bot/modules/attestations');
const mc = require('../../../bot/utils/moduleConfig');
const categories = ['messages', 'members', 'punishments', 'voice', 'files', 'server', 'roles', 'channels'];
const base = '/:guildId/operations';

async function owner(req, res, next) {
  const guild = await getGuild(req.params.guildId);
  if (!guild?.owner_id || guild.owner_id !== req.user?.id || !req.access?.full) return res.sendStatus(403);
  res.locals.guild = guild;
  next();
}
router.get(base, ensureGuildAccess, owner, async (req, res) => {
  const { guildId } = req.params;
  const recent = (kind) => db.GuildRecord.findAll({ where: { guildId, kind }, limit: 30, order: [['createdAt', 'DESC']] });
  const [settings, channels, roles, archive, profile, observation, decisions, versions, supply, metrics, chatProvider] = await Promise.all([
    getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId), records.get(guildId, 'archive'),
    records.get(guildId, 'studio'), require('../../../bot/modules/operations').observationStatus(guildId), recent('decision'), recent('persona'),
    db.EconomySupply.findAll({ where: { guildId }, order: [['day', 'DESC']], limit: 30 }), records.get('0', 'runtime'),
    records.get(guildId, 'provider', 'guild')
  ]);
  const activity = await records.get(guildId, 'activity');
  const template = profile && signatures.enabled() ? signatures.sign('studio', studio.profile({ ...profile, external: false, channel: '', budget: 0 })) : '';
  res.render('dashboard/operations', { active: 'features', axes: studio.axes, activity, template, settings, channels, roles, categories, mc,
    archive: archive || {}, profile: profile || {}, observation, decisions, versions, supply, metrics, chatProvider: providers.formState(chatProvider) });
});
router.post(base, ensureGuildAccess, owner, async (req, res) => {
  const { guildId } = req.params;
  const b = req.body;
  const channels = await getGuildChannels(guildId);
  const known = (id) => channels.some((c) => c.type === 0 && c.id === id);
  switch (b.action) {
    case 'compare': {
      if (![b.a,b.b,b.text].every((v) => typeof v === 'string')) return res.sendStatus(400);
      try { return res.json(await studio.compare(res.locals.guild, req.user.id, b.a, b.b, b.text)); }
      catch (err) { return res.sendStatus(err instanceof RangeError ? 400 : 503); }
    }
    case 'provider':
      try { await providers.configure(guildId, 'guild', b); }
      catch (err) { if (err instanceof RangeError) return res.sendStatus(400); throw err; }
      break;
    case 'activity':
      if (b.enabled === 'on') await records.set(guildId, 'activity', 'config', true);
      else await records.remove(guildId, 'activity', 'config');
      break;
    case 'preview':
    case 'import': {
      const data = signatures.verify('studio', b.token);
      if (!data) return res.sendStatus(400);
      if (b.action === 'preview') return res.render('dashboard/template', { data, token: b.token });
      await studio.save(guildId, { ...data, channel: '', external: false, budget: 0 });
      break;
    }
    case 'archive': {
      const cfg = { days: Math.min(30, Math.max(1, parseInt(b.days, 10) || 7)), sources: [].concat(b.sources || []).filter(known) };
      for (const key of categories) {
        if (!b[key]) continue;
        if (!known(b[key]) || cfg.sources.includes(b[key])) return res.sendStatus(400);
        cfg[key] = b[key];
      }
      if (categories.some((k) => cfg[k])) await records.set(guildId, 'archive', 'config', cfg);
      else await records.remove(guildId, 'archive', 'config');
      require('../../../bot/modules/serverLog').invalidate(guildId);
      break;
    }
    case 'start':
      await records.set(guildId, 'observation', 'config', { by: req.user.id, until: Date.now() + 48 * 3600000 });
      break;
    case 'stop':
      await records.remove(guildId, 'observation', 'config');
      break;
    case 'review': {
      if (!['correct', 'false'].includes(b.verdict) || typeof b.key !== 'string') return res.sendStatus(400);
      const row = await db.GuildRecord.findOne({ where: { guildId, kind: 'decision', key: b.key } });
      if (!row) return res.sendStatus(404);
      await row.update({ value: { ...row.value, verdict: b.verdict } });
      break;
    }
    case 'studio':
      if ((b.channel || b.external) && !known(b.channel)) return res.sendStatus(400);
      await studio.save(guildId, b);
      break;
    case 'restore': {
      if (typeof b.key !== 'string') return res.sendStatus(400);
      const old = await records.get(guildId, 'persona', b.key);
      if (!old) return res.sendStatus(404);
      await studio.save(guildId, old);
      break;
    }
    default: return res.sendStatus(400);
  }
  res.redirect('/dashboard/' + guildId + '/operations');
});
module.exports = router;
