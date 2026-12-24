// «ИИ-собеседник» (bot/modules/chatAi.js): a message removed while it waits for an answer gets none. The bot keeps no
// message cache, so the removal is noted from these events.
const chat = () => require('../modules/chatAi');

module.exports = [
  { name: 'messageDelete', execute(message) { if (message?.guildId) chat().noteDeleted(message.id, message.channelId); } },
  { name: 'messageDeleteBulk', execute(messages, channel) {
    for (const message of messages?.values?.() || []) chat().noteDeleted(message.id, message.channelId || channel?.id);
  } }
];
