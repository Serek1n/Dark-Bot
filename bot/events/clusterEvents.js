// Clusters of servers (bot/modules/clusters.js): a ban or unban on one server of a cluster goes to the others.
const { onBanChange } = require('../modules/clusters');
const logger = require('../utils/logger');

const run = (kind) => async (ban) => { try { await onBanChange(kind, ban); } catch (e) { logger.warn(`[cluster] ${kind}: ${e.message}`); } };
module.exports = [
  { name: 'guildBanAdd', execute: run('ban') },
  { name: 'guildBanRemove', execute: run('unban') }
];
