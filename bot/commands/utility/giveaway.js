const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ChannelType } = require('discord.js');
const { Op, where: sqlWhere, cast, col } = require('sequelize');
const { getOrCreateSettings } = require('../../modules/leveling');
const { Giveaway } = require('../../../db');
const embeds = require('../../utils/embeds');
const logger = require('../../utils/logger');
const { formatDuration } = require('../../utils/duration');
const { isAdmin } = require('../../utils/permissions');
const { isEnabled } = require('../../utils/features');
const { publishGiveaway, finishGiveaway, messageLink, entryCounts, MAX_ACTIVE, nonOrphaned } = require('../../modules/giveaways');
const { prepare, rewardOf, channelError, MAX_AMOUNT, MAX_WINNERS } = require('../../utils/giveawaySetup');

function readReward(interaction) {
  const o = interaction.options;
  const picked = o.getRole('reward_role');
  return rewardOf({
    type: o.getString('reward'), amount: o.getInteger('reward_amount'),
    role: picked && (interaction.guild.roles.cache.get(picked.id) || picked), time: o.getString('reward_time')
  }, interaction);
}

module.exports = {
  readReward,
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Розыгрыши призов с таймером и случайным выбором победителей')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('start').setDescription('Начать розыгрыш (приз можно выдать автоматически)')
      .addStringOption((o) => o.setName('duration').setDescription('Сколько длится: 30m, 2h, 1d (до 60 дней)').setRequired(true))
      .addStringOption((o) => o.setName('prize').setDescription('Что разыгрываем (можно не писать, если приз выдаёт бот)').setMaxLength(200))
      .addIntegerOption((o) => o.setName('winners').setDescription('Сколько победителей (по умолчанию 1)').setMinValue(1).setMaxValue(MAX_WINNERS))
      .addRoleOption((o) => o.setName('role').setDescription('Участвовать смогут только обладатели этой роли'))
      .addStringOption((o) => o.setName('reward').setDescription('Бот сам выдаст приз победителям').addChoices(
        { name: 'Монеты', value: 'coins' }, { name: 'Кристаллы', value: 'crystals' }, { name: 'Роль', value: 'role' }))
      .addIntegerOption((o) => o.setName('reward_amount').setDescription('Сколько монет или кристаллов получит каждый победитель').setMinValue(1).setMaxValue(MAX_AMOUNT))
      .addRoleOption((o) => o.setName('reward_role').setDescription('Роль, которую получат победители'))
      .addStringOption((o) => o.setName('reward_time').setDescription('На сколько выдать роль: 7d, 12h, 1мес (пусто — навсегда)'))
      .addChannelOption((o) => o.setName('channel').setDescription('Где опубликовать (по умолчанию — здесь)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) => s.setName('end').setDescription('Закончить розыгрыш досрочно').addIntegerOption((o) => o.setName('id').setDescription('Номер розыгрыша').setRequired(true).setMinValue(1).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('reroll').setDescription('Выбрать новых победителей завершённого розыгрыша').addIntegerOption((o) => o.setName('id').setDescription('Номер розыгрыша').setRequired(true).setMinValue(1).setAutocomplete(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Идущие розыгрыши сервера')),

  async autocomplete(interaction) {
    const guildId = interaction.guildId;
    if (!guildId || !interaction.member || !isAdmin(interaction.member) ||
        !isEnabled(await getOrCreateSettings(guildId), 'giveaways')) return interaction.respond([]);
    const ended = interaction.options.getSubcommand() === 'reroll';
    const term = String(interaction.options.getFocused()).trim();
    if (term && !/^\d{1,15}$/.test(term)) return interaction.respond([]);
    const where = { ...nonOrphaned, guildId, ended };
    if (term) where[Op.and] = sqlWhere(cast(col('id'), 'TEXT'), { [Op.like]: term + '%' });
    const rows = await Giveaway.findAll({ where, attributes: ['id', 'prize'], order: [['endsAt', ended ? 'DESC' : 'ASC']], limit: 25 });
    return interaction.respond(rows.map(({ id, prize }) => ({ name: `№${id} · ${prize}`.slice(0, 100), value: id })));
  },

  async execute(interaction) {
    const deny = (text) => interaction.reply({ embeds: [embeds.error(text)], flags: MessageFlags.Ephemeral });
    if (!interaction.guild) return deny('Розыгрыши работают только на сервере.');
    if (!isAdmin(interaction.member)) return deny('Розыгрыши могут проводить только администраторы сервера.');
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'start') {
      const settings = await getOrCreateSettings(guildId);
      const { reward, error } = readReward(interaction);
      if (error) return deny(error);
      const picked = interaction.options.getChannel('channel');
      const channel = picked ? interaction.guild.channels.cache.get(picked.id) || picked : interaction.channel;
      const prepared = prepare({
        prize: interaction.options.getString('prize') || '', duration: interaction.options.getString('duration', true),
        winners: interaction.options.getInteger('winners') ?? 1, reward, roleId: interaction.options.getRole('role')?.id, channel
      }, settings);
      const problem = prepared.error || channelError(channel, interaction.member, interaction.guild.members.me);
      if (problem) return deny(problem);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      let giveaway;
      try {
        giveaway = await publishGiveaway(interaction, prepared.options);
      } catch (err) {
        logger.warn(`Giveaway publish failed in ${guildId}: ${err.code || err.name}`);
        return interaction.editReply({ embeds: [embeds.error('Не удалось опубликовать розыгрыш в Discord. Проверьте права бота в канале и повторите.')] });
      }
      if (!giveaway) return interaction.editReply({ embeds: [embeds.error(`Одновременно можно держать не больше ${MAX_ACTIVE} розыгрышей.`)] });
      const where = channel.id !== interaction.channelId ? ` в <#${channel.id}>` : '';
      const auto = reward ? ' Приз бот выдаст победителям сам.' : '';
      const done = embeds.success(`Розыгрыш №${giveaway.id} начался${where} и закончится через ${formatDuration(prepared.options.durationMs)}.${auto}`);
      return interaction.editReply({ embeds: [done.setTitle('Открыть розыгрыш в Discord').setURL(messageLink(giveaway))] });
    }

    if (sub === 'list') {
      const rows = await Giveaway.findAll({ where: { ...nonOrphaned, guildId, ended: false, endsAt: { [Op.gt]: new Date() } }, order: [['endsAt', 'ASC']], limit: MAX_ACTIVE });
      if (!rows.length) return interaction.reply({ embeds: [embeds.info('Сейчас розыгрышей нет. Начните новый: `/giveaway start`.')], flags: MessageFlags.Ephemeral });
      const counts = await entryCounts(rows);
      const lines = rows.map((g) => {
        const url = messageLink(g);
        const id = url ? `[№${g.id}](${url})` : `**№${g.id}**`;
        const deadline = Math.floor(new Date(g.endsAt).getTime() / 1000);
        const count = counts.get(g.id) || 0;
        return `${id} ${g.prize}${g.rewardType ? ' 🎁' : ''} — закончится <t:${deadline}:R>, <#${g.channelId}> · Участников: ${count}`;
      });
      return interaction.reply({ embeds: [embeds.info(lines.join('\n'))], flags: MessageFlags.Ephemeral });
    }

    const giveaway = await Giveaway.findOne({ where: { id: interaction.options.getInteger('id', true), guildId } });
    if (!giveaway || (giveaway.planKey && !giveaway.messageId)) return deny('Розыгрыш с таким номером не найден.');
    if (sub === 'end') {
      if (giveaway.ended) return deny('Этот розыгрыш уже закончился. Выбрать новых победителей можно через `/giveaway reroll`.');
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await finishGiveaway(interaction.client, giveaway);
      if (result === null) return interaction.editReply({ embeds: [embeds.error('Discord не подтвердил участников. Попробуйте позже.')] });
      return interaction.editReply({ embeds: [embeds.success(`Розыгрыш №${giveaway.id} завершён.`)] });
    }
    // reroll
    if (!giveaway.ended) return deny('Розыгрыш ещё идёт. Сначала закончите его: `/giveaway end`.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const winners = await finishGiveaway(interaction.client, giveaway, { reroll: true });
    if (winners === null) return interaction.editReply({ embeds: [embeds.error('Discord не подтвердил участников. Попробуйте позже.')] });
    const kept = giveaway.rewardType === 'role' ? ' Прежним победителям роль остаётся, новым она выдана.'
      : giveaway.rewardType ? ' Приз переходит к новым победителям: у прежних он забран (кто уже потратил — у того остаётся, и его место остаётся без приза).' : '';
    return interaction.editReply({ embeds: [winners?.length ? embeds.success(`Новые победители: ${winners.map((id) => `<@${id}>`).join(', ')}.${kept}`) : embeds.info('Больше нет подходящих участников.')], allowedMentions: { parse: [] } });
  }
};
