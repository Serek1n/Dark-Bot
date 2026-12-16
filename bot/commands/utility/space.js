const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const spaces = require('../../modules/spaces');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('space')
    .setDescription('Пространства проектов: своя категория с текстовым и голосовым каналом для группы')
    .addSubcommand((s) => s.setName('create').setDescription('Создать пространство: его видите вы, приглашённые и команда сервера')
      .addStringOption((o) => o.setName('name').setDescription('Название').setRequired(true).setMaxLength(60)))
    .addSubcommand((s) => s.setName('invite').setDescription('Пригласить участника в пространство').addUserOption((o) => o.setName('user').setDescription('Кого пригласить').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Убрать участника из пространства').addUserOption((o) => o.setName('user').setDescription('Кого убрать').setRequired(true)))
    .addSubcommand((s) => s.setName('delete').setDescription('Удалить пространство со всеми каналами'))
    .addSubcommand((s) => s.setName('info').setDescription('Кто в пространстве и когда оно удалится без активности')),

  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [embeds.error('Пространства работают только на сервере.')], flags: MessageFlags.Ephemeral });
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') return spaces.createSpace(interaction, interaction.options.getString('name', true));
    if (sub === 'invite' || sub === 'remove') return spaces.setAccess(interaction, interaction.options.getUser('user', true), sub === 'invite');
    if (sub === 'delete') return spaces.deleteSpace(interaction);
    return spaces.infoSpace(interaction);
  }
};
