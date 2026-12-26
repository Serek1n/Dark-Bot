// «Тур новичка и база знаний»: the tour's settings, its steps and the card (bot/modules/onboarding.js); the articles of
// the knowledge base with their votes (bot/modules/wiki.js).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getGuildRoles } = require('../../discordApi');
const { roleGuard } = require('../../utils/roles');
const { saved, getSettings } = require('../../utils/common');

const router = express.Router();
const db = () => require('../../../db');
const mc = () => require('../../../bot/utils/moduleConfig');
const onb = () => require('../../../bot/modules/onboarding');
const wiki = () => require('../../../bot/modules/wiki');
const client = () => require('../../botBridge').getClient();
const wantsJson = (req) => require('../../middleware/fetchProtocol').wantsJson(req);

// ---- the tour ----
async function tourPage(req, res, problem = null, status = 200) {
  const { guildId } = req.params;
  const [guild, settings, channels, allRoles, guard] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildChannels(guildId), getGuildRoles(guildId), roleGuard(guildId, req.user?.id)]);
  const [steps, stats] = await Promise.all([onb().stepsOf(guildId), onb().stats(guildId)]);
  res.status(status).render('dashboard/onboarding', {
    guild, settings, channels, roles: guard.annotate(allRoles), active: 'onboarding', cfg: mc().read(settings, 'onboard'), steps, stats, problem,
    errors: req.query.err ? String(req.query.err).split(',') : []
  });
}
router.get('/:guildId/onboarding', ensureGuildAccess, (req, res) => tourPage(req, res));

router.post('/:guildId/onboarding/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('onboard', req.body);
  delete values.channelId; delete values.messageId; // set only by «Опубликовать»
  const settings = await getSettings(guildId);
  const cur = mc().read(settings, 'onboard');
  if (values.passRoleId && values.passRoleId !== cur.passRoleId && (await roleGuard(guildId, req.user?.id)).check(values.passRoleId)) fieldErrors.passRoleId = 'Эту роль бот не может выдавать или вы не можете её назначить';
  if (Object.keys(fieldErrors).length) return wantsJson(req) ? res.status(400).json({ ok: false, fieldErrors }) : res.redirect(`/dashboard/${guildId}/onboarding?invalid=1&err=${Object.keys(fieldErrors).join(',')}`);
  mc().write(settings, 'onboard', values);
  await settings.save();
  // the card shows the title and the text: keep it in step when it is out
  if (cur.channelId && cur.messageId && client()) await onb().publish(client(), guildId, cur.channelId).catch(() => {});
  if (wantsJson(req)) return res.json({ ok: true });
  res.redirect(saved(guildId, 'onboarding'));
});

router.post('/:guildId/onboarding/publish', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const channelId = String(req.body.channelId || '');
  if (!/^\d{15,25}$/.test(channelId)) return tourPage(req, res, 'Выберите канал для карточки тура.', 400);
  if (!client()) return tourPage(req, res, 'Бот сейчас не в сети — опубликуйте карточку позже.', 503);
  try { await onb().publish(client(), guildId, channelId); } catch (err) {
    if (err instanceof onb().OnboardError) return tourPage(req, res, err.message, 400);
    throw err;
  }
  res.redirect(saved(guildId, 'onboarding', 'published'));
});

/** One step from the form: { key, position, text, options } (options cleaned, empty ones dropped). */
function stepFromBody(b) {
  const options = [];
  for (let i = 0; i < onb().MAX_OPTIONS; i++) {
    const o = onb().cleanOption({ label: b[`o${i}_label`], next: b[`o${i}_next`], roles: b[`o${i}_roles`], correct: b[`o${i}_correct`] });
    if (o) options.push(o);
  }
  const position = Number.parseInt(b.position, 10);
  return { key: String(b.key || '').trim().toLowerCase(), position: Number.isInteger(position) ? Math.max(0, Math.min(999, position)) : 0, text: String(b.text || '').replace(/\r\n/g, '\n').trim().slice(0, 1500), options };
}

async function saveStep(req, res, id) {
  const { guildId } = req.params;
  const steps = await onb().stepsOf(guildId);
  const old = id ? steps.find((s) => s.id === Number(id)) : null;
  if (id && !old) return res.redirect(saved(guildId, 'onboarding', 'gone'));
  const step = stepFromBody(req.body);
  if (!id && !req.body.position) step.position = steps.length ? Math.max(...steps.map((s) => s.position)) + 1 : 0;
  // a renamed key: the answers that led to it follow (checked together with the rest)
  const renamed = old && old.key !== step.key;
  const follow = (s) => (renamed ? { ...s, options: s.options.map((o) => (o.next === old.key ? { ...o, next: step.key } : o)) } : s);
  const next = [...steps.filter((s) => s.id !== Number(id)).map(follow), step];
  const why = onb().validate(next);
  if (why) return tourPage(req, res, why, 400);
  // a role newly bound to an answer must be one this user may hand out through the bot
  const had = new Set((old?.options || []).flatMap((o) => o.roles));
  const guard = await roleGuard(guildId, req.user?.id);
  const bad = step.options.flatMap((o) => o.roles).filter((r) => !had.has(r) && guard.check(r));
  if (bad.length) return tourPage(req, res, `Эти роли бот не может выдавать или вы не можете их назначать: ${bad.join(', ')}.`, 400);
  const { OnboardStep } = db();
  if (renamed) {
    for (const s of steps) {
      if (s.id === old.id || !s.options.some((o) => o.next === old.key)) continue;
      await OnboardStep.update({ options: JSON.stringify(s.options.map((o) => (o.next === old.key ? { ...o, next: step.key } : o))) }, { where: { id: s.id } });
    }
  }
  const row = { key: step.key, position: step.position, text: step.text, options: JSON.stringify(step.options) };
  if (old) await OnboardStep.update(row, { where: { id: old.id, guildId } }); else await OnboardStep.create({ guildId, ...row });
  res.redirect(saved(guildId, 'onboarding'));
}
router.post('/:guildId/onboarding/step', ensureGuildAccess, (req, res) => saveStep(req, res, null));
router.post('/:guildId/onboarding/step/:id(\\d+)', ensureGuildAccess, (req, res) => saveStep(req, res, req.params.id));
router.post('/:guildId/onboarding/step/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const steps = await onb().stepsOf(guildId);
  const gone = steps.find((s) => s.id === Number(req.params.id));
  if (gone) {
    const from = steps.filter((s) => s.id !== gone.id && s.options.some((o) => o.next === gone.key));
    if (from.length) return tourPage(req, res, `На шаг «${gone.key}» ведут ответы шагов ${from.map((s) => `«${s.key}»`).join(', ')} — сначала измените их.`, 400);
    await db().OnboardStep.destroy({ where: { id: gone.id, guildId } });
  }
  res.redirect(saved(guildId, 'onboarding', 'deleted'));
});

// ---- the knowledge base ----
async function wikiPage(req, res, problem = null, status = 200, draft = null) {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const [articles, productVotes, misses] = await Promise.all([
    db().WikiArticle.findAll({ where: { guildId }, order: [['title', 'ASC']] }), wiki().productVotes(guildId, req.lang),
    db().sequelize.query("SELECT json_extract(value,'$.area') AS area, SUM(json_extract(value,'$.count')) AS count FROM guild_records WHERE guildId=? AND kind='dusk_miss' AND expires>? GROUP BY area ORDER BY count DESC", {
      replacements: [guildId, new Date()], type: require('sequelize').QueryTypes.SELECT
    })
  ]);
  res.status(status).render('dashboard/onboarding-wiki', { guild, settings, active: 'onboarding-wiki', cfg: mc().read(settings, 'onboard'), articles, productVotes, misses, problem, draft, max: wiki().MAX_ARTICLES });
}
router.get('/:guildId/onboarding-wiki', ensureGuildAccess, (req, res) => wikiPage(req, res));

router.post('/:guildId/onboarding-wiki/settings', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { values, fieldErrors } = mc().fromForm('onboard', { ...req.body, _fields: 'wikiEnabled,wikiToTickets' });
  const settings = await getSettings(guildId);
  mc().write(settings, 'onboard', values);
  await settings.save();
  if (wantsJson(req)) return res.json({ ok: true, fieldErrors });
  res.redirect(saved(guildId, 'onboarding-wiki'));
});

async function saveArticle(req, res, id) {
  const { guildId } = req.params;
  try { await wiki().save(guildId, req.body, req.user?.id || null, id); } catch (err) {
    if (err instanceof wiki().WikiError) return wikiPage(req, res, err.message, 400, { id: id ? Number(id) : null, ...req.body });
    throw err;
  }
  res.redirect(saved(guildId, 'onboarding-wiki'));
}
router.post('/:guildId/onboarding-wiki/article', ensureGuildAccess, (req, res) => saveArticle(req, res, null));
router.post('/:guildId/onboarding-wiki/article/:id(\\d+)', ensureGuildAccess, (req, res) => saveArticle(req, res, req.params.id));
router.post('/:guildId/onboarding-wiki/article/:id(\\d+)/delete', ensureGuildAccess, async (req, res) => {
  await wiki().remove(req.params.guildId, req.params.id);
  res.redirect(saved(req.params.guildId, 'onboarding-wiki', 'deleted'));
});

module.exports = router;
