// Anti-raid («Наказания» → «Анти-рейд», modConfig.antiRaid…):
//   · a flood of joins: raidJoins members within raidSeconds → the server's reaction (raidAction): a message to the moderators
//     only (alert), slowmode in the channels, or the full lockdown (bot/modules/lockdown.js); the invites can be paused too.
//     While the alarm lasts, members with a fresh account (younger than raidAccountDays) can go to quarantine on joining.
//   · the same message in many channels (also only with antiRaid on): spamChannels channels within 20 s by one member → the messages are deleted and the
//     member gets a 10-minute timeout; three such members within a minute are taken as a raid too.
// Everything is counted in memory (a restart forgets it — it is about seconds and minutes).
const logger = require('../utils/logger');
const embeds = require('../utils/embeds');

const SPAM_WINDOW_MS = 20_000;
const SPAMMERS_FOR_RAID = 3;
const COOLDOWN_MS = 5 * 60_000; // one alarm per server in this time

const joins = new Map(); // guildId -> [times]
const posts = new Map(); // guildId:userId -> [{ at, text, channelId, messageId }]
const spammers = new Map(); // guildId -> [times]
const raids = new Map(); // guildId -> the time of the last alarm (the quarantine of fresh accounts lasts while it is recent)

const cfgOf = (settings) => require('../utils/moduleConfig').read(settings, 'mod');
const prune = (arr, from) => { while (arr.length && arr[0] < from) arr.shift(); return arr; };

/** A member joined: counted; returns 'raid' when this join made the count. */
async function onJoin(member, settings, now = Date.now()) {
  const cfg = cfgOf(settings);
  if (!cfg.antiRaid) return null;
  const g = member.guild.id;
  const list = prune(joins.get(g) || [], now - cfg.raidSeconds * 1000);
  list.push(now); joins.set(g, list);
  let verdict = null;
  if (list.length >= cfg.raidJoins) { verdict = 'raid'; await trigger(member.guild, settings, `${list.length} входов за ${cfg.raidSeconds} сек.`, now); }
  if (cfg.raidQuarantineNew && underRaid(g, now)) await quarantineFresh(member, settings, cfg).catch((err) => logger.warn(`Anti-raid quarantine: ${err.message}`));
  return verdict;
}

const underRaid = (guildId, now = Date.now()) => (raids.get(guildId) || 0) > now - COOLDOWN_MS;

async function quarantineFresh(member, settings, cfg) {
  const age = Date.now() - (member.user?.createdTimestamp || Date.now());
  if (age >= cfg.raidAccountDays * 86400000 || member.user?.bot) return false;
  if (!cfg.quarantineRoleId) return false;
  await require('./punishments').apply(member.guild, member, 'quarantine', { moderatorId: member.client?.user?.id || null, reason: `Анти-рейд: аккаунту меньше ${cfg.raidAccountDays} дн.`, settings });
  return true;
}

/** A message: the same text in many channels by one member. Returns 'spam' when it acted. */
async function onMessage(message, settings, now = Date.now()) {
  if (!message.guild || message.author?.bot || !message.content || message.content.length < 4) return null;
  const cfg = cfgOf(settings);
  if (!cfg.antiRaid || !cfg.spamChannels) return null;
  if (message.member?.permissions?.has?.('ManageMessages')) return null; // moderators post announcements everywhere
  const key = `${message.guild.id}:${message.author.id}`;
  const text = message.content.trim().toLowerCase();
  const list = (posts.get(key) || []).filter((p) => p.at > now - SPAM_WINDOW_MS);
  list.push({ at: now, text, channelId: message.channelId, messageId: message.id });
  posts.set(key, list);
  if (posts.size > 20000) posts.delete(posts.keys().next().value);
  const same = list.filter((p) => p.text === text);
  if (new Set(same.map((p) => p.channelId)).size < cfg.spamChannels) return null;
  posts.delete(key);
  for (const p of same) {
    const ch = message.guild.channels.cache.get(p.channelId);
    await ch?.messages?.delete?.(p.messageId).catch(() => {});
  }
  await message.member?.timeout?.(10 * 60_000, 'Анти-рейд: одно сообщение во многих каналах').catch(() => {});
  const s = prune(spammers.get(message.guild.id) || [], now - 60_000);
  s.push(now); spammers.set(message.guild.id, s);
  if (cfg.antiRaid && s.length >= SPAMMERS_FOR_RAID) await trigger(message.guild, settings, `${s.length} участников рассылают одно сообщение по каналам`, now);
  return 'spam';
}

/** The server's reaction to a raid, at most once in COOLDOWN_MS. */
async function trigger(guild, settings, why, now = Date.now()) {
  if (underRaid(guild.id, now)) return false;
  raids.set(guild.id, now);
  const cfg = cfgOf(settings);
  const notify = settings?.modLogChannelId ? guild.channels.cache.get(settings.modLogChannelId) : null;
  logger.warn(`Anti-raid on ${guild.id}: ${why}`);
  require('../utils/domainEvents').emit('raid.triggered', { guildId: guild.id, reason: why, action: cfg.raidAction });
  if (cfg.raidAction === 'alert') {
    if (cfg.raidPauseInvites && typeof guild.disableInvites === 'function') await guild.disableInvites(true).catch(() => {});
    await notify?.send?.({ embeds: [embeds.baseEmbed(embeds.COLORS.danger).setTitle('Похоже на рейд').setDescription(`${why}\nТревожный режим не включён (так настроено). Включить: /lockdown on${cfg.raidPauseInvites ? '\nПриглашения на сервер приостановлены.' : ''}`)], allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }
  await require('./lockdown').start(guild, { mode: cfg.raidAction === 'slowmode' ? 'slowmode' : 'lock', slowmodeSec: cfg.raidSlowmodeSec, reason: `Анти-рейд: ${why}`, auto: true,
    minutes: cfg.raidLiftMinutes, pauseInvites: cfg.raidPauseInvites, notify });
  return true;
}

const _reset = () => { joins.clear(); posts.clear(); spammers.clear(); raids.clear(); };
module.exports = { onJoin, onMessage, trigger, underRaid, quarantineFresh, _reset };
