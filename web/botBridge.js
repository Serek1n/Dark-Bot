// The web panel and the bot live in ONE process now. The panel asks the bot's own cache for channels, roles and servers (no requests to
// Discord, always current) and tells the bot at once when something it cares about was changed. When the panel is started alone
// (node web/index.js) there is no client, and discordApi falls back to the REST calls it always had.
const { setClient, clientReady, getClient } = require('../shared/discordClient');

/** Tells the bot that a setting changed in the panel. Never throws: the panel must not fail because of the bot. */
function settingsChanged(guildId, area) {
  try { require('../bot/modules/serverStats').forget(guildId); } catch { /* the flag and the zone are read again */ }
  if (area === 'logs') {
    try { require('../bot/modules/serverLog').invalidate(guildId); } catch { /* the bot part is optional */ }
  }
  const c = getClient();
  if (!c) return;
  try {
    if (area === 'logs') {
      const logEvents = require('../bot/events/logEvents');
      Promise.resolve(logEvents.loadMembersForLogs(c)).catch(() => {});
    }
  } catch { /* the bot part is optional */ }
}

module.exports = { setClient, getClient, clientReady, settingsChanged };
