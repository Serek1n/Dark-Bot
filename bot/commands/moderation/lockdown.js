// /lockdown on | off | status — «Тревожный режим»: nobody but the moderators writes (or slowmode everywhere), the invites can be
// paused; «off» puts every channel back exactly as it was (bot/modules/lockdown.js).
const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const ld = require('../../modules/lockdown');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lockdown')
    .setDescription('Тревожный режим: закрыть каналы при рейде и вернуть всё как было')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption((o) => o.setName('action').setDescription('Включить, снять или узнать состояние').setRequired(true)
      .addChoices({ name: 'Включить', value: 'on' }, { name: 'Снять', value: 'off' }, { name: 'Состояние', value: 'status' }))
    .addStringOption((o) => o.setName('mode').setDescription('Как закрыть каналы (по умолчанию — писать только модераторам)')
      .addChoices({ name: 'Писать только модераторам', value: 'lock' }, { name: 'Медленный режим', value: 'slowmode' }))
    .addStringOption((o) => o.setName('reason').setDescription('Причина — её увидят модераторы').setMaxLength(200))
    .addIntegerOption((o) => o.setName('minutes').setDescription('Снять самому через столько минут (0 — вручную)').setMinValue(0).setMaxValue(1440))
    .addBooleanOption((o) => o.setName('invites').setDescription('Приостановить приглашения на сервер')),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) return interaction.reply({ embeds: [embeds.error('Эта команда работает только на сервере.')], flags: MessageFlags.Ephemeral });
    const action = interaction.options.getString('action');
    if (action === 'status') {
      const s = await ld.stateOf(guild.id);
      if (!s?.active) return interaction.reply({ embeds: [embeds.info('Тревожный режим выключен.')], flags: MessageFlags.Ephemeral });
      const changed = JSON.parse(s.channelsJson || '[]').length;
      return interaction.reply({ ...ld.alarmPayload(s, changed, 0), flags: MessageFlags.Ephemeral });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (action === 'off') {
      const r = await ld.lift(guild, { by: interaction.user.id });
      if (r.notActive) return interaction.editReply({ embeds: [embeds.info('Тревожный режим и так выключен.')] });
      return interaction.editReply({ embeds: [embeds.success(`Тревожный режим снят. Каналов восстановлено: ${r.restored}.${r.failed.length ? ` Не получилось: ${r.failed.length}.` : ''}`)] });
    }
    const { getOrCreateSettings } = require('../../modules/leveling');
    const settings = await getOrCreateSettings(guild.id);
    const cfg = require('../../utils/moduleConfig').read(settings, 'mod');
    const notify = (settings.modLogChannelId && guild.channels.cache.get(settings.modLogChannelId)) || interaction.channel;
    const r = await ld.start(guild, {
      mode: interaction.options.getString('mode') || 'lock', slowmodeSec: cfg.raidSlowmodeSec, reason: interaction.options.getString('reason') || 'включён вручную',
      by: interaction.user.id, minutes: interaction.options.getInteger('minutes') || 0, pauseInvites: Boolean(interaction.options.getBoolean('invites')), notify
    });
    if (r.already) return interaction.editReply({ embeds: [embeds.info('Тревожный режим уже включён. Снять: /lockdown action:Снять')] });
    const fail = r.failed.length ? `\nНе изменено каналов: ${r.failed.length} — у бота нет прав в них.` : '';
    return interaction.editReply({ embeds: [embeds.success(`Тревожный режим включён. Каналов закрыто: ${r.changed}.${fail}\nСнять: /lockdown action:Снять или кнопкой в <#${notify.id}>.`)] });
  }
};
