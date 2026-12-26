// «Общий вердикт»: a case is put to the vote of the server's moderators instead of one person deciding. A card with the
// member, the reason and the words of the message goes to the verdict channel (none chosen: the mod-log channel); each
// moderator picks an answer — nothing, delete the message, a warning, a mute, a ban — and can change it while the vote is
// open. The first answer that reaches the server's quorum is applied by the bot and written as an ordinary case
// («Общий вердикт #12 (3 голоса): …»); when the time runs out first, nothing happens.
// Who opens one: a moderator (/mod verdict, «Shared verdict» in a message's menu) or the text AI (textAi.js, mode
// «на вердикт»). Who votes: those with «Управлять сообщениями» and the server's verdict roles — but a vote for a mute
// counts only from someone who may mute, for a ban only from someone with «Банить участников»: a team cannot reach a
// punishment none of its voters could give. The member it is about never votes on it, and a vote for a warning, a mute
// or a ban counts only from someone whose top role is above the member's (as with /warn, /mute, /ban): moderators cannot
// reach together, through the bot, someone none of them could punish alone.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { createHash } = require('node:crypto');
const { Op } = require('sequelize');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const mc = require('../utils/moduleConfig');
const { withLock } = require('../utils/lock');

const db = () => require('../../db');
const PREFIX = 'vd:';
const CHOICES = {
  none: { label: 'Ничего не делать', style: ButtonStyle.Secondary },
  delete: { label: 'Удалить сообщение', style: ButtonStyle.Secondary },
  warn: { label: 'Предупредить', style: ButtonStyle.Primary },
  mute: { label: 'Мут', style: ButtonStyle.Primary },
  ban: { label: 'Бан', style: ButtonStyle.Danger }
};
const SOURCES = { manual: 'модератор', ai_text: 'ИИ (текст)', report: 'жалоба' };
const STATUS = { open: 'идёт голосование', decided: 'решено', expired: 'время вышло', cancelled: 'отменено' };
const OPEN_PER_MEMBER_MS = 10 * 60_000; // the AI opens at most one vote about a member in this time
const MAX_OPEN = 50; // open votes on a server at most: a flood of AI cards must not bury the channel

const digest = (content) => createHash('sha256').update(content).digest('hex');
const cfgOf = (settings) => mc.read(settings, 'mod');

/** May this member vote for this answer? Pure: perms is a permissions object (has()), roles a Set or Map of role ids. */
function mayVote(cfg, perms, roles, choice) {
  const has = (p) => Boolean(perms?.has?.(p));
  const byRole = (cfg.verdictRoles || []).some((id) => roles?.has?.(id));
  const base = has(PermissionFlagsBits.ManageMessages) || byRole;
  if (!base) return false;
  if (choice === 'ban') return has(PermissionFlagsBits.BanMembers);
  if (choice === 'mute') return has(PermissionFlagsBits.ModerateMembers) || byRole;
  return true;
}

// the answers that punish the member: the voter must outrank him (bot/utils/permissions.js hierarchyError)
const PUNISH = new Set(['warn', 'mute', 'ban']);
/** Why this voter may not vote to punish the member (a sentence), or null. A member not on the server: no roles to compare. */
async function rankError(guild, voter, targetId) {
  const target = await guild.members.fetch(targetId).catch(() => null);
  if (!target || !voter) return null;
  return require('../utils/permissions').hierarchyError(voter, target);
}

/** The counts of the answers: { none: n, … }, and who chose what. Pure. */
function tally(votes) {
  const count = {}; const who = {};
  for (const v of votes) { count[v.choice] = (count[v.choice] || 0) + 1; (who[v.choice] ||= []).push(v.moderatorId); }
  return { count, who };
}

/** The answer that reached the quorum, or null. Pure. */
function decided(votes, quorum) {
  const { count } = tally(votes);
  const top = Object.entries(count).filter(([, n]) => n >= quorum).sort((a, b) => b[1] - a[1]);
  return top.length ? top[0][0] : null;
}

const short = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** The card: the embed and its buttons (none once the vote is over). */
function card(v, votes, { quorum, muteMinutes }) {
  const { count, who } = tally(votes);
  const open = v.status === 'open';
  const lines = [`**Участник:** <@${v.targetId}>`, `**Причина:** ${short(v.reason, 300) || '—'}`];
  if (v.evidence) lines.push(`**Сообщение:** «${short(v.evidence, 400)}»${v.channelId && v.messageId ? ` — [перейти](https://discord.com/channels/${v.guildId}/${v.channelId}/${v.messageId})` : ''}`);
  if (v.part) lines.push(`**Что смутило ИИ:** «${short(v.part, 300)}»`);
  lines.push(`**Кто вынес:** ${v.source === 'manual' ? `<@${v.createdBy}>` : SOURCES[v.source] || v.source}${v.score ? ` · ${Math.round(v.score * 100)}%` : ''}`);
  const votesText = Object.keys(CHOICES).filter((k) => count[k]).map((k) => `${choiceName(k, muteMinutes)}: **${count[k]}** — ${who[k].map((id) => `<@${id}>`).join(', ')}`);
  const e = embeds.baseEmbed(open ? 0xf59e0b : v.status === 'decided' ? 0x22c55e : 0x6b7280)
    .setTitle(`Общий вердикт #${v.id} · ${STATUS[v.status] || v.status}`)
    .setDescription(lines.join('\n'))
    .addFields({ name: `Голоса (нужно ${quorum} за одно решение)`, value: votesText.join('\n') || 'Пока никто не голосовал.' });
  if (open) e.addFields({ name: 'До конца', value: `<t:${Math.floor(new Date(v.expiresAt).getTime() / 1000)}:R>`, inline: true });
  if (v.status === 'decided') e.addFields({ name: 'Решение', value: `${choiceName(v.decision, muteMinutes)}${v.caseNumber ? ` · дело #${v.caseNumber}` : ''}${v.note ? `\n${short(v.note, 300)}` : ''}` });
  const rows = [];
  if (open) {
    rows.push(new ActionRowBuilder().addComponents(...Object.entries(CHOICES).map(([k, c]) => new ButtonBuilder().setCustomId(`${PREFIX}${v.id}:${k}`).setLabel(choiceName(k, muteMinutes)).setStyle(c.style))));
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}${v.id}:hist`).setLabel('История участника').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`${PREFIX}${v.id}:cancel`).setLabel('Отменить').setStyle(ButtonStyle.Secondary)
    ));
  } else {
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${PREFIX}${v.id}:hist`).setLabel('История участника').setStyle(ButtonStyle.Secondary)));
  }
  return { embeds: [e], components: rows, allowedMentions: { parse: [] } };
}

function choiceName(k, muteMinutes) {
  if (k === 'mute') return `Мут на ${require('../utils/duration').formatDuration(muteMinutes * 60_000)}`;
  return CHOICES[k]?.label || k;
}

/** Where the cards go: the verdict channel, else the mod-log channel. */
async function cardChannel(guild, settings) {
  const cfg = cfgOf(settings);
  for (const id of [cfg.verdictChannelId, settings?.modLogChannelId]) {
    if (!id) continue;
    const ch = await guild.channels.fetch(id).catch(() => null);
    if (ch?.isTextBased?.()) return ch;
  }
  return null;
}

/**
 * Opens a vote. { targetId, createdBy, source, reason, evidence, channelId, messageId, score }. Returns
 * { ok, verdict } or { ok: false, why: 'nochannel' | 'open' | 'full' | 'self' }.
 */
async function open(guild, settings, { targetId, createdBy, source = 'manual', reason = '', evidence = null, channelId = null, messageId = null, score = null, category = null, part = null }) {
  const { Verdict } = db();
  if (!guild || !targetId) return { ok: false, why: 'bad' };
  if (source === 'manual' && createdBy === targetId) return { ok: false, why: 'self' };
  const cfg = cfgOf(settings);
  return withLock(`verdict:${guild.id}:${targetId}`, async () => {
    const now = Date.now();
    if (messageId && await Verdict.count({ where: { guildId: guild.id, messageId, status: 'open' } })) return { ok: false, why: 'open' };
    if (source !== 'manual' && await Verdict.count({ where: { guildId: guild.id, targetId, source, createdAt: { [Op.gt]: new Date(now - OPEN_PER_MEMBER_MS) } } })) return { ok: false, why: 'open' };
    if (await Verdict.count({ where: { guildId: guild.id, status: 'open' } }) >= MAX_OPEN) return { ok: false, why: 'full' };
    const ch = await cardChannel(guild, settings);
    if (!ch) return { ok: false, why: 'nochannel' };
    const v = await Verdict.create({
      guildId: guild.id, targetId, createdBy, source, reason: short(reason, 500), evidence: evidence ? short(evidence, 1000) : null,
      channelId, messageId, evidenceDigest: source === 'ai_text' && typeof evidence === 'string' ? digest(evidence) : null, score, category: category ? String(category).slice(0, 16) : null, part: part ? short(part, 300) : null, expiresAt: new Date(now + cfg.verdictHours * 3600_000)
    });
    const sent = await ch.send(card(v, [], { quorum: cfg.verdictQuorum, muteMinutes: cfg.verdictMuteMinutes })).catch((err) => { logger.warn(`Verdict card failed in ${guild.id}: ${err.message}`); return null; });
    if (!sent) { await v.destroy().catch(() => {}); return { ok: false, why: 'nochannel' }; }
    await v.update({ cardChannelId: ch.id, cardMessageId: sent.id });
    require('../utils/scheduler').poke('verdicts');
    return { ok: true, verdict: v };
  });
}

/** Re-draws the card. Never throws. */
async function refresh(guild, settings, v) {
  try {
    if (!v.cardChannelId || !v.cardMessageId) return;
    const cfg = cfgOf(settings);
    const votes = await db().VerdictVote.findAll({ where: { verdictId: v.id }, raw: true });
    const ch = await guild.channels.fetch(v.cardChannelId).catch(() => null);
    const msg = await ch?.messages?.fetch(v.cardMessageId).catch(() => null);
    if (msg) await msg.edit(card(v, votes, { quorum: cfg.verdictQuorum, muteMinutes: cfg.verdictMuteMinutes })).catch(() => {});
  } catch (err) { logger.warn(`Verdict refresh failed: ${err.message}`); }
}

/** Applies the answer: returns { note, caseNumber }. Throws nothing: a failure is the note. */
async function apply(guild, settings, v, choice, votes) {
  const mod = require('./moderation');
  const cfg = cfgOf(settings);
  const botId = guild.client?.user?.id || '0';
  const n = votes.filter((x) => x.choice === choice).length;
  const reason = `Общий вердикт #${v.id} (${n} из ${votes.length}): ${short(v.reason, 300) || 'без причины'}`;
  const notes = [];
  let caseNumber = null;
  try {
    if (choice !== 'none' && v.channelId && v.messageId) {
      const ch = await guild.channels.fetch(v.channelId).catch(() => null);
      try {
        const msg = ch ? await ch.messages?.fetch(v.source === 'ai_text' ? { message: v.messageId, force: true } : v.messageId) : null;
        if (!msg) notes.push('сообщение не удалось проверить');
        else if (v.source === 'ai_text' && (typeof msg.content !== 'string' ||
          (v.evidenceDigest ? digest(msg.content) !== v.evidenceDigest : msg.editedTimestamp || !v.evidence || v.evidence.length >= 1000 || msg.content !== v.evidence))) {
          notes.push('версия сообщения изменилась или не подтверждена');
        } else {
          notes.push((await msg.delete().then(() => true).catch(() => false)) ? 'сообщение удалено' : 'сообщение удалить не удалось');
        }
      } catch (err) {
        notes.push(require('../utils/discordErrors').isGone(err) ? 'сообщения уже нет' : 'сообщение не удалось проверить');
      }
    }
    if (choice === 'warn') {
      const user = await guild.client.users.fetch(v.targetId).catch(() => ({ id: v.targetId }));
      const r = await mod.warnMember(guild, user, { moderatorId: botId, reason, settings });
      caseNumber = r.entry?.caseNumber || null;
    } else if (choice === 'mute') {
      const member = await guild.members.fetch(v.targetId).catch(() => null);
      if (!member) throw new Error('участника нет на сервере');
      const entry = await mod.muteMember(guild, member, cfg.verdictMuteMinutes * 60_000, { moderatorId: botId, reason, settings });
      caseNumber = entry?.caseNumber || null;
    } else if (choice === 'ban') {
      const entry = await mod.banUser(guild, v.targetId, { moderatorId: botId, reason, settings });
      caseNumber = entry?.caseNumber || null;
    } else if (choice === 'delete' || choice === 'none') {
      const { createCase } = require('../utils/modlog');
      // a note in the member's history: the team looked at it (no punishment)
      const entry = await createCase(guild.id, { userId: v.targetId, moderatorId: botId, action: 'note', reason: `${reason} → ${CHOICES[choice].label.toLowerCase()}` });
      caseNumber = entry?.caseNumber || null;
    }
  } catch (err) {
    notes.push(`не выполнено: ${err.message}`);
  }
  return { note: notes.join('; ') || null, caseNumber };
}

/** A button of a card. */
const isVerdictButton = (i) => i.isButton?.() && typeof i.customId === 'string' && i.customId.startsWith(PREFIX);

async function handleButton(interaction) {
  const [, idStr, action] = interaction.customId.split(':');
  const { Verdict, VerdictVote } = db();
  const guild = interaction.guild;
  const v = await Verdict.findOne({ where: { id: Number(idStr) || 0, guildId: guild?.id || '' } });
  const reply = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral });
  if (!v) return reply('Этого вердикта больше нет.');
  const settings = await require('./leveling').getOrCreateSettings(guild.id);
  const cfg = cfgOf(settings);
  const perms = interaction.memberPermissions;
  const roles = interaction.member?.roles?.cache || new Set(interaction.member?.roles || []);
  if (!mayVote(cfg, perms, roles, 'none')) return reply('Голосовать в общих вердиктах могут модераторы: право «Управлять сообщениями» или роль, выбранная в панели.');

  if (action === 'hist') {
    const h = require('./memberHistory');
    const view = await h.viewOf(interaction.user.id);
    const payload = await h.embedFor(guild, v.targetId, view);
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }
  if (v.status !== 'open') return reply(`Голосование уже закончено: ${STATUS[v.status] || v.status}.`);
  if (action === 'cancel') {
    if (interaction.user.id !== v.createdBy && !perms?.has?.(PermissionFlagsBits.ManageGuild)) return reply('Отменить может тот, кто вынес вердикт, или администратор (право «Управлять сервером»).');
    await v.update({ status: 'cancelled', decidedAt: new Date(), note: `отменил <@${interaction.user.id}>` });
    await interaction.deferUpdate().catch(() => {});
    return refresh(guild, settings, v);
  }
  if (!CHOICES[action]) return reply('Неизвестный вариант.');
  if (interaction.user.id === v.targetId) return reply('Голосовать о себе нельзя.');
  if (!mayVote(cfg, perms, roles, action)) {
    return reply(action === 'ban' ? 'Голос за бан засчитывается только от тех, у кого есть право «Банить участников».' : 'Голос за мут засчитывается только от тех, кто может мутить (право «Отправлять участников подумать о своём поведении») или с ролью вердиктов.');
  }
  if (PUNISH.has(action)) {
    const err = await rankError(guild, interaction.member, v.targetId);
    if (err) return reply(`Голос за наказание не засчитан. ${err} Можно голосовать за «Ничего не делать» или «Удалить сообщение».`);
  }
  const result = await withLock(`verdict-vote:${v.id}`, async () => {
    await v.reload();
    if (v.status !== 'open') return { closed: true };
    if (new Date(v.expiresAt).getTime() <= Date.now()) { await v.update({ status: 'expired', decidedAt: new Date() }); return { closed: true }; }
    const had = await VerdictVote.findOne({ where: { verdictId: v.id, moderatorId: interaction.user.id } });
    if (had) await had.update({ choice: action }); else await VerdictVote.create({ verdictId: v.id, guildId: guild.id, moderatorId: interaction.user.id, choice: action });
    const votes = await VerdictVote.findAll({ where: { verdictId: v.id }, raw: true });
    const win = decided(votes, cfg.verdictQuorum);
    if (!win) return { votes };
    await v.update({ status: 'decided', decision: win, decidedAt: new Date() }); // closed first: a second press cannot apply it twice
    return { votes, win };
  });
  await interaction.deferUpdate().catch(() => {});
  if (result.win) {
    if (v.source === 'ai_text') require('../utils/aiMetrics').increment(result.win === 'none' ? 'ai_text_review_rejected_total' : 'ai_text_review_confirmed_total');
    const r = await apply(guild, settings, v, result.win, result.votes);
    await v.update({ caseNumber: r.caseNumber, note: r.note });
    logger.info(`Verdict #${v.id} in ${guild.id}: ${result.win}`);
  }
  return refresh(guild, settings, v);
}

/** Votes whose time is up: closed without a decision. */
async function expireDue(client) {
  const { Verdict } = db();
  const due = await Verdict.findAll({ where: { status: 'open', expiresAt: { [Op.lte]: new Date() } }, limit: 50 });
  for (const v of due) {
    await v.update({ status: 'expired', decidedAt: new Date() });
    const guild = client?.guilds?.cache?.get(v.guildId);
    if (guild) await refresh(guild, await require('./leveling').getOrCreateSettings(guild.id), v);
  }
  return due.length;
}

let scheduler = null;
function startVerdictScheduler(client) {
  if (scheduler) return;
  scheduler = require('../utils/scheduler').createScheduler({
    name: 'verdicts',
    nextDue: () => db().Verdict.min('expiresAt', { where: { status: 'open' } }),
    run: () => expireDue(client)
  }).start();
}

/** For the panel and the history: the verdicts of a server (or about one member), newest first, with their votes. */
async function list(guildId, { targetId = null, status = null, limit = 30 } = {}) {
  const { Verdict, VerdictVote } = db();
  const where = { guildId };
  if (targetId) where.targetId = targetId;
  if (status) where.status = status;
  const rows = await Verdict.findAll({ where, order: [['id', 'DESC']], limit, raw: true });
  if (!rows.length) return [];
  const votes = await VerdictVote.findAll({ where: { verdictId: { [Op.in]: rows.map((r) => r.id) } }, raw: true });
  return rows.map((r) => ({ ...r, votes: votes.filter((x) => x.verdictId === r.id) }));
}

/**
 * How often the text AI was right on this server, by category, from the moderators' verdicts on its cards: an answer
 * that does something (delete, warn, mute, ban) — right; «Ничего не делать» — a mistake; no answer — counted apart.
 * Only what was voted on: no answers, no numbers. { insult: { right, wrong, open }, threat: … }.
 */
async function aiAccuracy(guildId) {
  const { Verdict } = db();
  const rows = await Verdict.findAll({
    where: { guildId, source: 'ai_text' }, attributes: ['category', 'status', 'decision', [db().sequelize.fn('COUNT', db().sequelize.col('id')), 'n']],
    group: ['category', 'status', 'decision'], raw: true
  });
  const out = {};
  for (const r of rows) {
    const k = r.category || 'other';
    const o = (out[k] ||= { right: 0, wrong: 0, open: 0 });
    const n = Number(r.n) || 0;
    if (r.status === 'decided') { if (r.decision === 'none') o.wrong += n; else o.right += n; } else o.open += n;
  }
  return out;
}

module.exports = {
  rankError,
  open, aiAccuracy, handleButton, isVerdictButton, expireDue, startVerdictScheduler, list, refresh, card, mayVote, tally, decided, choiceName,
  CHOICES, SOURCES, STATUS, PREFIX
};
