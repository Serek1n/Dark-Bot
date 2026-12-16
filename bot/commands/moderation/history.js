// /history: a member's whole history on the server (cases, reports, shared verdicts, pictures the AI removed), and
// /history view — how this moderator wants histories shown (bot/modules/memberHistory.js). The view is only theirs.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const h = require('../../modules/memberHistory');

const ephemeral = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('history')
    .setDescription('История участника и то, как вы её видите')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('show').setDescription('История участника: наказания, жалобы, вердикты, ИИ')
      .addUserOption((o) => o.setName('user').setDescription('Чью историю').setRequired(true)))
    .addSubcommand((s) => s.setName('view').setDescription('Как показывать вам истории участников (видно только вам)')
      .addStringOption((o) => o.setName('order').setDescription('Порядок').addChoices({ name: 'Сначала новые', value: 'new' }, { name: 'Сначала старые', value: 'old' }))
      .addStringOption((o) => o.setName('style').setDescription('Вид записи').addChoices({ name: 'Кратко, одной строкой', value: 'compact' }, { name: 'Подробно: кто и что', value: 'detailed' }))
      .addStringOption((o) => o.setName('period').setDescription('За какой срок').addChoices(
        { name: 'За всё время', value: 'all' }, { name: 'За год', value: '365' }, { name: 'За 90 дней', value: '90' }, { name: 'За 30 дней', value: '30' }, { name: 'За 7 дней', value: '7' }))
      .addIntegerOption((o) => o.setName('limit').setDescription('Сколько записей').addChoices(...h.LIMITS.map((n) => ({ name: String(n), value: n }))))
      .addBooleanOption((o) => o.setName('summary').setDescription('Сводка по видам сверху'))
      .addStringOption((o) => o.setName('kinds').setDescription('Какие записи: через запятую, пусто — все').setAutocomplete(true))
      .addBooleanOption((o) => o.setName('reset').setDescription('Вернуть вид по умолчанию'))),

  /** kinds: the names of the kinds, the typed ones first. */
  async autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '');
    const parts = typed.split(',').map((x) => x.trim()).filter(Boolean);
    const done = parts.slice(0, -1).filter((x) => h.KINDS[x]);
    const last = (parts[parts.length - 1] || '').toLowerCase();
    const options = Object.entries(h.KINDS).filter(([k, k2]) => !done.includes(k) && (!last || k.startsWith(last) || k2.label.toLowerCase().includes(last)))
      .map(([k, k2]) => ({ name: `${[...done, k].join(', ')} — ${k2.label}`.slice(0, 100), value: [...done, k].join(',').slice(0, 100) }));
    return interaction.respond(options.slice(0, 25));
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({ embeds: [embeds.error('Истории участников видят модераторы с правом «Управлять сообщениями».')], ...ephemeral });
    }
    if (sub === 'show') {
      const target = interaction.options.getUser('user');
      return interaction.reply({ ...(await h.embedFor(interaction.guild, target.id, await h.viewOf(interaction.user.id))), ...ephemeral });
    }
    // view
    if (interaction.options.getBoolean('reset')) {
      await h.saveView(interaction.user.id, h.DEFAULT_VIEW);
      return interaction.reply({ embeds: [embeds.success('Вид истории возвращён по умолчанию.')], ...ephemeral });
    }
    const cur = await h.viewOf(interaction.user.id);
    const kindsText = interaction.options.getString('kinds');
    const next = {
      ...cur,
      ...(interaction.options.getString('order') ? { order: interaction.options.getString('order') } : {}),
      ...(interaction.options.getString('style') ? { style: interaction.options.getString('style') } : {}),
      ...(interaction.options.getString('period') ? { period: interaction.options.getString('period') } : {}),
      ...(interaction.options.getInteger('limit') ? { limit: interaction.options.getInteger('limit') } : {}),
      ...(interaction.options.getBoolean('summary') !== null ? { summary: interaction.options.getBoolean('summary') } : {}),
      ...(kindsText !== null ? { kinds: kindsText.split(/[\s,]+/).filter(Boolean) } : {})
    };
    const v = await h.saveView(interaction.user.id, next);
    const lines = [
      `Порядок: ${v.order === 'old' ? 'сначала старые' : 'сначала новые'}`,
      `Вид: ${v.style === 'compact' ? 'кратко' : 'подробно'}`,
      `Срок: ${h.PERIODS[v.period] ? `${v.period} дн.` : 'всё время'}`,
      `Записей: ${v.limit}`,
      `Сводка: ${v.summary ? 'да' : 'нет'}`,
      `Записи: ${v.kinds.map((k) => h.KINDS[k].label).join(', ')}`
    ];
    return interaction.reply({ embeds: [embeds.success(lines.join('\n')).setTitle('Вид истории сохранён')], ...ephemeral });
  }
};
