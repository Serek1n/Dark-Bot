// Kanban cards in forum posts (/board card, or by itself in forums chosen in the panel): a card in the post shows the
// stage, who took the task and who follows it. Buttons: «Взять в работу», «На проверку», «Следить». The stage list
// (for the post's author, people with «Управлять ветками» and the roles chosen in the panel) moves the card between
// «На рассмотрении» → «В планах» → «В работе» → «На проверке» → «Готово» / «Отклонено»: the colour of the card changes,
// the post gets the forum tag with the stage's name (the others of the stages are taken off), and those who follow
// are told in the post. The bot can add the missing tags to a forum (/board setup).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const mc = require('../utils/moduleConfig');
const { withLock } = require('../utils/lock');

const PREFIX = 'brd:'; // brd:<take|check|watch|stage>:<card id>
const STAGES = [
  { key: 'review', name: 'На рассмотрении', color: 0x9a93ff },
  { key: 'planned', name: 'В планах', color: 0x5865f2 },
  { key: 'doing', name: 'В работе', color: 0xe3a857 },
  { key: 'check', name: 'На проверке', color: 0xf0b232 },
  { key: 'done', name: 'Готово', color: 0x3ba55d },
  { key: 'declined', name: 'Отклонено', color: 0x5c5f66 }
];
const BY_KEY = new Map(STAGES.map((s) => [s.key, s]));
const MAX_WATCHERS = 50;
const KEEP_DAYS = 180; // finished cards whose post is gone

class BoardError extends Error {}
const fail = (text) => { throw new BoardError(text); };
const parse = (t) => { try { const v = JSON.parse(t || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const cfgOf = async (guildId) => mc.read(await require('./leveling').getOrCreateSettings(guildId), 'coord');
const norm = (s) => String(s || '').trim().toLowerCase().replace(/ё/g, 'е');

/** May this member move the card between stages: the post's author, «Управлять ветками» / «Управлять сервером», roles. */
function mayManage(member, card, cfg, ownerId = null) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageThreads) || member.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  if (ownerId && member.id === ownerId) return true;
  if (card && member.id === card.createdBy) return true;
  return (cfg.boardRoles || []).some((r) => member.roles?.cache?.has?.(r));
}

// ---------------------------------------------------------------- the card
function payload(c) {
  const st = BY_KEY.get(c.stage) || STAGES[0];
  const watchers = parse(c.watchers);
  const e = new EmbedBuilder().setColor(st.color).setTitle(c.title)
    .setDescription([
      `**Этап:** ${st.name}`,
      `**Исполнитель:** ${c.assigneeId ? `<@${c.assigneeId}>` : 'пока никто'}`,
      `**Следят:** ${watchers.length}`
    ].join('\n'))
    .setFooter({ text: `Карточка №${c.id} · этап меняют автор, модераторы и выбранные роли` });
  const finished = ['done', 'declined'].includes(c.stage);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}take:${c.id}`).setLabel('Взять в работу').setStyle(ButtonStyle.Primary).setDisabled(finished || c.stage === 'doing' || c.stage === 'check'),
    new ButtonBuilder().setCustomId(`${PREFIX}check:${c.id}`).setLabel('На проверку').setStyle(ButtonStyle.Success).setDisabled(c.stage !== 'doing'),
    new ButtonBuilder().setCustomId(`${PREFIX}watch:${c.id}`).setLabel('Следить').setStyle(ButtonStyle.Secondary));
  const select = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}stage:${c.id}`).setPlaceholder('Сменить этап')
    .addOptions(STAGES.map((s) => ({ label: s.name, value: s.key, default: s.key === c.stage }))));
  return { embeds: [e], components: [row, select], allowedMentions: { parse: [] } };
}

async function channelOf(client, id) { return client.channels?.cache?.get(id) || (await client.channels?.fetch?.(id).catch(() => null)); }

/** Puts the forum tag of the stage on the post (and takes the other stage tags off). Returns true when it did. */
async function syncTags(thread, stage) {
  const forum = thread?.parent;
  if (!forum || forum.type !== ChannelType.GuildForum || !Array.isArray(forum.availableTags)) return false;
  const stageNames = new Set(STAGES.map((s) => norm(s.name)));
  const want = forum.availableTags.find((t) => norm(t.name) === norm(BY_KEY.get(stage)?.name));
  const keep = (thread.appliedTags || []).filter((id) => { const t = forum.availableTags.find((x) => x.id === id); return !t || !stageNames.has(norm(t.name)); });
  const next = want ? [...keep, want.id].slice(0, 5) : keep;
  const same = next.length === (thread.appliedTags || []).length && next.every((id) => thread.appliedTags.includes(id));
  if (same) return Boolean(want);
  try { await thread.setAppliedTags(next, `Этап: ${BY_KEY.get(stage)?.name}`); return Boolean(want); } catch (err) { logger.warn(`Board tags in ${thread.guildId}: ${err.message}`); return false; }
}

/** Adds the stage tags a forum lacks (a forum holds 20 tags). Returns the names added. */
async function setupForum(forum) {
  if (forum?.type !== ChannelType.GuildForum) fail('Это не форум: выберите канал-форум.');
  const have = new Set((forum.availableTags || []).map((t) => norm(t.name)));
  const missing = STAGES.filter((s) => !have.has(norm(s.name)));
  if (!missing.length) return [];
  if ((forum.availableTags || []).length + missing.length > 20) fail(`В форуме нет места для ${missing.length} новых тегов (всего можно 20).`);
  await forum.setAvailableTags([...(forum.availableTags || []), ...missing.map((s) => ({ name: s.name }))], 'Теги этапов для карточек').catch((err) => fail(`Не удалось добавить теги: ${err.message}. Боту нужно право «Управлять каналами».`));
  return missing.map((s) => s.name);
}

/** Posts a card into a channel or a post. Returns the row. */
async function createCard(channel, { title, by, stage = 'review' }) {
  if (!channel?.send) fail('Сюда бот не может написать.');
  const exists = await db.BoardCard.findOne({ where: { channelId: channel.id } });
  if (exists) fail('В этой ветке уже есть карточка.');
  const clean = String(title || channel.name || 'Задача').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Задача';
  const c = await db.BoardCard.create({ guildId: channel.guildId || channel.guild?.id, channelId: channel.id, parentId: channel.parentId || null, title: clean, stage, createdBy: by, watchers: JSON.stringify(by ? [by] : []) });
  const msg = await channel.send(payload(c)).catch((err) => { logger.warn(`Board card in ${c.guildId}: ${err.message}`); return null; });
  if (!msg) { await c.destroy(); fail('Не удалось отправить карточку: проверьте права бота здесь.'); }
  c.messageId = msg.id; await c.save();
  await msg.pin?.().catch(() => {});
  await syncTags(channel, stage);
  return c;
}

/** Moves a card to a stage: the card, the tag and a note to those who follow. */
async function moveTo(client, c, stage, by, extra = {}) {
  const st = BY_KEY.get(stage);
  if (!st) fail('Такого этапа нет.');
  const link = await require('../utils/records').get(c.guildId, 'boardReward', String(c.id));
  if (link) {
    await withLock('bounty:' + link.id, async () => {
      const job = await db.Bounty.findOne({ where: { guildId:c.guildId, id:link.id, status:'board' } });
      if (!job) return;
      if ((extra.assigneeId || c.assigneeId) !== job.workerId) fail('Недостаточно прав.');
      if (!['done','declined'].includes(stage)) return;
      if (by !== job.authorId) fail('Недостаточно прав.');
      const pay = stage === 'done' && new Date(job.dueAt) > new Date();
      await require('./bounties').finish(job.id, pay ? 'worker' : 'author', pay ? 'done' : 'cancelled', 'Board #' + c.id);
    });
  }
  const from = BY_KEY.get(c.stage);
  Object.assign(c, extra, { stage });
  if (['done', 'declined'].includes(stage)) c.finishedAt = new Date(); else c.finishedAt = null;
  // the «close tasks» quest: a card counts once, for its assignee, the first time it reaches «Готово»
  const counts = stage === 'done' && c.assigneeId && !c.rewarded;
  if (counts) c.rewarded = true;
  await c.save();
  if (counts) await require('./quests').progress(c.guildId, c.assigneeId, 'tasks', 1).catch((err) => logger.warn(`Board quest: ${err.message}`));
  const ch = await channelOf(client, c.channelId);
  const msg = ch?.messages && c.messageId ? await ch.messages.fetch(c.messageId).catch(() => null) : null;
  if (msg) await msg.edit(payload(c)).catch(() => {});
  await syncTags(ch, stage);
  const watchers = parse(c.watchers).filter((u) => u !== by);
  if (from?.key !== stage) {
    await ch?.send?.({ content: `Этап: ${from?.name || '—'} → **${st.name}** (<@${by}>)${watchers.length ? ` · ${watchers.map((u) => `<@${u}>`).join(' ')}` : ''}`.slice(0, 2000), allowedMentions: { users: watchers.slice(0, 50) } }).catch(() => {});
    require('../utils/domainEvents').emit('board.moved', { guildId: c.guildId, userId: by, cardId: c.id, title: c.title, from: from?.key || '', to: stage, assigneeId: c.assigneeId || null });
  }
  return st.name;
}

// ---------------------------------------------------------------- buttons
const isBoardComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id] = interaction.customId.split(':');
  const say = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const client = interaction.client;
  try {
    const text = await withLock(`board:${id}`, async () => {
      const c = await db.BoardCard.findByPk(Number(id));
      if (!c || c.guildId !== interaction.guild?.id) fail('Этой карточки уже нет.');
      const uid = interaction.user.id;
      const cfg = await cfgOf(c.guildId);
      const ownerId = interaction.channel?.ownerId || null;
      if (act === 'watch') {
        const w = parse(c.watchers);
        const on = !w.includes(uid);
        if (on && w.length >= MAX_WATCHERS) fail(`За карточкой уже следят ${MAX_WATCHERS} человек.`);
        c.watchers = JSON.stringify(on ? [...w, uid] : w.filter((u) => u !== uid));
        await c.save();
        const ch = await channelOf(client, c.channelId);
        const msg = ch?.messages && c.messageId ? await ch.messages.fetch(c.messageId).catch(() => null) : null;
        if (msg) await msg.edit(payload(c)).catch(() => {});
        return on ? 'Теперь вы следите за карточкой: бот упомянет вас, когда сменится этап.' : 'Вы больше не следите за карточкой.';
      }
      if (act === 'take') {
        if (['done', 'declined'].includes(c.stage)) fail('Задача уже закрыта.');
        if (c.assigneeId && c.assigneeId !== uid && ['doing', 'check'].includes(c.stage)) fail('Задачу уже взял другой участник.');
        const w = parse(c.watchers); if (!w.includes(uid)) c.watchers = JSON.stringify([...w, uid].slice(0, MAX_WATCHERS));
        await moveTo(client, c, 'doing', uid, { assigneeId: uid });
        return 'Задача ваша. Когда закончите, нажмите «На проверку».';
      }
      if (act === 'check') {
        if (c.stage !== 'doing') fail('На проверку отправляют задачу, которая в работе.');
        if (c.assigneeId !== uid && !mayManage(interaction.member, c, cfg, ownerId)) fail('На проверку отправляет исполнитель.');
        await moveTo(client, c, 'check', uid);
        return 'Отправлено на проверку.';
      }
      if (act === 'stage') {
        if (!mayManage(interaction.member, c, cfg, ownerId)) fail('Этап меняют автор поста, модераторы с «Управлять ветками» и роли, выбранные в панели.');
        const name = await moveTo(client, c, String(interaction.values?.[0] || ''), uid);
        return `Этап: ${name}.`;
      }
      fail('Неизвестная кнопка.');
    });
    return say(text, true);
  } catch (err) {
    if (err instanceof BoardError) return say(err.message);
    throw err;
  }
}

/** /board card: a card in this post (or channel). */
async function command(interaction, sub, opts = {}) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  try {
    const cfg = await cfgOf(interaction.guild.id);
    if (sub === 'setup') {
      if (!interaction.member?.permissions?.has?.(PermissionFlagsBits.ManageChannels)) fail('Добавлять теги может участник с правом «Управлять каналами».');
      const forum = opts.forum || null;
      const added = await setupForum(forum);
      return say(added.length ? `В форум добавлены теги: ${added.join(', ')}.` : 'Все теги этапов в форуме уже есть.', true);
    }
    const ch = interaction.channel;
    const ownerId = ch?.ownerId || null;
    if (!mayManage(interaction.member, null, cfg, ownerId)) fail('Карточку ставит автор поста, модераторы с «Управлять ветками» и роли, выбранные в панели.');
    await createCard(ch, { title: opts.title || ch?.name, by: interaction.user.id });
    return say('Карточка поставлена.', true);
  } catch (err) {
    if (err instanceof BoardError) return say(err.message);
    throw err;
  }
}

/** A new post in a forum chosen in the panel gets a card by itself. */
async function onThreadCreate(thread, newlyCreated) {
  if (!newlyCreated || !thread?.guild || thread.parent?.type !== ChannelType.GuildForum) return;
  const settings = await require('./leveling').getOrCreateSettings(thread.guild.id);
  if (!require('../utils/features').isEnabled(settings, 'groups')) return; // the module is switched off
  const cfg = await cfgOf(thread.guild.id);
  if (!(cfg.boardForums || []).includes(thread.parentId)) return;
  await new Promise((r) => setTimeout(r, 1500)); // the post's first message comes a moment after the post
  await createCard(thread, { title: thread.name, by: thread.ownerId || null }).catch((err) => { if (!(err instanceof BoardError)) logger.warn(`Board auto card in ${thread.guild.id}: ${err.message}`); });
}

/** For the panel: cards by stage. */
async function boardOf(guildId, parentId = null) {
  const where = { guildId, ...(parentId ? { parentId } : {}) };
  const cards = await db.BoardCard.findAll({ where, order: [['updatedAt', 'DESC']], limit: 600 });
  return STAGES.map((s) => ({ ...s, cards: cards.filter((c) => c.stage === s.key) }));
}

/** Moves a card from the panel. */
async function moveFromPanel(client, guildId, id, stage, by) {
  return withLock(`board:${id}`, async () => {
    const c = await db.BoardCard.findOne({ where: { guildId, id: Number(id) } });
    if (!c) return false;
    await moveTo(client || { channels: { cache: new Map() } }, c, stage, by);
    return true;
  });
}

async function prune(client, now = Date.now()) {
  const old = await db.BoardCard.findAll({ where: { finishedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } }, attributes: ['id', 'channelId'], limit: 200 });
  let n = 0;
  for (const c of old) {
    if (client && (await channelOf(client, c.channelId))) continue; // the post is still there: the card stays
    await db.BoardCard.destroy({ where: { id: c.id } }); n++;
  }
  return n;
}

async function reward(i) {
  const b = require('./bounties');
  const guildId = i.guild.id;
  const settings = await require('./leveling').getOrCreateSettings(guildId);
  const scope = mc.scopeOf(settings, 'economy');
  const reply = (content) => i.reply({ content, ephemeral:true, allowedMentions:{ parse:[] } });
  if (!require('../utils/features').isEnabled(settings,'economy') ||
      !mc.scopeAllows(scope, { channelId:i.channel.id, parentId:i.channel.parentId, roles:[...i.member.roles.cache.keys()] }).ok) return reply('Недостаточно прав.');
  const card = await db.BoardCard.findOne({ where:{ guildId, channelId:i.channel.id, createdBy:i.user.id } });
  if (!card) return reply('Недостаточно прав.');
  return withLock('board:' + card.id, async () => {
    await card.reload();
    if (await require('../utils/records').get(guildId,'boardReward',String(card.id))) return reply('Недостаточно прав.');
    try {
      const input = await b.validate(guildId, settings, i.user.id, { title:card.title, reward:i.options.getInteger('reward'), days:i.options.getInteger('days') });
      const job = await b.open({ guildId, channelId:card.channelId, authorId:i.user.id, ...input, board:card });
      return reply('Board #' + card.id + ' · ' + job.reward + ' → <@' + job.workerId + '>');
    } catch (e) { if (e instanceof b.BountyError) return reply(e.message); throw e; }
  });
}
module.exports = { reward, PREFIX, STAGES, BoardError, mayManage, payload, syncTags, setupForum, createCard, moveTo, isBoardComponent, handleComponent, command, onThreadCreate, boardOf, moveFromPanel, prune, KEEP_DAYS };
