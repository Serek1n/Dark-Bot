// Project spaces and the cleanup of idle threads and channels.
//
// A space (/space create) is a category with a text and a voice channel that only its owner, the members they invited
// and the staff of the server see. When nobody has written in it or sat in its voice channel for idleDays, the bot
// writes a warning there; a day later, if it is still quiet, the space is deleted.
//
// The cleanup (settings «cleanup») archives threads nobody has written in for threadsDays (and can lock them), and moves
// text channels of one category nobody has written in for channelsDays into an archive category. It runs every 6 hours
// for a server and touches at most LIMIT threads and LIMIT channels a run, so a big server is tidied over several runs.
const { ChannelType, MessageFlags, PermissionFlagsBits, OverwriteType } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const mc = require('../utils/moduleConfig');
const { getOrCreateSettings } = require('./leveling');

const DAY = 24 * 3600 * 1000;
const GRACE = DAY; // from the warning to the deletion
const CLEANUP_EVERY = 6 * 3600 * 1000;
const LIMIT = 20;
const P = PermissionFlagsBits;
const MEMBER = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.Connect, P.Speak, P.Stream, P.UseVAD];
const BOT = [...MEMBER, P.ManageChannels, P.ManageRoles, P.MoveMembers];

const spaceConfig = (settings) => mc.read(settings, 'spaces');
const cleanupConfig = (settings) => mc.read(settings, 'cleanup');

/** The time a Discord ID was made at (ms), or 0. */
function idTime(id) {
  try { return id ? Number((BigInt(id) >> 22n) + 1420070400000n) : 0; } catch { return 0; }
}

/** A channel name made of the space name: Discord wants lowercase words joined by «-» for text channels. */
function textName(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9а-яё_-]+/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'проект';
}

const isStaff = (member, cfg) => Boolean(member && (member.permissions?.has?.(P.ManageChannels) || cfg.staffRoles.some((r) => member.roles?.cache?.has?.(r))));
const canCreate = (member, cfg) => isStaff(member, cfg) || !cfg.creatorRoles.length || cfg.creatorRoles.some((r) => member?.roles?.cache?.has?.(r));

/** The channels of a space that still exist. */
function channelsOf(guild, space) {
  const get = (id) => (id ? guild.channels.cache.get(id) : null);
  return { category: get(space.categoryId), text: get(space.textId), voice: get(space.voiceId) };
}

/** The space this interaction is about: the one whose channel it was used in, otherwise the member's only one. */
async function spaceFor(interaction) {
  const ch = interaction.channel;
  const ids = [ch?.id, ch?.parentId].filter(Boolean);
  if (ids.length) {
    const here = await db.ProjectSpace.findOne({ where: { guildId: interaction.guild.id, [Op.or]: [{ categoryId: ids }, { textId: ids }, { voiceId: ids }] } });
    if (here) return here;
  }
  const own = await db.ProjectSpace.findAll({ where: { guildId: interaction.guild.id, ownerId: interaction.user.id }, limit: 2 });
  return own.length === 1 ? own[0] : null;
}

const say = (interaction, embed) => (interaction.deferred || interaction.replied ? interaction.editReply({ embeds: [embed] }) : interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral }));

async function createSpace(interaction, rawName) {
  const guild = interaction.guild;
  const settings = await getOrCreateSettings(guild.id);
  const cfg = spaceConfig(settings);
  if (!cfg.enabled) return say(interaction, embeds.error('Пространства проектов на этом сервере выключены. Включить их можно в веб-панели: «Голосовые → Пространства и уборка».'));
  if (!canCreate(interaction.member, cfg)) return say(interaction, embeds.error('Создавать пространства могут только участники с выбранными администрацией ролями.'));
  const me = guild.members.me;
  if (me && !me.permissions.has([P.ManageChannels, P.ManageRoles])) return say(interaction, embeds.error('Боту нужны права «Управлять каналами» и «Управлять ролями», чтобы создать пространство.'));
  const name = String(rawName || '').trim().slice(0, 60);
  if (!name) return say(interaction, embeds.error('Укажите название пространства.'));
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  return withLock(`space:${guild.id}`, async () => {
    const [mine, all] = await Promise.all([
      db.ProjectSpace.count({ where: { guildId: guild.id, ownerId: interaction.user.id } }),
      db.ProjectSpace.count({ where: { guildId: guild.id } })
    ]);
    if (mine >= cfg.maxPerUser) return say(interaction, embeds.error(`У вас уже ${mine} из ${cfg.maxPerUser} пространств. Удалите ненужное: /space delete.`));
    if (all >= cfg.maxTotal) return say(interaction, embeds.error(`На сервере уже ${all} из ${cfg.maxTotal} пространств — больше создать нельзя.`));
    const overwrites = [
      { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: interaction.user.id, type: OverwriteType.Member, allow: MEMBER },
      { id: interaction.client.user.id, type: OverwriteType.Member, allow: BOT },
      ...cfg.staffRoles.filter((r) => guild.roles.cache.has(r)).map((id) => ({ id, type: OverwriteType.Role, allow: MEMBER }))
    ];
    const made = [];
    try {
      const reason = `Пространство проекта: ${interaction.user.tag || interaction.user.id}`;
      const category = await guild.channels.create({ name, type: ChannelType.GuildCategory, permissionOverwrites: overwrites, reason });
      made.push(category);
      const text = await guild.channels.create({ name: textName(name), type: ChannelType.GuildText, parent: category.id, permissionOverwrites: overwrites, reason });
      made.push(text);
      const voice = await guild.channels.create({ name, type: ChannelType.GuildVoice, parent: category.id, permissionOverwrites: overwrites, reason });
      made.push(voice);
      await db.ProjectSpace.create({ guildId: guild.id, ownerId: interaction.user.id, name, categoryId: category.id, textId: text.id, voiceId: voice.id, lastActivityAt: new Date() });
      const idle = cfg.idleDays ? ` Если в нём ${cfg.idleDays} дн. никто не пишет и не сидит в голосовом канале, бот предупредит, а через сутки удалит его.` : '';
      await text.send({ embeds: [embeds.info(`Пространство «${name}» создано. Пригласить участника: /space invite, убрать: /space remove, удалить пространство: /space delete.${idle}`)] }).catch(() => {});
      return say(interaction, embeds.success(`Пространство создано: <#${text.id}>.`));
    } catch (err) {
      logger.warn(`Space was not created in ${guild.id}: ${err.message}`);
      for (const ch of made.reverse()) await ch.delete('Пространство не удалось создать').catch(() => {});
      return say(interaction, embeds.error('Не удалось создать каналы. Проверьте, что у бота есть права «Управлять каналами» и «Управлять ролями».'));
    }
  });
}

/** Checks for invite / remove / delete: the space and whether this member may change it. */
async function ownSpace(interaction) {
  const space = await spaceFor(interaction);
  if (!space) return { error: 'Используйте команду в канале пространства (или у вас должно быть только одно пространство).' };
  const cfg = spaceConfig(await getOrCreateSettings(interaction.guild.id));
  if (space.ownerId !== interaction.user.id && !isStaff(interaction.member, cfg)) return { error: 'Это может только владелец пространства или команда сервера.' };
  return { space };
}

async function setAccess(interaction, user, grant) {
  const { space, error } = await ownSpace(interaction);
  if (error) return say(interaction, embeds.error(error));
  if (user.bot) return say(interaction, embeds.error('Ботов в пространство не приглашают.'));
  if (user.id === space.ownerId) return say(interaction, embeds.error(grant ? 'Владелец и так в пространстве.' : 'Владельца нельзя убрать из его пространства.'));
  const { category, text, voice } = channelsOf(interaction.guild, space);
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (grant && !member) return say(interaction, embeds.error('Этого участника нет на сервере.'));
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // three channels to change can take longer than Discord waits
  try {
    for (const ch of [category, text, voice].filter(Boolean)) {
      if (grant) await ch.permissionOverwrites.edit(user.id, Object.fromEntries(['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks', 'Connect', 'Speak', 'Stream', 'UseVAD'].map((p) => [p, true])), { type: OverwriteType.Member, reason: 'Приглашён в пространство' });
      else await ch.permissionOverwrites.delete(user.id, 'Убран из пространства');
    }
    if (!grant && member?.voice?.channelId && member.voice.channelId === voice?.id) await member.voice.disconnect('Убран из пространства').catch(() => {});
  } catch (err) {
    logger.warn(`Space access was not changed in ${interaction.guild.id}: ${err.message}`);
    return say(interaction, embeds.error('Не удалось изменить доступ: проверьте права бота на каналы пространства.'));
  }
  return say(interaction, embeds.success(grant ? `<@${user.id}> теперь видит пространство «${space.name}».` : `<@${user.id}> больше не видит пространство «${space.name}».`));
}

/** Deletes the channels of a space and its row. */
async function destroy(guild, space, reason) {
  if (!guild || guild.available === false) return false;
  for (const id of [space.voiceId, space.textId, space.categoryId].filter(Boolean)) {
    try {
      const channel = guild.channels.cache.get(id) || await guild.channels.fetch(id);
      if (channel) await channel.delete(reason);
    } catch (err) {
      if (Number(err.code) === 10003) continue;
      logger.warn(`Space channel ${id} was not deleted: ${err.message}`);
      return false;
    }
  }
  await space.destroy();
  return true;
}

async function deleteSpace(interaction) {
  const { space, error } = await ownSpace(interaction);
  if (error) return say(interaction, embeds.error(error));
  const usedInside = [space.textId, space.voiceId].includes(interaction.channelId);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const removed = await destroy(interaction.guild, space, `Пространство удалил ${interaction.user.tag || interaction.user.id}`);
  if (!removed) return say(interaction, embeds.error('Не удалось удалить все каналы пространства. Повторите попытку.')).catch(() => {});
  await say(interaction, embeds.success(`Пространство «${space.name}» удалено.`)).catch(() => {});
  return usedInside;
}

async function infoSpace(interaction) {
  const space = await spaceFor(interaction);
  if (!space) {
    const own = await db.ProjectSpace.findAll({ where: { guildId: interaction.guild.id, ownerId: interaction.user.id } });
    if (!own.length) return say(interaction, embeds.info('У вас нет пространств. Создать: /space create.'));
    return say(interaction, embeds.info(`Ваши пространства:\n${own.map((s) => `• ${s.name} — <#${s.textId}>`).join('\n')}`));
  }
  const { category } = channelsOf(interaction.guild, space);
  const members = [...(category?.permissionOverwrites?.cache?.values?.() || [])].filter((o) => o.type === OverwriteType.Member && o.id !== space.ownerId && o.id !== interaction.client.user.id).map((o) => `<@${o.id}>`);
  const cfg = spaceConfig(await getOrCreateSettings(interaction.guild.id));
  const lines = [`Владелец: <@${space.ownerId}>`, `Приглашены: ${members.length ? members.join(', ') : 'никого'}`];
  if (space.warnedAt) lines.push(`Будет удалено <t:${Math.floor((new Date(space.warnedAt).getTime() + GRACE) / 1000)}:R>, если никто не напишет.`);
  else if (cfg.idleDays) lines.push(`Удаляется после ${cfg.idleDays} дн. без активности (с предупреждением за сутки).`);
  return say(interaction, embeds.info(`**${space.name}**\n${lines.join('\n')}`));
}

/** The last time something happened in a space: a message, someone in its voice channel, its creation. */
function lastActivity(guild, space, now) {
  const { text, voice } = channelsOf(guild, space);
  if (voice?.members?.size) return now;
  let msg = idTime(text?.lastMessageId);
  // the warning of the bot itself is not activity
  if (space.warnedAt && msg && msg <= new Date(space.warnedAt).getTime() + 5000) msg = 0;
  return Math.max(new Date(space.createdAt || 0).getTime(), new Date(space.lastActivityAt || 0).getTime(), msg);
}

/** One pass over the spaces: idle ones are warned, warned ones still idle after a day are deleted. */
async function sweepSpaces(client, now = Date.now()) {
  const spaces = await db.ProjectSpace.findAll({ order: [['id', 'ASC']], limit: 2000 });
  const cfgs = new Map();
  let warned = 0; let deleted = 0;
  for (const space of spaces) {
    const guild = client.guilds.cache.get(space.guildId);
    if (!guild) continue; // the bot is not on that server now: leave the space alone
    const { category, text, voice } = channelsOf(guild, space);
    if (!category && !text && !voice) {
      const ids = [space.categoryId, space.textId, space.voiceId].filter(Boolean);
      const existing = await Promise.all(ids.map((id) => guild.channels.fetch(id).catch((err) => {
        if (Number(err.code) === 10003) return null;
        return undefined;
      })));
      if (existing.every((channel) => channel === null)) { await space.destroy(); deleted++; }
      continue;
    }
    if (!cfgs.has(guild.id)) cfgs.set(guild.id, spaceConfig(await getOrCreateSettings(guild.id)));
    const cfg = cfgs.get(guild.id);
    const last = lastActivity(guild, space, now);
    if (space.warnedAt && last > new Date(space.warnedAt).getTime()) { // someone came back
      space.warnedAt = null; space.lastActivityAt = new Date(last); await space.save(); continue;
    }
    if (!cfg.idleDays) continue;
    if (space.warnedAt) {
      if (now - new Date(space.warnedAt).getTime() >= GRACE && await destroy(guild, space, `Пространство без активности ${cfg.idleDays} дн.`)) deleted++;
      continue;
    }
    if (now - last < cfg.idleDays * DAY) continue;
    space.warnedAt = new Date(now); await space.save();
    warned++;
    await text?.send({ content: `<@${space.ownerId}>`, embeds: [embeds.info(`В пространстве «${space.name}» ${cfg.idleDays} дн. не было активности. Если до <t:${Math.floor((now + GRACE) / 1000)}:f> никто не напишет здесь и не зайдёт в голосовой канал, бот удалит пространство.`)], allowedMentions: { users: [space.ownerId] } }).catch(() => {});
  }
  return { warned, deleted };
}

const lastCleanup = new Map(); // guildId → { at, threads, channels, error }

/** Archives idle threads and moves idle channels of one server. Returns what was done. */
async function cleanupGuild(guild, cfg, now = Date.now()) {
  const done = { at: now, threads: 0, channels: 0, error: null };
  const me = guild.members.me;
  if (cfg.threadsDays) {
    if (me && !me.permissions.has(P.ManageThreads)) done.error = 'threads';
    else {
      const active = await guild.channels.fetchActiveThreads().catch(() => null);
      for (const thread of active?.threads?.values?.() || []) {
        if (done.threads >= LIMIT) break;
        if (cfg.threadExclude.includes(thread.parentId) || thread.flags?.has?.('Pinned')) continue;
        const last = idTime(thread.lastMessageId) || thread.createdTimestamp || now;
        if (now - last < cfg.threadsDays * DAY) continue;
        try {
          const reason = `Ветка без сообщений ${cfg.threadsDays} дн.`;
          if (cfg.lockThreads && !thread.locked) await thread.setLocked(true, reason);
          await thread.setArchived(true, reason);
          done.threads++;
        } catch (err) { logger.warn(`Thread ${thread.id} was not archived: ${err.message}`); }
      }
    }
  }
  const from = cfg.channelsCategoryId && guild.channels.cache.get(cfg.channelsCategoryId);
  const to = cfg.archiveCategoryId && guild.channels.cache.get(cfg.archiveCategoryId);
  if (cfg.channelsDays && from?.type === ChannelType.GuildCategory && to?.type === ChannelType.GuildCategory && from.id !== to.id) {
    const keep = new Set([guild.systemChannelId, guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean));
    const tickets = await db.Ticket.findAll({ where: { guildId: guild.id, status: 'open' }, attributes: ['channelId'] }).catch(() => []);
    tickets.forEach((t) => keep.add(t.channelId));
    let room = 50 - guild.channels.cache.filter((c) => c.parentId === to.id).size; // a category holds up to 50 channels
    for (const ch of guild.channels.cache.filter((c) => c.parentId === from.id && (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)).values()) {
      if (done.channels >= LIMIT || room <= 0) break;
      if (keep.has(ch.id)) continue;
      const last = idTime(ch.lastMessageId) || ch.createdTimestamp || now;
      if (now - last < cfg.channelsDays * DAY) continue;
      try {
        await ch.send({ embeds: [embeds.info(`Канал перенесён в архив: здесь не писали ${cfg.channelsDays} дн.`)] }).catch(() => {});
        await ch.setParent(to.id, { lockPermissions: true, reason: `Канал без сообщений ${cfg.channelsDays} дн.` });
        done.channels++; room--;
      } catch (err) { logger.warn(`Channel ${ch.id} was not moved to the archive: ${err.message}`); }
    }
  }
  lastCleanup.set(guild.id, done);
  return done;
}

async function cleanupAll(client, now = Date.now()) {
  const rows = await db.GuildSettings.findAll({ where: { cleanupConfig: { [Op.notIn]: ['{}', ''] } }, attributes: ['guildId', 'cleanupConfig'] }).catch(() => []);
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guildId);
    if (!guild) continue;
    const prev = lastCleanup.get(guild.id);
    if (prev && now - prev.at < CLEANUP_EVERY) continue;
    const cfg = cleanupConfig(row);
    if (!cfg.threadsDays && !cfg.channelsDays) continue;
    await cleanupGuild(guild, cfg, now).catch((err) => logger.warn(`Cleanup failed in ${guild.id}: ${err.message}`));
  }
}

let timer = null;
function startSpaceJobs(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  const tick = oneAtATime(async () => { await sweepSpaces(client); await cleanupAll(client); }, (err) => logger.warn(`Spaces and cleanup: ${err.message}`));
  clearInterval(timer);
  timer = setInterval(tick, 30 * 60_000);
  timer.unref?.();
  registerStopHook('spaces', () => { clearInterval(timer); timer = null; });
}

module.exports = {
  createSpace, setAccess, deleteSpace, infoSpace, destroy, sweepSpaces, cleanupGuild, cleanupAll, startSpaceJobs, lastCleanup,
  lastActivity, idTime, textName, spaceConfig, cleanupConfig, canCreate, isStaff, GRACE, LIMIT
};
