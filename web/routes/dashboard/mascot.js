const router = require('express').Router();
const { rateLimit } = require('../../middleware/rateLimit');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { ask, readTopic, validTopic, MAX_QUESTION } = require('../../../bot/modules/mascot');
const { pages, guide } = require('../../../bot/modules/panelKnowledge');
const { statusOf } = require('../../../bot/modules/mascotStatus');
const { getSettings } = require('../../utils/common');
const { canOpen } = require('../../modules');
const records = require('../../../bot/utils/records');
const limit = rateLimit({ windowMs: 60_000, max: 12 });

const readable = (req, page) => Boolean(req.params.guildId && req.access && pages().has(page) &&
  canOpen({ full: req.access?.full, scopes: [...(req.access?.scopes || [])], reason: req.access?.reason }, page));

async function panelContext(req, article, lang, settings) {
  const page = article?.page;
  if (!readable(req, page)) return null;
  const href = `/dashboard/${req.params.guildId}${page === 'overview' ? '' : '/' + page}` +
    (article.setting ? '#find=' + encodeURIComponent(article.setting) : '');
  const status = await statusOf(req.params.guildId, settings, page, lang).catch(() => ({}));
  return { href, ...status };
}

async function answer(req, res) {
  const lang = req.lang === 'en' ? 'en' : 'ru';
  const { guildId } = req.params;
  const { question, topic, page, vote, previous, previousSetting, inspect } = req.body || {};
  const area = typeof page === 'string' && readable(req, page) ? page : null;
  const expires = new Date(Date.now() + 30 * 86400000);
  if (inspect === 'section') {
    if (!area) return res.sendStatus(403);
    const access = { ...req.access, scopes: [...(req.access.scopes || [])] };
    const pulse = await require('../../../bot/modules/pulse').view(guildId, req.user.id, access);
    const { t } = require('../../../i18n');
    const findings = pulse.items.filter(item => item.page === area && item.category === 'error' && !item.fixed);
    return res.json({
      article: guide(area, lang),
      topics: [],
      settingsLinks: [...new Set(pages().get(area).entries.map(entry => entry[lang]))].filter(Boolean).slice(0, 5)
        .map(label => ({
          label,
          href: '/dashboard/' + guildId + (area === 'overview' ? '' : '/' + area) + '#find=' + encodeURIComponent(label)
        })),
      diagnostics: {
        at: pulse.at || null,
        stale: pulse.stale || !require('../../botBridge').getClient(),
        total: findings.length,
        findings: findings.slice(0, 5).map(({ text, steps }) => ({ text: t(text, lang), steps: t(steps || '', lang) })),
        href: '/dashboard/' + guildId + '/pulse?tab=errors&state=open&section=' + encodeURIComponent(area)
      }
    });
  }
  if (vote !== undefined) {
    if (!guildId || !readTopic(topic) || !['1', '-1'].includes(vote)) return res.sendStatus(400);
    await records.set(guildId, 'wiki_product_vote', `${req.user.id}:${topic}`, { vote: Number(vote) }, expires);
    return res.json({ ok: true });
  }
  const settings = guildId ? await getSettings(guildId) : null;
  const commandLang = ['en', 'ru'].includes(settings?.commandLang) ? settings.commandLang : lang;
  let result;
  if (validTopic(topic)) {
    result = readTopic(topic, { lang, commandLang });
    if (!result) return res.sendStatus(404);
  } else {
    if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION) return res.sendStatus(400);
    result = await ask(question, { lang, commandLang, page: area, previous, previousSetting });
    if (guildId && !result.article) {
      const key = `${new Date().toISOString().slice(0, 10)}:${area || 'general'}`;
      await require('../../../db').inTransaction(async (transaction) => {
        const previous = await records.get(guildId, 'dusk_miss', key, transaction);
        await records.set(guildId, 'dusk_miss', key, { area: area || 'general', count: (previous?.count || 0) + 1 }, expires, transaction);
      });
    }
  }
  const [context, ...sections] = await Promise.all([
    panelContext(req, result.article, lang, settings),
    ...(result.sections || []).map(async (article) => ({ article, context: await panelContext(req, article, lang, settings) }))
  ]);
  return res.json({ ...result, sections, context, canVote: Boolean(guildId && result.article) });
}

router.post('/assistant', limit, answer);
router.post('/:guildId/assistant', ensureGuildAccess, limit, answer);

module.exports = router;
