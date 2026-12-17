// /kudos: the most useful members and a member's thanks by kind (bot/modules/kudos.js).
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('kudos')
    .setDescription('Благодарности за полезные сообщения')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('top').setDescription('Самые полезные участники сервера'))
    .addSubcommand((s) => s.setName('user').setDescription('Рейтинг пользы и навыки участника')
      .addUserOption((o) => o.setName('user').setDescription('Чей рейтинг показать (по умолчанию — ваш)'))),

  async execute(interaction) {
    return require('../../modules/kudos').command(interaction, interaction.options.getSubcommand(), interaction.options.getUser('user'));
  }
};
