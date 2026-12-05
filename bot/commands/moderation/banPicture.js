// «Ban picture» in a message's menu (Приложения): the pictures of the message are banned on the server — the
// message is removed, and the bot removes their copies from then on (bot/modules/imageBans.js), with the punishment of
// automod's «Картинки (ИИ)» rule. The list (and «allow again») is in the panel: «Автомодерация» → «Картинки (ИИ)».
const { ContextMenuCommandBuilder, ApplicationCommandType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const embeds = require('../../utils/embeds');
const logger = require('../../utils/logger');

module.exports = {
  data: new ContextMenuCommandBuilder()
    .setName('Ban picture')
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({ embeds: [embeds.error('Запрещать картинки могут те, у кого есть право «Управлять сообщениями».')], flags: MessageFlags.Ephemeral });
    }
    const imageMod = require('../../modules/imageMod');
    const imageBans = require('../../modules/imageBans');
    const message = interaction.targetMessage;
    const pics = imageMod.picturesOf(message, { attachments: true, embeds: true });
    if (!pics.length) return interaction.reply({ embeds: [embeds.error('В этом сообщении нет картинок, которые бот может запретить (вложения и превью ссылок).')], flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let added = 0; let already = 0; let full = false;
    for (const p of pics) {
      let buf;
      try { buf = await imageMod.download(p.url); } catch { continue; }
      const r = await imageBans.ban(interaction.guildId, buf, interaction.user.id);
      if (r.ok && r.already) already++; else if (r.ok) added++; else if (r.why === 'full') full = true;
    }
    if (!added && !already) {
      return interaction.editReply({ embeds: [embeds.error(full ? `Список запрещённых картинок полон (${imageBans.MAX_PER_GUILD}). Уберите ненужные в панели: «Автомодерация» → «Картинки (ИИ)».` : 'Не удалось скачать картинки этого сообщения. Попробуйте ещё раз.')] });
    }
    const removed = await message.delete().then(() => true).catch(() => false);
    logger.info(`Image ban: ${added} new, ${already} already, by ${interaction.user.id} on ${interaction.guildId}`);
    const { getOrCreateSettings } = require('../../modules/leveling');
    const settings = await getOrCreateSettings(interaction.guildId).catch(() => null);
    const lines = [
      added ? `Запрещено картинок: ${added}.` : 'Эта картинка уже была запрещена.',
      already && added ? `Ещё ${already} уже были в списке.` : '',
      removed ? 'Сообщение удалено.' : 'Сообщение удалить не удалось — проверьте право бота «Управлять сообщениями».',
      settings && !settings.automodEnabled
        ? 'Внимание: автомодерация на сервере выключена, поэтому копии пока не удаляются. Включите её в панели.'
        : 'Копии этой картинки бот будет удалять сам — с наказанием правила «Картинки (ИИ)». Список — в панели: «Автомодерация» → «Картинки (ИИ)».'
    ].filter(Boolean);
    return interaction.editReply({ embeds: [embeds.success(lines.join('\n'))] });
  }
};
