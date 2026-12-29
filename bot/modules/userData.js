// «Мои данные»: what the bot keeps about a person, as a file he can download, and deleting it on his own — the Discord
// Developer Terms ask for an easy way to see and delete one's data. Plus his choice to get no optional private messages.
//
// What is deleted is his own activity: levels and coins on servers, achievements, reminders, playlists, votes, reviews and
// favourites in the catalog, his DARK Coins wallet. What stays is what other people rely on: moderation records about him
// (warnings, punishments, reports, appeals — the server's safety), deals and gifts with other
// members, purchases paid for with real money (Telegram orders), and things he set up for a server (they are the server's).
const { Op } = require('sequelize');

const db = () => require('../../db');

// Every table and the fields that may hold a person's id (an export shows every row where any of them is his id).
const FIELDS = {
  MemberProfile: ['userId'], MemberAchievement: ['userId'], MemberSnapshot: ['userId'], EconomyTx: ['userId'], EconomyEarn: ['userId'],
  EconomyBadge: ['userId'], EconomyGoalContrib: ['userId'], EconomyDeal: ['buyerId', 'sellerId'], EconomyHold: ['fromId', 'toId'],
  EconomyGift: ['creatorId', 'redeemedBy'], Purchase: ['userId'], TempRole: ['userId'], GiveawayEntry: ['userId'], Giveaway: ['hostId'],
  Reminder: ['userId'], Playlist: ['ownerId'], VoiceRoomPref: ['userId'], TempVoiceChannel: ['ownerId'], VoiceRoomLog: ['actorId', 'targetId'],
  StarboardEntry: ['authorId'], Ticket: ['userId', 'closedBy'], Warning: ['userId', 'moderatorId'], ModLog: ['userId', 'moderatorId'],
  Report: ['reporterId', 'targetId', 'handledBy'], Appeal: ['userId', 'moderatorId'], AppealNote: ['authorId'],
  Community: ['ownerId'], CommunityReview: ['userId'], CommunityReviewReport: ['userId'], CommunityVote: ['userId'],
  CommunityFavorite: ['userId'], CommunityReport: ['userId'], CommunityJoin: ['userId'], CommunityPromotion: ['buyerId'], PromoJoin: ['userId'], PromoPlan: ['updatedBy'],
  DarkWallet: ['userId'], DarkCoinTx: ['userId', 'actorId'], DarkCoinPending: ['wallet', 'userId'], DarkDaily: ['userId'], DarkCoinOrder: ['userId'], RubOrder: ['userId'], UserEmail: ['userId'], SupportPack: ['userId'],
  CustomCommand: ['createdBy'], GuildScript: ['updatedBy'], Achievement: ['createdBy'], SavedMessage: ['createdBy'], ScheduledMessage: ['createdBy'],
  UserPref: ['userId'], ImageModEvent: ['userId', 'decidedBy'], ImageModExample: ['addedBy'], ImageModVote: ['userId'], SpTag: ['createdBy', 'decidedBy'], SpTagVote: ['userId'], SpTagLink: ['addedBy'], AutomationRun: ['userId'], AutomationJob: ['userId'],
  Design: ['authorId'], DesignPurchase: ['userId'], DesignMedia: ['ownerId'],
  Verdict: ['targetId', 'createdBy'], VerdictVote: ['moderatorId'], Kudos: ['fromId', 'toId'], Auction: ['createdBy', 'leaderId', 'winnerId'], InboundHook: ['createdBy'],
  Bounty: ['authorId', 'workerId'], ServerCluster: ['ownerId'], ClusterNode: ['addedBy'], ApiKey: ['createdBy'], OutboundHook: ['createdBy'], LinkedAccount: ['userId']
};
// Deleted on request: rows where the field is his id.
const ERASE = {
  MemberProfile: 'userId', MemberAchievement: 'userId', MemberSnapshot: 'userId', EconomyTx: 'userId', EconomyEarn: 'userId', EconomyBadge: 'userId',
  EconomyGoalContrib: 'userId', Purchase: 'userId', GiveawayEntry: 'userId', Reminder: 'userId', VoiceRoomPref: 'userId',
  CommunityVote: 'userId', CommunityFavorite: 'userId', CommunityJoin: 'userId', CommunityReviewReport: 'userId', CommunityReport: 'userId',
  DarkDaily: 'userId', DarkCoinPending: 'userId', UserEmail: 'userId', ImageModEvent: 'userId', ImageModVote: 'userId', SpTagVote: 'userId', AutomationRun: 'userId', AutomationJob: 'userId', LinkedAccount: 'userId'
};
// Kept, and why — shown on the page before deleting.
const KEPT = [
  'записи модерации о вас: предупреждения, наказания, жалобы, апелляции и общие вердикты модераторов — они сохраняются для безопасности сервера',
  'сделки, подарки и удержания с другими участниками — от них зависят чужие балансы',
  'переходы по рекламе серверов («Обмен рекламой») — по ним рассчитываются оплаты между серверами',
  'Support Pack: срок и сколько месяцев оплачено — это учёт платежей (и статус Support Alumni)',
  'оплаченные заказы DARK Coins (в рублях — вместе с почтой, указанной при покупке) и журнал операций кошелька — это учёт платежей и возвратов',
  'то, что вы настроили для сервера (свои команды, достижения, сообщения) — это данные сервера',
  'кошелёк DARK Coins, если его заморозила модерация платформы',
  'дизайны, которые вы взяли или купили в галерее, — это учёт покупок; ваши опубликованные дизайны скрываются из галереи и остаются без имени автора у тех, кто их уже взял; загруженные для дизайнов файлы, которые ещё используют дизайны или серверы, остаются без владельца, остальные удаляются',
  'ваши личные настройки (личные сообщения, язык, упоминания, напоминания, рамка профиля, вид истории участников) — чтобы бот и дальше их соблюдал; изменить их можно здесь же'
];
const LIMIT = 5000; // rows per table in one export

const where = (fields, id) => ({ [Op.or]: fields.map((f) => ({ [f]: id })) });
const productVoteWhere = (id) => ({ kind: require('./wiki').PRODUCT_VOTE, key: { [Op.startsWith]: `${id}:` } });

/** How many rows each table keeps about the person (only the tables that have any). */
async function summary(userId) {
  const id = String(userId); const out = {};
  for (const [name, fields] of Object.entries(FIELDS)) {
    const M = db()[name]; if (!M) continue;
    const n = await M.count({ where: where(fields.filter((f) => M.rawAttributes[f]), id) });
    if (n) out[name] = n;
  }
  if (/^\d+$/.test(id)) {
    const votes = await db().GuildRecord.count({ where: { ...productVoteWhere(id), expires: { [Op.gt]: new Date() } } });
    if (votes) out.BuiltInWikiVote = votes;
  }
  return out;
}

/** Everything about the person, as plain rows by table (for the file «my-data.json»). */
async function exportData(userId) {
  const id = String(userId); const tables = {};
  for (const [name, fields] of Object.entries(FIELDS)) {
    const M = db()[name]; if (!M) continue;
    const rows = await M.findAll({ where: where(fields.filter((f) => M.rawAttributes[f]), id), limit: LIMIT, raw: true });
    if (!rows.length) continue;
    if (name === 'Playlist') {
      const T = db().PlaylistTrack;
      if (T) for (const p of rows) p.tracks = await T.findAll({ where: { playlistId: p.id }, limit: 500, raw: true });
    }
    tables[name] = rows;
  }
  if (/^\d+$/.test(id)) {
    const votes = await db().GuildRecord.findAll({ where: { ...productVoteWhere(id), expires: { [Op.gt]: new Date() } }, limit: LIMIT });
    if (votes.length) tables.BuiltInWikiVote = votes.map((vote) => vote.get({ plain: true }));
  }
  return { about: 'Данные, которые бот Dark хранит о пользователе Discord', userId: id, generatedAt: new Date().toISOString(), tables };
}

/** Deletes the person's own data (see ERASE). Returns the number of deleted rows by table. */
async function erase(userId, client = null) {
  const id = String(userId); const done = {};
  const { inTransaction, sequelize } = db();
  await db().GuildRecord.destroy({ where: { kind: ['provider', 'pulse_user', 'pulse_layout'], key: id } });
  if (/^\d+$/.test(id)) await db().GuildRecord.destroy({ where: { kind: 'provider_usage', key: { [Op.startsWith]: `${id}:` } } });
  if (/^\d+$/.test(id)) {
    const votes = await db().GuildRecord.destroy({ where: productVoteWhere(id) });
    if (votes) done.BuiltInWikiVote = votes;
  }
  // linked accounts: the servers' roles for them are taken too (when the bot is in this process)
  const linked = (await db().LinkedAccount.findAll({ where: { userId: id }, attributes: ['provider'], raw: true })).map((r) => r.provider);
  // reviews go through the catalog, so the community's rating stays right
  const reviews = await db().CommunityReview.findAll({ where: { userId: id }, attributes: ['communityId'], raw: true });
  for (const r of reviews) if (await require('./communities').deleteReview(r.communityId, id)) done.CommunityReview = (done.CommunityReview || 0) + 1;
  for (const [name, field] of Object.entries(ERASE)) {
    const M = db()[name]; if (!M || !M.rawAttributes[field]) continue;
    const n = await inTransaction(async (transaction) => {
      if (name === 'EconomyGoalContrib') {
        await sequelize.query(`UPDATE economy_goals AS goal SET raised = COALESCE(
          (SELECT SUM(amount) FROM economy_goal_contribs WHERE goalId = goal.id AND userId <> :user), 0),
          updatedAt = :at WHERE status = 'open'
          AND EXISTS (SELECT 1 FROM economy_goal_contribs WHERE goalId = goal.id AND userId = :user)`,
        { replacements: { user: id, at: new Date() }, transaction });
      }
      return M.destroy({ where: { [field]: id }, transaction });
    });
    if (n) done[name] = n;
  }
  const lists = await db().Playlist.findAll({ where: { ownerId: id }, attributes: ['id'], raw: true });
  if (lists.length) {
    await inTransaction(async (t) => {
      await db().PlaylistTrack.destroy({ where: { playlistId: lists.map((p) => p.id) }, transaction: t });
      done.Playlist = await db().Playlist.destroy({ where: { ownerId: id }, transaction: t });
    });
  }
  // his designs leave the gallery and lose his name; people who took them keep them (their purchases)
  const designs = await inTransaction((t) => db().Design.update({ authorId: null, status: 'hidden', reason: 'Автор удалил свои данные' }, { where: { authorId: id }, transaction: t }));
  if (designs[0]) done.Design = designs[0];
  // files for designs: the unused ones are deleted, the ones designs and servers still use stay without an owner
  const files = await require('./designMedia').eraseOwner(id).catch(() => null);
  if (files && files.deleted) done.DesignMedia = files.deleted;
  const coins = require('./darkCoins');
  if (!(await coins.isFrozen(id))) {
    const n = await inTransaction((t) => db().DarkWallet.destroy({ where: { userId: id }, transaction: t }));
    if (n) done.DarkWallet = n;
  }
  if (client) for (const p of linked) await require('./identity').syncUser(client, id, p, false).catch(() => {});
  return done;
}

// ---- personal settings (db/models/UserPref.js) ----
const PREF_DEFAULTS = { dmOff: false, lang: 'auto', levelPing: true, quietReminders: false, cardFrame: null };
const LANGS = ['auto', 'ru', 'en'];
const cache = new Map(); // userId → the person's settings, for the hot paths (level-ups, reminders)
async function prefsOf(userId) {
  const id = String(userId);
  if (cache.has(id)) return cache.get(id);
  const row = await db().UserPref.findByPk(id).catch(() => null);
  const p = { ...PREF_DEFAULTS };
  if (row) for (const k of Object.keys(PREF_DEFAULTS)) if (row[k] !== undefined && row[k] !== null) p[k] = k === 'lang' ? row[k] : (typeof PREF_DEFAULTS[k] === 'boolean' ? Boolean(row[k]) : row[k]);
  cache.set(id, p);
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return p;
}
/** Changes some of the person's settings; unknown keys and wrong values are dropped. Returns all of them. */
async function setPrefs(userId, values = {}) {
  const id = String(userId);
  const next = { ...(await prefsOf(id)) };
  for (const k of ['dmOff', 'levelPing', 'quietReminders']) if (values[k] !== undefined) next[k] = Boolean(values[k]);
  if (values.lang !== undefined) next.lang = LANGS.includes(values.lang) ? values.lang : 'auto';
  if (values.cardFrame !== undefined) next.cardFrame = values.cardFrame ? String(values.cardFrame).slice(0, 16) : null;
  await db().UserPref.upsert({ userId: id, ...next });
  cache.set(id, next);
  require('../../i18n').setUserLang(id, next.lang);
  return next;
}
/** The personal languages into memory, for the translator that has to decide at once (i18n/index.js userLangOf). */
async function loadLangs() {
  const rows = await db().UserPref.findAll({ where: { lang: ['ru', 'en'] }, attributes: ['userId', 'lang'], raw: true }).catch(() => []);
  const i18n = require('../../i18n');
  for (const r of rows) i18n.setUserLang(r.userId, r.lang);
  return rows.length;
}

// ---- no optional private messages ----
async function dmAllowed(userId) { return !(await prefsOf(userId)).dmOff; }
async function setDmOff(userId, off) { return (await setPrefs(userId, { dmOff: Boolean(off) })).dmOff; }

/** The button under an optional private message: «don't send me such messages». */
function dmOffRow() {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dmpref:off').setStyle(ButtonStyle.Secondary).setEmoji(require('./appEmojis').forButton('🔕')).setLabel('Не присылать такие сообщения'));
}
/** Sends an optional private message, if the person has not turned them off; adds the button to turn them off. */
async function sendOptionalDm(user, payload) { // a User or a GuildMember: both can be written to
  if (!user?.send || !(await dmAllowed(user.user?.id || user.id))) return null;
  const p = typeof payload === 'string' ? { content: payload } : { ...payload };
  p.components = [...(p.components || []), dmOffRow()].slice(0, 5);
  return user.send(p).catch(() => null);
}

const isDmPrefButton = (i) => i.isButton?.() && /^dmpref:(off|on)$/.test(i.customId);
async function handleDmPrefButton(i) {
  const off = i.customId === 'dmpref:off';
  await setDmOff(i.user.id, off);
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
  const base = (process.env.WEB_BASE_URL || '').replace(/\/+$/, '');
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(off ? 'dmpref:on' : 'dmpref:off').setStyle(ButtonStyle.Secondary).setLabel(off ? 'Снова присылать' : 'Не присылать'));
  if (base) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Мои данные').setURL(`${base}/me`));
  return i.reply({
    content: off ? 'Хорошо: больше не пришлю необязательных сообщений — повышения уровня, достижения, напоминания. Сообщения о ваших наказаниях и апелляциях продолжат приходить.' : 'Снова буду присылать такие сообщения.',
    components: [row], flags: i.guildId ? MessageFlags.Ephemeral : undefined
  });
}

module.exports = { FIELDS, ERASE, KEPT, summary, exportData, erase, PREF_DEFAULTS, prefsOf, setPrefs, loadLangs, dmAllowed, setDmOff, dmOffRow, sendOptionalDm, isDmPrefButton, handleDmPrefButton };
