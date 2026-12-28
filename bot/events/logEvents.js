// Everything that is written to the "Логи" forum. Each handler first asks the (cached) log setup
// whether its category is on, so guilds without the forum cost almost nothing.
const { ChannelType, PermissionsBitField } = require('discord.js');
const { TempVoiceChannel } = require('../../db');
const L = require('../modules/serverLog');
const invites = require('../modules/inviteTracker');
const A = require('../modules/audit');
const perms = require('../utils/permissionNames');
const logger = require('../utils/logger');

const AE = A.E;
const COLORS = { create: 0x5cb98a, delete: 0xe5686c, edit: 0xe3a857, info: 0x7f8bff, voice: 0x4fb3d9 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const user = (id) => (id ? `<@${id}>` : 'неизвестно');
const clip = (text, n = 1000) => {
  const s = String(text ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
const code = (text, n = 1000) => '```\n' + clip(text, n).replaceAll('```', "'''") + '\n```';
const ts = (date) => `<t:${Math.floor(new Date(date).getTime() / 1000)}:f>`;
const safe = (name, fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    logger.error(`Log event ${name}:`, err);
  }
};

const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia]);
const VOICE_TYPES = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
const tempRooms = new Set(); // temporary rooms of the bot are too noisy to log

async function isTempRoom(id) {
  if (tempRooms.has(id)) return true;
  const found = await TempVoiceChannel.findOne({ where: { channelId: id } }).catch(() => null);
  if (found) tempRooms.add(id);
  return Boolean(found);
}

const channelKind = (type) => ({ [ChannelType.GuildText]: 'Текстовый канал', [ChannelType.GuildAnnouncement]: 'Канал объявлений', [ChannelType.GuildForum]: 'Форум', [ChannelType.GuildMedia]: 'Медиаканал', [ChannelType.GuildVoice]: 'Голосовой канал', [ChannelType.GuildStageVoice]: 'Трибуна' })[type] || 'Канал';
const catOf = (type) => (VOICE_TYPES.has(type) ? 'voice' : TEXT_TYPES.has(type) ? 'channels' : null);

const fileLines = (list) => list.map((a) => `[${clip(a.name || 'файл', 80)}](${a.url})${a.size ? ` · ${(a.size / 1024).toFixed(a.size > 1048576 ? 0 : 1)} КБ` : ''}`).join('\n');

// Differences between two lists of permission overwrites of a channel.
function overwriteChanges(before, after) {
  const lines = [];
  const ids = new Set([...before.keys(), ...after.keys()]);
  for (const id of ids) {
    const a = before.get(id);
    const b = after.get(id);
    const label = (b || a).type === 0 ? `<@&${id}>` : `<@${id}>`;
    if (!a) lines.push(`➕ ${label}: добавлены права`);
    else if (!b) lines.push(`➖ ${label}: права удалены`);
    else if (a.allow.bitfield !== b.allow.bitfield || a.deny.bitfield !== b.deny.bitfield) {
      const allowed = new PermissionsBitField(b.allow.bitfield & ~a.allow.bitfield).toArray();
      const denied = new PermissionsBitField(b.deny.bitfield & ~a.deny.bitfield).toArray();
      const reset = new PermissionsBitField((a.allow.bitfield | a.deny.bitfield) & ~(b.allow.bitfield | b.deny.bitfield)).toArray();
      const parts = [];
      if (allowed.length) parts.push(`✅ ${perms.list(allowed, 6)}`);
      if (denied.length) parts.push(`⛔ ${perms.list(denied, 6)}`);
      if (reset.length) parts.push(`⬜ сброшено: ${perms.list(reset, 6)}`);
      lines.push(`✏️ ${label}: ${parts.join(' · ') || 'изменено'}`);
    }
  }
  return lines;
}

const handlers = [];
const on = (name, fn) => handlers.push({ name, execute: safe(name, fn) });

// ============================== Messages and files ==============================
on('messageCreate', async (message) => {
  if (!message.guild) return;
  const cfg = await L.getConfig(message.guild.id);
  if (!cfg || cfg.threadIds.has(message.channelId) || (message.webhookId && message.webhookId === cfg.webhookId)) return;
  L.remember(message);
  if (L.skipped(cfg, { channel: message.channel, member: message.member, isBot: message.author?.bot || message.webhookId })) return;
  if (cfg.archive && !cfg.disabled.has('messages')) await require('../modules/archive').capture(message, cfg.archive).catch((err) => require('../utils/logger').error('Archive capture failed:', err.message));
  if (message.attachments.size && (await L.isOn(message.guild.id, 'files'))) {
    await L.log(message.guild.id, 'files', (base) =>
      base(COLORS.create)
        .setTitle('Отправлены файлы')
        .setDescription(fileLines([...message.attachments.values()].slice(0, 10)))
        .addFields(
          { name: 'Автор', value: user(message.author?.id), inline: true },
          { name: 'Канал', value: `<#${message.channelId}>`, inline: true },
          { name: 'Сообщение', value: `[Перейти](${message.url})`, inline: true }
        )
    );
  }
});

on('messageUpdate', async (oldMessage, newMessage) => {
  if (!newMessage.guild) return;
  const guildId = newMessage.guild.id;
  const cfg = await L.getConfig(guildId);
  if (!cfg || cfg.threadIds.has(newMessage.channelId) || (newMessage.webhookId && newMessage.webhookId === cfg.webhookId)) return;
  const cached = L.recall(newMessage.id);
  const after = newMessage.content;
  if (after === null || after === undefined) return; // an embed-only update (link preview)
  const before = cached ? cached.content : oldMessage?.content;
  const authorId = newMessage.author?.id || cached?.authorId;
  const removed = (cached?.attachments || []).filter((a) => !newMessage.attachments?.some?.((n) => n.url === a.url));
  L.remember(newMessage);
  if (L.skipped(cfg, { channel: newMessage.channel, member: newMessage.member || newMessage.guild.members?.cache?.get(authorId), isBot: newMessage.author?.bot || newMessage.webhookId || cached?.isBot })) return;
  if (before !== after && before !== null && before !== undefined) {
    if (cfg.archive && !cfg.disabled.has('messages') && newMessage.author) await require('../modules/archive').capture(newMessage, cfg.archive).catch((err) => require('../utils/logger').error('Archive capture failed:', err.message));
    await L.log(guildId, 'messages', (base) =>
      base(COLORS.edit)
        .setTitle('Сообщение изменено')
        .addFields(
          { name: 'Автор', value: user(authorId), inline: true },
          { name: 'Канал', value: `<#${newMessage.channelId}>`, inline: true },
          { name: 'Сообщение', value: `[Перейти](${newMessage.url})`, inline: true },
          { name: 'Было', value: before ? code(before, 900) : '*пусто*' },
          { name: 'Стало', value: after ? code(after, 900) : '*пусто*' }
        )
    );
  }
  if (removed.length) {
    await L.log(guildId, 'files', (base) =>
      base(COLORS.delete)
        .setTitle('Файл убран из сообщения')
        .setDescription(fileLines(removed))
        .addFields({ name: 'Автор', value: user(authorId), inline: true }, { name: 'Канал', value: `<#${newMessage.channelId}>`, inline: true })
    );
  }
});

on('messageDelete', async (message) => {
  if (!message.guildId) return;
  const guildId = message.guildId;
  const cfg = await L.getConfig(guildId);
  if (!cfg || cfg.threadIds.has(message.channelId)) return;
  const cached = L.forget(message.id);
  if ((cached?.webhookId || message.webhookId) === cfg.webhookId) return;
  const authorId = message.author?.id || cached?.authorId;
  const content = message.content ?? cached?.content;
  if (L.skipped(cfg, { channel: message.channel, channelId: message.channelId, parentId: cached?.parentId, member: message.member || message.guild?.members?.cache?.get(authorId), isBot: message.author?.bot || message.webhookId || cached?.isBot })) return;
  await L.log(guildId, 'messages', async (base) => {
    // The audit log has an entry only when somebody else deleted the message (one entry covers several deletions).
    const entry = authorId ? await A.find(message.guild, AE.MessageDelete, (e) => e.targetId === authorId && (!e.extra?.channel || e.extra.channel.id === message.channelId), { wait: 800, tries: 1, consume: false }) : null;
    const snapshot = cfg.archive && await require('../../db').GuildRecord.findOne({
      where: { guildId, kind: 'snapshot', 'value.original': message.id }
    }).catch((err) => {
      logger.warn(`Log snapshot unreadable (${guildId}): ${err.name}`);
      return null;
    });
    return base(COLORS.delete)
      .setDescription(snapshot?.value?.url || null)
      .setTitle('Сообщение удалено')
      .addFields(
        { name: 'Автор', value: user(authorId), inline: true },
        { name: 'Канал', value: `<#${message.channelId}>`, inline: true },
        { name: 'Удалил', value: entry?.executorId ? user(entry.executorId) : 'вероятно, сам автор', inline: true },
        { name: 'Содержимое', value: content ? code(content, 1000) : '*текст неизвестен: сообщение отправлено до запуска логов или состояло из файла*' }
      );
  });
  const files = cached?.attachments?.length ? cached.attachments : [...(message.attachments?.values?.() || [])];
  if (files.length) {
    await L.log(guildId, 'files', (base) =>
      base(COLORS.delete)
        .setTitle('Удалены файлы')
        .setDescription(fileLines(files))
        .addFields({ name: 'Автор', value: user(authorId), inline: true }, { name: 'Канал', value: `<#${message.channelId}>`, inline: true })
    );
  }
});

on('messageDeleteBulk', async (messages, channel) => {
  if (!channel.guild) return;
  const cfg = await L.getConfig(channel.guild.id);
  if (!cfg || cfg.threadIds.has(channel.id)) return;
  for (const id of messages.keys()) L.forget(id);
  if (L.skipped(cfg, { channel })) return;
  await L.log(channel.guild.id, 'messages', async (base) => {
    const entry = await A.find(channel.guild, AE.MessageBulkDelete, (e) => e.targetId === channel.id, { wait: 800, tries: 1, consume: false });
    return base(COLORS.delete).setTitle('Массовое удаление сообщений').addFields({ name: 'Канал', value: `<#${channel.id}>`, inline: true }, { name: 'Количество', value: String(messages.size), inline: true }, ...A.actorFields(entry, 'Удалил'));
  });
});

// ============================== Members ==============================
const inviteLine = (inv) => {
  if (!inv) return 'не удалось определить';
  if (inv.vanity) return `адрес сервера${inv.code ? ` discord.gg/${inv.code}` : ''}`;
  const details = (inv.maxUses ? ' · ' + inv.uses + '/' + inv.maxUses : '') +
    (inv.expiresTimestamp ? ' · <t:' + Math.floor(inv.expiresTimestamp / 1000) + ':f>' : '');
  return `discord.gg/${inv.code}${details}${inv.inviterId ? ` · создал ${user(inv.inviterId)}` : ''}${inv.uses ? ` · ${inv.uses}-й вход по ней` : ''}`;
};
on('guildMemberAdd', async (member) => {
  const isBot = member.user.bot;
  // which invite: looked at right away (the next join changes the counts), even before the log is built
  const used = !isBot && (await L.isOn(member.guild.id, 'members')) ? invites.usedBy(member.guild) : null;
  await L.log(member.guild.id, 'members', async (base) => {
    const entry = isBot ? await A.find(member.guild, AE.BotAdd, (e) => e.targetId === member.id) : null;
    const inv = used ? await used : null;
    return base(COLORS.create)
      .setTitle(isBot ? 'Добавлен бот' : 'Участник зашёл')
      .setThumbnail(member.user.displayAvatarURL?.() || null)
      .setDescription(`${user(member.id)} (${clip(member.user.username, 60)})`)
      .addFields({ name: 'Аккаунт создан', value: ts(member.user.createdAt), inline: true }, { name: 'Участников', value: String(member.guild.memberCount ?? '?'), inline: true },
        ...(isBot ? [] : [{ name: 'Приглашение', value: inviteLine(inv) }]), ...A.actorFields(entry, 'Добавил'));
  });
});

on('guildMemberRemove', async (member) => {
  const isBot = member.user?.bot;
  const guildId = member.guild.id;
  const roles = member.roles?.cache ? [...member.roles.cache.values()].filter((r) => r.id !== guildId).map((r) => `<@&${r.id}>`) : [];
  // A kick looks like a normal leave; only the audit log tells them apart.
  const watching = (await L.isOn(guildId, 'members')) || (await L.isOn(guildId, 'punishments'));
  const kick = watching ? await A.find(member.guild, AE.MemberKick, (e) => e.targetId === member.id, { wait: 700, tries: 1 }) : null;
  await L.log(guildId, 'members', (base) => {
    const e = base(kick ? COLORS.delete : COLORS.delete)
      .setTitle(kick ? 'Участника выгнали' : isBot ? 'Бот удалён' : 'Участник вышел')
      .setThumbnail(member.user?.displayAvatarURL?.() || null)
      .setDescription(`${user(member.id)} (${clip(member.user?.username || '—', 60)})`);
    if (member.joinedAt) e.addFields({ name: 'Был на сервере с', value: ts(member.joinedAt), inline: true });
    if (kick) e.addFields(...A.actorFields(kick, 'Выгнал'));
    if (roles.length) e.addFields({ name: 'Роли', value: clip(roles.join(' '), 1000) });
    return e;
  });
  if (kick && !L.wasReported(guildId, member.id, 'kick')) {
    await L.log(guildId, 'punishments', (base) =>
      base(COLORS.delete).setTitle('Участник выгнан').setDescription(`${user(member.id)} (${clip(member.user?.username || '—', 60)})`).addFields(...A.actorFields(kick, 'Модератор'))
    );
  }
});

on('guildMemberUpdate', async (oldMember, newMember) => {
  if (oldMember.partial) return;
  const guildId = newMember.guild.id;
  if (!(await L.getConfig(guildId))) return;
  const who = `${user(newMember.id)} (${clip(newMember.user.username, 60)})`;

  if (oldMember.nickname !== newMember.nickname) {
    await L.log(guildId, 'members', async (base) => {
      const entry = await A.find(newMember.guild, AE.MemberUpdate, (e) => e.targetId === newMember.id && A.changed(e, 'nick'));
      return base(COLORS.edit).setTitle('Изменён никнейм').setDescription(who).addFields({ name: 'Было', value: oldMember.nickname || '*нет*', inline: true }, { name: 'Стало', value: newMember.nickname || '*нет*', inline: true }, ...A.actorFields(entry, 'Изменил'));
    });
  }

  const added = [...newMember.roles.cache.keys()].filter((id) => !oldMember.roles.cache.has(id));
  const removed = [...oldMember.roles.cache.keys()].filter((id) => !newMember.roles.cache.has(id));
  if (added.length || removed.length) {
    await L.log(guildId, 'members', async (base) => {
      const entry = await A.find(newMember.guild, AE.MemberRoleUpdate, (e) => e.targetId === newMember.id);
      const e = base(COLORS.edit).setTitle('Изменены роли').setDescription(who);
      if (added.length) e.addFields({ name: 'Выданы', value: added.map((id) => `<@&${id}>`).join(' ') });
      if (removed.length) e.addFields({ name: 'Сняты', value: removed.map((id) => `<@&${id}>`).join(' ') });
      return e.addFields(...A.actorFields(entry, 'Изменил'));
    });
  }

  if (oldMember.avatar !== newMember.avatar || oldMember.user.avatar !== newMember.user.avatar) {
    await L.log(guildId, 'members', (base) =>
      base(COLORS.edit).setTitle('Изменён аватар').setDescription(who).setThumbnail(newMember.displayAvatarURL?.({ size: 256 }) || null)
    );
  }

  if (!oldMember.premiumSince !== !newMember.premiumSince) {
    const boosted = Boolean(newMember.premiumSince);
    await L.log(guildId, 'server', (base) =>
      base(boosted ? COLORS.create : COLORS.delete)
        .setTitle(boosted ? 'Новый буст сервера' : 'Буст сервера снят')
        .setDescription(who)
        .addFields({ name: 'Бустов на сервере', value: String(newMember.guild.premiumSubscriptionCount ?? '?'), inline: true })
    );
  }

  const muteBefore = oldMember.communicationDisabledUntilTimestamp > Date.now();
  const muteAfter = newMember.communicationDisabledUntilTimestamp > Date.now();
  if (muteBefore !== muteAfter) {
    const action = muteAfter ? 'mute' : 'unmute';
    await sleep(1500); // let /mod finish and report the same action first
    if (!L.wasReported(guildId, newMember.id, action)) {
      await L.log(guildId, 'punishments', async (base) => {
        const entry = await A.find(newMember.guild, AE.MemberUpdate, (e) => e.targetId === newMember.id && A.changed(e, 'communication_disabled_until'), { tries: 1 });
        return base(muteAfter ? COLORS.delete : COLORS.create)
          .setTitle(muteAfter ? 'Тайм-аут выдан' : 'Тайм-аут снят')
          .setDescription(who)
          .addFields([...(muteAfter ? [{ name: 'До', value: ts(newMember.communicationDisabledUntil), inline: true }] : []), ...A.actorFields(entry, 'Модератор')]);
      });
    }
  }
});

// ============================== Punishments done by hand in Discord ==============================
for (const [event, action, title, color] of [
  ['guildBanAdd', 'ban', '🔨 Участник заблокирован', COLORS.delete],
  ['guildBanRemove', 'unban', '♻️ Участник разблокирован', COLORS.create]
]) {
  on(event, async (ban) => {
    const guildId = ban.guild.id;
    if (!(await L.isOn(guildId, 'punishments'))) return;
    await sleep(1500);
    if (L.wasReported(guildId, ban.user.id, action)) return;
    await L.log(guildId, 'punishments', async (base) => {
      const entry = await A.find(ban.guild, action === 'ban' ? AE.MemberBanAdd : AE.MemberBanRemove, (e) => e.targetId === ban.user.id, { tries: 1 });
      const e = base(color).setTitle(title).setDescription(`${user(ban.user.id)} (${clip(ban.user.username, 60)})`);
      e.addFields(...A.actorFields(entry, 'Модератор'));
      if (!entry?.reason && ban.reason) e.addFields({ name: 'Причина', value: clip(ban.reason, 1000) });
      return e;
    });
  });
}

// ============================== Voice ==============================
on('voiceStateUpdate', async (oldState, newState) => {
  const guildId = (newState.guild || oldState.guild).id;
  if (!(await L.isOn(guildId, 'voice'))) return;
  const id = newState.id;
  const vcfg = await L.getConfig(guildId);
  const vMember = newState.member || oldState.member;
  if (L.skipped(vcfg, { member: vMember, isBot: vMember?.user?.bot }) || (L.skipped(vcfg, { channelId: oldState.channelId || newState.channelId }) && L.skipped(vcfg, { channelId: newState.channelId || oldState.channelId }))) return;
  const who = `${user(id)} (${clip((newState.member || oldState.member)?.user?.username || '—', 60)})`;
  const make = (color, title, fields = []) => L.log(guildId, 'voice', (base) => base(color).setTitle(title).setDescription(who).addFields(fields));
  // A moderator muting somebody: the audit log says who.
  const makeBy = (color, title, fields, key) => L.log(guildId, 'voice', async (base) => {
    const entry = await A.find(newState.guild || oldState.guild, AE.MemberUpdate, (e) => e.targetId === id && A.changed(e, key), { tries: 1 });
    return base(color).setTitle(title).setDescription(who).addFields([...fields, ...A.actorFields(entry, 'Модератор')]);
  });

  if (oldState.channelId !== newState.channelId) {
    if (!oldState.channelId) return void (await make(COLORS.create, '🔊 Вход в голосовой канал', [{ name: 'Канал', value: `<#${newState.channelId}>`, inline: true }]));
    if (!newState.channelId) return void (await make(COLORS.delete, '🔇 Выход из голосового канала', [{ name: 'Канал', value: `<#${oldState.channelId}>`, inline: true }]));
    return void (await make(COLORS.voice, '🔀 Перемещение между каналами', [
      { name: 'Из', value: `<#${oldState.channelId}>`, inline: true },
      { name: 'В', value: `<#${newState.channelId}>`, inline: true }
    ]));
  }
  const channel = [{ name: 'Канал', value: `<#${newState.channelId}>`, inline: true }];
  if (oldState.serverMute !== newState.serverMute) await makeBy(COLORS.voice, newState.serverMute ? '🎙️ Серверное отключение микрофона' : '🎙️ Микрофон включён модератором', channel, 'mute');
  if (oldState.serverDeaf !== newState.serverDeaf) await makeBy(COLORS.voice, newState.serverDeaf ? '🎧 Серверное отключение звука' : '🎧 Звук включён модератором', channel, 'deaf');
  if (oldState.streaming !== newState.streaming) await make(COLORS.voice, newState.streaming ? '🖥️ Начата трансляция экрана' : '🖥️ Трансляция экрана остановлена', channel);
  if (oldState.selfVideo !== newState.selfVideo) await make(COLORS.voice, newState.selfVideo ? '📷 Включена камера' : '📷 Камера выключена', channel);
});

// ============================== Channels (text -> "channels", voice -> "voice") ==============================
on('channelCreate', async (channel) => {
  const key = catOf(channel.type);
  if (!key || !channel.guild) return;
  if (key === 'voice') {
    await sleep(1500);
    if (await isTempRoom(channel.id)) return;
  }
  await L.log(channel.guild.id, key, async (base) => {
    const entry = await A.find(channel.guild, AE.ChannelCreate, (e) => e.targetId === channel.id);
    return base(COLORS.create).setTitle(`${channelKind(channel.type)} создан`).addFields({ name: 'Канал', value: `<#${channel.id}> (${clip(channel.name, 80)})`, inline: true }, ...(channel.parentId ? [{ name: 'Категория', value: `<#${channel.parentId}>`, inline: true }] : []), ...A.actorFields(entry, 'Создал'));
  });
});

on('channelDelete', async (channel) => {
  const key = catOf(channel.type);
  if (!key || !channel.guild) return;
  if (key === 'voice' && (await isTempRoom(channel.id))) return tempRooms.delete(channel.id);
  await L.log(channel.guild.id, key, async (base) => {
    const entry = await A.find(channel.guild, AE.ChannelDelete, (e) => e.targetId === channel.id);
    return base(COLORS.delete).setTitle(`${channelKind(channel.type)} удалён`).addFields({ name: 'Название', value: clip(channel.name, 100), inline: true }, ...A.actorFields(entry, 'Удалил'));
  });
});

on('channelUpdate', async (oldChannel, newChannel) => {
  const key = catOf(newChannel.type);
  if (!key || !newChannel.guild) return;
  if (key === 'voice' && (await isTempRoom(newChannel.id))) return;
  const lines = [];
  if (oldChannel.name !== newChannel.name) lines.push(['Название', `${clip(oldChannel.name, 100)} → ${clip(newChannel.name, 100)}`]);
  if ((oldChannel.topic || '') !== (newChannel.topic || '')) lines.push(['Описание', `${clip(oldChannel.topic || 'нет', 400)} → ${clip(newChannel.topic || 'нет', 400)}`]);
  if (oldChannel.nsfw !== newChannel.nsfw) lines.push(['Возрастное ограничение', newChannel.nsfw ? 'включено' : 'выключено']);
  if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) lines.push(['Медленный режим', `${oldChannel.rateLimitPerUser || 0} с → ${newChannel.rateLimitPerUser || 0} с`]);
  if (oldChannel.bitrate !== newChannel.bitrate) lines.push(['Битрейт', `${Math.round((oldChannel.bitrate || 0) / 1000)} → ${Math.round((newChannel.bitrate || 0) / 1000)} кбит/с`]);
  if (oldChannel.userLimit !== newChannel.userLimit) lines.push(['Лимит участников', `${oldChannel.userLimit || 'без лимита'} → ${newChannel.userLimit || 'без лимита'}`]);
  if (oldChannel.parentId !== newChannel.parentId) lines.push(['Категория', `${oldChannel.parentId ? `<#${oldChannel.parentId}>` : 'нет'} → ${newChannel.parentId ? `<#${newChannel.parentId}>` : 'нет'}`]);
  const overwrites = overwriteChanges(oldChannel.permissionOverwrites.cache, newChannel.permissionOverwrites.cache);
  if (overwrites.length) lines.push(['Права доступа', clip(overwrites.join('\n'), 1000)]);
  if (!lines.length) return; // a plain re-ordering is not worth a log line
  await L.log(newChannel.guild.id, key, async (base) => {
    const entry = await A.find(newChannel.guild, [AE.ChannelUpdate, AE.ChannelOverwriteCreate, AE.ChannelOverwriteUpdate, AE.ChannelOverwriteDelete], (e) => e.targetId === newChannel.id);
    return base(COLORS.edit)
      .setTitle(`${channelKind(newChannel.type)} изменён`)
      .setDescription(`<#${newChannel.id}>`)
      .addFields([...lines.slice(0, 20).map(([name, value]) => ({ name, value: clip(value, 1000) })), ...A.actorFields(entry, 'Изменил')]);
  });
});

// ============================== Roles ==============================
on('roleCreate', async (role) => {
  await L.log(role.guild.id, 'roles', async (base) => {
    const entry = await A.find(role.guild, AE.RoleCreate, (e) => e.targetId === role.id);
    return base(COLORS.create).setTitle('Роль создана').setDescription(`<@&${role.id}> (${clip(role.name, 80)})`).addFields(...A.actorFields(entry, 'Создал'));
  });
});

on('roleDelete', async (role) => {
  await L.log(role.guild.id, 'roles', async (base) => {
    const entry = await A.find(role.guild, AE.RoleDelete, (e) => e.targetId === role.id);
    return base(COLORS.delete).setTitle('Роль удалена').setDescription(`**${clip(role.name, 100)}**`).addFields({ name: 'Цвет', value: role.hexColor, inline: true }, ...A.actorFields(entry, 'Удалил'));
  });
});

on('roleUpdate', async (oldRole, newRole) => {
  const lines = [];
  if (oldRole.name !== newRole.name) lines.push(['Название', `${clip(oldRole.name, 100)} → ${clip(newRole.name, 100)}`]);
  if (oldRole.color !== newRole.color) lines.push(['Цвет', `${oldRole.hexColor} → ${newRole.hexColor}`]);
  if (oldRole.hoist !== newRole.hoist) lines.push(['Отдельно в списке', newRole.hoist ? 'включено' : 'выключено']);
  if (oldRole.mentionable !== newRole.mentionable) lines.push(['Упоминание всеми', newRole.mentionable ? 'включено' : 'выключено']);
  const gained = oldRole.permissions.missing(newRole.permissions); // flags the new role has and the old one lacked
  const lost = newRole.permissions.missing(oldRole.permissions); // flags the old role had and the new one lacks
  if (gained.length) lines.push(['Права добавлены', perms.list(gained, 15)]);
  if (lost.length) lines.push(['Права убраны', perms.list(lost, 15)]);
  if (!lines.length) return; // position changes only
  await L.log(newRole.guild.id, 'roles', async (base) => {
    const entry = await A.find(newRole.guild, AE.RoleUpdate, (e) => e.targetId === newRole.id);
    return base(COLORS.edit).setTitle('Роль изменена').setDescription(`<@&${newRole.id}>`).addFields([...lines.map(([name, value]) => ({ name, value: clip(value, 1000) })), ...A.actorFields(entry, 'Изменил')]);
  });
});

// ============================== Server ==============================
on('guildUpdate', async (oldGuild, newGuild) => {
  const lines = [];
  if (oldGuild.name !== newGuild.name) lines.push(['Название', `${clip(oldGuild.name, 100)} → ${clip(newGuild.name, 100)}`]);
  if (oldGuild.icon !== newGuild.icon) lines.push(['Иконка', 'изменена']);
  if (oldGuild.banner !== newGuild.banner) lines.push(['Баннер', 'изменён']);
  if (oldGuild.splash !== newGuild.splash) lines.push(['Фон приглашений', 'изменён']);
  if ((oldGuild.description || '') !== (newGuild.description || '')) lines.push(['Описание', `${clip(oldGuild.description || 'нет', 400)} → ${clip(newGuild.description || 'нет', 400)}`]);
  if (oldGuild.verificationLevel !== newGuild.verificationLevel) lines.push(['Уровень проверки', `${oldGuild.verificationLevel} → ${newGuild.verificationLevel}`]);
  if (oldGuild.afkChannelId !== newGuild.afkChannelId) lines.push(['AFK-канал', newGuild.afkChannelId ? `<#${newGuild.afkChannelId}>` : 'нет']);
  if (oldGuild.systemChannelId !== newGuild.systemChannelId) lines.push(['Системный канал', newGuild.systemChannelId ? `<#${newGuild.systemChannelId}>` : 'нет']);
  if (oldGuild.vanityURLCode !== newGuild.vanityURLCode) lines.push(['Короткая ссылка', newGuild.vanityURLCode || 'нет']);
  if (oldGuild.ownerId !== newGuild.ownerId) lines.push(['Владелец', user(newGuild.ownerId)]);
  if (oldGuild.premiumTier !== newGuild.premiumTier) lines.push(['Уровень буста', `${oldGuild.premiumTier} → ${newGuild.premiumTier}`]);
  if (!lines.length) return;
  await L.log(newGuild.id, 'server', async (base) => {
    const entry = await A.find(newGuild, AE.GuildUpdate, () => true);
    return base(COLORS.edit).setTitle('Сервер изменён').addFields([...lines.map(([name, value]) => ({ name, value: clip(value, 1000) })), ...A.actorFields(entry, 'Изменил')]);
  });
});

for (const [event, title, color, type, label] of [
  ['emojiCreate', '😀 Эмодзи добавлено', COLORS.create, AE.EmojiCreate, 'Добавил'],
  ['emojiDelete', '😶 Эмодзи удалено', COLORS.delete, AE.EmojiDelete, 'Удалил'],
  ['stickerCreate', '🏷️ Стикер добавлен', COLORS.create, AE.StickerCreate, 'Добавил'],
  ['stickerDelete', '🏷️ Стикер удалён', COLORS.delete, AE.StickerDelete, 'Удалил']
]) {
  on(event, async (item) => {
    await L.log(item.guild.id, 'server', async (base) => {
      const entry = await A.find(item.guild, type, (e) => e.targetId === item.id);
      const e = base(color).setTitle(title).setDescription(`**${clip(item.name, 80)}**`).addFields(...A.actorFields(entry, label));
      if (event.startsWith('emoji') && event.endsWith('Create')) e.setThumbnail(item.imageURL?.() || null);
      return e;
    });
  });
}
for (const [event, kind, type] of [['emojiUpdate', 'Эмодзи', AE.EmojiUpdate], ['stickerUpdate', 'Стикер', AE.StickerUpdate]]) {
  on(event, async (oldItem, newItem) => {
    if (oldItem.name === newItem.name) return;
    await L.log(newItem.guild.id, 'server', async (base) => {
      const entry = await A.find(newItem.guild, type, (e) => e.targetId === newItem.id);
      return base(COLORS.edit).setTitle(`${kind} переименован`).setDescription(`${clip(oldItem.name, 80)} → ${clip(newItem.name, 80)}`).addFields(...A.actorFields(entry, 'Изменил'));
    });
  });
}

const eventLine = (ev) => [{ name: 'Событие', value: clip(ev.name, 200), inline: true }, ...(ev.scheduledStartTimestamp ? [{ name: 'Начало', value: ts(ev.scheduledStartTimestamp), inline: true }] : [])];
on('guildScheduledEventCreate', async (ev) => {
  await L.log(ev.guildId, 'server', (base) => base(COLORS.create).setTitle('Создано событие').addFields([...eventLine(ev), ...(ev.creatorId ? [{ name: 'Создатель', value: user(ev.creatorId), inline: true }] : [])]));
});
on('guildScheduledEventDelete', async (ev) => {
  await L.log(ev.guildId, 'server', async (base) => {
    const entry = await A.find(ev.guild, AE.GuildScheduledEventDelete, (e) => e.targetId === ev.id);
    return base(COLORS.delete).setTitle('Событие удалено').addFields([...eventLine(ev), ...A.actorFields(entry, 'Удалил')]);
  });
});
on('guildScheduledEventUpdate', async (oldEv, ev) => {
  const status = { 1: 'запланировано', 2: 'началось', 3: 'завершено', 4: 'отменено' };
  const changes = [];
  if (oldEv && oldEv.status !== ev.status) changes.push({ name: 'Статус', value: status[ev.status] || String(ev.status), inline: true });
  if (oldEv && oldEv.name !== ev.name) changes.push({ name: 'Новое название', value: clip(ev.name, 200), inline: true });
  if (!oldEv) changes.push({ name: 'Статус', value: status[ev.status] || String(ev.status), inline: true });
  await L.log(ev.guildId, 'server', async (base) => {
    const entry = await A.find(ev.guild, AE.GuildScheduledEventUpdate, (e) => e.targetId === ev.id);
    return base(COLORS.edit).setTitle('Событие изменено').addFields([...eventLine(ev), ...changes, ...A.actorFields(entry, 'Изменил')]);
  });
});

// ============================== Invites, webhooks, integrations ("server") ==============================
on('inviteCreate', async (invite) => {
  if (!invite.guild) return;
  invites.onCreate(invite);
  await L.log(invite.guild.id, 'server', (base) => base(COLORS.create).setTitle('Создано приглашение')
    .setDescription(`discord.gg/${invite.code}`)
    .addFields(
      { name: 'Создал', value: user(invite.inviterId || invite.inviter?.id), inline: true },
      ...(invite.channelId ? [{ name: 'Канал', value: `<#${invite.channelId}>`, inline: true }] : []),
      { name: 'Использований', value: invite.maxUses ? `не больше ${invite.maxUses} входов` : 'без ограничений', inline: true },
      { name: 'Срок', value: invite.maxAge ? `действует до ${ts(Date.now() + invite.maxAge * 1000)}` : 'бессрочно', inline: true },
      ...(invite.temporary ? [{ name: 'Временное участие', value: 'да: выйдя из голосового, участник будет удалён с сервера', inline: true }] : [])
    ));
});
on('inviteDelete', async (invite) => {
  if (!invite.guild) return;
  const info = invites.onDelete(invite);
  await L.log(invite.guild.id, 'server', async (base) => {
    const entry = await A.find(invite.guild, AE.InviteDelete, (e) => (e.changes || []).some((c) => c.key === 'code' && (c.old === invite.code || c.new === invite.code)) || e.target?.code === invite.code, { wait: 800 });
    const expired = !entry && info && ((info.expiresTimestamp && info.expiresTimestamp <= Date.now() + 5000) || (info.maxUses && info.uses >= info.maxUses));
    return base(COLORS.delete).setTitle('Приглашение удалено').setDescription(`discord.gg/${invite.code}`)
      .addFields(
        ...(info?.inviterId ? [{ name: 'Создал', value: user(info.inviterId), inline: true }] : []),
        ...(info ? [{ name: 'Использовано', value: `${info.uses}${info.maxUses ? ` из ${info.maxUses}` : ''}`, inline: true }] : []),
        ...(entry ? A.actorFields(entry, 'Удалил') : [{ name: 'Удалил', value: expired ? 'никто: закончился срок или использования' : 'неизвестно', inline: true }])
      );
  });
});

const WEBHOOK = { [AE.WebhookCreate]: ['Вебхук создан', COLORS.create, 'Создал'], [AE.WebhookUpdate]: ['Вебхук изменён', COLORS.edit, 'Изменил'], [AE.WebhookDelete]: ['Вебхук удалён', COLORS.delete, 'Удалил'] };
const changeOf = (entry, key) => (entry?.changes || []).find((c) => c.key === key);
on('webhooksUpdate', async (channel) => {
  if (!channel?.guild) return;
  const guild = channel.guild;
  await L.log(guild.id, 'server', async (base) => {
    const touches = (e) => [e.target?.channelId, e.target?.channel_id, changeOf(e, 'channel_id')?.old, changeOf(e, 'channel_id')?.new].includes(channel.id);
    const entry = await A.find(guild, [AE.WebhookCreate, AE.WebhookUpdate, AE.WebhookDelete], touches, { wait: 800 });
    if (!entry) return null;
    const cfg = await L.getConfig(guild.id);
    const hookId = entry.targetId || entry.target?.id;
    if (cfg?.archive?.server && hookId && hookId !== cfg.webhookId) {
      const card = await require('../modules/archive').mirror(guild.id, cfg.archive.server, {
        title: WEBHOOK[entry.action][0], description: 'ID ' + hookId + ' · <#' + channel.id + '>'
      });
      if (card?.url) await require('../utils/records').set(guild.id, 'webhookCard', hookId, { url: card.url });
    }
    if (entry.executorId === guild.client.user?.id) return null;
    const [title, color, label] = WEBHOOK[entry.action];
    const name = changeOf(entry, 'name')?.new ?? changeOf(entry, 'name')?.old ?? entry.target?.name ?? 'без названия';
    const fields = [{ name: 'Вебхук', value: clip(name, 80), inline: true }, { name: 'Канал', value: `<#${channel.id}>`, inline: true }];
    if (entry.action === AE.WebhookUpdate) {
      const nm = changeOf(entry, 'name'); const ch = changeOf(entry, 'channel_id');
      if (nm?.old && nm?.new) fields.push({ name: 'Название', value: `${clip(nm.old, 60)} → ${clip(nm.new, 60)}` });
      if (ch?.old && ch?.new) fields.push({ name: 'Перенесён', value: `<#${ch.old}> → <#${ch.new}>` });
      if (changeOf(entry, 'avatar_hash')) fields.push({ name: 'Аватар', value: 'изменён', inline: true });
    }
    return base(color).setTitle(title).addFields(...fields, ...A.actorFields(entry, label));
  });
});

const INTEGRATION = { [AE.IntegrationCreate]: ['Добавлена интеграция', COLORS.create, 'Добавил'], [AE.IntegrationUpdate]: ['Интеграция изменена', COLORS.edit, 'Изменил'], [AE.IntegrationDelete]: ['Удалена интеграция', COLORS.delete, 'Удалил'] };
const INTEGRATION_KIND = { discord: 'приложение (бот)', twitch: 'Twitch', youtube: 'YouTube', guild_subscription: 'подписки сервера' };
on('guildIntegrationsUpdate', async (guild) => {
  if (!guild) return;
  await L.log(guild.id, 'server', async (base) => {
    const entry = await A.find(guild, [AE.IntegrationCreate, AE.IntegrationUpdate, AE.IntegrationDelete], () => true, { wait: 800 });
    if (!entry) return null;
    const [title, color, label] = INTEGRATION[entry.action];
    const name = changeOf(entry, 'name')?.new ?? changeOf(entry, 'name')?.old ?? entry.target?.name ?? 'без названия';
    const kind = changeOf(entry, 'type')?.new ?? changeOf(entry, 'type')?.old ?? entry.target?.type;
    return base(color).setTitle(title).addFields({ name: 'Название', value: clip(name, 80), inline: true }, ...(kind ? [{ name: 'Тип', value: INTEGRATION_KIND[kind] || String(kind), inline: true }] : []), ...A.actorFields(entry, label));
  });
});

// ============================== Threads and forum posts ("channels") ==============================
const FORUMS = new Set([ChannelType.GuildForum, ChannelType.GuildMedia]);
const threadKind = (t) => (FORUMS.has(t.parent?.type) ? 'Пост форума' : t.type === ChannelType.PrivateThread ? 'Приватная ветка' : 'Ветка');
const threadIgnored = async (thread) => {
  const cfg = await L.getConfig(thread.guild.id);
  if (!cfg) return true;
  if (cfg.threadIds.has(thread.id) || (cfg.forumId && thread.parentId === cfg.forumId)) return true; // the log forum itself
  return L.skipped(cfg, { channelId: thread.id, parentId: thread.parentId });
};
const threadFields = (t) => [{ name: threadKind(t), value: `<#${t.id}> (${clip(t.name, 80)})`, inline: true }, ...(t.parentId ? [{ name: 'Канал', value: `<#${t.parentId}>`, inline: true }] : [])];
// a post and a branch are feminine and masculine in Russian: «создан» / «создана»
const made = (t, m, f) => (FORUMS.has(t.parent?.type) ? m : f);
on('threadCreate', async (thread, newlyCreated) => {
  if (!newlyCreated || !thread.guild || (await threadIgnored(thread))) return;
  await L.log(thread.guild.id, 'channels', (base) => base(COLORS.create).setTitle(`${threadKind(thread)} ${made(thread, 'создан', 'создана')}`)
    .addFields(...threadFields(thread), ...(thread.ownerId ? [{ name: 'Автор', value: user(thread.ownerId), inline: true }] : [])));
});
on('threadDelete', async (thread) => {
  if (!thread.guild || (await threadIgnored(thread))) return;
  await L.log(thread.guild.id, 'channels', async (base) => {
    const entry = await A.find(thread.guild, AE.ThreadDelete, (e) => e.targetId === thread.id);
    return base(COLORS.delete).setTitle(`${threadKind(thread)} ${made(thread, 'удалён', 'удалена')}`)
      .addFields({ name: 'Название', value: clip(thread.name, 100), inline: true }, ...(thread.parentId ? [{ name: 'Канал', value: `<#${thread.parentId}>`, inline: true }] : []), ...(thread.ownerId ? [{ name: 'Автор', value: user(thread.ownerId), inline: true }] : []), ...A.actorFields(entry, 'Удалил'));
  });
});
on('threadUpdate', async (oldThread, thread) => {
  if (!thread.guild || !oldThread) return;
  const archived = oldThread.archived !== thread.archived; const locked = oldThread.locked !== thread.locked; const renamed = oldThread.name !== thread.name;
  if (!archived && !locked && !renamed) return;
  if (await threadIgnored(thread)) return;
  await L.log(thread.guild.id, 'channels', async (base) => {
    const entry = await A.find(thread.guild, AE.ThreadUpdate, (e) => e.targetId === thread.id, { wait: 500 });
    // archived or opened by Discord itself (inactivity, a new message) — not an action of anyone: not logged
    if ((archived || locked) && !renamed && !entry) return null;
    const what = [];
    if (locked) what.push(thread.locked ? made(thread, 'закрыт', 'закрыта') : made(thread, 'открыт', 'открыта'));
    if (archived && entry) what.push(thread.archived ? made(thread, 'архивирован', 'архивирована') : made(thread, 'возвращён из архива', 'возвращена из архива'));
    if (renamed) what.push(made(thread, 'переименован', 'переименована'));
    const e = base(thread.archived || thread.locked ? COLORS.delete : COLORS.edit).setTitle(`${threadKind(thread)} ${what.join(', ')}`).addFields(...threadFields(thread));
    if (renamed) e.addFields({ name: 'Было', value: clip(oldThread.name, 100), inline: true }, { name: 'Стало', value: clip(thread.name, 100), inline: true });
    return e.addFields(...A.actorFields(entry, 'Изменил'));
  });
});

// ============================== Member cache ==============================
// A role / nickname / avatar change can only be compared with the old state when the member is cached.
// After a restart the cache is empty, so members are loaded once for every guild that has the log forum.
const loaded = new Set();
// Loading every member of a server is heavy: it is done only on servers up to MEMBERS_CAP members (above that the bot keeps
// only the members it meets, and the logs and the restore of roles work for them), and a failed load is not repeated every
// minute — it waits, longer after each failure (5 min, 10, 20 … up to 6 h).
const MEMBERS_CAP = 25_000;
const failures = new Map(); // guildId -> { n, until }
const primed = new Set(); // servers whose invites are read (once; then inviteCreate / inviteDelete keep them)
function primeInvites(guild) {
  if (primed.has(guild.id)) return;
  primed.add(guild.id);
  invites.prime(guild).then((ok) => { if (!ok) setTimeout(() => primed.delete(guild.id), 30 * 60_000).unref?.(); }).catch(() => primed.delete(guild.id));
}
async function loadMembersForLogs(client) {
  for (const guild of client.guilds.cache.values()) {
    if (!primed.has(guild.id) && (await L.isOn(guild.id, 'members'))) primeInvites(guild); // which invite a member came by
    if (loaded.has(guild.id)) continue;
    const f = failures.get(guild.id);
    if (f && Date.now() < f.until) continue;
    if ((guild.memberCount || 0) > MEMBERS_CAP) continue;
    // Also where "restore roles on return" is on: a member the bot has not seen since its restart leaves as a bare id,
    // without roles, and nothing could be saved for him.
    const s = await require('../modules/leveling').getOrCreateSettings(guild.id).catch(() => null);
    const restore = !s || (s.restoreOnRejoin !== false && s.restoreOnRejoin !== 0);
    if (!restore && !(await L.getConfig(guild.id))) continue;
    loaded.add(guild.id);
    await guild.members.fetch({ time: 120_000 }).then(() => failures.delete(guild.id)).catch((err) => {
      loaded.delete(guild.id);
      const n = (failures.get(guild.id)?.n || 0) + 1;
      failures.set(guild.id, { n, until: Date.now() + Math.min(6 * 3600_000, 5 * 60_000 * 2 ** (n - 1)) });
      logger.warn(`Log: could not load members of ${guild.id} (try ${n}): ${err?.message || err}`);
    });
  }
}
handlers.push({
  name: 'clientReady',
  once: true,
  execute: safe('clientReady', async (client) => {
    L.setAvatar(client.user?.displayAvatarURL?.({ extension: 'png', size: 256 })); // the webhook posts with the bot's avatar
    const { oneAtATime, registerStopHook } = require('../utils/scheduler');
    const load = oneAtATime(() => loadMembersForLogs(client), (err) => logger.warn(`Log members: ${err.message}`));
    // A forum connected later in the panel is picked up here (the panel is another process).
    const timer = setInterval(load, 60_000);
    timer.unref?.();
    registerStopHook('log-members', () => clearInterval(timer));
    await load();
  })
});
handlers.push({ name: 'guildCreate', execute: safe('guildCreate', async (guild) => loadMembersForLogs(guild.client)) });
handlers.push({ name: 'guildDelete', execute: safe('guildDelete', async (guild) => { invites.forgetGuild(guild.id); primed.delete(guild.id); }) });

module.exports = handlers;
module.exports.loadMembersForLogs = loadMembersForLogs;
module.exports.tempRooms = tempRooms;
