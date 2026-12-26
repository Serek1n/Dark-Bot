// The knowledge base: short articles the staff write in the panel; members open them with /wiki (the article is picked
// by typing — the search goes over the title, the key and the search words). Under an article: «Помогло» / «Не помогло».
// The votes show the staff which articles work (the panel marks those that rarely help). Who read what is kept 30 days:
// when the reader opens a ticket within a day, the staff see in the ticket which articles they read and how they voted,
// so nobody has to ask «did you read the FAQ?». «Не помогло» offers to open a ticket right away.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const mc = require('../utils/moduleConfig');
const { withLock } = require('../utils/lock');
const product = require('./productKnowledge');
const records = require('../utils/records');

const PREFIX = 'wiki:'; // wiki:v:<article id>:<1|-1>
const MAX_ARTICLES = 200;
const SLUG_RE = /^[a-z0-9а-яё_-]{1,40}$/;
const KEEP_DAYS = 30;
const TICKET_WINDOW_MS = 24 * 3600 * 1000;
const PRODUCT_VOTE = 'wiki_product_vote';

function productVoteButtons(slug, source = 'p', lang) {
  const { t } = require('../../i18n');
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}${source}:${slug}:1`).setLabel(lang ? t('Помогло', lang) : 'Помогло').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}${source}:${slug}:-1`).setLabel(lang ? t('Не помогло', lang) : 'Не помогло').setStyle(ButtonStyle.Secondary)
  )];
}

async function productVotes(guildId, lang) {
  const slug = db.sequelize.literal(`substr("key", instr("key", ':') + 1)`);
  const rows = await db.GuildRecord.findAll({
    where: { guildId, kind: PRODUCT_VOTE, expires: { [Op.gt]: new Date() } },
    attributes: [
      [slug, 'slug'],
      [db.sequelize.literal('sum(CASE WHEN json_extract("value", \'$.vote\') = 1 THEN 1 ELSE 0 END)'), 'helpful'],
      [db.sequelize.literal('sum(CASE WHEN json_extract("value", \'$.vote\') = -1 THEN 1 ELSE 0 END)'), 'unhelpful']
    ],
    group: [slug], raw: true
  });
  return rows.map((row) => ({ ...row, title: product.get(row.slug, lang)?.title || row.slug }))
    .sort((a, b) => b.unhelpful - a.unhelpful || b.helpful - a.helpful);
}

class WikiError extends Error {}
const fail = (text) => { throw new WikiError(text); };
const cfgOf = async (guildId) => mc.read(await require('./leveling').getOrCreateSettings(guildId), 'onboard');

/** Cleans an article from the panel: { slug, title, body, tags } or throws a WikiError. */
function clean(input) {
  const slug = String(input?.slug || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (!SLUG_RE.test(slug)) fail('Ключ статьи: буквы, цифры, «-» и «_», до 40 знаков, без пробелов.');
  const title = String(input?.title || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (title.length < 2) fail('Заголовок слишком короткий.');
  const body = String(input?.body || '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  if (body.length < 2) fail('Текст статьи пустой.');
  const tags = String(input?.tags || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 200);
  return { slug, title, body, tags };
}

/** Saves a new article or changes one (by id). Returns the row. */
async function save(guildId, input, by, id = null) {
  const v = clean(input);
  forgetCached(guildId);
  const same = await db.WikiArticle.findOne({ where: { guildId, slug: v.slug } });
  if (same && same.id !== Number(id)) fail(`Ключ «${v.slug}» уже занят другой статьёй.`);
  if (id) {
    const a = await db.WikiArticle.findOne({ where: { guildId, id: Number(id) } });
    if (!a) fail('Статьи уже нет.');
    return a.update({ ...v, updatedBy: by });
  }
  if ((await db.WikiArticle.count({ where: { guildId } })) >= MAX_ARTICLES) fail(`Статей не больше ${MAX_ARTICLES}.`);
  return db.WikiArticle.create({ guildId, ...v, updatedBy: by });
}

async function remove(guildId, id) {
  const a = await db.WikiArticle.findOne({ where: { guildId, id: Number(id) } });
  if (!a) return false;
  forgetCached(guildId);
  await db.WikiRead.destroy({ where: { articleId: a.id } });
  await a.destroy();
  return true;
}

/** Up to 25 articles for the typed text: the title, the key and the search words; the most read first. */
async function search(guildId, typed, lang = 'ru') {
  const q = String(typed || '').trim().toLowerCase();
  const all = await db.WikiArticle.findAll({ where: { guildId }, attributes: ['id', 'slug', 'title', 'tags', 'views'], order: [['views', 'DESC'], ['title', 'ASC']], limit: MAX_ARTICLES });
  const words = q.split(/\s+/).filter(Boolean);
  const hit = (a) => { const hay = `${a.title} ${a.slug} ${a.tags}`.toLowerCase(); return words.every((w) => hay.includes(w)); };
  const slugs = new Set(all.map((article) => article.slug));
  const local = all.filter((a) => !words.length || hit(a)).map((a) => ({ name: a.title.slice(0, 100), value: a.slug }));
  return [...local, ...product.search(q, lang).filter((entry) => !slugs.has(entry.value))].slice(0, 25);
}

function view(a, { voted = 0 } = {}) {
  const total = a.helpful + a.unhelpful;
  const e = new EmbedBuilder().setColor(0x9a93ff).setTitle(a.title).setDescription(a.body.slice(0, 4000))
    .setFooter({ text: total ? `Помогла ${a.helpful} из ${total} оценивших · /wiki ${a.slug}` : `/wiki ${a.slug}` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}v:${a.id}:1`).setLabel('Помогло').setStyle(voted === 1 ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}v:${a.id}:-1`).setLabel('Не помогло').setStyle(voted === -1 ? ButtonStyle.Danger : ButtonStyle.Secondary));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

/** Notes that a member read an article (and counts the view). */
async function noteRead(guildId, userId, a, now = Date.now()) {
  await db.WikiArticle.increment('views', { where: { id: a.id } });
  const r = await db.WikiRead.findOne({ where: { articleId: a.id, userId } });
  if (r) await r.update({ readAt: new Date(now) });
  else await db.WikiRead.create({ guildId, userId, articleId: a.id, readAt: new Date(now) }).catch(() => {});
  return r?.vote || 0;
}

/** /wiki: shows an article (to the member alone, or to the channel). */
async function show(interaction, slug, toAll = false) {
  const say = (t) => interaction.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral });
  if (!interaction.guild) return say('База знаний работает на сервере.');
  const settings = await require('./leveling').getOrCreateSettings(interaction.guild.id);
  const cfg = mc.read(settings, 'onboard');
  if (!cfg.wikiEnabled) return say('База знаний на этом сервере выключена.');
  const key = String(slug || '').trim().toLowerCase();
  const a = await db.WikiArticle.findOne({ where: { guildId: interaction.guild.id, slug: key } })
    || await db.WikiArticle.findOne({ where: { guildId: interaction.guild.id, title: String(slug || '').trim() } });
  if (!a) {
    const lang = String(interaction.locale || 'ru').startsWith('ru') ? 'ru' : 'en';
    const guide = product.get(key, lang, settings.commandLang);
    if (!guide) return say('Такой статьи нет. Начните вводить название — бот подскажет подходящие.');
    return interaction.reply({
      embeds: [new EmbedBuilder().setColor(0x9a93ff).setTitle(guide.title).setDescription(guide.body.slice(0, 4000))],
      components: productVoteButtons(guide.slug),
      allowedMentions: { parse: [] }, ...(toAll ? {} : { flags: MessageFlags.Ephemeral })
    });
  }
  const voted = await noteRead(interaction.guild.id, interaction.user.id, a);
  return interaction.reply({ ...view(a, { voted: toAll ? 0 : voted }), ...(toAll ? {} : { flags: MessageFlags.Ephemeral }) });
}

/** A vote: changes the member's earlier vote if there was one. Returns the new vote. */
async function vote(guildId, userId, articleId, value, now = Date.now()) {
  return withLock(`wiki:${articleId}`, async () => {
    const a = await db.WikiArticle.findOne({ where: { guildId, id: Number(articleId) } });
    if (!a) fail('Этой статьи уже нет.');
    const v = value === 1 ? 1 : -1;
    let r = await db.WikiRead.findOne({ where: { articleId: a.id, userId } });
    if (!r) r = await db.WikiRead.create({ guildId, userId, articleId: a.id, readAt: new Date(now) });
    if (r.vote === v) return { a, vote: v, same: true };
    if (r.vote === 1) a.helpful = Math.max(0, a.helpful - 1);
    if (r.vote === -1) a.unhelpful = Math.max(0, a.unhelpful - 1);
    if (v === 1) a.helpful += 1; else a.unhelpful += 1;
    await a.save();
    await r.update({ vote: v, readAt: new Date(now) });
    return { a, vote: v, same: false };
  });
}

const isWikiComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id, val] = interaction.customId.split(':');
  try {
    if (['p', 'd'].includes(act) && interaction.guild) {
      if (!id?.startsWith('dark-') || !product.get(id) || !['1', '-1'].includes(val)) fail('Неизвестная кнопка.');
      if (act === 'p' && !(await cfgOf(interaction.guild.id)).wikiEnabled) fail('База знаний на этом сервере выключена.');
      await records.set(interaction.guild.id, PRODUCT_VOTE, `${interaction.user.id}:${id}`, { vote: Number(val) }, new Date(Date.now() + KEEP_DAYS * 86400000));
      return interaction.reply({ embeds: [embeds.success('Спасибо! Оценка учтена.')], flags: MessageFlags.Ephemeral });
    }
    if (act !== 'v' || !interaction.guild) fail('Неизвестная кнопка.');
    const { vote: v } = await vote(interaction.guild.id, interaction.user.id, id, Number(val));
    if (v === 1) return interaction.reply({ embeds: [embeds.success('Спасибо! Оценка учтена.')], flags: MessageFlags.Ephemeral });
    const settings = await require('./leveling').getOrCreateSettings(interaction.guild.id);
    const tickets = Boolean(settings.ticketCategoryId || mc.read(settings, 'tickets').supportRoles?.length || settings.ticketSupportRoleId);
    const cfg = mc.read(settings, 'onboard');
    const text = tickets
      ? `Жаль, что статья не помогла. Откройте обращение — ${cfg.wikiToTickets ? 'команда сервера увидит, какие статьи вы уже прочли, и не будет спрашивать о них снова' : 'команда сервера поможет'}.`
      : 'Жаль, что статья не помогла. Оценка учтена — команда сервера увидит, что статью стоит дополнить.';
    const components = tickets ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:open').setLabel('Открыть обращение').setStyle(ButtonStyle.Primary))] : [];
    return interaction.reply({ embeds: [embeds.info(text)], components, flags: MessageFlags.Ephemeral });
  } catch (err) {
    if (err instanceof WikiError) return interaction.reply({ embeds: [embeds.error(err.message)], flags: MessageFlags.Ephemeral });
    throw err;
  }
}

/**
 * For a new ticket: what its author read in the last day — an embed field { name, value } or null.
 * Off when the server turned «wikiToTickets» off.
 */
async function readsForTicket(guildId, userId, now = Date.now()) {
  const settings = await require('./leveling').getOrCreateSettings(guildId);
  if (!require('../utils/features').isEnabled(settings, 'onboarding')) return null; // the module is switched off
  const cfg = await cfgOf(guildId);
  if (!cfg.wikiToTickets) return null;
  const reads = await db.WikiRead.findAll({ where: { guildId, userId, readAt: { [Op.gte]: new Date(now - TICKET_WINDOW_MS) } }, order: [['readAt', 'DESC']], limit: 5 });
  if (!reads.length) return null;
  const arts = await db.WikiArticle.findAll({ where: { id: { [Op.in]: reads.map((r) => r.articleId) } }, attributes: ['id', 'title', 'slug'] });
  const by = new Map(arts.map((a) => [a.id, a]));
  const mark = { 1: 'помогла', '-1': 'не помогла', 0: 'без оценки' };
  const lines = reads.filter((r) => by.has(r.articleId)).map((r) => `• «${by.get(r.articleId).title}» — ${mark[r.vote] || mark[0]}, <t:${Math.floor(new Date(r.readAt).getTime() / 1000)}:R>`);
  return lines.length ? { name: 'Перед обращением читал(а) в базе знаний', value: lines.join('\n').slice(0, 1024) } : null;
}

async function prune(now = Date.now()) {
  await records.prune([PRODUCT_VOTE]);
  return db.WikiRead.destroy({ where: { readAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } } });
}

// ---- the article for a question in the chat («ИИ-собеседник», bot/modules/chatAi.js answers by it) ----
const BODY_FOR_AI = 700; // characters of an article the model reads
const CACHE_MS = 5 * 60_000;
const cache = new Map(); // guildId -> { at, list: [{ slug, title, body, head: Set, words: Set }] }
const forgetCached = (guildId) => cache.delete(guildId);
const { stems, ASKS } = require('../utils/ruStems');
async function listFor(guildId, now = Date.now()) {
  const c = cache.get(guildId);
  if (c && now - c.at < CACHE_MS) return c.list;
  const rows = await db.WikiArticle.findAll({ where: { guildId }, attributes: ['slug', 'title', 'tags', 'body'], limit: MAX_ARTICLES });
  const list = rows.map((a) => ({ slug: a.slug, title: a.title, body: String(a.body).slice(0, BODY_FOR_AI), head: stems(`${a.title} ${a.tags} ${a.slug.replace(/[-_]/g, ' ')}`), words: stems(a.body) }));
  cache.set(guildId, { at: now, list });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return list;
}
/**
 * The article that answers a question asked in the chat, or null: a question (a «?» or a question word), and an article
 * whose title, key or search words share a word with it and 3 points or more in all (title words 2, text words 1).
 */
async function findFor(guildId, text, now = Date.now()) {
  const q = String(text || '').trim();
  if (q.length < 6 || !ASKS.test(q)) return null;
  const want = stems(q);
  if (!want.size) return null;
  let best = null; let bestScore = 0;
  for (const a of await listFor(guildId, now)) {
    let head = 0; let body = 0;
    for (const w of want) { if (a.head.has(w)) head++; else if (a.words.has(w)) body++; }
    const score = head * 2 + body;
    if (head && score >= 3 && score > bestScore) { best = a; bestScore = score; }
  }
  return best && { slug: best.slug, title: best.title, body: best.body };
}

module.exports = { findFor, PREFIX, PRODUCT_VOTE, WikiError, MAX_ARTICLES, KEEP_DAYS, clean, save, remove, search, view, noteRead, show, vote, isWikiComponent, handleComponent, readsForTicket, prune, productVoteButtons, productVotes };
