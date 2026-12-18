// «ИИ-собеседник» (bot/modules/chatAi.js): a message removed while it waits for an answer gets none. The bot keeps no
// message cache, so the removal is noted from these events.
const chat = () => require('../modules/chatAi');

module.exports = [
  { name: 'messageDelete', execute(message) { if (message?.guildId) chat().noteDeleted(message.id); } },
  { name: 'messageDeleteBulk', execute(messages) { for (const id of messages?.keys?.() || []) chat().noteDeleted(id); } }
];
