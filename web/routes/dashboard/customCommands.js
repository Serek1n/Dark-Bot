const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { CustomCommand } = require('../../../db');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();

// ---- Custom commands v2: «Когда → Условия → Действия» (bot/modules/customCommands.js) ----
const cc = () => require('../../../bot/modules/customCommands');
const MAX_RULES = 200; // the bot keeps them in memory

router.get('/:guildId/custom-commands', ensureGuildAccess, async (req, res) => {
  const { getGuildChannels, getGuildRoles } = require('../../discordApi');
  const [guild, rows, settings, channels, roles] = await Promise.all([getGuild(req.params.guildId), CustomCommand.findAll({ where: { guildId: req.params.guildId }, order: [['id', 'ASC']], raw: true }),
    getSettings(req.params.guildId), getGuildChannels(req.params.guildId).catch(() => []), getGuildRoles(req.params.guildId).catch(() => [])]);
  const rules = rows.map((r) => cc().normalize(r));
  for (const rule of rules) rule.needsReview = !rule.updatedBy && cc().roleActions(rule.actions).length > 0;
  const edit = req.query.edit ? rules.find((r) => String(r.id) === String(req.query.edit)) || null : null;
  // the run history: what the rules did, what failed and why (bot/modules/automationRuns.js)
  const history = require('../../../bot/modules/automationRuns');
  const RUN_FILTERS = ['all', 'problems', 'skipped', 'ok'];
  const runFilter = RUN_FILTERS.includes(req.query.runs) ? req.query.runs : 'all';
  const runRule = rules.some((r) => String(r.id) === String(req.query.rule)) ? Number(req.query.rule) : null;
  const [runs, runCounts] = await Promise.all([
    history.list(req.params.guildId, { outcome: runFilter === 'all' ? null : runFilter, ruleId: runRule, kind: 'rules', limit: 50 }).catch(() => []),
    history.counts(req.params.guildId, 14, Date.now(), 'rules').catch(() => ({ ok: 0, partial: 0, failed: 0, skipped: 0 }))
  ]);
  const runUsers = runs.length ? await require('../../discordApi').getUsers([...new Set(runs.map((r) => r.userId).filter(Boolean))]).catch(() => ({})) : {};
  res.render('dashboard/custom-commands', { guild, commands: rules, rules, edit, settings, channels, roles: roles.filter((r) => r.name !== '@everyone' && !r.managed), max: MAX_RULES, active: 'custom-commands',
    runs, runCounts, runUsers, runFilter, runRule, runKeepDays: history.KEEP_DAYS,
    eventTriggers: Object.fromEntries(Object.entries(cc().EVENT_TRIGGERS).map(([k, v]) => [k, { title: v.title }])) });
});

router.post('/:guildId/custom-commands/prefix', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const prefix = String(req.body.prefix || '').trim().slice(0, 3);
  if (!prefix || /\s/.test(prefix)) return res.redirect(saved(req.params.guildId, 'custom-commands', 'invalid'));
  settings.prefix = prefix;
  await settings.save();
  res.redirect(saved(req.params.guildId, 'custom-commands'));
});

/** The rule of the form: { row, error }. */
function ruleFromBody(body, prefix) {
  const kind = cc().KINDS.includes(body.kind) ? body.kind : 'command';
  let key = '';
  if (kind === 'command') {
    // a single word; strip the prefix if the admin typed it ("!rules" -> "rules")
    key = String(body.trigger || '').trim().toLowerCase().split(/\s+/)[0] || '';
    if (prefix && key.startsWith(prefix.toLowerCase())) key = key.slice(prefix.length);
    key = key.slice(0, 32);
    if (!key) return { error: 'trigger' };
  } else if (kind === 'keyword') {
    key = String(body.trigger || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
    if (key.length < 2) return { error: 'trigger' };
  } else if (kind === 'role') {
    key = /^\d{15,25}$/.test(String(body.roleKey || '')) ? String(body.roleKey) : '';
    if (!key) return { error: 'role' };
  } else if (kind === 'event') {
    key = Object.hasOwn(cc().EVENT_TRIGGERS, String(body.eventKey || '')) ? String(body.eventKey) : '';
    if (!key) return { error: 'event' };
  }
  const response = String(body.response || '').trim().slice(0, 2000);
  const embed = require('../../utils/embedForm').embedFromBody(body, 'ccEmbed');
  const { hasBody, parseEmbed } = require('../../../bot/utils/messageBuilder');
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const conditions = cc().conditionsOf({ roles: list(body.cond_roles), notRoles: list(body.cond_notRoles), channels: list(body.cond_channels), minBalance: Number(body.cond_minBalance || 0) }, kind);
  const actions = cc().actionsOf({ reply: body.act_reply === 'on' || !('kind' in body), // a form without «kind» (the old one) always replies
    channelId: body.act_channelId, giveRole: body.act_giveRole, takeRole: body.act_takeRole,
    xp: Number(body.act_xp || 0), coins: Number(body.act_coins || 0), thread: body.act_thread === 'on', threadName: body.act_threadName,
    delayMin: Math.max(0, Math.min(cc().MAX_DELAY_MIN, Math.trunc(Number(body.act_delayMin)) || 0)),
    else: { response: body.else_response, giveRole: body.else_giveRole, takeRole: body.else_takeRole } }, kind);
  const hasReply = actions.reply && (response || hasBody(parseEmbed(embed)));
  if (!hasReply && !actions.giveRole && !actions.takeRole && !actions.xp && !actions.coins && !actions.thread) return { error: 'action' };
  // an empty field takes the default; anything else is kept as typed, from 1 s (the bot never waits less than 1 s, and a
  // typed 0 used to turn silently into 3 or 30)
  const cdRaw = String(body.cooldownSec ?? '').trim();
  const cooldownSec = cdRaw === '' || !Number.isFinite(Number(cdRaw)) ? (kind === 'keyword' ? 30 : 3) : Math.max(1, Math.min(86400, Math.trunc(Number(cdRaw))));
  return { kind, key, row: { kind, response, embed, conditionsJson: JSON.stringify(conditions), actionsJson: JSON.stringify(actions), cooldownSec, enabled: body.enabled !== 'off' } };
}

async function refused(req, row) {
  const ids = cc().roleActions(cc().actionsOf(row.actionsJson, row.kind));
  if (!ids.length) return false;
  const guard = await require('../../utils/roles').roleGuard(req.params.guildId, req.user.id);
  return ids.some(guard.check);
}

router.post('/:guildId/custom-commands', ensureGuildAccess, async (req, res) => {
  const guildId = req.params.guildId;
  const settings = await getSettings(guildId);
  const r = ruleFromBody(req.body, settings.prefix);
  if (r.error) return res.redirect(saved(guildId, 'custom-commands', 'invalid'));
  if (await refused(req, r.row)) return res.redirect(saved(guildId, 'custom-commands', 'rolenotallowed'));
  r.row.updatedBy = req.user.id;
  const editId = Number(req.body.id) || 0;
  let row = editId ? await CustomCommand.findOne({ where: { id: editId, guildId } }) : null;
  // a command or a keyword with the same text is the same rule: saving it again replaces it
  if (!row && (r.kind === 'command' || r.kind === 'keyword')) row = await CustomCommand.findOne({ where: { guildId, trigger: cc().storedTrigger(r.kind, r.key) } });
  if (!row && (await CustomCommand.count({ where: { guildId } })) >= MAX_RULES) return res.redirect(saved(guildId, 'custom-commands', 'toomany'));
  const same = row && row.kind === r.kind && cc().keyOf(row) === r.key;
  const trigger = same ? row.trigger : cc().storedTrigger(r.kind, r.key);
  if (row && !same && await CustomCommand.findOne({ where: { guildId, trigger } })) return res.redirect(saved(guildId, 'custom-commands', 'invalid'));
  if (row) await row.update({ ...r.row, trigger });
  else await CustomCommand.create({ guildId, trigger, createdBy: req.user.id, ...r.row });
  res.redirect(saved(guildId, 'custom-commands'));
});

router.post('/:guildId/custom-commands/toggle/:id', ensureGuildAccess, async (req, res) => {
  const row = await CustomCommand.findOne({ where: { id: Number(req.params.id) || 0, guildId: req.params.guildId } });
  if (row && !row.enabled && await refused(req, row)) return res.redirect(saved(req.params.guildId, 'custom-commands', 'rolenotallowed'));
  if (row) await row.update({ enabled: !row.enabled });
  res.redirect(saved(req.params.guildId, 'custom-commands'));
});

router.post('/:guildId/custom-commands/delete/:id', ensureGuildAccess, async (req, res) => {
  await CustomCommand.destroy({ where: { id: req.params.id, guildId: req.params.guildId } });
  res.redirect(saved(req.params.guildId, 'custom-commands', 'deleted'));
});

router.ruleFromBody = ruleFromBody; // the form → rule, for tests (test_harness/run_ui_fixes.js)
module.exports = router;
