const { t } = require('../../i18n');
const { isEnabled } = require('../utils/features');
const records = require('../utils/records');

const failures = {
  webhook: 'Вебхук логов удалён или его ключ больше не действует.',
  thread: 'Тема логов не найдена в Discord.',
  archived: 'Тема логов находится в архиве.',
  perm: 'Discord отказал в доступе. Проверьте права бота и вебхука.',
  timeout: 'Discord не ответил вовремя.',
  ratelimit: 'Discord ограничил частоту отправки.'
};

async function logStatus(guildId, settings) {
  if (!isEnabled(settings, 'logs')) return { detail: 'Логи отключены на этом сервере.' };
  if (!settings.logForumChannelId) return { detail: 'Логи сервера не настроены' };
  if (!settings.logWebhookId || !settings.logWebhookToken) return { detail: 'Вебхук логов недоступен. Переподключите форум.' };
  let threads;
  try { threads = JSON.parse(settings.logThreads || '{}') || {}; } catch { threads = {}; }
  const status = await require('./serverLog').storedDeliveryStatus(guildId, settings.logWebhookId, threads);
  const entries = Object.values(status).sort((a, b) => b.at - a.at);
  const failed = entries.find((entry) => !entry.ok);
  if (failed) return { at: failed.at, detail: failures[failed.error] || 'Последняя доставка в форум логов не прошла. Откройте проверку доставки.' };
  if (entries.length) return { at: entries[0].at, detail: 'Последняя запись в форум логов доставлена.' };
  return { detail: 'Для настроенного форума ещё нет результата доставки. Запустите тест в панели.' };
}

// Callers must check the viewer's access to the page before asking for a server status.
async function statusOf(guildId, settings, page, lang = 'ru') {
  const entry = require('./panelKnowledge').pages().get(page);
  if (!entry || !settings) return { detail: '', at: null };
  // The forum can be reconnected between scans. Check live settings before cached findings.
  const logs = page === 'logs' ? await logStatus(guildId, settings) : null;
  if (logs && (!isEnabled(settings, 'logs') || !settings.logForumChannelId || !settings.logWebhookId || !settings.logWebhookToken)) {
    return { at: null, detail: t(logs.detail, lang) };
  }
  if (entry.module && !isEnabled(settings, entry.module)) {
    return { at: null, detail: t('Этот модуль выключен на сервере.', lang) };
  }
  const snapshot = await records.get(guildId, 'pulse');
  const issue = snapshot?.items?.find(x => x.page === page && x.category === 'error' && !x.fixed && !['log-hook', 'log-send', 'delete'].includes(x.key) && !x.key.startsWith('automod-delete:'));
  if (issue && Date.now() - snapshot.at < 600000) {
    return { at: issue.last, detail: [issue.text, issue.steps].filter(Boolean).map(s => t(s, lang)).join(' ') };
  }
  let state = null;
  if (logs) state = logs;
  else if (page === 'automod') {
    const [deletion] = await require('./automodDelivery').outstanding(guildId);
    if (deletion) state = { at: deletion.at, detail: 'Автомодерация не смогла удалить сообщение' };
  } else if (page === 'chat-ai') {
    const cfg = require('../utils/moduleConfig').read(settings, 'chatai');
    const profile = await records.get(guildId, 'studio');
    state = { detail: t(`Каналов локального собеседника: ${cfg.channels.length}.`, lang) + ' ' + t(
      profile?.external ? 'Внешняя обработка разрешена для выбранного канала.' : 'Внешняя обработка выключена.', lang) };
  } else if (page === 'giveaways') {
    const { Giveaway } = require('../../db');
    const { Op } = require('sequelize');
    const count = await Giveaway.count({ where: { guildId, ended: false, messageId: { [Op.ne]: null }, endsAt: { [Op.gt]: new Date() } } });
    state = { detail: `Активных опубликованных розыгрышей: ${count}.` };
  }
  return { detail: t(state?.detail || '', lang), at: state?.at || null };
}

module.exports = { statusOf };
