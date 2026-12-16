// Every new entry of the server's audit log (Discord sends it with its author; the GuildModeration intent is on) goes to
// the protection against wrecking the server (bot/modules/antiNuke.js). Servers with it off cost one settings lookup.
const logger = require('../utils/logger');

module.exports = {
  name: 'guildAuditLogEntryCreate',
  async execute(entry, guild) {
    try {
      if (!require('../modules/antiNuke').KIND[Number(entry?.action)]) return; // not a counted kind: no settings read
      await require('../modules/antiNuke').onAuditEntry(entry, guild);
    } catch (err) {
      logger.warn(`Anti-nuke: ${err.message}`);
    }
  }
};
