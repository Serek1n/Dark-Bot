// /board: Kanban cards in forum posts (bot/modules/forumBoard.js).
const { ChannelType, SlashCommandBuilder } = require('discord.js');
const board = require('../../modules/forumBoard');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('board')
    .setDescription('Карточки задач в постах форума')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('card').setDescription('Поставить карточку задачи в этот пост или канал')
      .addStringOption((o) => o.setName('title').setDescription('Название задачи (по умолчанию — название поста)').setMaxLength(100)))
    .addSubcommand((s) => s.setName('reward').setDescription('Hold your coins for the current assignee. Mark done to pay or decline to refund.')
      .addIntegerOption((o) => o.setName('reward').setDescription('Coins').setRequired(true).setMinValue(1))
      .addIntegerOption((o) => o.setName('days').setDescription('Days before refund').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('setup').setDescription('Добавить в форум теги этапов')
      .addChannelOption((o) => o.setName('forum').setDescription('Форум').setRequired(true).addChannelTypes(ChannelType.GuildForum))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'reward') return board.reward(interaction);
    return board.command(interaction, sub, { title: interaction.options.getString('title') || null, forum: interaction.options.getChannel('forum') || null });
  }
};
