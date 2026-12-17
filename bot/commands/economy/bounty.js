// /bounty: the task board — a member offers coins for a piece of work, the reward is held until the author accepts it
// (bot/modules/bounties.js). Anyone may publish and take tasks while the section «Биржа задач» is on.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const bounties = require('../../modules/bounties');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('bounty')
    .setDescription('Биржа задач: работа за монеты сервера')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('create').setDescription('Опубликовать задачу в этом канале — награда удерживается сразу')
      .addStringOption((o) => o.setName('title').setDescription('Что нужно сделать, коротко').setRequired(true).setMinLength(3).setMaxLength(100))
      .addIntegerOption((o) => o.setName('reward').setDescription('Награда в монетах').setRequired(true).setMinValue(1).setMaxValue(1000000000))
      .addIntegerOption((o) => o.setName('days').setDescription('Срок в днях').setRequired(true).setMinValue(1).setMaxValue(60))
      .addStringOption((o) => o.setName('description').setDescription('Подробности: что считается готовым результатом').setMaxLength(1000)))
    .addSubcommand((s) => s.setName('list').setDescription('Свободные задачи')),

  async execute(interaction) {
    const o = interaction.options;
    if (o.getSubcommand() === 'list') return interaction.reply({ embeds: [embeds.info(await bounties.listText(interaction.guild.id))], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return bounties.create(interaction, { title: o.getString('title', true), reward: o.getInteger('reward', true), days: o.getInteger('days', true), description: o.getString('description') || '' });
  }
};
