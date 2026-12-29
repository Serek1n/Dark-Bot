const express = require('express');
const { PermissionFlagsBits } = require('discord.js');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuildChannels, getGuildRoles, getGuild, getUsers } = require('../../discordApi');
const { clampInt, parseWords, snowflake, saved, getSettings } = require('../../utils/common');

const { FILTERS, ACTIONS, diagnoseText } = require('../../../bot/modules/automod');
const mc = require('../../../bot/utils/moduleConfig');
const imageMod = require('../../../bot/modules/imageMod');
const imageBans = require('../../../bot/modules/imageBans');
const imageLearn = require('../../../bot/modules/imageLearn');
const imageCustom = require('../../../bot/modules/imageCustom');
const textProvider = require('../../../bot/modules/textModerationProvider');
const imageProvider = require('../../../bot/modules/imageModerationProvider');
const { probeHandlers } = require('../../utils/aiProviderProbe');
const { canManageProviders, requireProviderManager } = require('../../utils/aiProviderAccess');

const router = express.Router();

async function checkRules(req, res) {
  const { guildId } = req.params;
  const [guild, settings, channels, roles] = await Promise.all([
    getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId)
  ]);
  const sources = channels.filter((channel) => [0, 5, 10, 11, 12].includes(channel.type));
  const form = { content: '', channelId: null, roleIds: [], moderator: false };
  let result = null;
  let message = '';
  let missing = null;
  if (req.method === 'POST') {
    const body = req.body || {};
    const submittedRoles = [].concat(body.roleIds || []);
    form.content = typeof body.content === 'string' ? body.content.slice(0, 4000) : '';
    form.channelId = snowflake(body.channelId);
    form.roleIds = [...new Set(submittedRoles.map(snowflake).filter(Boolean))].slice(0, 25);
    form.moderator = body.moderator === 'on';
    const channel = sources.find((c) => c.id === form.channelId);
    if (!form.content.trim() || !channel || (body.content?.length || 0) > 4000 || submittedRoles.length > 25 ||
        submittedRoles.some((id) => !roles.some((role) => role.id === id))) {
      message = 'Укажите текст сообщения, канал и роли этого сервера.';
      res.status(400);
    } else {
      const live = require('../../botBridge').getClient()?.guilds?.cache?.get(guildId);
      const effectiveRoles = [live?.roles?.everyone, ...form.roleIds.map((id) => live?.roles?.cache?.get(id))];
      const moderator = form.moderator || effectiveRoles.some((role) => role?.permissions?.has(PermissionFlagsBits.ManageMessages));
      result = await diagnoseText(settings, { ...form, moderator });
      if (result.state === 'matched') {
        const actual = live?.channels?.cache?.get(form.channelId);
        const member = live?.members?.me;
        const have = member && actual?.permissionsFor?.(member);
        const permissions = ['ViewChannel', 'ManageMessages'];
        if (result.action === 'mute') permissions.push('ModerateMembers');
        if (have && member) missing = permissions.filter((permission) => {
          const current = permission === 'ModerateMembers' ? member.permissions : have;
          return !current?.has(PermissionFlagsBits[permission]);
        });
      }
    }
  }
  res.set('Cache-Control', 'no-store');
  return res.render('dashboard/automod-check', {
    guild, settings, active: 'automod', form, result, message, sources, roles, missing,
    deletions: await require('../../../bot/modules/automodDelivery').outstanding(guildId).catch(() => []),
    deleteRules: FILTERS,
    matched: FILTERS.find((filter) => filter.key === result?.key),
    permissionNames: require('../../../bot/utils/permissionNames')
  });
}
router.get('/:guildId/automod/check', ensureGuildAccess, checkRules);
router.post('/:guildId/automod/check', ensureGuildAccess, checkRules);

// ---- Automod ----
router.get('/:guildId/automod', ensureGuildAccess, async (req, res) => {
  const [guild, settings, channels, roles, banned, allowed, memCounts] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId), getGuildChannels(req.params.guildId), getGuildRoles(req.params.guildId), imageBans.list(req.params.guildId), imageBans.list(req.params.guildId, 'allow'), imageLearn.counts(req.params.guildId)]);
  const imgCfg = mc.read(settings, 'images');
  const learnJournal = await imageLearn.journal(req.params.guildId, 15);
  const learnUsers = learnJournal.length ? await getUsers([...new Set(learnJournal.map((e) => e.decidedBy).filter(Boolean))]).catch(() => ({})) : {};
  const canManage = await canManageProviders(req, guild);
  if (canManage) res.set('Cache-Control', 'no-store');
  res.render('dashboard/automod', {
    guild, settings, channels, roles,
    bannedWords: parseWords(settings.automodBannedWords),
    linkWhitelist: parseWords(settings.automodLinkWhitelist),
    ignoredChannels: parseWords(settings.automodIgnoredChannels),
    ignoredRoles: parseWords(settings.automodIgnoredRoles),
    filters: FILTERS, ruleCfg: (() => { try { const v = JSON.parse(settings.automodRules || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } })(),
    imgCfg, imgStatus: imageMod.status(),
    textAiCfg: mc.read(settings, 'textai'), textAiStatus: require('../../../bot/modules/textAi').status(),
    textProvider: canManage ? await textProvider.formState(req.params.guildId) : null,
    ownerSp: await require('../../../bot/modules/supportPack').ownerHasSp(guild?.owner_id, { fresh: true }),
    customs: await imageCustom.list(req.params.guildId), customStatus: imageCustom.status(), customMax: imageCustom.MAX_PER_GUILD, customPrompts: imageCustom.MAX_PROMPTS, query: { err: req.query.err ? String(req.query.err) : '' },
    textAiAccuracy: await require('../../../bot/modules/verdicts').aiAccuracy(req.params.guildId),
    learnTable: await imageLearn.table(req.params.guildId, imgCfg), memCounts, memMax: imageLearn.EXAMPLES_MAX,
    learnJournal, learnUsers,
    learnStep: { bad: imageLearn.STEP_BAD, ok: imageLearn.STEP_OK, min: imageLearn.MIN_OFF, max: imageLearn.MAX_OFF },
    banned, allowed, bannedMax: imageBans.MAX_PER_GUILD,
    active: 'automod'
  });
});

router.post('/:guildId/automod/provider', ensureGuildAccess, requireProviderManager, async (req, res) => {
  const { guildId } = req.params;
  try {
    const channels = req.body.remove === 'yes' ? [] : await getGuildChannels(guildId);
    await textProvider.configure(guildId, req.body, channels);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return res.status(400).render('error', { message: 'Проверьте канал, согласие на обработку, поставщика, ключ, модель, лимит и настройку DATA_KEY.' });
  }
  res.redirect(saved(guildId, 'automod') + '#text-provider');
});
router.post('/:guildId/automod/provider/test', ensureGuildAccess, ...probeHandlers(textProvider.probe, 'automod', '#text-provider'));
router.post('/:guildId/automod-image-api/test', ensureGuildAccess, ...probeHandlers(imageProvider.probe, 'automod-image-api'));

router.get('/:guildId/automod-image-api', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, channels] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId)]);
  const canManage = await canManageProviders(req, guild);
  if (canManage) res.set('Cache-Control', 'no-store');
  res.render('dashboard/automod-image-api', {
    guild, settings, channels, active: 'automod-image-api',
    imageChecksOn: settings.automodEnabled && mc.read(settings, 'images').enabled,
    imageProvider: canManage ? await imageProvider.formState(guildId) : null
  });
});

router.post('/:guildId/automod-image-api', ensureGuildAccess, requireProviderManager, async (req, res) => {
  const { guildId } = req.params;
  try {
    const channels = req.body.remove === 'yes' ? [] : await getGuildChannels(guildId);
    await imageProvider.configure(guildId, req.body, channels);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return res.status(400).render('error', { message: 'Проверьте канал, согласие на обработку, поставщика, ключ, модель, лимит и настройку DATA_KEY.' });
  }
  res.redirect(saved(guildId, 'automod-image-api'));
});

router.post('/:guildId/automod', ensureGuildAccess, async (req, res) => {
  const settings = await getSettings(req.params.guildId);
  const lines = (text, max, len) => [...new Set(String(text || '').split(/\r?\n/).map((w) => w.trim().toLowerCase().slice(0, len)).filter(Boolean))].slice(0, max);
  const ids = (v) => [...new Set([].concat(v ?? []).map(snowflake).filter(Boolean))].slice(0, 200);
  settings.automodBlockInvites = req.body.automodBlockInvites === 'on';
  settings.automodAntiSpam = req.body.automodAntiSpam === 'on';
  settings.automodSpamMessages = clampInt(req.body.automodSpamMessages, 2, 30, settings.automodSpamMessages);
  settings.automodSpamSeconds = clampInt(req.body.automodSpamSeconds, 2, 60, settings.automodSpamSeconds);
  settings.automodBannedWords = JSON.stringify(lines(req.body.bannedWords, 500, 64));
  // New rules: 0 switches a numeric rule off
  settings.automodBlockLinks = req.body.automodBlockLinks === 'on';
  settings.automodLinkWhitelist = JSON.stringify(lines(req.body.linkWhitelist, 100, 100).map((d) => d.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean));
  settings.automodDuplicates = req.body.automodDuplicates === 'on';
  settings.automodProfanity = req.body.automodProfanity === 'on';
  settings.automodZalgo = req.body.automodZalgo === 'on';
  settings.automodExtremist = req.body.automodExtremist === 'on';
  settings.automodPolitics = req.body.automodPolitics === 'on';
  settings.automodMentionLimit = clampInt(req.body.automodMentionLimit, 0, 50, settings.automodMentionLimit);
  settings.automodEmojiLimit = clampInt(req.body.automodEmojiLimit, 0, 100, settings.automodEmojiLimit);
  settings.automodCapsPercent = clampInt(req.body.automodCapsPercent, 0, 100, settings.automodCapsPercent);
  settings.automodCapsMinLength = clampInt(req.body.automodCapsMinLength, 5, 200, settings.automodCapsMinLength);
  // What to do with the author
  settings.automodAction = ['delete', 'warn', 'mute'].includes(req.body.automodAction) ? req.body.automodAction : 'delete';
  settings.automodMuteMinutes = clampInt(req.body.automodMuteMinutes, 1, 40320, settings.automodMuteMinutes);
  // Each rule: its own punishment ('' = the common one) and its own exceptions
  const rules = {};
  for (const f of FILTERS) {
    const action = ACTIONS.includes(req.body[`rule_${f.key}_action`]) ? req.body[`rule_${f.key}_action`] : '';
    const mute = clampInt(req.body[`rule_${f.key}_mute`], 0, 40320, 0);
    const ch = ids(req.body[`rule_${f.key}_ch`]);
    const roles = ids(req.body[`rule_${f.key}_roles`]);
    if (action || mute || ch.length || roles.length) rules[f.key] = { ...(action ? { action } : {}), ...(mute ? { mute } : {}), ...(ch.length ? { ch } : {}), ...(roles.length ? { roles } : {}) };
  }
  settings.automodRules = JSON.stringify(rules);
  // Names
  settings.automodNicknames = req.body.automodNicknames === 'on';
  settings.automodDehoist = req.body.automodDehoist === 'on';
  settings.automodNickReplacement = String(req.body.automodNickReplacement || '').trim().slice(0, 32) || 'Ник скрыт';
  // Pictures (AI)
  const img = req.body;
  // the extended models (text and 18+) only with the owner's Support Pack, asked fresh; without it the choice that was
  // there stays (it comes back with SP; a lapsed one is shown disabled and selected, so the form sends nothing for it)
  let ownerSpNow = null;
  const ownerSp = async () => (ownerSpNow ??= await require('../../../bot/modules/supportPack').ownerHasSp((await getGuild(req.params.guildId).catch(() => null))?.owner_id, { fresh: true }));
  const pick = async (sent, current) => (sent === 'base' ? 'base' : sent === 'large' && await ownerSp() ? 'large' : current || 'base');
  const nsfwModel = await pick(img.img_nsfwModel, mc.read(settings, 'images').nsfwModel);
  const clipModel = await pick(img.img_clipModel, mc.read(settings, 'images').clipModel);
  mc.write(settings, 'images', {
    nsfwModel,
    clipModel,
    enabled: img.img_enabled === 'on', sexual: img.img_sexual === 'on', suggestive: img.img_suggestive === 'on', extremism: img.img_extremism === 'on', violence: img.img_violence === 'on', selfHarm: img.img_selfHarm === 'on',
    level: ['soft', 'normal', 'strict'].includes(img.img_level) ? img.img_level : 'normal',
    allowNsfwChannels: img.img_allowNsfw === 'on', links: img.img_links === 'on', text: img.img_text === 'on', qr: img.img_qr === 'on',
    learn: img.img_learn === 'on', memory: img.img_memory === 'on',
    learnChannelId: snowflake(img.img_learnChannel) || null, learnLogChannelId: snowflake(img.img_learnLog) || null
  });
  // the downloaded models (CLIP: symbols, gore, self-harm; the ViT: the second opinion on 18+) are fetched now, not with the first picture
  const imgNow = mc.read(settings, 'images');
  if (imageMod.usesClip(imgNow)) require('../../../bot/modules/imageClip').ensureModel().catch(() => {});
  if (imageMod.usesClip(imgNow) && imgNow.clipModel === 'large') require('../../../bot/modules/imageClip').largeUsable();
  if (imageMod.usesVit(imgNow)) require('../../../bot/modules/imageVit').ensureModel().catch(() => {});
  if (imageMod.usesVit(imgNow) && imgNow.nsfwModel === 'large') require('../../../bot/modules/imageVit').largeUsable();
  // Text (AI): insults and threats
  const textAi = require('../../../bot/modules/textAi');
  const taiModel = await pick(img.tai_model, mc.read(settings, 'textai').model);
  mc.write(settings, 'textai', {
    enabled: img.tai_enabled === 'on', insult: img.tai_insult === 'on', threat: img.tai_threat === 'on',
    level: ['soft', 'normal', 'strict'].includes(img.tai_level) ? img.tai_level : 'normal',
    mode: ['verdict', 'delete', 'log'].includes(img.tai_mode) ? img.tai_mode : 'verdict',
    reviewBorderline: img.tai_review === 'on',
    model: taiModel
  });
  const taiNow = mc.read(settings, 'textai');
  if (taiNow.enabled) textAi.usable(); // the model is fetched now, not with the first message
  if (taiNow.enabled && taiNow.model === 'large') textAi.largeUsable();
  // Exceptions
  settings.automodIgnoredChannels = JSON.stringify(ids(req.body.ignoredChannels));
  settings.automodIgnoredRoles = JSON.stringify(ids(req.body.ignoredRoles));
  await settings.save();
  res.redirect(saved(req.params.guildId, 'automod'));
});

// «Обучение на ответах модераторов»: thresholds back to the sensitivity's own (one category or all); the memory cleared
// «Свои категории» of pictures (bot/modules/imageCustom.js)
const customBack = (guildId, err) => (err ? `/dashboard/${guildId}/automod?err=${encodeURIComponent(err)}#custom` : `${saved(guildId, 'automod')}#custom`);
router.post('/:guildId/automod/custom', ensureGuildAccess, async (req, res) => {
  const r = await imageCustom.add(req.params.guildId, { name: req.body.name, prompts: req.body.prompts });
  res.redirect(customBack(req.params.guildId, r.error));
});
router.post('/:guildId/automod/custom/:id(\\d+)/toggle', ensureGuildAccess, async (req, res) => {
  await imageCustom.toggle(req.params.guildId, req.params.id, req.body.enabled === '1');
  res.redirect(customBack(req.params.guildId));
});
router.post('/:guildId/automod/custom/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  await imageCustom.remove(req.params.guildId, req.params.id);
  res.redirect(`${saved(req.params.guildId, 'automod', 'deleted')}#custom`);
});
router.post('/:guildId/automod/learn/reset', ensureGuildAccess, async (req, res) => {
  const cat = Object.keys(imageMod.CATEGORIES).includes(req.body.category) ? req.body.category : null;
  await imageLearn.reset(req.params.guildId, cat);
  res.redirect(saved(req.params.guildId, 'automod', 'deleted') + '#learn');
});
router.post('/:guildId/automod/learn/forget', ensureGuildAccess, async (req, res) => {
  await imageLearn.forget(req.params.guildId);
  res.redirect(saved(req.params.guildId, 'automod', 'deleted') + '#learn');
});

// «Запрещённые картинки» / «Разрешённые картинки»: take a picture off its list (?list=allowed for the second)
router.post('/:guildId/automod/banned/:id/delete', ensureGuildAccess, async (req, res) => {
  await imageBans.unban(req.params.guildId, Number(req.params.id) || 0);
  res.redirect(saved(req.params.guildId, 'automod', 'deleted') + (req.query.list === 'allowed' ? '#allowed' : '#banned'));
});

module.exports = router;
