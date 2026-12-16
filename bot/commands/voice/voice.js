// /voice: the same actions as the buttons of the room control panel, as commands.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const embeds = require('../../utils/embeds');
const logger = require('../../utils/logger');
const { withLock } = require('../../utils/lock');
const { isAdmin } = require('../../utils/permissions');
const room = require('../../modules/voiceRoom');

const user = (o, text = 'Участник') => o.setName('user').setDescription(text).setRequired(true);
const ephemeral = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('voice')
    .setDescription('Управление личной голосовой комнатой')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('panel').setDescription('Разместить в канале сообщение с кнопками управления комнатами (для администраторов)')
      .addChannelOption((o) => o.setName('channel').setDescription('Куда поместить (по умолчанию — этот канал)')))
    .addSubcommand((s) => s.setName('info').setDescription('Сведения о вашей комнате'))
    .addSubcommand((s) => s.setName('name').setDescription('Сменить название комнаты').addStringOption((o) => o.setName('name').setDescription('Новое название').setRequired(true).setMaxLength(100)))
    .addSubcommand((s) => s.setName('limit').setDescription('Лимит участников в комнате').addIntegerOption((o) => o.setName('count').setDescription('От 1 до 99, 0 — без лимита').setRequired(true).setMinValue(0).setMaxValue(99)))
    .addSubcommand((s) => s.setName('access').setDescription('Открыть, закрыть или скрыть комнату')
      .addStringOption((o) => o.setName('mode').setDescription('Кто может зайти').setRequired(true).addChoices(...Object.entries(room.ACCESS).map(([value, a]) => ({ name: a.label, value })))))
    .addSubcommand((s) => s.setName('trust').setDescription('Доверить комнату: заходит, даже когда она закрыта').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('untrust').setDescription('Убрать доверие').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('invite').setDescription('Пригласить в комнату (бот напишет в личные сообщения)').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('kick').setDescription('Выгнать из комнаты').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('ban').setDescription('Запретить участнику заходить в комнату').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('unban').setDescription('Снять запрет').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('region').setDescription('Регион голосового сервера')
      .addStringOption((o) => o.setName('region').setDescription('Регион').setRequired(true).addChoices(...room.REGIONS.map(([value, name]) => ({ name, value })))))
    .addSubcommand((s) => s.setName('bitrate').setDescription('Качество звука в комнате, кбит/с').addIntegerOption((o) => o.setName('kbps').setDescription('От 8 до 96 (на сервере с бустами — до 384)').setRequired(true).setMinValue(8).setMaxValue(384)))
    .addSubcommand((s) => s.setName('transfer').setDescription('Передать комнату другому участнику, который в ней сидит').addUserOption((o) => user(o)))
    .addSubcommand((s) => s.setName('claim').setDescription('Забрать комнату, если её владелец вышел'))
    .addSubcommand((s) => s.setName('delete').setDescription('Удалить свою комнату'))
    .addSubcommand((s) => s.setName('breakout').setDescription('Разделить людей комнаты на группы на время (вы остаётесь здесь)')
      .addIntegerOption((o) => o.setName('count').setDescription('Сколько групп, от 2 до 8').setRequired(true).setMinValue(2).setMaxValue(8))
      .addIntegerOption((o) => o.setName('minutes').setDescription('Через сколько минут собрать всех обратно').setMinValue(1).setMaxValue(180)))
    .addSubcommand((s) => s.setName('gather').setDescription('Собрать группы обратно в комнату'))
    .addSubcommand((s) => s.setName('focus').setDescription('Фокус-таймер: работа и перерывы по кругу')
      .addIntegerOption((o) => o.setName('work_minutes').setDescription('Минут работы (по умолчанию 25)').setMinValue(5).setMaxValue(120))
      .addIntegerOption((o) => o.setName('break_minutes').setDescription('Минут перерыва (по умолчанию 5)').setMinValue(1).setMaxValue(60))
      .addIntegerOption((o) => o.setName('rounds').setDescription('Сколько кругов (по умолчанию 4)').setMinValue(1).setMaxValue(12))
      .addBooleanOption((o) => o.setName('silence').setDescription('Выключать микрофоны на время работы (если сервер разрешил)')))
    .addSubcommand((s) => s.setName('focus-stop').setDescription('Остановить фокус-таймер и включить микрофоны')),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!guild) return interaction.reply({ embeds: [embeds.error('Комнатами можно управлять только на сервере.')], ...ephemeral });
    const sub = interaction.options.getSubcommand();
    // Several Discord calls may follow (permissions of every role of the category): acknowledge first, or the answer
    // comes after the 3 seconds Discord gives and the member sees "the application did not respond".
    await interaction.deferReply(ephemeral);
    const say = (payload) => interaction.editReply(payload);
    const done = (text) => say({ embeds: [embeds.success(text)] });

    try {
      if (sub === 'panel') {
        if (!isAdmin(interaction.member)) return say({ embeds: [embeds.error('Разместить панель могут только администраторы сервера.')] });
        const target = interaction.options.getChannel('channel') || interaction.channel;
        if (!target?.send) return say({ embeds: [embeds.error('В этот канал нельзя отправить сообщение.')] });
        await target.send(room.panelPayload({ lang: require('../../../i18n').langOf(guild.id), look: await require('../../modules/appearance').forGuild(guild.id) }));
        return done(`Панель управления комнатами размещена в <#${target.id}>.`);
      }
      const settings = await require('../../modules/leveling').getOrCreateSettings(guild.id);
      if (!room.ownerMay(settings, sub, interaction.member)) return say({ embeds: [embeds.error('Это действие для владельцев комнат на сервере выключено.')] });
      if (sub === 'claim') {
        const text = await room.claim(guild, interaction.member);
        const claimed = await room.findRoom(guild, interaction.member).catch(() => null);
        if (claimed) { await room.logRoom(guild.id, claimed.channel, 'claim', { actorId: interaction.member.id }); await room.savePrefs(claimed, settings); }
        return done(text);
      }

      const ctx = await room.findRoom(guild, interaction.member);
      const id = () => interaction.options.getUser('user', true).id;
      // groups and the focus timer (bot/modules/voiceSessions.js): their own locks, nothing to remember for the next room
      if (['breakout', 'gather', 'focus', 'focus-stop'].includes(sub)) {
        const vs = require('../../modules/voiceSessions');
        const o = interaction.options;
        let text;
        if (sub === 'breakout') text = (await vs.startBreakout(ctx, o.getInteger('count', true), o.getInteger('minutes'))).text;
        else if (sub === 'gather') text = await vs.gatherNow(ctx);
        else if (sub === 'focus') text = await vs.startFocus(ctx, o.getInteger('work_minutes') || 25, o.getInteger('break_minutes') || 5, o.getInteger('rounds') || 4, o.getBoolean('silence') || false);
        else text = await vs.stopFocus(ctx);
        await room.logRoom(guild.id, ctx.channel, sub, { actorId: interaction.member.id });
        return done(text);
      }
      if (sub === 'info') return say({ embeds: [room.describe(ctx)], allowedMentions: { parse: [] } });
      // One action on a room at a time, the same lock as the buttons of the panel: no two owners after a transfer and a claim.
      return await withLock(`voiceroom:${ctx.channel?.id || ctx.rec?.channelId || interaction.member.id}`, async () => {
        let text; let targetId = null;
        if (sub === 'name') text = await room.rename(ctx, interaction.options.getString('name', true));
        else if (sub === 'limit') text = await room.rename(ctx, null, interaction.options.getInteger('count', true));
        else if (sub === 'access') text = await room.setAccess(ctx, interaction.options.getString('mode', true));
        else if (sub === 'region') text = await room.setRegion(ctx, interaction.options.getString('region', true));
        else if (sub === 'bitrate') text = await room.setBitrate(ctx, interaction.options.getInteger('kbps', true));
        else if (sub === 'transfer') text = await room.transfer(ctx, (targetId = id()));
        else if (sub === 'delete') text = await room.removeRoom(ctx);
        else {
          const many = { trust: room.trust, untrust: room.untrust, invite: room.invite, kick: room.kick, ban: room.ban, unban: room.unban }[sub];
          text = await many(ctx, [(targetId = id())]);
        }
        // the history, and the owner's settings for his next room
        await room.logRoom(guild.id, ctx.channel, sub, { actorId: interaction.member.id, targetId });
        if (!['delete', 'kick', 'invite'].includes(sub)) await room.savePrefs(ctx, settings);
        return done(text);
      });
    } catch (err) {
      const known = err instanceof room.RoomError || err instanceof require('../../modules/voiceSessions').SessionError;
      if (!known) logger.error(`/voice ${sub} failed:`, err);
      const text = known ? err.message : 'Не получилось выполнить действие. Проверьте права бота: «Управлять каналами», «Управлять ролями», «Перемещать участников».';
      return say({ embeds: [embeds.error(text)] }).catch(() => {});
    }
  }
};
