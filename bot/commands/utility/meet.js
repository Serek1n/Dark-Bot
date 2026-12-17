// /meet: finding a common time — members mark the hours they can make, the author picks one (bot/modules/meetPlanner.js).
const { SlashCommandBuilder } = require('discord.js');
const meet = require('../../modules/meetPlanner');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('meet')
    .setDescription('Подобрать время, удобное всем')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('create').setDescription('Предложить дни и часы в этом канале')
      .addStringOption((o) => o.setName('title').setDescription('Что планируем').setRequired(true).setMinLength(2).setMaxLength(100))
      .addIntegerOption((o) => o.setName('days').setDescription('Сколько дней предложить (от 1 до 7, по умолчанию 3)').setMinValue(1).setMaxValue(7))
      .addIntegerOption((o) => o.setName('from').setDescription('С какого часа (по поясу сервера, по умолчанию 18)').setMinValue(0).setMaxValue(23))
      .addIntegerOption((o) => o.setName('to').setDescription('До какого часа (по умолчанию 22)').setMinValue(1).setMaxValue(24))
      .addIntegerOption((o) => o.setName('step').setDescription('Шаг вариантов').addChoices(
        { name: '15 минут', value: 15 }, { name: '30 минут', value: 30 }, { name: '1 час', value: 60 }, { name: '2 часа', value: 120 }))
      .addStringOption((o) => o.setName('start').setDescription('С какого дня, ДД.ММ (по умолчанию сегодня)').setMaxLength(5))),

  async execute(interaction) {
    const o = interaction.options;
    return meet.create(interaction, { title: o.getString('title', true), days: o.getInteger('days') || 3, from: o.getInteger('from') ?? 18, to: o.getInteger('to') ?? 22, step: o.getInteger('step') || 60, start: o.getString('start') || null });
  }
};
