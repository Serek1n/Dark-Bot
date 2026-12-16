const { ModLog } = require('../../db');
const { getOrCreateSettings } = require('../modules/leveling');
const embeds = require('./embeds');
const serverLog = require('../modules/serverLog');
const { formatDuration } = require('./duration');
const { withLock } = require('./lock');

const LABELS = {
  warn: '⚠️ Предупреждение',
  unwarn: '✅ Снято предупреждение',
  mute: '🔇 Мут',
  unmute: '🔊 Размут',
  kick: '👢 Кик',
  ban: '🔨 Бан',
  unban: '♻️ Разбан',
  clear: '🧹 Очистка сообщений',
  automod: '🤖 Автомодерация',
  note: '📝 Заметка',
  role_mute: '🔇 Мут ролью',
  unrole_mute: '🔊 Мут ролью снят',
  quarantine: '🚧 Карантин',
  unquarantine: '✅ Карантин снят',
  restrict: '⛔ Ограничение',
  unrestrict: '✅ Ограничение снято',
  temprole: '⏳ Временная роль',
  untemprole: '⌛ Временная роль снята'
};

/** Writes a case with the next number of this server ("дело #N"); numbers never repeat, even for simultaneous actions. */
function createCase(guildId, data) {
  return withLock(`case:${guildId}`, async () => {
    const last = Number(await ModLog.max('caseNumber', { where: { guildId } })) || 0;
    const entry = await ModLog.create({ guildId, ...data, caseNumber: last + 1 });
    if (data.expiresAt && data.active) require('./scheduler').poke('mod'); // a temporary ban: the unban time may be the nearest one now
    return entry;
  });
}

/**
 * The embed of a case. look: the server's «Оформление» — the colour by severity (warn / mute / ban) and the view: detailed
 * (fields) or compact (one line). Without a look: detailed, the bot's colour.
 */
function caseEmbed(entry, look = null) {
  const ap = require('../modules/appearance');
  const color = look ? ap.severityColor(look, entry.action) : null;
  const kind = LABELS[entry.action] || entry.action;
  const title = `${entry.punishLabel ? `${kind} «${String(entry.punishLabel).slice(0, 60)}»` : kind}${entry.caseNumber ? ` · дело #${entry.caseNumber}` : ''}`;
  const embed = embeds.baseEmbed(color ?? undefined).setTitle(title);
  const reason = String(entry.reason || 'Без причины').slice(0, 1000);
  if (look && look.targets?.mod?.caseStyle === 'compact') {
    const term = entry.duration ? ` · ${formatDuration(Number(entry.duration))}` : '';
    return embed.setDescription(`<@${entry.userId}> ← <@${entry.moderatorId}>${term}\n${reason}`.slice(0, 4000));
  }
  embed.addFields(
    { name: 'Участник', value: `<@${entry.userId}>`, inline: true },
    { name: 'Модератор', value: `<@${entry.moderatorId}>`, inline: true }
  );
  if (entry.duration) {
    embed.addFields({ name: 'Срок', value: formatDuration(Number(entry.duration)), inline: true });
  }
  embed.addFields({ name: 'Причина', value: reason });
  return embed;
}

/** Records the action as a case and publishes it to the "Логи" forum and the classic mod-log channel. Returns the case. */
async function recordAndAnnounce(guild, { userId, moderatorId, action, reason, duration = null, expiresAt = null, active = false }) {
  const entry = await createCase(guild.id, { userId, moderatorId, action, reason: String(reason || 'Без причины').slice(0, 1000), duration, expiresAt, active });
  return announceCase(guild, entry);
}

/** Announces a case already written (the journal forum and the mod-log channel). */
async function announceCase(guild, entry) {
  const userId = entry.userId; const action = entry.action;
  require('./domainEvents').emit('modcase.created', { guildId: guild.id, caseNumber: entry.caseNumber, action, userId, moderatorId: entry.moderatorId, duration: entry.duration || null });
  // Tell the Discord-event log that this action is already known (a ban would be logged twice otherwise).
  serverLog.markReported(guild.id, userId, action);

  const settings = await getOrCreateSettings(guild.id);
  const embed = caseEmbed(entry, settings ? require('../modules/appearance').read(settings) : null);

  // The "Логи" forum (thread "Выдача наказаний") and, if set, the classic mod-log channel.
  serverLog.sendLog(guild.id, 'punishments', embed).catch(() => {});
  if (settings?.modLogChannelId) {
    const channel = await guild.channels.fetch(settings.modLogChannelId).catch(() => null);
    channel?.send({ embeds: [embed] }).catch(() => {});
  }
  return entry;
}

module.exports = { recordAndAnnounce, announceCase, createCase, caseEmbed, LABELS };
