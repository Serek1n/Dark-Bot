const { AttachmentBuilder } = require('discord.js');
const { getOrCreateSettings } = require('../modules/leveling');
const { fillTemplate } = require('./guildMemberAdd');
const { saveSnapshot } = require('../modules/memberRestore');
const { eventStep } = require('../utils/eventStep');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member) {
    if (!member?.guild || member.user?.bot) return;
    try { require('../../web/utils/access').forget(member.guild.id, member.id); } catch { /* the panel is not in this process */ } // no panel access after leaving
    void eventStep('Member leave statistics', () => require('../modules/serverStats').onLeave(member));
    await eventStep('Save member snapshot', () => saveSnapshot(member));
    const settings = await getOrCreateSettings(member.guild.id);
    await require('../modules/scripts').onLeave(member, settings).catch(() => {}); // «Код»: scripts «a member left»
    if (!settings || !settings.welcomeEnabled || !settings.leaveChannelId) return;
    const channel = await member.guild.channels.fetch(settings.leaveChannelId).catch(() => null);
    if (!channel) return;
    // Nobody to ping: the member is already gone, so the name goes in as plain text.
    const name = member.displayName || member.user?.username || 'участник';
    const who = { id: member.id, displayName: name, user: member.user, guild: member.guild };
    const { buildMessage } = require('../utils/messageBuilder');
    const images = { avatar: member.user?.displayAvatarURL?.({ extension: 'png', size: 256 }), icon: member.guild.iconURL?.({ extension: 'png', size: 256 }) };
    // «Оформление» → «Сообщество и вход»: a farewell card with the message, in the server's theme
    const ap = require('../modules/appearance');
    const look = ap.read(settings); const shape = look.targets.leave;
    const canAttach = !channel.permissionsFor || channel.permissionsFor(member.guild.members.me)?.has?.('AttachFiles') !== false;
    const withCard = shape.card && canAttach;
    const built = buildMessage({ text: settings.leaveMessage, embed: settings.leaveEmbed, fill: (t) => fillTemplate(t, who, false), images, attachmentImage: withCard ? 'attachment://leave.png' : null });
    const payload = { ...built, allowedMentions: { parse: [] } };
    if (withCard) {
      try {
        const png = await require('../modules/welcomeCard').renderWelcomeCard({
          username: name, avatarURL: images.avatar, serverName: member.guild.name, memberCount: member.guild.memberCount,
          format: shape.format, headline: shape.headline, leave: true, colors: ap.palette(look, { watermark: member.guild.name })
        });
        const motion = require('../modules/cardMotion'); // an animated card goes as leave.gif
        payload.files = [new AttachmentBuilder(png, { name: motion.fileName(png, 'leave') })];
        payload.embeds = motion.retarget(payload.embeds, 'leave', png);
      } catch { /* the text still goes out */ }
    }
    if (payload.content || payload.embeds.length || payload.files) channel.send(payload).catch(() => {});
  }
};
