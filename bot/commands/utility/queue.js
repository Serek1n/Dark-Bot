// /queue: a live queue to hosts — mentors, interviewers, senior support (bot/modules/helpQueues.js).
const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const hq = require('../../modules/helpQueues');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Живые очереди к ведущим')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('create').setDescription('Разместить в этом канале карточку новой очереди')
      .addStringOption((o) => o.setName('name').setDescription('Название: например «Разбор резюме»').setRequired(true).setMinLength(2).setMaxLength(60))
      .addRoleOption((o) => o.setName('host_role').setDescription('Кто вызывает из очереди (по умолчанию — с правом «Управлять сервером»)'))),

  async execute(interaction) {
    return hq.create(interaction, interaction.options.getString('name', true), interaction.options.getRole('host_role')?.id || null);
  }
};
