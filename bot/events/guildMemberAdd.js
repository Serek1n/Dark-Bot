const { AttachmentBuilder } = require('discord.js');
const { getOrCreateSettings } = require('../modules/leveling');
const logger = require('../utils/logger');
const { renderWelcomeCard } = require('../modules/welcomeCard');
const { restoreMember } = require('../modules/memberRestore');

/** {user} {name} {server} {count} -> text. `mention` is false for people who already left (no ping). */
/** Welcome / goodbye text: the old short forms plus the full set of templates ({ member.* }, { guild.* }, functions). */
function fillTemplate(template, member, mention = true) {
  const name = member.displayName || member.user?.username || 'участник';
  const { render, buildContext } = require('../utils/replacers');
  return render(template, buildContext({ member, guild: member.guild }), {
    user: mention ? `<@${member.id}>` : name,
    name,
    server: member.guild?.name,
    count: member.guild?.memberCount ?? ''
  });
}

module.exports = {
  name: 'guildMemberAdd',
  fillTemplate,
  async execute(member) {
    require('../modules/serverStats').onJoin(member); // «Статистика сервера»: who came today
    require('../modules/darkCoins').onMemberJoined(member.guild.id, member.id).catch(() => {}); // came from the catalog: a DARK Coins reward for the server
    require('../modules/communityAds').onMemberJoined(member.guild.id, member.id).catch(() => {}); // came from an ad of another server: the advertiser pays
    require('../modules/reports').joinAlert(member).catch(() => {}); // someone with reports joined: a note for the moderators
    await restoreMember(member); // returning member: roles and nickname come back (works even when the welcome message is off)
    await require('../modules/punishments').onRejoin(member); // a mute by role, quarantine or restriction still running is given again
    await require('../modules/appealGuild').onJoin(member).catch((err) => logger.warn('Appeal server check failed:', err.message)); // on an appeal server: a pass, a punishment, or a stranger
    const settings = await getOrCreateSettings(member.guild.id);
    await require('../modules/antiRaid').onJoin(member, settings).catch((err) => logger.warn(`Anti-raid join check failed: ${err.message}`)); // a flood of joins: the alarm mode
    await require('../modules/customCommands').onJoin(member, settings).catch((err) => logger.warn(`Custom join rules failed: ${err.message}`)); // rules «a member joined»
    await require('../modules/scripts').onJoin(member, settings).catch((err) => logger.warn(`Join scripts failed: ${err.message}`)); // «Код»: scripts «a member joined»
    if (settings?.automodEnabled && (settings.automodNicknames || settings.automodDehoist)) await require('../modules/automod').checkMemberName(member, settings);
    if (!settings || !settings.welcomeEnabled) return;

    if (settings.autoRoleId) {
      const role = member.guild.roles.cache.get(settings.autoRoleId);
      if (role && require('../utils/safeRole').canSelfGive(role, member.guild)) member.roles.add(role).catch((err) => logger.warn('Failed to add autorole:', err.message));
    }

    if (settings.welcomeChannelId) {
      const channel = await member.guild.channels.fetch(settings.welcomeChannelId).catch(() => null);
      if (channel) {
        const { buildMessage } = require('../utils/messageBuilder');
        const images = { avatar: member.user?.displayAvatarURL?.({ extension: 'png', size: 256 }), icon: member.guild.iconURL?.({ extension: 'png', size: 256 }) };
        const built = buildMessage({ text: settings.welcomeMessage, embed: settings.welcomeEmbed, fill: (t) => fillTemplate(t, member), images, attachmentImage: settings.welcomeCard ? 'attachment://welcome.png' : null });
        const payload = { ...built, allowedMentions: { users: [member.id] } };
        if (settings.welcomeCard) {
          try {
            // the theme, the format, the headline and the own background of «Оформление» → «Сообщество и вход»
            const ap = require('../modules/appearance'); const look = ap.read(settings); const shape = look.targets.welcome;
            const png = await renderWelcomeCard({
              username: member.displayName || member.user?.username || 'участник',
              avatarURL: member.user?.displayAvatarURL?.({ extension: 'png', size: 256 }),
              serverName: member.guild.name,
              memberCount: member.guild.memberCount,
              format: shape.format, headline: shape.headline,
              colors: ap.palette(look, { watermark: member.guild.name, bgImageUrl: shape.bgImageUrl })
            });
            const motion = require('../modules/cardMotion'); // an animated card of the design gallery goes as welcome.gif
            payload.files = [new AttachmentBuilder(png, { name: motion.fileName(png, 'welcome') })];
            payload.embeds = motion.retarget(payload.embeds, 'welcome', png);
          } catch (err) {
            logger.warn('Welcome card failed:', err.message); // the text still goes out
          }
        }
        if (payload.content || payload.embeds.length || payload.files) channel.send(payload).catch(() => {});
      }
    }
  }
};
