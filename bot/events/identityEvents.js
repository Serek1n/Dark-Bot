// Linked outside accounts (bot/modules/identity.js): a member who joins gets the server's roles for the accounts they
// linked on /me. Forum replies of incoming webhooks (bot/modules/inboundHooks.js): a member's reply in the post of a GitHub
// issue goes to the issue as a comment, when the hook has a repository and a token for it.
const logger = require('../utils/logger');

module.exports = [
  { name: 'guildMemberAdd', async execute(member) { try { await require('../modules/identity').onMemberAdd(member); } catch (e) { logger.warn(`[links] join: ${e.message}`); } } },
  { name: 'messageCreate', async execute(message) { try { await require('../modules/inboundHooks').onForumReply(message); } catch (e) { logger.warn(`Forum reply to GitHub failed: ${e.message}`); } } }
];
