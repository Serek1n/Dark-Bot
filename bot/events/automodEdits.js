// An edited message goes through automod again: otherwise any content filter is passed by sending
// something harmless and then editing the forbidden text in.
const { getOrCreateSettings } = require('../modules/leveling');
const { evaluate, handleViolation } = require('../modules/automod');
const logger = require('../utils/logger');

module.exports = [
  {
    name: 'messageUpdate',
    execute: async (oldMessage, newMessage) => {
      try {
        let message = newMessage;
        if (!message?.guild) return;
        if (message.partial) message = await message.fetch().catch(() => null);
        if (!message || !message.author || message.author.bot || message.webhookId) return;
        const imageMod = require('../modules/imageMod');
        const sameText = oldMessage && !oldMessage.partial && oldMessage.content === message.content;
        const settings = await getOrCreateSettings(message.guild.id);
        if (!settings.automodEnabled) return;
        if (sameText) { // an embed appeared, a pin: the text is the same — only the previews of links may be new
          if (message.embeds?.length) {
            if (!message.member) await message.guild.members.fetch(message.author.id).catch(() => null);
            const byText = await evaluate(settings, message, { previewsOnly: true });
            if (byText) {
              await handleViolation(settings, message, byText.reason, byText.key);
              return;
            }
          }
          await imageMod.onUpdate(oldMessage, message, settings);
          return;
        }
        if (!message.member) await message.guild.members.fetch(message.author.id).catch(() => null);
        const violation = await evaluate(settings, message, { edited: true });
        if (violation) {
          await handleViolation(settings, message, violation.reason, violation.key);
          return;
        }
        const text = message.content && await require('../modules/textAi').scan(message, settings);
        if (text?.mode !== 'delete') await imageMod.onUpdate(oldMessage, message, settings);
      } catch (err) {
        logger.error('Automod (edit) error:', err);
      }
    }
  }
];
