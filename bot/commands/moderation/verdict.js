// /verdict and «Shared verdict» in a message's menu: the case goes to the vote of the server's moderators
// (bot/modules/verdicts.js) instead of one person deciding.
const { SlashCommandBuilder, ContextMenuCommandBuilder, ApplicationCommandType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');

const ephemeral = { flags: MessageFlags.Ephemeral };
const WHY = {
  nochannel: 'Некуда отправить карточку: выберите канал вердиктов или канал журнала модерации в панели («Наказания» → «Общие вердикты»).',
  open: 'По этому сообщению уже идёт голосование.',
  full: 'На сервере слишком много открытых вердиктов (50). Дождитесь решений или отмените лишние.',
  self: 'Вынести вердикт о себе нельзя.',
  bad: 'Не получилось вынести вердикт.'
};

async function start(interaction, { target, reason, message = null }) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
    return interaction.reply({ embeds: [embeds.error('Выносить общий вердикт могут модераторы с правом «Управлять сообщениями».')], ...ephemeral });
  }
  if (!target || target.bot) return interaction.reply({ embeds: [embeds.error('Вердикт выносится об участнике, не о боте.')], ...ephemeral });
  const settings = await require('../../modules/leveling').getOrCreateSettings(interaction.guildId);
  const r = await require('../../modules/verdicts').open(interaction.guild, settings, {
    targetId: target.id, createdBy: interaction.user.id, source: 'manual', reason,
    evidence: message ? String(message.content || '').slice(0, 1000) || null : null,
    channelId: message?.channelId || null, messageId: message?.id || null
  });
  if (!r.ok) return interaction.reply({ embeds: [embeds.error(WHY[r.why] || WHY.bad)], ...ephemeral });
  const url = `https://discord.com/channels/${interaction.guildId}/${r.verdict.cardChannelId}/${r.verdict.cardMessageId}`;
  return interaction.reply({ embeds: [embeds.success(`Вердикт #${r.verdict.id} вынесен на голосование: [карточка](${url}).`)], ...ephemeral });
}

module.exports = {
  variants: [
    {
      sub: 'slash',
      data: new SlashCommandBuilder()
        .setName('verdict')
        .setDescription('Вынести случай на общий вердикт модераторов')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setDMPermission(false)
        .addUserOption((o) => o.setName('user').setDescription('О ком').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Что случилось').setRequired(true).setMaxLength(500))
    },
    {
      sub: 'menu',
      data: new ContextMenuCommandBuilder().setName('Shared verdict').setType(ApplicationCommandType.Message)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    }
  ],
  async execute(interaction) {
    if (interaction.options.getSubcommand() === 'menu') {
      const message = interaction.targetMessage;
      return start(interaction, { target: message.author, reason: 'Сообщение вынесено на общий вердикт', message });
    }
    return start(interaction, { target: interaction.options.getUser('user'), reason: interaction.options.getString('reason') });
  }
};
