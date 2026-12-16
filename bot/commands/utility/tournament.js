// /tournament: a single-elimination tournament with a bracket picture (bot/modules/tournaments.js).
const { SlashCommandBuilder } = require('discord.js');
const tr = require('../../modules/tournaments');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tournament')
    .setDescription('Турниры на выбывание с сеткой')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('create').setDescription('Открыть запись на турнир в этом канале')
      .addStringOption((o) => o.setName('name').setDescription('Название турнира').setRequired(true).setMinLength(2).setMaxLength(80))
      .addIntegerOption((o) => o.setName('team_size').setDescription('Игроков в команде (1 — каждый сам за себя)').setMinValue(1).setMaxValue(10))
      .addIntegerOption((o) => o.setName('max_teams').setDescription('Сколько участников или команд можно записать (от 4 до 64, по умолчанию 16)').setMinValue(4).setMaxValue(64))
      .addRoleOption((o) => o.setName('judge_role').setDescription('Кто решает споры о счёте (кроме организатора)'))),

  async execute(interaction) {
    const o = interaction.options;
    return tr.create(interaction, { name: o.getString('name', true), teamSize: o.getInteger('team_size') || 1, maxTeams: o.getInteger('max_teams') || 16, judgeRole: o.getRole('judge_role')?.id || null });
  }
};
