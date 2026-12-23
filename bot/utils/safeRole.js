// Roles the bot hands out on its own, without a moderator (the shop, voice roles,
// level roles, the autorole). Checked at the moment of giving, not only when the panel saved the setting: a role can get
// new permissions later, and then "click a button — become an admin" must not work.
const { PermissionFlagsBits: P } = require('discord.js');

// Never given by self-service, whoever set it up: these open the server's management or punishments.
const CRITICAL = P.Administrator | P.ManageGuild | P.ManageRoles | P.ManageChannels | P.ManageWebhooks | P.BanMembers | P.KickMembers;
// Also refused in the panel for people who are not administrators.
const DANGEROUS = CRITICAL | P.ModerateMembers | P.ManageMessages | P.MentionEveryone;

const bits = (role) => { try { return BigInt(role?.permissions?.bitfield ?? role?.permissions ?? 0); } catch { return 0n; } };
const isCritical = (role) => (bits(role) & CRITICAL) !== 0n;

/** Why the bot must not give this role by itself (text), or null when it may. Removing such a role is always allowed. */
function selfGiveRefusal(role, guild) {
  if (!role || (guild && role.id === guild.id)) return 'роль не найдена';
  if (role.managed) return 'управляется интеграцией';
  if (role.editable === false) return 'выше роли бота';
  if (isCritical(role)) return 'даёт права управления сервером';
  return null;
}
const canSelfGive = (role, guild) => selfGiveRefusal(role, guild) === null;

const REASONS = {
  noperm: 'у бота нет права «Управлять ролями»',
  managed: 'управляется интеграцией',
  bot: 'выше роли бота',
  you: 'не ниже вашей высшей роли',
  danger: 'с правами модерации — только для администраторов',
  critical: 'даёт управление сервером — бот такие роли сам не выдаёт'
};

// Resolve the current editor and the bot once for a set of role actions.
async function liveRoleGuard(guild, userId) {
  const owners = (process.env.BOT_OWNER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const isOwner = Boolean(userId && (guild.ownerId === userId || owners.includes(userId)));
  const member = isOwner || !userId ? null : await guild.members.fetch(userId).catch(() => null);
  const isAdmin = isOwner || Boolean(member?.permissions?.has(P.Administrator));
  const botTop = guild.members.me?.roles?.highest?.position ?? 0;
  const botCanManage = Boolean(guild.members.me?.permissions?.has(P.ManageRoles));
  const userTop = isOwner ? Infinity : (member?.roles?.highest?.position ?? 0);

  const check = (roleId) => {
    const role = guild.roles.cache.get(String(roleId));
    if (!userId || !role || role.id === guild.id || !Number.isFinite(role.position)) return 'роль не найдена';
    if (!botCanManage) return REASONS.noperm;
    if (role.managed) return REASONS.managed;
    if (role.position >= botTop) return REASONS.bot;
    if (role.position >= userTop) return REASONS.you;
    if ((bits(role) & CRITICAL) !== 0n) return REASONS.critical;
    if (!isAdmin && (bits(role) & DANGEROUS) !== 0n) return REASONS.danger;
    return null;
  };
  return { check, isOwner, member, userTop, annotate: (roles) => roles.map((r) => ({ ...r, blocked: check(r.id) })) };
}

module.exports = { liveRoleGuard, REASONS, CRITICAL, DANGEROUS, isCritical, selfGiveRefusal, canSelfGive };
