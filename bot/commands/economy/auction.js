// /auction: perk auctions for server coins — the team puts up a role or another perk, members bid on the card
// (bot/modules/auctions.js). Creating and cancelling need «Управлять сервером»; the list is for everyone.
const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const auctions = require('../../modules/auctions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('auction')
    .setDescription('Аукционы перков сервера за монеты')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('create').setDescription('Выставить роль или перк на торги в этом канале (нужно «Управлять сервером»)')
      .addStringOption((o) => o.setName('title').setDescription('Что разыгрывается, например «Место на витрине на неделю»').setRequired(true).setMinLength(2).setMaxLength(100))
      .addIntegerOption((o) => o.setName('start').setDescription('Стартовая цена в монетах').setRequired(true).setMinValue(1).setMaxValue(1000000000))
      .addIntegerOption((o) => o.setName('step').setDescription('Шаг ставки в монетах').setRequired(true).setMinValue(1).setMaxValue(1000000000))
      .addIntegerOption((o) => o.setName('hours').setDescription('Сколько часов идут торги').setRequired(true).setMinValue(1).setMaxValue(336))
      .addRoleOption((o) => o.setName('role').setDescription('Роль, которую получит победитель (без прав модерации)'))
      .addIntegerOption((o) => o.setName('days').setDescription('На сколько дней роль (0 или пусто — навсегда)').setMinValue(0).setMaxValue(365))
      .addStringOption((o) => o.setName('description').setDescription('Описание лота на карточке').setMaxLength(500))
      .addStringOption((o) => o.setName('note').setDescription('Что получит победитель и как — придёт ему в личку').setMaxLength(500)))
    .addSubcommand((s) => s.setName('list').setDescription('Аукционы, которые идут сейчас'))
    .addSubcommand((s) => s.setName('cancel').setDescription('Отменить аукцион и вернуть ставку (нужно «Управлять сервером»)')
      .addIntegerOption((o) => o.setName('id').setDescription('Номер аукциона').setRequired(true).setMinValue(1))),

  async execute(interaction) {
    const o = interaction.options;
    const sub = o.getSubcommand();
    if (sub === 'create') {
      return auctions.create(interaction, {
        title: o.getString('title', true), startPrice: o.getInteger('start', true), step: o.getInteger('step', true), hours: o.getInteger('hours', true),
        role: o.getRole('role') || null, termDays: o.getInteger('days') || 0, description: o.getString('description') || '', note: o.getString('note') || ''
      });
    }
    if (sub === 'list') return interaction.reply({ embeds: [embeds.info(await auctions.listText(interaction.guild.id))], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    if (!interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild)) return interaction.reply({ embeds: [embeds.error('Отменять аукционы может только участник с правом «Управлять сервером».')], flags: MessageFlags.Ephemeral });
    const ok = await auctions.cancel(interaction.client, interaction.guild.id, o.getInteger('id', true));
    return interaction.reply({ embeds: [ok ? embeds.success('Аукцион отменён, ставка возвращена.') : embeds.error('Такого идущего аукциона нет.')], flags: MessageFlags.Ephemeral });
  }
};
