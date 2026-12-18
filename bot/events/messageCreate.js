const { onMessage: onCustomMessage } = require('../modules/customCommands');
const { grantMessageXp, getOrCreateSettings } = require('../modules/leveling');
const { evaluate, handleViolation } = require('../modules/automod');
const { announceLevelUp, levelUpTarget } = require('../utils/levelUp');
const { applyLevelRoles } = require('../modules/levelRoles');
const logger = require('../utils/logger');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    require('../modules/tickets').noteActivity(message).catch(() => {}); // a ticket that is talked in does not close by itself
    require('../modules/serverStats').onMessage(message); // «Статистика сервера»: messages of the day

    // getOrCreateSettings ensures a row always exists (with sensible defaults like
    // levelingEnabled: true) even on a brand-new guild where no admin has touched
    // /settings, /automod or the web dashboard yet — otherwise leveling silently
    // never starts working out of the box.
    const settings = await getOrCreateSettings(message.guild.id);

    // Anti-raid: the same message in many channels (deleted, a timeout)
    try {
      if (await require('../modules/antiRaid').onMessage(message, settings) === 'spam') return;
    } catch (err) { logger.warn(`Anti-raid message check failed: ${err.message}`); }

    // Automod
    try {
      const violation = await evaluate(settings, message);
      if (violation) {
        await handleViolation(settings, message, violation.reason, violation.key);
        return; // don't process leveling/custom commands for deleted messages
      }
    } catch (err) {
      logger.error('Automod error:', err);
    }
    // The text AI (insults and threats): a model reads the message in the background (~1 ms), the server's mode decides
    if (message.content) require('../modules/textAi').scan(message, settings).catch(() => {});
    // Pictures (files, stickers, link previews, custom emoji of other servers in the text): AI models look at them in the
    // background (a few seconds), the message is removed if one is bad
    if (message.attachments?.size || message.embeds?.length || message.stickers?.size || /<a?:\w{2,32}:\d{17,20}>/.test(message.content || '')) require('../modules/imageMod').scan(message, settings).catch(() => {});
    // «ИИ-собеседник»: answers in its channels or when the bot is called, in the background (bot/modules/chatAi.js)
    require('../modules/chatAi').onMessage(message, settings).catch((err) => logger.warn(`Chat AI: ${err.message}`));

    // Leveling
    try {
      // Where the message was written, for the channel bonuses: the channel, its category (or, in a thread, the parent channel and its category)
      const ch = message.channel;
      const where = [message.channelId, ch?.parentId, ch?.parent?.parentId].filter(Boolean);
      const result = await grantMessageXp(message.guild.id, message.author.id, where, message.member);
      if (result && message.member) await applyLevelRoles(message.member, result.levels, settings.levelRolesReplace);
      // achievements: the counted message (and a new level) is checked a few seconds later, the card goes here
      if (result) require('../modules/achievements').touch(message.guild.id, message.author.id, { channel: message.channel });
      if (result?.leveledUp) {
        const { channel, fallback } = await levelUpTarget({ guild: message.guild, member: message.member, settings, fallback: message.channel });
        await announceLevelUp({
          guild: message.guild,
          user: message.author,
          displayName: message.member?.displayName,
          level: result.newLevel,
          oldLevel: result.previousLevel,
          settings,
          member: message.member,
          channel, // the one chosen place; none means nothing is sent
          fallback,
          crystals: result.crystals,
          crystalName: settings.crystalName
        });
      }
    } catch (err) {
      logger.error('Leveling error:', err);
    }

    // Custom commands v2: «!word» after the prefix, keywords anywhere (bot/modules/customCommands.js)
    try { await onCustomMessage(message, settings); } catch (err) { logger.warn(`Custom commands failed: ${err.message}`); }
    // «Свои команды» → «Код»: the server's own JavaScript (bot/modules/scripts.js), in a sandbox
    try { await require('../modules/scripts').onMessage(message, settings); } catch (err) { logger.warn(`Scripts failed: ${err.message}`); }

    // Quests: a counted message (bot/modules/quests.js)
    require('../modules/quests').progress(message.guild.id, message.author.id, 'messages', 1, { settings }).catch(() => {});
  }
};
