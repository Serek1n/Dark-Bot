// What the panel shows about the running build: versions of the bot and the panel, branch and commit, uptime,
// and whether the bot is connected to Discord right now.
const { versionInfo, formatUptime } = require('../../bot/utils/version');
const { getClient } = require('../botBridge');

// Read on every page (the side menu shows it): the build date is formatted once — Intl is the slow part; the rest is
// read fresh, so «the bot is online» is never stale.
let builtFor = null; let builtText = null;
function systemInfo() {
  const v = versionInfo();
  const client = getClient();
  const ping = client?.ws?.ping;
  if (v.date !== builtFor) {
    builtFor = v.date;
    builtText = v.date ? v.date.toLocaleString('ru-RU', { timeZone: process.env.TZ || 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : null;
  }
  return {
    ...v,
    uptime: formatUptime(v.uptimeSeconds),
    builtAt: builtText,
    botOnline: Boolean(client),
    ping: Number.isFinite(ping) && ping >= 0 ? Math.round(ping) : null,
    guildCount: client?.guilds?.cache?.size ?? null
  };
}

/** One line for tooltips: "main@abc1234 · работает 3 ч 5 мин". */
function buildLine(i) {
  return [i.commit ? `${i.branch || 'commit'}@${i.commit}` : null, `работает ${i.uptime}`].filter(Boolean).join(' · ');
}

module.exports = { systemInfo, buildLine };
