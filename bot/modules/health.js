// «Здоровье сервера»: what of the bot's settings cannot work on this server right now, and how to fix it.
//   · Channels chosen in the settings: still there, and the bot can see and write in them (a forum: open threads; a category of
//     tickets or rooms: create channels and set their rights; the channel that creates rooms: connect and move members).
//   · Roles the bot gives (punishments, levels, the shop, voice roles, the autorole): still there, not managed
//     by an integration and below the bot's highest role.
//   · The server-wide rights the switched-on modules need.
// Each problem: { key, level: 'bad' | 'warn', area, text, steps, fix, href }. fix is what the bot can do itself (give itself
// the missing rights in a channel, forget a deleted channel or role) — or null, then steps tell what a person does.
//   · Roles with rights to break the server (bans, channels, roles…) that stand at or above the bot's role: the bot cannot
//     punish their members, so against them the protection can only lock the server down (stage 1, step S6, DEC-11).
// The same list in the panel («Обзор») and in /diagnostics; the roles out of reach also in /setup and «Быстрая настройка».
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');
const permNames = require('../utils/permissionNames');
const { isEnabled } = require('../utils/features');

const SEND = ['ViewChannel', 'SendMessages', 'EmbedLinks'];
const SEND_FILES = [...SEND, 'AttachFiles'];
// field, module (null: always), what it is, the rights, the page of the panel
const CHANNELS = [
  ['modLogChannelId', 'moderation', 'Журнал наказаний', SEND, 'moderation-settings'],
  ['reportChannelId', 'report', 'Канал жалоб', SEND, 'moderation-reports'],
  ['appealsChannelId', 'moderation', 'Канал апелляций', SEND, 'moderation-appeals'],
  ['levelUpChannelId', 'leveling', 'Сообщения о новом уровне', SEND_FILES, 'leveling'],
  ['logForumChannelId', 'logs', 'Форум логов', ['ViewChannel', 'SendMessages', 'SendMessagesInThreads', 'EmbedLinks', 'ManageThreads'], 'logs'],
  ['welcomeChannelId', 'welcome', 'Канал приветствий', SEND_FILES, 'welcome'],
  ['leaveChannelId', 'welcome', 'Канал прощаний', SEND_FILES, 'welcome'],
  ['shopLogChannelId', 'shop', 'Журнал магазина', SEND, 'shop'],
  ['economyEventsChannelId', 'economy', 'События экономики', SEND, 'economy'],
  ['achievementsChannelId', 'achievements', 'Канал достижений', SEND_FILES, 'achievements-settings'],
  ['ticketCategoryId', 'tickets', 'Категория обращений', ['ViewChannel', 'ManageChannels', 'ManageRoles', 'SendMessages', 'EmbedLinks'], 'tickets'],
  ['ticketLogChannelId', 'tickets', 'Журнал обращений', SEND_FILES, 'tickets'],
  ['tempVoiceJoinChannelId', 'tempVoice', 'Канал создания комнат', ['ViewChannel', 'Connect', 'MoveMembers'], 'temp-voice-settings'],
  ['tempVoiceCategoryId', 'tempVoice', 'Категория комнат', ['ViewChannel', 'ManageChannels', 'ManageRoles', 'MoveMembers', 'Connect'], 'temp-voice-settings'],
  ['tempVoicePanelChannelId', 'tempVoice', 'Канал панели комнат', SEND, 'temp-voice-panel'],
  ['panelAuditChannelId', null, 'Журнал панели', SEND, 'access'],
  ['updatesChannelId', null, 'Новости бота', SEND, 'changelog'],
  ['webhookPanelChannelId', 'webhooks', 'Канал панели вебхуков', ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ManageWebhooks'], 'webhooks']
];
// the server-wide rights of a switched-on module
const GUILD_PERMS = [
  ['moderation', ['ModerateMembers', 'KickMembers', 'BanMembers', 'ManageRoles']],
  ['automod', ['ManageMessages', 'ModerateMembers']],
  ['tempVoice', ['ManageChannels', 'MoveMembers']],
  ['logs', ['ViewAuditLog']],
  ['leveling', ['ManageRoles']],
  ['shop', ['ManageRoles']],
  ['voiceRoles', ['ManageRoles']]
];
const AREA = { moderation: 'Наказания', report: 'Жалобы', leveling: 'Уровни', logs: 'Логи', welcome: 'Приветствие', shop: 'Магазин', economy: 'Экономика', achievements: 'Достижения',
  tickets: 'Обращения', tempVoice: 'Голосовые комнаты', webhooks: 'Вебхуки', automod: 'Автомодерация', voiceRoles: 'Голосовые роли', bot: 'Бот' };

// rights that let a member break the server or punish others: a role with any of them out of the bot's reach matters
const STAFF_PERMS = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers', 'ModerateMembers'];

const has = (perms, name) => { try { return Boolean(perms?.has(P[name])); } catch { return false; } };
const on = (settings, key) => !key || isEnabled(settings, key);

/** The roles the bot gives, with where each comes from: [{ roleId, source, area, href, field? }]. */
async function rolesInUse(guildId, settings) {
  const db = require('../../db');
  const out = [];
  if (on(settings, 'moderation')) {
    const mod = require('../utils/moduleConfig').read(settings, 'mod');
    for (const r of mod.punishRoles || []) if (r.roleId) out.push({ roleId: r.roleId, source: `Наказание «${r.label}»`, area: 'moderation', href: 'moderation-settings' });
  }
  if (settings?.autoRoleId && on(settings, 'welcome')) out.push({ roleId: settings.autoRoleId, source: 'Автороль новичков', area: 'welcome', href: 'welcome', field: 'autoRoleId' });
  const rows = async (model, where, area, source, href) => {
    if (!on(settings, area) || !db[model]) return;
    const list = await db[model].findAll({ where: { guildId, ...where }, attributes: ['roleId'], raw: true }).catch(() => []);
    for (const r of list) if (r.roleId) out.push({ roleId: r.roleId, source, area, href });
  };
  await rows('LevelRole', {}, 'leveling', 'Роль за уровень', 'leveling');
  await rows('ShopItem', { type: 'role' }, 'shop', 'Товар магазина', 'shop');
  await rows('VoiceRole', {}, 'voiceRoles', 'Голосовая роль', 'temp-voice-roles');
  return out;
}

/**
 * The problems of a server. guild: a discord.js Guild with its caches (the bot's member, roles, channels).
 * Returns { items, bad, warn, checked }.
 */
async function inspect(guild, settings) {
  const items = [];
  const me = guild.members?.me;
  const meId = me?.id || guild.client?.user?.id;
  const add = (o) => items.push({ fix: null, steps: null, href: null, ...o });
  const guildPerms = me?.permissions;
  const admin = has(guildPerms, 'Administrator');
  let checked = 0;

  // ---- the server-wide rights ----
  const missingGuild = new Map(); // right -> areas
  for (const [key, perms] of GUILD_PERMS) {
    if (!on(settings, key) || admin) continue;
    for (const p of perms) { checked++; if (!has(guildPerms, p)) missingGuild.set(p, [...(missingGuild.get(p) || []), key]); }
  }
  if (missingGuild.size) { // one line for all of them: which rights, and what each is for
    const parts = [...missingGuild].map(([p, areas]) => `«${permNames.name(p)}» (${[...new Set(areas.map((a) => AREA[a] || a))].join(', ')})`);
    add({ key: 'perm:server', level: 'warn', area: 'Права бота', text: `На сервере у бота нет прав: ${parts.join(', ')}.`, perms: [...missingGuild.keys()],
      steps: 'Настройки сервера → Роли → роль бота: включите эти права. Или пригласите бота заново по ссылке со всеми правами.', invite: true });
  }

  // ---- channels ----
  for (const [field, key, title, perms, href] of CHANNELS) {
    const id = settings?.[field];
    if (!id || !on(settings, key)) continue;
    checked++;
    const ch = guild.channels?.cache?.get(String(id));
    const area = AREA[key] || 'Бот';
    if (!ch) {
      add({ key: `ch:${field}`, level: 'bad', area, text: `${title}: канал удалён или бот его не видит.`, steps: 'Выберите другой канал в настройках модуля.', fix: { type: 'clear', field }, href });
      continue;
    }
    // a forum, a category: the rights of the kind
    const need = ch.type === ChannelType.GuildCategory ? perms.filter((p) => !['SendMessages', 'EmbedLinks', 'AttachFiles'].includes(p)) : perms;
    let have = null;
    try { have = ch.permissionsFor?.(me || meId); } catch { have = null; }
    const missing = have ? [...new Set(need)].filter((p) => !has(have, p)) : [];
    if (missing.length) {
      add({ key: `ch:${field}`, level: 'bad', area, text: `${title} (<#${ch.id}>): не хватает прав — ${permNames.list(missing)}.`,
        steps: `Настройки канала → Права → добавьте роль бота и разрешите: ${permNames.list(missing)}.`, fix: { type: 'allow', channelId: ch.id, perms: missing }, href, channelId: ch.id, channelName: ch.name });
    }
  }

  // ---- roles ----
  const botTop = me?.roles?.highest?.position ?? 0;
  const seen = new Set();
  for (const r of await rolesInUse(guild.id, settings)) {
    const k = `${r.roleId}:${r.source}`;
    if (seen.has(k)) continue; seen.add(k);
    checked++;
    const role = guild.roles?.cache?.get(String(r.roleId));
    const area = AREA[r.area] || 'Бот';
    if (!role) {
      add({ key: `role:${r.roleId}`, level: 'bad', area, text: `${r.source}: роль удалена.`, steps: 'Выберите другую роль или уберите эту запись в настройках.', fix: r.field ? { type: 'clear', field: r.field } : null, href: r.href });
    } else if (role.managed) {
      add({ key: `role:${r.roleId}`, level: 'warn', area, text: `${r.source}: роль «${role.name}» управляется интеграцией — бот не может её выдать.`, steps: 'Выберите обычную роль сервера.', href: r.href, roleId: role.id });
    } else if (role.position >= botTop) {
      add({ key: `role:${r.roleId}`, level: 'bad', area, text: `${r.source}: роль «${role.name}» выше роли бота — бот не сможет её выдать или снять.`,
        steps: `Настройки сервера → Роли: перетащите роль бота выше «${role.name}».`, href: r.href, roleId: role.id });
    }
  }
  // ---- the roles out of the bot's reach ----
  if (on(settings, 'moderation')) {
    const out = unreachableStaff(guild);
    checked++;
    if (out?.length) {
      const names = out.slice(0, 8).map((r) => `«${r.name}»`).join(', ') + (out.length > 8 ? ` и ещё ${out.length - 8}` : '');
      add({ key: 'hier:staff', level: 'warn', area: 'Защита', roles: out.map((r) => r.id),
        text: `Роли с правами модерации выше роли бота или на её уровне: ${names}. Бот не сможет наказать их участников; если такой участник начнёт ломать сервер, бот сможет только включить тревожный режим.`,
        steps: 'Настройки сервера → Роли: перетащите роль бота выше этих ролей. Владельца сервера бот не может наказать никогда.', href: 'moderation-settings' });
    }
  }
  const order = { bad: 0, warn: 1 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  return { items, bad: items.filter((i) => i.level === 'bad').length, warn: items.filter((i) => i.level === 'warn').length, checked };
}

/**
 * Fixes what the bot can fix itself: the rights in a channel (an overwrite for the bot's own member), a deleted channel or role
 * forgotten in the settings. keys: which problems (all fixable ones by default). Returns [{ key, ok, error? }].
 */
const fixPlanId = (items) => require('node:crypto').createHash('sha256')
  .update(JSON.stringify(items.filter((i) => i.fix).map((i) => [i.key, i.fix]).sort(([a], [b]) => a.localeCompare(b))))
  .digest('base64url').slice(0, 20);

function fixDescription(item) {
  if (item.fix.type === 'clear') return `${item.area}: убрать ссылку на недоступный канал из настроек.`;
  return `${item.area}: выдать боту права в <#${item.fix.channelId}> — ${permNames.list(item.fix.perms)}.`;
}

async function autofix(guild, settings, keys = null, approved = null) {
  const { items } = await inspect(guild, settings);
  const todo = items.filter((i) => i.fix && (!keys || keys.includes(i.key)));
  if (approved !== null && fixPlanId(todo) !== approved) return null;
  const out = [];
  let dirty = false;
  for (const i of todo) {
    try {
      if (i.fix.type === 'clear') { settings[i.fix.field] = null; dirty = true; } else if (i.fix.type === 'allow') {
        const ch = guild.channels.cache.get(i.fix.channelId);
        const meId = guild.members?.me?.id || guild.client?.user?.id;
        await ch.permissionOverwrites.edit(meId, Object.fromEntries(i.fix.perms.map((p) => [p, true])), { reason: 'Проверка здоровья сервера: права бота' });
      }
      out.push({ key: i.key, ok: true });
    } catch (err) {
      out.push({ key: i.key, ok: false, error: require('../utils/missingPermissions').explainMissing(err, guild) || err.message });
    }
  }
  if (dirty && typeof settings.save === 'function') await settings.save();
  return out;
}

/**
 * Roles with STAFF_PERMS at or above the bot's highest role — the bot cannot touch their members:
 * [{ id, name, position, managed, perms: [names] }], highest first; null when the bot is not on the server.
 */
function unreachableStaff(guild) {
  const top = guild?.members?.me?.roles?.highest?.position;
  if (top === undefined || !guild.roles?.cache) return null;
  const myTop = guild.members.me.roles.highest.id;
  const out = [];
  for (const r of guild.roles.cache.values()) {
    if (r.id === guild.id || r.id === myTop || r.position < top) continue;
    const perms = STAFF_PERMS.filter((p) => has(r.permissions, p));
    if (perms.length) out.push({ id: r.id, name: r.name, position: r.position, managed: Boolean(r.managed), perms: perms.map((p) => permNames.name(p)) });
  }
  return out.sort((a, b) => b.position - a.position);
}

/** Roles above the bot's highest one (ids), for the badges of role lists in the panel; null when the bot is not here. */
function rolesAboveBot(guild) {
  const top = guild?.members?.me?.roles?.highest?.position;
  if (top === undefined) return null;
  return new Set([...guild.roles.cache.values()].filter((r) => r.position >= top && r.id !== guild.id).map((r) => r.id));
}

module.exports = { inspect, autofix, fixDescription, fixPlanId, rolesInUse, rolesAboveBot, unreachableStaff, STAFF_PERMS, CHANNELS, GUILD_PERMS, AREA };
