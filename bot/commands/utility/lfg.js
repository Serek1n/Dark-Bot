// /lfg: gather a group with slots by role, a waitlist and a check-in before the start (bot/modules/lfg.js).
const { SlashCommandBuilder } = require('discord.js');
const lfg = require('../../modules/lfg');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lfg')
    .setDescription('Собрать группу: места по ролям, резерв и перекличка перед стартом')
    .setDMPermission(false)
    .addStringOption((o) => o.setName('title').setDescription('Во что или зачем собираетесь').setRequired(true).setMinLength(2).setMaxLength(100))
    .addIntegerOption((o) => o.setName('minutes').setDescription('Через сколько минут старт (от 5 минут до недели)').setRequired(true).setMinValue(5).setMaxValue(10080))
    .addStringOption((o) => o.setName('slots').setDescription('Места: «Танк: 1, Лекарь: 1, Урон: 3» или просто число (по умолчанию 5)').setMaxLength(200)),

  async execute(interaction) {
    const o = interaction.options;
    return lfg.create(interaction, { title: o.getString('title', true), slots: o.getString('slots') || '5', minutes: o.getInteger('minutes', true) });
  }
};
