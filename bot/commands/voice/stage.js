// /stage: questions from the audience of a stage (bot/modules/voiceSessions.js).
const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const vs = require('../../modules/voiceSessions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stage')
    .setDescription('Вопросы ведущим сцены')
    .addSubcommand((s) => s.setName('notes').setDescription('Voice notes · 60 s · every participant must consent · transcript for the host')
      .addStringOption((o) => o.setName('action').setDescription('Consent, withdraw, record or transcribe').setRequired(true)
        .addChoices(...['consent', 'withdraw', 'start', 'transcribe'].map((value) => ({ name: value, value })))))
    .addSubcommand((s) => s.setName('privacy').setDescription('Stage access')
      .addStringOption((o) => o.setName('mode').setDescription('Access').setRequired(true)
        .addChoices(...['open', 'closed', 'hidden', 'invite', 'remove'].map((value) => ({ name: value, value }))))
      .addMentionableOption((o) => o.setName('target').setDescription('Member or role')))
    .addSubcommand((s) => s.setName('ask').setDescription('Задать вопрос ведущим сцены, на которой вы сейчас')
      .addStringOption((o) => o.setName('question').setDescription('Ваш вопрос').setRequired(true).setMinLength(3).setMaxLength(500)))
    .addSubcommand((s) => s.setName('questions').setDescription('Вопросы, которые ждут ответа (для ведущих сцены)')),

  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ content: 'Только на сервере.', ephemeral: true });
    if (interaction.options.getSubcommand() === 'notes') return require('../../modules/minutes').command(interaction);
    if (interaction.options.getSubcommand() === 'privacy') {
      const ch = interaction.member.voice?.channel;
      const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
      if (ch?.type !== ChannelType.GuildStageVoice) return reply('Нужна трибуна на сервере Community.');
      const room = await require('../../../db').TempVoiceChannel.findOne({ where: { guildId: interaction.guild.id, channelId: ch.id, ownerId: interaction.user.id } });
      if (!room && !ch.permissionsFor(interaction.member).has(PermissionFlagsBits.ManageRoles)) return reply('Недостаточно прав.');
      const mode = interaction.options.getString('mode');
      const target = interaction.options.getMentionable('target');
      const personal = ['invite', 'remove'].includes(mode);
      if (personal && (!target || target.id === interaction.guild.id)) return reply('Выберите участника или роль.');
      const permit = mode === 'invite' ? true : null;
      await ch.permissionOverwrites.edit(personal ? target : interaction.guild.roles.everyone, personal
        ? { ViewChannel: permit, Connect: permit }
        : { ViewChannel: mode === 'hidden' ? false : null, Connect: mode === 'open' ? null : false });
      return reply('Доступ обновлён.');
    }
    if (interaction.options.getSubcommand() === 'ask') return vs.ask(interaction, interaction.options.getString('question', true));
    return vs.listQuestions(interaction);
  }
};
