// Защита от сноса сервера (Anti-Nuke, «Наказания» → «Анти-рейд», modConfig.antiNuke…). Бесплатно, как вся защита.
// Взломанный или недобросовестный модератор (или бот) за минуту удаляет каналы, роли, банит и кикает людей. Бот видит каждую
// такую запись журнала аудита (событие Discord guildAuditLogEntryCreate — с автором, без лишних запросов) и считает их по
// автору. Порог пройден → один ответ:
//   · бот достаёт до нарушителя: снимает с него все роли с опасными правами (а постороннего бота — выгоняет);
//   · не достаёт (роль выше роли бота, владелец не в счёт) → тревожный режим сервера (bot/modules/lockdown.js), если включено.
// Модераторам приходит сообщение в канал журнала наказаний. Владелец сервера, сам бот и доверенные (люди и роли из
// настройки) не считаются. Всё в памяти: окно — секунды, перезапуск его забывает.
const { PermissionFlagsBits: P } = require('discord.js');
const logger = require('../utils/logger');
const embeds = require('../utils/embeds');

// audit log action → what is counted (AuditLogEvent numbers)
const KIND = { 12: 'channels', 32: 'roles', 22: 'bans', 20: 'bans', 21: 'bans' }; // ChannelDelete, RoleDelete, MemberBanAdd, MemberKick, MemberPrune
const TITLE = { channels: 'удаление каналов', roles: 'удаление ролей', bans: 'баны и кики' };
// deleted channels and roles come back from a snapshot of the structure (bot/modules/structureSnapshots.js)
const RESTORE_HINT = 'Удалённое можно вернуть из снимка структуры: панель → «Наказания» → «Настройки» → «Снимки структуры».';
const COOLDOWN_MS = 5 * 60_000; // one answer per offender in this time
// one list with the scripts: also mass pings, deleting messages and threads — an offender must not go on with those
const { DANGEROUS: DANGER } = require('./scripts');

const counts = new Map(); // `${guildId}:${userId}:${kind}` -> [times]
const answered = new Map(); // `${guildId}:${userId}` -> time

const cfgOf = (settings) => require('../utils/moduleConfig').read(settings, 'mod');
const limitOf = (cfg, kind) => ({ channels: cfg.nukeChannels, roles: cfg.nukeRoles, bans: cfg.nukeBans })[kind];
const danger = (role) => DANGER.some((p) => { try { return role.permissions?.has?.(P[p]); } catch { return false; } });

/** Is this person out of the count: the owner, the bot itself, a trusted person or a member with a trusted role. */
function trusted(guild, cfg, userId, member) {
  if (!userId || userId === guild.ownerId || userId === guild.client?.user?.id) return true;
  const list = new Set(cfg.nukeTrusted || []);
  if (list.has(userId)) return true;
  return Boolean(member?.roles?.cache && [...member.roles.cache.keys()].some((id) => list.has(id)));
}

/**
 * One audit log entry. Returns null (nothing to do) or what was done: { kind, count, action: 'stripped' | 'kicked' |
 * 'lockdown' | 'alert', roles }.
 */
async function onAuditEntry(entry, guild, settings = null) {
  const kind = KIND[Number(entry?.action)];
  if (!kind || !guild) return null;
  settings = settings || await require('./leveling').getOrCreateSettings(guild.id);
  const cfg = cfgOf(settings);
  if (!cfg.antiNuke) return null;
  const userId = entry.executorId || entry.executor?.id;
  if (!userId || userId === guild.ownerId || userId === guild.client?.user?.id) return null;
  const now = Date.now();
  const key = `${guild.id}:${userId}:${kind}`;
  const weight = Number(entry.action) === 21 ? Math.max(1, Number(entry.extra?.removed) || 1) : 1; // a prune removes many at once
  const list = (counts.get(key) || []).filter((t) => now - t < cfg.nukeWindowSec * 1000);
  for (let i = 0; i < weight; i++) list.push(now);
  counts.set(key, list);
  if (counts.size > 5000) counts.delete(counts.keys().next().value);
  if (list.length < limitOf(cfg, kind)) return null;
  // already answered for this person: no request to Discord for every next entry of the same attack
  const done = `${guild.id}:${userId}`;
  const recent = () => now - (answered.get(done) || 0) < COOLDOWN_MS;
  if (recent()) return null;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (trusted(guild, cfg, userId, member)) return null;
  if (recent()) return null; // another entry answered while this one waited for the member
  answered.delete(done); answered.set(done, now);
  for (const [k, t] of answered) { if (now - t < COOLDOWN_MS) break; answered.delete(k); } // the ended ones, oldest first
  counts.delete(key);
  return respond(guild, settings, cfg, { userId, member, kind, count: list.length });
}

async function respond(guild, settings, cfg, { userId, member, kind, count }) {
  const me = guild.members.me;
  const top = me?.roles?.highest?.position ?? 0;
  const reach = member && member.id !== guild.ownerId && (member.roles?.highest?.position ?? 0) < top;
  const why = `Защита от сноса сервера: ${TITLE[kind]} — ${count} за ${cfg.nukeWindowSec} с`;
  let action = 'alert'; let roles = [];
  if (reach && member.user?.bot && member.kickable) {
    try { await member.kick(why); action = 'kicked'; } catch (err) { logger.warn(`Anti-nuke kick failed on ${guild.id}: ${err.message}`); }
  } else if (reach) {
    roles = [...member.roles.cache.values()].filter((r) => r.id !== guild.id && danger(r) && !r.managed && r.position < top);
    if (roles.length) {
      try { await member.roles.remove(roles.map((r) => r.id), why); action = 'stripped'; } catch (err) { logger.warn(`Anti-nuke strip failed on ${guild.id}: ${err.message}`); roles = []; }
    }
  }
  if (action === 'alert' && cfg.nukeLockdown) {
    const notify = settings?.modLogChannelId ? guild.channels.cache.get(settings.modLogChannelId) : null;
    const r = await require('./lockdown').start(guild, { mode: 'lock', reason: why, auto: true, minutes: 0, pauseInvites: true, notify }).catch(() => null);
    if (r?.ok || r?.already) action = 'lockdown';
  }
  logger.warn(`Anti-nuke on ${guild.id}: ${userId} — ${kind} ×${count} → ${action}`);
  require('../utils/domainEvents').emit('nuke.detected', { guildId: guild.id, userId, kind, count, action });
  const channel = settings?.modLogChannelId ? guild.channels.cache.get(settings.modLogChannelId) : null;
  const what = { stripped: `С него сняты роли: ${roles.map((r) => `«${r.name}»`).join(', ')}.`, kicked: 'Этот бот выгнан с сервера.',
    lockdown: 'Бот не достаёт до его ролей, поэтому включён тревожный режим: писать могут только модераторы, приглашения на паузе. Снять: /lockdown off.',
    alert: 'Бот не достаёт до его ролей и ничего не смог сделать сам. Проверьте права этого участника вручную.' }[action];
  await channel?.send?.({ embeds: [embeds.baseEmbed(embeds.COLORS.danger).setTitle('Защита от сноса сервера')
    .setDescription(`<@${userId}>: ${TITLE[kind]} — ${count} за ${cfg.nukeWindowSec} с.\n${what}${kind === 'bans' ? '' : `\n${RESTORE_HINT}`}`)], allowedMentions: { parse: [] } }).catch(() => {});
  return { kind, count, action, roles: roles.map((r) => r.id) };
}

const _reset = () => { counts.clear(); answered.clear(); };
module.exports = { KIND, DANGER, onAuditEntry, trusted, _reset };
