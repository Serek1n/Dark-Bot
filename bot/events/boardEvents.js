// A new post in a forum chosen in the panel gets a Kanban card by itself (bot/modules/forumBoard.js).
const logger = require('../utils/logger');

module.exports = {
  name: 'threadCreate',
  async execute(thread, newlyCreated) {
    try { await require('../modules/forumBoard').onThreadCreate(thread, newlyCreated); } catch (err) { logger.warn(`Board thread hook: ${err.message}`); }
  }
};
