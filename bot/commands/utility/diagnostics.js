// /diagnostics — «Здоровье сервера»: the settings of the bot that cannot work now (a deleted channel, no rights to write there,
// a role above the bot's), each with how to fix it, and a button that fixes what the bot can fix itself.
// The same check as the «Здоровье сервера» card on «Обзор» in the panel (bot/modules/health.js).
const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ButtonStyle } = require('discord.js');
const embeds = require('../../utils/embeds');
const health = require('../../modules/health');

const FIX_ID = 'health:fix';
const APPLY_PREFIX = 'health:apply:';
const ICON = { bad: '🔴', warn: '🟡' };

/** The report as a message: the problems (up to 15), what to do with each, the «fix» button when the bot can fix something. */
function reportPayload(guild, r, done = null, viewerId = null) {
  const e = embeds.baseEmbed(r.bad ? embeds.COLORS.danger : r.warn ? embeds.COLORS.warning : embeds.COLORS.success).setTitle(`Здоровье сервера: ${guild.name}`);
  if (!r.items.length) e.setDescription(`✅ Проблем не найдено. Проверено: ${r.checked}.`);
  else {
    const lines = r.items.slice(0, 15).map((i) => `${ICON[i.level]} **${i.area}.** ${i.text}${i.fix ? ' · *бот исправит сам*' : i.steps ? `\n-# ${i.steps}` : ''}`);
    if (r.items.length > 15) lines.push(`…и ещё ${r.items.length - 15}. Полный список — на странице «Обзор» в панели.`);
    e.setDescription(lines.join('\n').slice(0, 4000));
    e.setFooter({ text: `Серьёзных: ${r.bad} · предупреждений: ${r.warn} · проверено: ${r.checked}` });
  }
  if (viewerId && require('../../modules/darkCoins').isPlatformOwner(viewerId)) {
    const status = require('../../../db/crypto').keyStatus();
    const messages = {
      dedicated: 'Используется отдельный DATA_KEY.',
      session: 'Используется SESSION_SECRET. Настройте отдельный DATA_KEY до смены ключа сессии.',
      missing: 'Шифрование недоступно. Проверьте DATA_KEY до сохранения секретов.'
    };
    e.addFields({ name: 'Шифрование секретов', value: messages[status] });
  }
  if (done) {
    const ok = done.filter((d) => d.ok).length; const fail = done.filter((d) => !d.ok);
    e.addFields({ name: 'Исправление', value: `Исправлено: ${ok}.${fail.length ? `\nНе получилось: ${fail.length} — ${String(fail[0].error).slice(0, 300)}` : ''}` });
  }
  const fixable = r.items.filter((i) => i.fix).length;
  const components = fixable ? [{ type: 1, components: [{ type: 2, style: ButtonStyle.Success, custom_id: FIX_ID, label: `Исправить автоматически (${fixable})`, emoji: { name: '🛠️' } }] }] : [];
  return { embeds: [e], components, allowedMentions: { parse: [] } };
}

const isHealthButton = (interaction) => interaction.isButton?.() && (interaction.customId === FIX_ID || interaction.customId?.startsWith(APPLY_PREFIX));

async function handleHealthButton(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ embeds: [embeds.error('Исправлять настройки может только участник с правом «Управлять сервером».')], flags: MessageFlags.Ephemeral });
  }
  await interaction.deferUpdate();
  const { getOrCreateSettings } = require('../../modules/leveling');
  const settings = await getOrCreateSettings(interaction.guildId);
  if (interaction.customId === FIX_ID) {
    const r = await health.inspect(interaction.guild, settings);
    const items = r.items.filter((i) => i.fix);
    if (!items.length) return interaction.editReply(reportPayload(interaction.guild, r, null, interaction.user?.id));
    const plan = items.map((item) => `• ${health.fixDescription(item)}`).join('\n');
    if (plan.length > 4000) return interaction.editReply({ embeds: [embeds.info('Откройте «Здоровье сервера» в панели, чтобы увидеть весь список изменений.')], components: [] });
    const confirm = { type: 2, style: ButtonStyle.Danger, custom_id: APPLY_PREFIX + health.fixPlanId(items), label: 'Применить изменения' };
    return interaction.editReply({ content: null, embeds: [embeds.baseEmbed().setTitle('Запланированные исправления').setDescription(plan)],
      components: [{ type: 1, components: [confirm] }], allowedMentions: { parse: [] } });
  }
  const done = await health.autofix(interaction.guild, settings, null, interaction.customId.slice(APPLY_PREFIX.length));
  const r = await health.inspect(interaction.guild, settings);
  if (!done) return interaction.editReply({ ...reportPayload(interaction.guild, r, null, interaction.user?.id), content: 'Список изменений обновился. Проверьте его ещё раз.' });
  return interaction.editReply({ ...reportPayload(interaction.guild, r, done, interaction.user?.id), content: null });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('diagnostics')
    .setDescription('Здоровье сервера: права бота, удалённые каналы и роли, порядок ролей')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [embeds.error('Эта команда работает только на сервере.')], flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { getOrCreateSettings } = require('../../modules/leveling');
    const settings = await getOrCreateSettings(interaction.guildId);
    const r = await health.inspect(interaction.guild, settings);
    return interaction.editReply(reportPayload(interaction.guild, r, null, interaction.user?.id));
  },
  reportPayload, isHealthButton, handleHealthButton, FIX_ID
};
