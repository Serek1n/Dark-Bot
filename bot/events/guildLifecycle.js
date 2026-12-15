const { Events } = require('discord.js');
const { markLeft, restore } = require('../modules/guildBackup');
const logger = require('../utils/logger');
const L = require('../modules/serverLog');

module.exports = [
  {
    name: Events.GuildDelete,
    async execute(guild) {
      if (guild.available === false) return; // a Discord outage, the bot is still on the server
      try {
        await markLeft(guild.id);
        L.invalidate(guild.id);
        logger.info(`Removed from server ${guild.id}: its data is kept for 14 days.`);
      } catch (err) {
        logger.error('Guild delete error:', err);
      }
    }
  },
  {
    name: Events.GuildCreate,
    async execute(guild) {
      let wasBefore = false;
      try {
        if (await restore(guild.id)) {
          wasBefore = true;
          L.invalidate(guild.id);
          logger.info(`Back on server ${guild.id}: saved data restored.`);
        }
      } catch (err) {
        logger.error('Guild create error:', err);
      }
      // the referral program: the owner of a new server may have been invited by someone
      require('../modules/referrals').onBotJoined(guild, { wasBefore }).catch((err) => logger.warn(`Referral check failed on ${guild.id}: ${err.message}`));
      // the commands live on each server: the new one gets its set at once, not at the next restart
      require('../modules/commandSync').syncCommands(guild.client, { only: [guild.id] }).catch((err) => logger.warn(`Commands were not registered on ${guild.id}: ${err.message}`));
    }
  }
];
