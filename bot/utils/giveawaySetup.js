const { PermissionFlagsBits } = require('discord.js');
const { canSelfGive } = require('./safeRole');
const { parseDuration, formatDuration, DAY } = require('./duration');
const { missingIn } = require('./missingPermissions');
const { list } = require('./permissionNames');
const { fmtNum } = require('../../shared/time');

const MAX_AMOUNT = 10_000_000;
const MAX_WINNERS = 20;
const fmt = (n) => fmtNum(n).replace(/\s/g, ' ');

function rewardOf({ type, amount, role, time }, { guild, member, user }) {
  type ||= role ? 'role' : amount ? 'coins' : null;
  if (!type) return time ? { error: 'Срок указывают для приза-роли: добавьте `reward_role`.' } : { reward: null };
  if (type === 'coins' || type === 'crystals') {
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_AMOUNT) return { error: `Укажите \`reward_amount\` — сколько получит каждый победитель (от 1 до ${fmt(MAX_AMOUNT)}).` };
    return { reward: { type, amount } };
  }
  if (type !== 'role' || !role) return { error: 'Укажите роль-приз: `reward_role`.' };
  if (role.id === guild.id || role.managed) return { error: 'Эту роль выдавать нельзя: ею управляет Discord или интеграция.' };
  if (!canSelfGive(role, guild)) return { error: 'Эта роль даёт права управления сервером — разыгрывать её нельзя.' };
  if (guild.ownerId !== user.id && (role.position ?? 0) >= (member?.roles?.highest?.position ?? 0)) {
    return { error: 'Разыгрывать можно только роль ниже вашей высшей роли.' };
  }
  if (role.editable === false) return { error: 'Бот не может выдать эту роль. Проверьте право «Управлять ролями» и порядок ролей.' };
  const ms = time ? parseDuration(time) : null;
  if (time && (!ms || ms < 60_000 || ms > 366 * DAY)) return { error: 'Срок роли — от 1 минуты до 366 дней, например: 7d, 12h, 1мес.' };
  return { reward: { type: 'role', roleId: role.id, seconds: ms ? Math.round(ms / 1000) : null, roleName: role.name } };
}

function channelError(channel, member, bot) {
  const send = channel?.isThread?.() ? 'SendMessagesInThreads' : 'SendMessages';
  if (!channel?.send || !channel.permissionsFor?.(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits[send]])) {
    return 'Вы не можете писать в этом канале.';
  }
  const lacks = missingIn(channel, bot, ['ViewChannel', send, 'EmbedLinks', 'ReadMessageHistory']);
  return lacks.length ? `У бота не хватает прав в <#${channel.id}>: ${list(lacks)}. Выдайте их роли бота в настройках канала или сервера.` : null;
}

function prepare({ prize = '', duration, winners = 1, reward, roleId, channel }, settings) {
  const durationMs = parseDuration(duration);
  if (!durationMs || durationMs < 10_000 || durationMs > 60 * DAY) return { error: 'Укажите срок от 10 секунд до 60 дней, например: 30m, 2h или 1d.' };
  if (!Number.isSafeInteger(winners) || winners < 1 || winners > MAX_WINNERS) return { error: 'Укажите от 1 до 20 победителей.' };
  let title = prize.trim();
  if (!title && reward) {
    if (reward.type === 'role') title = `Роль «${reward.roleName}»${reward.seconds ? ` на ${formatDuration(reward.seconds * 1000)}` : ''}`;
    else title = `${fmt(reward.amount)} ${reward.type === 'coins' ? settings.currencyName : settings.crystalName}`;
  }
  if (!title) return { error: 'Напишите, что разыгрываете (`prize`), или выберите приз, который бот выдаст сам (`reward`).' };
  return { options: { prize: title.slice(0, 200), durationMs, winners, reward, roleId, channel } };
}

module.exports = { MAX_AMOUNT, MAX_WINNERS, prepare, rewardOf, channelError };
