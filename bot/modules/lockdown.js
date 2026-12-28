// «Тревожный режим» (/lockdown, the button in the panel, the anti-raid detector).
//   · lock: in every text channel where @everyone can write now, @everyone is denied writing (messages, threads, reactions);
//     slowmode: the channels get a slowmode instead. The invites of the server can be paused too.
//   · Before changing a channel the bot keeps @everyone's overwrite and the slowmode of it (GuildLockdownState), so
//     «Снять lockdown» puts back exactly what was there — a channel the bot did not change stays untouched.
//   · An automatic lockdown is lifted by itself after modConfig.raidLiftMinutes (also after a restart: resume()).
const { ChannelType, PermissionFlagsBits: P, ButtonStyle, MessageFlags } = require('discord.js');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');

const DENY = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions'];
const TEXT_KINDS = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum];
const LIFT_ID = 'lockdown:lift';
const RETRY_MS = 60_000;
const timers = new Map(); // guildId -> the timer of an automatic lift

const db = () => require('../../db');
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

async function stateOf(guildId) {
  return db().GuildLockdownState.findByPk(guildId).catch(() => null);
}

/** The channels a lockdown changes: text-like ones where @everyone can write now. */
function targets(guild) {
  const everyone = guild.roles?.everyone || guild.roles?.cache?.get(guild.id);
  return [...guild.channels.cache.values()].filter((c) => {
    if (!TEXT_KINDS.includes(c.type)) return false;
    try { return c.permissionsFor(everyone).has(P.ViewChannel) && c.permissionsFor(everyone).has(c.type === ChannelType.GuildForum ? P.SendMessagesInThreads : P.SendMessages); } catch { return false; }
  });
}

/**
 * Starts the alarm mode. o: { mode: 'lock' | 'slowmode', slowmodeSec, reason, by (a member id or null), auto, minutes (0: by hand),
 * pauseInvites, notify (a channel to post the message with «Снять lockdown») }. Returns { ok, changed, failed, already }.
 */
function start(guild, options) {
  return withLock(`lockdown:${guild.id}`, () => startLocked(guild, options));
}

async function startLocked(guild, { mode = 'lock', slowmodeSec = 30, reason = '', by = null, auto = false, minutes = 0, pauseInvites = false, notify = null } = {}) {
  const { GuildLockdownState } = db();
  const prev = await GuildLockdownState.findByPk(guild.id);
  if (prev?.active) return { ok: false, already: true, state: prev };
  const values = { guildId: guild.id, active: true, mode, reason: String(reason || '').slice(0, 300) || null, startedBy: by, auto, startedAt: new Date(),
    endsAt: minutes > 0 ? new Date(Date.now() + minutes * 60000) : null, liftedAt: null, liftedBy: null, channelsJson: '[]', invitesPaused: false, messageJson: null };
  const state = prev ? await prev.update(values) : await GuildLockdownState.create(values);
  let result;
  try {
    result = await applyLockdown(guild, state, { slowmodeSec, reason, pauseInvites });
  } catch (err) {
    await liftLocked(guild, { by, rollback: true }).catch((failure) => {
      logger.warn(`Lockdown rollback ${guild.id}: ${failure.message}`);
      schedule(guild, state, RETRY_MS);
    });
    throw err;
  }
  const { changed, failed } = result;
  if (state.endsAt) schedule(guild, state);
  require('../utils/domainEvents').emit('lockdown.started', { guildId: guild.id, mode, auto, by, changed });
  if (notify?.send) {
    const msg = await notify.send(alarmPayload(state, changed, failed.length)).catch(() => null);
    if (msg) await state.update({ messageJson: JSON.stringify({ channelId: notify.id, messageId: msg.id }) });
  }
  return { ok: true, changed, failed, state };
}

async function applyLockdown(guild, state, { slowmodeSec, reason, pauseInvites }) {
  const everyoneId = guild.id;
  const mode = state.mode;
  const saved = []; const failed = [];
  let changed = 0;
  for (const ch of targets(guild)) {
    const ow = ch.permissionOverwrites?.cache?.get(everyoneId);
    const had = ow ? { allow: String(ow.allow.bitfield), deny: String(ow.deny.bitfield) } : null;
    const rate = Number(ch.rateLimitPerUser) || 0;
    if (mode === 'slowmode' && (ch.type === ChannelType.GuildForum || rate >= slowmodeSec)) continue;
    saved.push({ id: ch.id, had, rate });
    await state.update({ channelsJson: JSON.stringify(saved) });
    try {
      if (mode === 'slowmode') {
        await ch.setRateLimitPerUser(slowmodeSec, `Тревожный режим: ${reason}`.slice(0, 500));
      } else {
        await ch.permissionOverwrites.edit(everyoneId, Object.fromEntries(DENY.map((p) => [p, false])), { reason: `Тревожный режим: ${reason}`.slice(0, 500) });
      }
      changed++;
    } catch (err) {
      failed.push({ id: ch.id, error: err.message });
      if (err?.status >= 400 && err.status < 500) {
        saved.pop();
        await state.update({ channelsJson: JSON.stringify(saved) });
      }
    }
  }
  if (pauseInvites && typeof guild.disableInvites === 'function' && !guild.features?.includes?.('INVITES_DISABLED')) {
    await state.update({ invitesPaused: true });
    try { await guild.disableInvites(true); } catch (err) {
      if (err?.status >= 400 && err.status < 500) await state.update({ invitesPaused: false });
      logger.warn(`Lockdown: invites not paused on ${guild.id}: ${err.message}`);
    }
  }
  return { changed, failed };
}

/** Puts back what start() changed. Returns { ok, restored, failed, notActive }. */
function lift(guild, options) {
  return withLock(`lockdown:${guild.id}`, () => liftLocked(guild, options));
}

async function liftLocked(guild, { by = null, rollback = false } = {}) {
  const state = await db().GuildLockdownState.findByPk(guild.id);
  if (!state?.active) return { ok: false, notActive: true };
  const saved = parse(state.channelsJson, []);
  const pending = new Map(saved.map((entry) => [entry.id, entry]));
  const failed = []; let restored = 0;
  for (const s of saved) {
    try {
      const ch = guild.channels.cache.get(s.id) || await guild.channels.fetch(s.id);
      if (!ch) {
        pending.delete(s.id);
        continue;
      }
      if (state.mode === 'slowmode') { if ((Number(ch.rateLimitPerUser) || 0) !== s.rate) await ch.setRateLimitPerUser(s.rate, 'Тревожный режим снят'); } else if (s.had) {
        await ch.permissionOverwrites.edit(guild.id, overwriteOf(s.had), { reason: 'Тревожный режим снят' });
      } else {
        await ch.permissionOverwrites.delete(guild.id, 'Тревожный режим снят').catch((err) => {
          if (Number(err.code) !== 10009) throw err;
        });
      }
      restored++;
    } catch (err) {
      if (Number(err.code) !== 10003) {
        failed.push({ id: s.id, error: err.message });
        continue;
      }
    }
    pending.delete(s.id);
    await state.update({ channelsJson: JSON.stringify([...pending.values()]) });
  }
  let invitesPaused = state.invitesPaused;
  if (invitesPaused) {
    try { await guild.disableInvites(false); invitesPaused = false; } catch (err) { failed.push({ id: 'invites', error: err.message }); }
  }
  if (failed.length) {
    await state.update({ channelsJson: JSON.stringify([...pending.values()]), invitesPaused, endsAt: new Date(Date.now() + RETRY_MS) });
    schedule(guild, state);
    return { ok: false, restored, failed };
  }
  await state.update({ active: false, channelsJson: '[]', invitesPaused: false, liftedAt: new Date(), liftedBy: by });
  clearTimeout(timers.get(guild.id)); timers.delete(guild.id);
  if (!rollback) require('../utils/domainEvents').emit('lockdown.lifted', { guildId: guild.id, by, restored });
  const ref = parse(state.messageJson, null);
  if (ref) {
    const ch = guild.channels.cache.get(ref.channelId);
    const msg = ch?.messages ? await ch.messages.fetch(ref.messageId).catch(() => null) : null;
    if (msg) await msg.edit({ embeds: [embeds.baseEmbed(embeds.COLORS.success).setTitle('Тревожный режим снят').setDescription(`${by ? `Снял <@${by}>.` : 'Снят автоматически.'} Каналов восстановлено: ${restored}.`)], components: [], allowedMentions: { parse: [] } }).catch(() => {});
  }
  return { ok: true, restored, failed };
}

/** The overwrite as discord.js takes it: { Flag: true | false } from the kept bitfields. */
function overwriteOf(had) {
  const allow = BigInt(had.allow || 0); const deny = BigInt(had.deny || 0);
  const out = {};
  for (const [name, bit] of Object.entries(P)) { if (allow & bit) out[name] = true; else if (deny & bit) out[name] = false; else if (DENY.includes(name)) out[name] = null; }
  return out;
}

function describe(state, changed) {
  const mode = state.mode === 'slowmode' ? 'медленный режим в каналах' : 'писать могут только модераторы';
  return [`Режим: ${mode}.`, state.reason ? `Причина: ${state.reason}` : null, `Каналов изменено: ${changed}.`, state.invitesPaused ? 'Приглашения на сервер приостановлены.' : null,
    state.endsAt ? `Снимется сам <t:${Math.floor(new Date(state.endsAt).getTime() / 1000)}:R>.` : 'Снимается кнопкой или командой /lockdown off.'].filter(Boolean).join('\n');
}
function alarmPayload(state, changed, failed) {
  const e = embeds.baseEmbed(embeds.COLORS.danger).setTitle(state.auto ? 'Анти-рейд: тревожный режим включён' : 'Тревожный режим включён').setDescription(describe(state, changed));
  if (failed) e.addFields({ name: 'Не изменено', value: `Каналов: ${failed} — у бота нет прав «Управлять каналами» / «Управлять правами» в них.` });
  return { embeds: [e], components: [{ type: 1, components: [{ type: 2, style: ButtonStyle.Danger, custom_id: LIFT_ID, label: 'Снять lockdown', emoji: { name: '🔓' } }] }], allowedMentions: { parse: [] } };
}

function schedule(guild, state, delay = new Date(state.endsAt).getTime() - Date.now()) {
  clearTimeout(timers.get(guild.id));
  const t = setTimeout(() => {
    timers.delete(guild.id);
    lift(guild).catch((err) => {
      logger.warn(`Lockdown lift ${guild.id}: ${err.message}`);
      if (!timers.has(guild.id)) schedule(guild, state, RETRY_MS);
    });
  }, Math.max(1000, Math.min(delay, 2 ** 31 - 1)));
  t.unref?.();
  timers.set(guild.id, t);
}
/** After a restart: an automatic lockdown whose time is up is lifted, the others get their timer back. */
async function resume(client) {
  const rows = await db().GuildLockdownState.findAll({ where: { active: true } }).catch(() => []);
  for (const s of rows) {
    const guild = client.guilds.cache.get(s.guildId);
    if (!guild || !s.endsAt) continue;
    if (new Date(s.endsAt).getTime() <= Date.now()) {
      await lift(guild).catch((err) => {
        logger.warn(`Lockdown resume ${guild.id}: ${err.message}`);
        if (!timers.has(guild.id)) schedule(guild, s, RETRY_MS);
      });
    } else schedule(guild, s);
  }
}

const isLockdownButton = (interaction) => interaction.isButton?.() && interaction.customId === LIFT_ID;
async function handleLockdownButton(interaction) {
  if (!interaction.memberPermissions?.has(P.ManageGuild) && !interaction.memberPermissions?.has(P.ManageChannels)) {
    return interaction.reply({ embeds: [embeds.error('Снять тревожный режим может участник с правом «Управлять каналами».')], flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await lift(interaction.guild, { by: interaction.user.id });
  if (r.notActive) return interaction.editReply({ embeds: [embeds.info('Тревожный режим уже снят.')] });
  return interaction.editReply({ embeds: [liftResult(r)] });
}

function liftResult(result) {
  if (result.ok) return embeds.success(`Тревожный режим снят. Каналов восстановлено: ${result.restored}.`);
  const pending = result.failed.slice(0, 10).map(({ id }) => id === 'invites' ? 'приглашения' : `<#${id}>`);
  if (result.failed.length > pending.length) pending.push('…');
  return embeds.error(`Каналов восстановлено: ${result.restored}. Осталось операций: ${result.failed.length}. Бот попробует снова через минуту.\n${pending.join(', ')}`);
}

module.exports = { start, lift, resume, stateOf, targets, overwriteOf, alarmPayload, liftResult, isLockdownButton, handleLockdownButton, DENY, LIFT_ID };
