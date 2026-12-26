const router = require('express').Router();
const { rateLimit } = require('../../middleware/rateLimit');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { ask, MAX_QUESTION } = require('../../../bot/modules/mascot');
const knowledge = require('../../../bot/modules/productKnowledge');
const { getSettings, parseJson } = require('../../utils/common');
const { canOpen } = require('../../modules');
const records = require('../../../bot/utils/records');
const { t } = require('../../../i18n');
const limit = rateLimit({ windowMs: 60_000, max: 12 });

const pages = { logs: 'logs', automod: 'automod', giveaways: 'giveaways', 'chat-ai': 'chat-ai',
  leveling: 'levels', economy: 'economy', tickets: 'tickets', webhooks: 'webhooks' };
const linkOf = (topic) => Object.keys(pages).find((key) => 'dark-' + pages[key] === topic);
const readable = (req, page) => Boolean(page && canOpen({ full: req.access?.full, scopes: [...(req.access?.scopes || [])] }, page));

async function panelContext(req, page, lang, settings) {
  const { guildId } = req.params;
  const href = `/dashboard/${guildId}/${page}`;
  if (!readable(req, page)) return null;
  let detail = '';
  let at = null;
  if (page === 'logs') {
    const status = await require('../../../bot/modules/serverLog').storedDeliveryStatus(guildId, settings.logWebhookId, parseJson(settings.logThreads, {}));
    const entries = Object.values(status);
    const latest = entries.sort((a, b) => b.at - a.at)[0];
    const failure = entries.find((entry) => !entry.ok);
    at = (failure || latest)?.at;
    const failureDetails = {
      webhook: 'Вебхук логов удалён или его ключ больше не действует.',
      thread: 'Тема логов не найдена в Discord.',
      archived: 'Тема логов находится в архиве.',
      perm: 'Discord отказал в доступе. Проверьте права бота и вебхука.',
      timeout: 'Discord не ответил вовремя.',
      ratelimit: 'Discord ограничил частоту отправки.'
    };
    detail = settings.logsEnabled === false ? 'Логи отключены на этом сервере.'
      : !settings.logForumChannelId ? 'Логи сервера не настроены'
      : (!settings.logWebhookId || !settings.logWebhookToken) ? 'Вебхук логов недоступен. Переподключите форум.'
      : failure ? failureDetails[failure.error] || 'Последняя доставка в форум логов не прошла. Откройте проверку доставки.'
      : latest ? 'Последняя запись в форум логов доставлена.'
      : 'Для настроенного форума ещё нет результата доставки. Запустите тест в панели.';
  }
  if (page === 'automod') {
    const deletion = await records.get(guildId, 'automod_delivery', 'delete');
    if (deletion) {
      at = deletion.at;
      detail = 'Автомодерация не смогла удалить сообщение';
    }
  }
  return { href, detail: t(detail, lang), at };
}

async function answer(req, res) {
  const lang = req.lang === 'en' ? 'en' : 'ru';
  const { guildId } = req.params;
  const { question, topic, page, vote } = req.body || {};
  const validTopic = typeof topic === 'string' && /^dark-[a-z0-9_-]{1,60}$/.test(topic);
  const area = typeof page === 'string' && Object.hasOwn(pages, page) && readable(req, page) ? page : null;
  const expires = new Date(Date.now() + 30 * 86400000);
  if (vote !== undefined) {
    if (!guildId || !validTopic || !knowledge.get(topic) || !['1', '-1'].includes(vote)) return res.sendStatus(400);
    await records.set(guildId, 'wiki_product_vote', `${req.user.id}:${topic}`, { vote: Number(vote) }, expires);
    return res.json({ ok: true });
  }
  const settings = guildId ? await getSettings(guildId) : null;
  const commandLang = ['en', 'ru'].includes(settings?.commandLang) ? settings.commandLang : lang;
  let result;
  if (validTopic) {
    const article = knowledge.get(topic, lang, commandLang);
    if (!article) return res.sendStatus(404);
    result = { article, topics: [] };
  } else {
    if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION) return res.sendStatus(400);
    result = await ask(question, { lang, commandLang, chooseTopic: require('../../../bot/modules/chatAi').chooseGuide });
    if (!result.article && area && /^(?:а\s+)?(?:почему|как|why|how)(?:\s|$)|не работает|not working/iu.test(question)) {
      result.topics.unshift({ slug: 'dark-' + pages[area], title: knowledge.get('dark-' + pages[area], lang).title });
      result.topics = [...new Map(result.topics.map((entry) => [entry.slug, entry])).values()];
    }
    if (guildId && !result.article) {
      const key = `${new Date().toISOString().slice(0, 10)}:${area || 'general'}`;
      await require('../../../db').inTransaction(async (transaction) => {
        const previous = await records.get(guildId, 'dusk_miss', key, transaction);
        await records.set(guildId, 'dusk_miss', key, { area: area || 'general', count: (previous?.count || 0) + 1 }, expires, transaction);
      });
    }
  }
  const target = linkOf(result.article?.slug) || (!result.article ? area : null);
  const context = guildId ? await panelContext(req, target, lang, settings) : null;
  return res.json({ ...result, context, canVote: Boolean(guildId && result.article) });
}

router.post('/assistant', limit, answer);
router.post('/:guildId/assistant', ensureGuildAccess, limit, answer);

module.exports = router;
