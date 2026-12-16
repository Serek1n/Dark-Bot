// /stage: questions from the audience of a stage (bot/modules/voiceSessions.js).
const { SlashCommandBuilder } = require('discord.js');
const vs = require('../../modules/voiceSessions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stage')
    .setDescription('Вопросы ведущим сцены')
    .addSubcommand((s) => s.setName('ask').setDescription('Задать вопрос ведущим сцены, на которой вы сейчас')
      .addStringOption((o) => o.setName('question').setDescription('Ваш вопрос').setRequired(true).setMinLength(3).setMaxLength(500)))
    .addSubcommand((s) => s.setName('questions').setDescription('Вопросы, которые ждут ответа (для ведущих сцены)')),

  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ content: 'Только на сервере.', ephemeral: true });
    if (interaction.options.getSubcommand() === 'ask') return vs.ask(interaction, interaction.options.getString('question', true));
    return vs.listQuestions(interaction);
  }
};
