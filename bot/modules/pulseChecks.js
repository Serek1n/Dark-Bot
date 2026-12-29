// Configuration checks use the bot's caches only. No messages, API requests or changes to Discord.
const { PermissionFlagsBits: P } = require('discord.js');
const { isEnabled } = require('../utils/features');
const config = require('../utils/moduleConfig');
const { externalModeFor } = require('../utils/chatModes');
const permissionNames = require('../utils/permissionNames');

function inspect(guild, settings, { profile, giveaways, polls }, error) {
  const me = guild.members.me;
  const roles = guild.roles?.cache;
  const channelCache = guild.channels?.cache;
  const permissionHelp = 'Проверьте права роли бота и исключения в настройках канала.';
  const roleHelp = 'Назначьте существующую роль в настройках модуля.';
  function channel(key, page, id, label, permissions) {
    const ch = channelCache?.get(id);
    if (!ch) {
      error(key, page, label + ' — канал недоступен.', 'Проверьте доступ бота или выберите другой канал.');
      return;
    }
    const have = ch.permissionsFor?.(me);
    if (!have) return;
    const required = ['ViewChannel', ch.isThread?.() ? 'SendMessagesInThreads' : 'SendMessages', ...permissions];
    const missing = required.filter(p => !have.has(P[p]));
    if (missing.length) error(key, page, label + ' — ' + permissionNames.list(missing), permissionHelp);
  }
  if (isEnabled(settings, 'tickets') && roles && settings.ticketSupportRoleId && !roles.has(settings.ticketSupportRoleId)) {
    error('tickets:staff', 'tickets', 'Роль поддержки тикетов удалена.', roleHelp);
  }
  if (isEnabled(settings, 'chatAi')) {
    const cfg = config.read(settings, 'chatai');
    const scope = { ...config.scopeOf(settings, 'chatAi'), allowRoles: [], exceptRoles: [] };
    const channels = new Set((cfg.channels || []).filter(c => c.mode !== 'off').map(c => c.channelId));
    if (profile?.external) {
      const ch = channelCache?.get(profile.channel);
      channels.add(profile.channel);
      if (profile.replyMode === 'off' || (ch && externalModeFor(profile, cfg, ch.id, ch.parentId) === 'off')) {
        error('chat:mode', 'chat-ai', 'Для внешнего ИИ отключены ответы в выбранном канале.',
          'Проверьте режим ответов внешнего ИИ и наследование настроек канала.', 'warn');
      }
    }
    for (const id of channels) {
      const ch = channelCache?.get(id);
      const label = 'ИИ-собеседник · #' + (ch?.name || id || '—');
      channel('chat:channel:' + id, 'chat-ai', id, label, []);
      if (ch && !config.scopeAllows(scope, { channelId: id, parentId: ch.parentId }).ok) {
        error('chat:scope:' + id, 'chat-ai', label + ' — канал исключён из области действия модуля.',
          'Проверьте списки разрешённых и исключённых каналов и категорий.');
      }
    }
  }
  for (const g of giveaways) {
    const label = 'Розыгрыш №' + g.id;
    channel('giveaway:channel:' + g.channelId, 'giveaways', g.channelId, 'Розыгрыши · #' + (channelCache?.get(g.channelId)?.name || g.channelId), ['ReadMessageHistory', 'EmbedLinks']);
    if (roles && g.requiredRoleId && !roles.has(g.requiredRoleId)) {
      error('giveaway:entry:' + g.id, 'giveaways', label + ' — роль для участия удалена.', 'Проверьте условия участия в розыгрыше.');
    }
    if (roles && g.rewardType === 'role') {
      const role = roles.get(g.rewardRoleId);
      if (!role || role.managed || role.id === guild.id || role.editable === false ||
          (me.roles?.highest && role.position > me.roles.highest.position) ||
          (me.permissions && !me.permissions.has(P.ManageRoles))) {
        error('giveaway:prize:' + g.id, 'giveaways', label + ' — бот не может выдать призовую роль.',
          'Проверьте наличие призовой роли, её положение и право управления ролями.');
      }
    }
  }
  for (const p of polls) {
    const label = 'Голосование №' + p.id;
    channel('poll:channel:' + p.channelId, 'polls', p.channelId, 'Голосования · #' + (channelCache?.get(p.channelId)?.name || p.channelId), ['ReadMessageHistory', 'EmbedLinks']);
    let rules;
    try { rules = JSON.parse(p.rules || '{}'); } catch {
      error('poll:rules:' + p.id, 'polls', label + ' — не удалось прочитать правила.', 'Проверьте настройки голосования.');
    }
    if (roles && rules?.roleId && !roles.has(rules.roleId)) {
      error('poll:role:' + p.id, 'polls', label + ' — роль для голосования удалена.', 'Проверьте ограничения голосования.');
    }
  }
}
module.exports = { inspect };
