// Clusters of servers (bot/modules/clusters.js): a ban or unban on one server of a cluster goes to the others; linked
// roles follow a member's roles on the source server, their joining a target server and their leaving a source server.
const cl = require('../modules/clusters');
const logger = require('../utils/logger');

const run = (kind) => async (ban) => { try { await cl.onBanChange(kind, ban); } catch (e) { logger.warn(`[cluster] ${kind}: ${e.message}`); } };
const safe = (name, fn) => async (...args) => { try { await fn(...args); } catch (e) { logger.warn(`[cluster] ${name}: ${e.message}`); } };
module.exports = [
  { name: 'guildBanAdd', execute: run('ban') },
  { name: 'guildBanRemove', execute: run('unban') },
  { name: 'guildMemberUpdate', execute: safe('roles', cl.onMemberUpdate) },
  { name: 'guildMemberAdd', execute: safe('join', cl.onMemberAdd) },
  { name: 'guildMemberRemove', execute: safe('leave', cl.onMemberRemove) }
];
