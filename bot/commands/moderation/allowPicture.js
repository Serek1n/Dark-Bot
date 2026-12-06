// «Allow picture» in a message's menu (Приложения): the AI of automod's «Картинки (ИИ)» never removes the copies of
// these pictures on the server (bot/modules/imageBans.js, kind 'allow') — how a moderator fixes a mistake of the networks
// at once. The removed message is gone, so a moderator posts the picture again themselves (moderators are not checked)
// and allows it. The list (and «remove from the list») is in the panel: «Автомодерация» → «Картинки (ИИ)».
const { ContextMenuCommandBuilder, ApplicationCommandType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const logger = require('../../utils/logger');

module.exports = {
  data: new ContextMenuCommandBuilder()
    .setName('Allow picture')
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({ embeds: [embeds.error('Разрешать картинки могут те, у кого есть право «Управлять сообщениями».')], flags: MessageFlags.Ephemeral });
    }
    const imageMod = require('../../modules/imageMod');
    const imageBans = require('../../modules/imageBans');
    const pics = imageMod.picturesOf(interaction.targetMessage, { attachments: true, embeds: true });
    if (!pics.length) return interaction.reply({ embeds: [embeds.error('В этом сообщении нет картинок, которые бот может разрешить (вложения и превью ссылок).')], flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let added = 0; let already = 0; let moved = 0; let full = false;
    for (const p of pics) {
      let buf;
      try { buf = await imageMod.download(p.url); } catch { continue; }
      const r = await imageBans.allow(interaction.guildId, buf, interaction.user.id);
      if (r.ok && r.already) already++; else if (r.ok) { added++; if (r.moved) moved++; } else if (r.why === 'full') full = true;
    }
    if (!added && !already) {
      return interaction.editReply({ embeds: [embeds.error(full ? `Список разрешённых картинок полон (${imageBans.MAX_PER_GUILD}). Уберите ненужные в панели: «Автомодерация» → «Картинки (ИИ)».` : 'Не удалось скачать картинки этого сообщения. Попробуйте ещё раз.')] });
    }
    logger.info(`Image allow: ${added} new, ${already} already, by ${interaction.user.id} on ${interaction.guildId}`);
    const lines = [
      added ? `Разрешено картинок: ${added}.` : 'Эта картинка уже была разрешена.',
      moved ? `Из них ${moved} были в списке запрещённых — теперь они разрешены.` : '',
      'Нейросеть больше не будет удалять эту картинку и её копии. Список — в панели: «Автомодерация» → «Картинки (ИИ)».'
    ].filter(Boolean);
    return interaction.editReply({ embeds: [embeds.success(lines.join('\n'))] });
  }
};
