const { PermissionFlagsBits } = require('discord.js');
const { isEnabled } = require('../utils/features');
const { t } = require('../../i18n');
const records = require('../utils/records');

const FAILURES = {
  thread: 'Discord не нашёл тему логов. Проверьте форум в панели.',
  perm: 'Проверьте права бота на публикацию в форуме.',
  archived: 'Тема логов находится в архиве.',
  webhook: 'Проверьте подключение вебхука форума в панели.',
  ratelimit: 'Discord ограничил частоту отправки. Повторите тест позже.'
};

async function serverHint(slug, message, settings, lang) {
  // Administrative status can be requested by people who can administer the server.
  if (!message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) return '';
  const guildId = message.guild.id;
  let hint = '';
  if (slug === 'dark-logs' || slug === 'dark-log-delivery') {
    const logs = require('./serverLog');
    const cfg = isEnabled(settings, 'logs') ? await logs.getConfig(guildId) : null;
    if (!isEnabled(settings, 'logs')) hint = 'На этом сервере модуль логов выключен.';
    else if (!cfg?.forumReady) hint = 'На этом сервере доставка в форум логов не настроена.';
    else {
      const deliveries = Object.values(logs.deliveryStatus(guildId, cfg.webhookId, cfg.threads));
      const latest = deliveries.sort((a, b) => b.at - a.at)[0];
      if (!latest) hint = 'Для настроенного форума ещё нет результата доставки. Запустите тест в панели.';
      else if (latest.ok) hint = 'Последняя запись в форум логов доставлена.';
      else hint = FAILURES[latest.error] || 'Последняя доставка в форум логов не прошла. Откройте проверку доставки в панели.';
    }
  } else if (slug === 'dark-webhooks' || slug === 'dark-cmd-webhook' || slug.startsWith('dark-cmd-webhook--')) {
    if (!isEnabled(settings, 'webhooks')) hint = 'На этом сервере модуль вебхуков выключен.';
    else {
      const me = message.guild.members?.me;
      const permissions = me && message.channel.permissionsFor?.(me);
      if (permissions && !permissions.has(PermissionFlagsBits.ManageWebhooks)) hint = 'У Dark-Bot в этом канале нет права «Управлять вебхуками».';
    }
  } else if (slug === 'dark-ai-api') {
    const [profile, key] = await Promise.all([records.get(guildId, 'studio'), records.get(guildId, 'provider', 'guild')]);
    if (!profile?.external) hint = 'На этом сервере внешний ИИ для разговора выключен.';
    else if (profile.channel !== message.channel.id) hint = 'Этот канал отличается от канала, выбранного для внешнего ИИ.';
    else {
      const { externalModeFor } = require('../utils/chatModes');
      const cfg = require('../utils/moduleConfig').read(settings, 'chatai');
      if (externalModeFor(profile, cfg, profile.channel, message.channel.parentId) === 'off') hint = 'Внешний ИИ в этом канале настроен молчать.';
      else if (!key) hint = 'Серверный ключ ИИ не подключён. Участники могут использовать личные ключи.';
      else {
        const { last } = await require('./providers').diagnostics(guildId, 'guild', key);
        if (last?.ok === false && Number.isInteger(last.status)) return t(`Последний запрос через серверный ключ завершился с кодом HTTP ${last.status}.`, lang);
        if (last?.ok === true) hint = 'Последний запрос через серверный ключ получил ответ.';
      }
    }
  }
  return hint ? t(hint, lang) : '';
}

module.exports = { serverHint };
