// /passport: a picture of what a member did on the server, from the records the bot keeps (bot/modules/passport.js).
const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require('discord.js');
const passport = require('../../modules/passport');
const embeds = require('../../utils/embeds');
const logger = require('../../utils/logger');
const { refuseTarget, memberOf } = require('../../utils/memberGate');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('passport')
    .setDescription('Паспорт участника: что он сделал на сервере')
    .setDMPermission(false)
    .addUserOption((o) => o.setName('user').setDescription('Чей паспорт показать')),

  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    const refused = await refuseTarget(interaction, target, { bots: 'У ботов нет паспорта.' });
    if (refused) return interaction.reply({ embeds: [embeds.error(refused)], flags: MessageFlags.Ephemeral });
    await interaction.deferReply();
    const guild = interaction.guild;
    const member = target.id === interaction.user.id ? interaction.member : await memberOf(guild, target);
    const d = await passport.gather(guild.id, target.id, { member });
    const name = member?.displayName || target.globalName || target.username;
    const claims = await require('../../modules/attestations').passport(guild.id, target.id, d);
    let png = null;
    try {
      const ap = require('../../modules/appearance');
      const look = await ap.forGuild(guild.id);
      png = await passport.render({ ...d, name, guildName: guild.name, avatarURL: target.displayAvatarURL({ extension: 'png', size: 256 }), colors: ap.palette(look, { watermark: guild.name }),
        frame: (await require('../../modules/spCosmetics').frameFor(target.id).catch(() => null))?.from }); // a Support Pack frame colours the avatar's edge
    } catch (err) {
      logger.error('Failed to render the passport, falling back to text:', err);
    }
    if (png) return interaction.editReply({ files: [new AttachmentBuilder(png, { name: 'passport.png' }), ...claims], allowedMentions: { parse: [] } });
    return interaction.editReply({ files: claims, embeds: [embeds.baseEmbed().setTitle(`Паспорт: ${name}`).setDescription(passport.text(d)).setThumbnail(target.displayAvatarURL())] });
  }
};
