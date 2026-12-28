// Reports v2 (as in Lacuna): a report is about a member, with a category; it lands in the reports channel with buttons for the
// moderators (warn, mute, kick, ban, ignore) — after a decision the buttons lock and the message says who closed it.
// Limits: one report on the same member every 12 hours per person, and a daily limit per person.
const { Op } = require('sequelize');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags, PermissionFlagsBits: P } = require('discord.js');
const { Report, inTransaction } = require('../../db');
const embeds = require('../utils/embeds');
const { getOrCreateSettings } = require('./leveling');
const { hierarchyError } = require('../utils/permissions');
const logger = require('../utils/logger');

const PREFIX = 'rep:';
const CATEGORIES = {
  insult: 'Оскорбления и агрессия', spam: 'Спам и флуд', ads: 'Реклама', fraud: 'Мошенничество', toxic: 'Токсичность',
  nsfw: 'Неприемлемый контент (18+)', twink: 'Твинк / обход наказания', raid: 'Рейд, массовые упоминания', other: 'Другое'
};
const SAME_TARGET_MS = 12 * 3600_000;
const MUTES = [['10m', 10 * 60_000, '10 минут'], ['1h', 3600_000, '1 час'], ['1d', 86400_000, '1 день'], ['7d', 7 * 86400_000, '7 дней']];

function reportEmbed(r, { targetTag } = {}) {
  const e = embeds.baseEmbed(r.status === 'open' ? 0xfee75c : r.status === 'done' ? 0x5fd39a : 0x8a8f9e)
    .setTitle(`Жалоба #${r.id} — ${CATEGORIES[r.category] || CATEGORIES.other}`)
    .addFields(
      { name: 'На кого', value: `<@${r.targetId}>${targetTag ? ` (${targetTag})` : ''}`, inline: true },
      { name: 'От кого', value: `<@${r.reporterId}>`, inline: true }
    );
  if (r.reason) e.addFields({ name: 'Причина', value: String(r.reason).slice(0, 1000) });
  if (r.messageText || r.messageUrl) e.addFields({ name: 'Сообщение', value: `${String(r.messageText || '*(без текста)*').slice(0, 900)}${r.messageUrl ? `\n${r.messageUrl}` : ''}` });
  if (r.status !== 'open') e.addFields({ name: 'Решение', value: `${r.decision || (r.status === 'ignored' ? 'Отклонена' : 'Рассмотрена')} — <@${r.handledBy}> закрыл(а) жалобу` });
  return e;
}

function reportComponents(r) {
  const off = r.status !== 'open';
  const b = (action, label, style) => new ButtonBuilder().setCustomId(`${PREFIX}${r.id}:${action}`).setLabel(label).setStyle(style).setDisabled(off);
  const rows = [new ActionRowBuilder().addComponents(b('warn', 'Предупредить', ButtonStyle.Primary), b('kick', 'Кик', ButtonStyle.Secondary), b('ban', 'Бан', ButtonStyle.Danger), b('ignore', 'Отклонить', ButtonStyle.Secondary))];
  if (!off) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${PREFIX}${r.id}:mute`).setPlaceholder('Мут на…').addOptions(MUTES.map(([v, , label]) => ({ label, value: v })))));
  return rows;
}

/** Creates a report and posts it. Returns { ok, text } for the reporter. */
async function fileReport(guild, { reporter, target, category, reason, message }) {
  const settings = await getOrCreateSettings(guild.id);
  if (!settings.reportEnabled) return { ok: false, text: 'Жалобы на этом сервере отключены.' };
  if (!settings.reportChannelId) return { ok: false, text: 'Канал для жалоб не настроен. Обратитесь к администрации.' };
  if (target.id === reporter.id) return { ok: false, text: 'Нельзя пожаловаться на себя.' };
  if (target.bot) return { ok: false, text: 'На ботов жалобы не принимаются.' };
  const channel = guild.channels.cache.get(settings.reportChannelId) || (await guild.channels.fetch(settings.reportChannelId).catch(() => null));
  if (!channel?.send) return { ok: false, text: 'Канал для жалоб недоступен.' };
  const limit = Math.max(1, Number(settings.reportDailyLimit) || 5);
  const reserved = await inTransaction(async (transaction) => {
    const where = { guildId: guild.id, reporterId: reporter.id };
    const now = Date.now();
    if (await Report.count({ where: { ...where, targetId: target.id, createdAt: { [Op.gte]: new Date(now - SAME_TARGET_MS) } }, transaction })) {
      return { text: 'Вы недавно уже отправили жалобу на этого участника. Модераторы её рассмотрят.' };
    }
    if ((await Report.count({ where: { ...where, createdAt: { [Op.gte]: new Date(now - 86400_000) } }, transaction })) >= limit) {
      return { text: `За сутки можно отправить не больше ${limit} жалоб.` };
    }
    return { report: await Report.create({
      ...where, targetId: target.id, category: CATEGORIES[category] ? category : 'other',
      reason: reason ? String(reason).slice(0, 1000) : null, messageUrl: message?.url || null, messageText: message ? String(message.content || '').slice(0, 1000) : null
    }, { transaction }) };
  });
  if (!reserved.report) return { ok: false, text: reserved.text };
  const r = reserved.report;
  const embed = reportEmbed(r, { targetTag: target.tag || target.username });
  const signals = Object.values(require('./operations').signals(guild.id, message?.id));
  if (signals.length) embed.addFields({ name: 'AutoMod', value: [...new Set(signals)].join('\n').slice(0, 1000) });
  const sent = await channel.send({ embeds: [embed], components: reportComponents(r), allowedMentions: { parse: [] } }).catch(() => null);
  if (!sent) { await r.destroy(); return { ok: false, text: 'Не удалось отправить жалобу: у бота нет прав в канале жалоб.' }; }
  await r.update({ logChannelId: channel.id, logMessageId: sent.id });
  return { ok: true, text: `Жалоба #${r.id} отправлена модераторам.` };
}

const isReportComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
const NEED = { warn: P.ModerateMembers, mute: P.ModerateMembers, kick: P.KickMembers, ban: P.BanMembers, ignore: P.ModerateMembers };

/** A moderator pressed a button (or chose a mute length) under a report. */
async function handleReportComponent(i) {
  const deny = (t) => i.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral }).catch(() => {});
  const [, idPart, action] = i.customId.split(':');
  const r = await Report.findOne({ where: { id: Number(idPart) || 0, guildId: i.guildId } });
  if (!r) return deny('Жалоба не найдена.');
  if (r.status !== 'open') return deny('Эту жалобу уже закрыли.');
  if (!NEED[action] || !i.member?.permissions?.has?.(NEED[action])) return deny('Для этого действия у вас недостаточно прав.');
  const mod = require('./moderation');
  const settings = await getOrCreateSettings(i.guildId);
  const reason = `Жалоба #${r.id}: ${CATEGORIES[r.category] || ''}${r.reason ? ' — ' + r.reason : ''}`.slice(0, 450);
  let decision = 'Отклонена';
  if (action === 'mute' && !MUTES.find(([v]) => v === (i.values || [])[0])) return deny('Выберите срок мута.');
  // The report is taken in ONE statement («processing» only if it is still open): two moderators pressing at once, or a
  // double click, can no longer punish twice. Anything that stops the action gives the report back to «open».
  const [claimed] = await Report.update({ status: 'processing' }, { where: { id: r.id, status: 'open' } });
  if (!claimed) return deny('Эту жалобу уже разбирает другой модератор или её закрыли.');
  const release = () => Report.update({ status: 'open' }, { where: { id: r.id, status: 'processing' } }).catch(() => {});
  const deny2 = async (t) => { await release(); return deny(t); };
  try {
    if (action !== 'ignore') {
      const target = await i.guild.members.fetch(r.targetId).catch(() => null);
      const hErr = target && hierarchyError(i.member, target);
      if (hErr) return deny2(hErr);
      if (action === 'warn') { const user = target?.user || (await i.client.users.fetch(r.targetId)); await mod.warnMember(i.guild, user, { moderatorId: i.user.id, reason, settings }); decision = 'Предупреждение'; }
      if (action === 'mute') {
        const m = MUTES.find(([v]) => v === (i.values || [])[0]);
        if (!m || !target) return deny2('Участника нет на сервере или срок не выбран.');
        await mod.muteMember(i.guild, target, m[1], { moderatorId: i.user.id, reason, settings }); decision = `Мут на ${m[2]}`;
      }
      if (action === 'kick') { if (!target) return deny2('Участника уже нет на сервере.'); await mod.kickMember(i.guild, target, { moderatorId: i.user.id, reason, settings }); decision = 'Кик'; }
      if (action === 'ban') { await mod.banUser(i.guild, r.targetId, { moderatorId: i.user.id, reason, settings }); decision = 'Бан'; }
    }
  } catch (err) {
    logger.warn(`Report action ${action} failed: ${err.message}`);
    return deny2(`Не получилось: ${err.message}`);
  }
  await r.update({ status: action === 'ignore' ? 'ignored' : 'done', decision, handledBy: i.user.id });
  return i.update({ embeds: [reportEmbed(r)], components: reportComponents(r), allowedMentions: { parse: [] } });
}

/** When someone with reports joins: a short note in the reports channel (all, last day, last week, the last three). */
async function joinAlert(member) {
  const settings = await getOrCreateSettings(member.guild.id);
  if (!settings.reportEnabled || !settings.reportJoinAlert || !settings.reportChannelId) return;
  const where = { guildId: member.guild.id, targetId: member.id };
  const rows = await Report.findAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 3 });
  if (!rows.length) return;
  const now = Date.now();
  const [total, day, week] = await Promise.all([
    Report.count({ where }),
    Report.count({ where: { ...where, createdAt: { [Op.gt]: new Date(now - 86400_000) } } }),
    Report.count({ where: { ...where, createdAt: { [Op.gt]: new Date(now - 7 * 86400_000) } } })
  ]);
  if (!total) return;
  const last = rows.map((r) => `#${r.id} · ${CATEGORIES[r.category] || ''} · <t:${Math.floor(new Date(r.createdAt).getTime() / 1000)}:R>${r.decision ? ' · ' + r.decision : ''}`);
  const channel = member.guild.channels.cache.get(settings.reportChannelId);
  await channel?.send?.({ embeds: [embeds.baseEmbed(0xff9a5c).setTitle('Зашёл участник с жалобами').setDescription(`<@${member.id}> (${member.user?.tag || member.id})\nВсего жалоб: **${total}** · за сутки: **${day}** · за 7 дней: **${week}**\n\n${last.join('\n')}`)], allowedMentions: { parse: [] } }).catch(() => {});
}

/** After a decision made outside Discord (the panel): the report's message shows it and loses its buttons. */
async function refreshReportMessage(r) {
  const client = require('../../web/botBridge').getClient?.();
  if (!client || !r?.logChannelId || !r.logMessageId) return false;
  const ch = await client.channels.fetch(r.logChannelId).catch(() => null);
  const msg = ch && (await ch.messages?.fetch(r.logMessageId).catch(() => null));
  if (!msg) return false;
  await msg.edit({ embeds: [reportEmbed(r)], components: reportComponents(r) }).catch(() => null);
  return true;
}

/** On start: a report left «processing» by a stop in the middle of a decision goes back to the moderators. */
async function releaseStuck() {
  await Report.update({ status: 'open' }, { where: { status: 'processing' } }).catch(() => {});
}

module.exports = { releaseStuck, PREFIX, CATEGORIES, MUTES, fileReport, reportEmbed, reportComponents, isReportComponent, handleReportComponent, joinAlert, refreshReportMessage };
