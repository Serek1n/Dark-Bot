// /me — «Мои данные»: what the bot keeps about the signed-in person, the file with all of it, turning off optional private
// messages, and deleting his own data (bot/modules/userData.js says what goes and what stays).
const express = require('express');
const { signedIn } = require('../middleware/ensureAuth');
const { rateLimit } = require('../middleware/rateLimit');
const records = require('../../bot/utils/records');
const aiProviders = require('../../bot/modules/providers');

const router = express.Router();
const ud = () => require('../../bot/modules/userData');
const id = () => require('../../bot/modules/identity');
const client = () => require('../botBridge').getClient?.() || null;
require('../../shared/time'); // fmtDate / fmtNum for the templates
const limit = rateLimit({ windowMs: 60 * 1000, max: 6, message: 'Слишком много запросов. Подождите минуту.' });

// names of the tables in words
const NAMES = {
  MemberProfile: 'Уровни, опыт и монеты на серверах', MemberAchievement: 'Полученные достижения', MemberSnapshot: 'Роли для возврата при перезаходе',
  EconomyTx: 'Операции с монетами серверов', EconomyEarn: 'Заработок (работа, награды)', EconomyBadge: 'Значки экономики', EconomyGoalContrib: 'Вклады в цели сервера',
  EconomyDeal: 'Сделки с участниками', EconomyHold: 'Удержания по сделкам', EconomyGift: 'Подарочные коды', Purchase: 'Покупки в магазинах серверов',
  TempRole: 'Временные роли', GiveawayEntry: 'Участие в розыгрышах', Giveaway: 'Розыгрыши, которые вы проводили', Reminder: 'Напоминания', Playlist: 'Плейлисты',
  VoiceRoomPref: 'Настройки ваших голосовых комнат', TempVoiceChannel: 'Ваши голосовые комнаты сейчас', VoiceRoomLog: 'Журнал голосовых комнат',
  StarboardEntry: 'Ваши сообщения на доске звёзд', Ticket: 'Тикеты', Warning: 'Предупреждения', ModLog: 'Журнал модерации', Report: 'Жалобы (ваши и на вас)',
  Appeal: 'Апелляции', AppealNote: 'Заметки к апелляциям', Community: 'Сообщества в каталоге (как владелец)', CommunityReview: 'Отзывы в каталоге',
  CommunityReviewReport: 'Ваши жалобы на отзывы', CommunityVote: 'Голоса в каталоге', CommunityFavorite: 'Избранное в каталоге', CommunityReport: 'Ваши жалобы на сообщества',
  CommunityJoin: 'Переходы на серверы из каталога', PromoJoin: 'Переходы по рекламе серверов', PromoPlan: 'Планы обмена рекламой, которые вы меняли', SupportPack: 'Support Pack', CommunityPromotion: 'Купленное продвижение', DarkWallet: 'Кошелёк DARK Coins', DarkCoinTx: 'Операции DARK Coins',
  DarkCoinPending: 'Ожидающие награды DARK Coins', DarkDaily: 'Ежедневный бонус DARK Coins', DarkCoinOrder: 'Заказы DARK Coins в Telegram', RubOrder: 'Оплаты в рублях', UserEmail: 'Почта для чеков', Design: 'Ваши дизайны в галерее', DesignPurchase: 'Дизайны, которые вы взяли',
  CustomCommand: 'Свои команды, созданные вами', GuildScript: 'Код серверов, который вы последним меняли', Achievement: 'Достижения, созданные вами', SavedMessage: 'Сохранённые сообщения', ScheduledMessage: 'Отложенные сообщения',
  Kudos: 'Благодарности за полезные сообщения', Auction: 'Аукционы: созданные, ведущие ставки и выигрыши', InboundHook: 'Входящие вебхуки, которые вы создали', Bounty: 'Биржа задач: ваши задания и взятые вами задачи',
  LinkedAccount: 'Привязанные аккаунты GitHub, Twitch и Steam',
  ServerCluster: 'Кластеры ваших серверов', ClusterNode: 'Серверы, которые вы добавили в кластер', ApiKey: 'API-ключи серверов, которые вы создали', OutboundHook: 'Исходящие вебхуки, которые вы создали',
  UserPref: 'Ваши настройки', BuiltInWikiVote: 'Оценки встроенной справки',
  ImageModEvent: 'Картинки, удалённые ИИ-модерацией (без самих картинок)', ImageModExample: 'Примеры картинок, которые вы отметили как модератор'
};

router.get('/', signedIn, async (req, res) => {
  const personalProviderGuild = typeof req.query.aiGuild === 'string' && /^\d{15,25}$/.test(req.query.aiGuild) ? req.query.aiGuild : '';
  const [counts, prefs, links] = await Promise.all([ud().summary(req.user.id), ud().prefsOf(req.user.id), id().listOf(req.user.id)]);
  const personalProvider = personalProviderGuild ? await records.get(personalProviderGuild, 'provider', req.user.id) : null;
  if (personalProviderGuild) res.set('Cache-Control', 'no-store');
  res.render('me/index', {
    title: 'Мои данные', counts, NAMES, ERASE: ud().ERASE, KEPT: ud().KEPT, dmOn: !prefs.dmOff, prefs, links,
    providers: id().KINDS.map((key) => ({ key, title: id().PROVIDERS[key].title, ready: id().configured(key) })),
    done: String(req.query.done || ''), error: req.query.err ? String(req.query.err).slice(0, 300) : null,
    personalProviderGuild,
    personalProvider: { ...aiProviders.formState(personalProvider), ...await aiProviders.diagnostics(personalProviderGuild, req.user.id, personalProvider) }
  });
});

router.post('/provider', signedIn, limit, express.urlencoded({ extended: false }), async (req, res) => {
  const guildId = req.body.guildId;
  if (typeof guildId !== 'string' || !/^\d{15,25}$/.test(guildId)) return res.sendStatus(400);
  if (req.body.remove !== 'yes') {
    const bot = client();
    if (!bot) return res.sendStatus(503);
    const guild = bot.guilds.cache.get(guildId);
    if (!guild) return res.sendStatus(403);
    try { if (!await guild.members.fetch({ user: req.user.id, force: true })) return res.sendStatus(403); }
    catch (err) {
      if (Number(err?.code ?? err?.rawError?.code) === 10007) return res.sendStatus(403);
      return res.sendStatus(503);
    }
  }
  try { await aiProviders.configure(guildId, req.user.id, req.body); }
  catch (err) {
    if (err instanceof RangeError) return res.status(400).render('error', { message: 'Проверьте поставщика, ключ, модель, суточный лимит и настройку DATA_KEY.' });
    throw err;
  }
  res.redirect(`/me?done=prefs&aiGuild=${guildId}#personal-ai`);
});

router.get('/export', signedIn, limit, async (req, res) => {
  const data = await ud().exportData(req.user.id);
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="dark-my-data-${req.user.id}.json"`);
  res.set('Cache-Control', 'no-store');
  res.send(JSON.stringify(data, (k, v) => (typeof v === 'bigint' ? String(v) : v), 2));
});

router.post('/dm', signedIn, limit, express.urlencoded({ extended: false }), async (req, res) => {
  await ud().setDmOff(req.user.id, req.body.dm === 'off');
  res.redirect(`/me?done=${req.body.dm === 'off' ? 'dmoff' : 'dmon'}`);
});

// «Личные настройки»: the language of what only the person sees, no ping on a new level, quiet reminders
router.post('/prefs', signedIn, limit, express.urlencoded({ extended: false }), async (req, res) => {
  await ud().setPrefs(req.user.id, { lang: String(req.body.lang || 'auto'), levelPing: req.body.levelPing === 'on', quietReminders: req.body.quietReminders === 'on' });
  res.redirect('/me?done=prefs');
});

// «Изменить плитки» (js/tiles.js): the person's own order of the tiles of one settings page, the wide and the hidden ones.
// { page: location.pathname, o, w, h } or { page, reset: true }. Only how the page looks to them (bot/modules/tileLayout.js).
const tilesLimit = rateLimit({ windowMs: 60 * 1000, max: 30, message: 'Слишком много запросов. Подождите минуту.' });
router.post('/tiles', signedIn, tilesLimit, express.json({ limit: '24kb' }), async (req, res) => {
  const T = require('../../bot/modules/tileLayout');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const page = T.pageKey(body.page);
  if (!page) return res.status(400).json({ ok: false, error: 'Эта страница без плиток.' });
  const kept = await T.set(req.user.id, page, body.reset ? null : body);
  res.json({ ok: true, layout: kept });
});

// «Привязанные аккаунты» (bot/modules/identity.js): to the provider and back. The state in the session is checked there.
const linkLimit = rateLimit({ windowMs: 60 * 1000, max: 10, message: 'Слишком много попыток привязки. Подождите минуту.' });
const kindOk = (req, res, next) => (id().KINDS.includes(req.params.provider) ? next() : res.redirect('/me'));
router.get('/links/:provider/start', signedIn, linkLimit, kindOk, (req, res) => {
  try { res.redirect(id().startUrl(req.params.provider, req.session)); } catch (err) { res.redirect(`/me?err=${encodeURIComponent(err.message)}#links`); }
});
router.get('/links/:provider/callback', signedIn, linkLimit, kindOk, async (req, res) => {
  try {
    await id().finish(req.params.provider, req.session, req.query, req.user.id, client());
    res.redirect('/me?done=linked#links');
  } catch (err) {
    if (!(err instanceof id().LinkError)) require('../../bot/utils/logger').warn(`Account link (${req.params.provider}) failed: ${err.message}`);
    res.redirect(`/me?err=${encodeURIComponent(err instanceof id().LinkError ? err.message : 'Сервис не ответил. Попробуйте позже.')}#links`);
  }
});
router.post('/links/:provider/unlink', signedIn, limit, kindOk, express.urlencoded({ extended: false }), async (req, res) => {
  await id().unlink(req.user.id, req.params.provider, client());
  res.redirect('/me?done=unlinked#links');
});
router.post('/links/:provider/share', signedIn, limit, kindOk, express.urlencoded({ extended: false }), async (req, res) => {
  await id().setShare(req.user.id, req.params.provider, req.body.share === 'on');
  res.redirect('/me?done=share#links');
});

router.post('/delete', signedIn, limit, express.urlencoded({ extended: false }), async (req, res) => {
  if (!['УДАЛИТЬ', 'DELETE'].includes(String(req.body.confirm || '').trim().toUpperCase())) // the word in either language of the panel
    return res.redirect(`/me?err=${encodeURIComponent('Чтобы удалить данные, впишите слово УДАЛИТЬ.')}`);
  await ud().erase(req.user.id, client());
  res.redirect('/me?done=deleted');
});

module.exports = router;
