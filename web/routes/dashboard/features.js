const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();
const fields = require('../../utils/portableFields');

// ---- Features: switch parts of the bot on and off ----
const { FEATURES } = require('../../../bot/utils/features');

router.get('/:guildId/features', ensureGuildAccess, async (req, res) => {
  const [guild, settings] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId)]);
  res.render('dashboard/features', { guild, settings, features: FEATURES, active: 'features' });
});

// «Базовые настройки»: what belongs to the whole bot on this server, not to one module (its language, its time zone)
router.get('/:guildId/settings', ensureGuildAccess, async (req, res) => {
  const { getGuildChannels } = require('../../discordApi');
  const [guild, settings, channels] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId).catch(() => [])]);
  const P = require('../../utils/portability');
  // the result of a loaded file: kept, matched by name and left out (the names of what was not found)
  let imported = null;
  try { imported = req.query.imp ? JSON.parse(Buffer.from(String(req.query.imp), 'base64url').toString('utf8')) : null; } catch { imported = null; }
  res.render('dashboard/settings', { guild, settings, channels, Z: require('../../../shared/zones'), active: 'settings', brand: require('../../../bot/utils/moduleConfig').read(settings, 'brand'), MODULE_TITLES: P.MODULE_TITLES, imported });
});

// ---- «Перенос настроек»: the file, loading it here, a module back to its defaults ----
router.get('/:guildId/settings/export', ensureGuildAccess, async (req, res) => {
  const { getGuildChannels, getGuildRoles } = require('../../discordApi');
  const [guild, settings, channels, roles] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId).catch(() => []), getGuildRoles(req.params.guildId).catch(() => [])]);
  const P = require('../../utils/portability');
  // dark-settings/2: the settings and the server's own lists (custom commands, scripts, achievements, level roles, shop, access)
  const collections = await P.exportCollections(require('../../../db'), req.params.guildId, req.access);
  const file = P.exportSettings(settings, { access: req.access, guild, channels, roles, collections });
  if (req.query.format === 'build') {
    const signatures = require('../../../bot/modules/attestations');
    if (!req.access?.full || !req.user?.id || guild.owner_id !== req.user.id || !signatures.enabled()) return res.sendStatus(403);
    try {
      const bundle = signatures.build(file, req.query.scripts === '1');
      return res.attachment('dark-build.json').json(bundle);
    } catch (e) { if (e instanceof RangeError) return res.sendStatus(400); throw e; }
  }
  if (req.query.format === 'yaml') {
    res.set('Content-Type', 'application/yaml; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="dark-settings-${req.params.guildId}.yaml"`);
    return res.send(require('js-yaml').dump(file, { lineWidth: 120, noRefs: true }));
  }
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="dark-settings-${req.params.guildId}.json"`);
  res.send(JSON.stringify(file, null, 2));
});
router.post('/:guildId/settings/import', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { getGuildChannels, getGuildRoles } = require('../../discordApi');
  const P = require('../../utils/portability');
  let file;
  try {
    file = P.parseFile(req.body.json);
    if (file?.format === 'dark-build/1') {
      file = require('../../../bot/modules/attestations').verify('build', file.token);
      if (!file) return res.redirect(saved(guildId, 'settings', 'invalid'));
    }
  } catch (err) {
    if (err.status === 413) return res.status(413).render('error', { message: err.message });
    return res.redirect(saved(guildId, 'settings', 'invalid'));
  }
  const [settings, channels, roles] = await Promise.all([getSettings(guildId), getGuildChannels(guildId).catch(() => []), getGuildRoles(guildId).catch(() => [])]);
  const attributes = settings.constructor.rawAttributes;
  // step 1: what has no match here — a person picks a channel or a role for each before anything is written
  let map = null;
  if (req.body.mapDone === '1') {
    map = {};
    for (const [k, v] of Object.entries(req.body)) { const m = /^map_(\d{15,25})$/.exec(k); if (m) map[m[1]] = /^\d{15,25}$/.test(String(v)) ? String(v) : ''; }
  } else {
    let todo;
    try { todo = P.unresolved(file, { access: req.access, attributes, channels, roles }); } catch { return res.redirect(saved(guildId, 'settings', 'invalid')); }
    if (todo.length) {
      const guild = await getGuild(guildId);
      return res.render('dashboard/settings-import', { guild, settings, active: 'settings', todo: todo.slice(0, 100), more: Math.max(0, todo.length - 100), json: String(req.body.json), from: file.guild?.name || null,
        channels: channels.filter((c) => c.type !== 4 || todo.some((t) => t.type === 4)), roles: roles.filter((r) => r.name !== '@everyone' && !r.managed) });
    }
  }
  let r;
  try {
    r = P.importSettings(file, { access: req.access, attributes, channels, roles, map });
    if (!fields.validate(r.values, settings, channels, roles)) return res.redirect(saved(guildId, 'settings', 'invalid'));
  } catch { return res.redirect(saved(guildId, 'settings', 'invalid')); }
  const db = require('../../../db');
  // step 2, the dry run: what would change — the settings field by field, the lists by what is added and changed
  if (req.body.confirm !== '1') {
    const lists = {};
    for (const c of P.COLLECTIONS) if (r.collections[c.key]?.length) lists[c.key] = await db[c.model].findAll({ where: { guildId }, raw: true });
    const diff = P.plan(r, settings, lists);
    for (const c of diff.collections) c.allowed = fields.mayLoad(req.access, c.scope);
    const guild = await getGuild(guildId);
    return res.render('dashboard/settings-import-preview', { guild, settings, active: 'settings', diff, json: String(req.body.json), map: map || {}, from: file.guild?.name || null, format: file.format, dropped: r.report.dropped.length });
  }
  const keys = P.COLLECTIONS.filter((c) => r.collections[c.key] && req.body[`apply_${c.key}`] === 'on' && fields.mayLoad(req.access, c.scope)).map((c) => c.key);
  const guard = await require('../../utils/automationGuard').automationGuard(guildId, req.user.id, keys.includes('scripts'));
  try {
    P.checkSettingsRoles(r.values, guard);
    await db.inTransaction(async (transaction) => {
      await P.applyCollections(db, guildId, r, keys, req.user.id, transaction, guard, req.access);
      settings.set(r.values);
      await settings.save({ transaction });
    });
  } catch (err) {
    if (err.requiredScope) return require('../../utils/access').forbidden(req, res, [err.requiredScope]);
    if (err.importError) return res.redirect(saved(guildId, 'settings', err.importError));
    throw err;
  }
  require('../../utils/access').forgetGuild(guildId);
  require('../../../bot/modules/branding').forget(guildId);
  const imp = Buffer.from(JSON.stringify({ kept: r.report.kept, mapped: r.report.mapped, dropped: r.report.dropped.slice(0, 20).map((d) => d.name || d.id), more: Math.max(0, r.report.dropped.length - 20), lists: keys.length })).toString('base64url');
  res.redirect(`/dashboard/${guildId}/settings?importdone=1&imp=${imp}`);
});
router.post('/:guildId/settings/reset-module', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const settings = await getSettings(guildId);
  const done = require('../../utils/portability').resetModule(settings, String(req.body.module || ''), settings.constructor.rawAttributes, req.access);
  if (!done.length) return res.redirect(saved(guildId, 'settings', 'invalid'));
  await settings.save();
  require('../../../bot/modules/branding').forget(guildId);
  res.redirect(saved(guildId, 'settings', 'moduleReset'));
});

router.post('/:guildId/language', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const lang = ['ru', 'en', 'auto'].includes(req.body.language) ? req.body.language : 'auto';
  if (lang !== settings.language) {
    const effective = lang === 'auto' ? null : lang;
    if (effective) require('../../../i18n/settings').switchDefaults(settings, effective);
    settings.language = lang;
  }
  // the command names: the bot picks the change up within a minute and registers this server's commands again
  if (req.body.commandLang !== undefined) settings.commandLang = ['ru', 'en', 'auto'].includes(req.body.commandLang) ? req.body.commandLang : 'auto';
  // the language of single channels (their threads too): { channelId: 'ru' | 'en' }, up to 50
  if (req.body.channelLangsSent === '1') {
    const map = {};
    for (const [k, v] of Object.entries(req.body)) {
      const m = /^channelLangs_(\d+)_channelId$/.exec(k);
      if (!m || !/^\d{15,25}$/.test(String(v))) continue;
      const lang = req.body[`channelLangs_${m[1]}_lang`] === 'en' ? 'en' : 'ru';
      if (Object.keys(map).length < 50) map[String(v)] = lang;
    }
    settings.channelLanguages = JSON.stringify(map);
  }
  if (settings.changed()) await settings.save();
  res.redirect(saved(req.params.guildId, 'settings'));
});

router.post('/:guildId/features', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  FEATURES.forEach((f) => { settings[f.field] = req.body[f.field] === 'on'; });
  await settings.save();
  res.redirect(saved(req.params.guildId, 'features'));
});

// One module on or off, from a switch (the top menu, a module's header, the home page, the modules page). Answers JSON
// for the switch; a form without scripts gets the page back. "also" switches off the modules that depend on this one
// (Магазин without Экономика) when the person ticked them in the dialog.
router.post('/:guildId/modules/:key', ensureGuildAccess, async (req, res) => {
  const { BY_KEY, dependentsOf } = require('../../modules');
  const m = BY_KEY.get(req.params.key);
  const wantsJson = require('../../middleware/fetchProtocol').wantsJson(req);
  if (!m || !m.field) return wantsJson ? res.status(404).json({ ok: false }) : res.redirect(`/dashboard/${req.params.guildId}/features`);
  const on = req.body.on === '1' || req.body.on === 'true' || req.body.on === 'on';
  const settings = await getSettings(req.params.guildId);
  const changed = [m.key];
  settings[m.field] = on;
  if (!on) {
    const allowed = new Set(dependentsOf(m.key));
    for (const k of [].concat(req.body.also || [])) {
      const d = BY_KEY.get(String(k));
      if (d && d.field && allowed.has(d.key)) { settings[d.field] = false; changed.push(d.key); }
    }
  }
  await settings.save();
  if (changed.includes('logs')) require('../../../bot/modules/serverLog').invalidate(req.params.guildId); // the logs stop/start now, not in 30 s
  if (wantsJson) return res.json({ ok: true, on, changed });
  const back = String(req.body.back || '');
  res.redirect(back.startsWith(`/dashboard/${req.params.guildId}`) ? back : saved(req.params.guildId, 'features'));
});

// "Доска почёта" was removed: an old bookmark opens the overview instead of an error.
router.get('/:guildId/starboard', (req, res) => {
  const id = require('../../utils/common').snowflake(req.params.guildId);
  res.redirect(301, id ? `/dashboard/${id}` : '/dashboard');
});

module.exports = router;
