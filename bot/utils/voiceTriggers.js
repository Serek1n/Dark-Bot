// "Join to create" voice channels: the main one (tempVoiceJoinChannelId + category, name, limit) and up to MAX_EXTRA more, each
// with its own category, room name and user limit (settings.tempVoiceTriggers, JSON). E.g. "Создать комнату для игр" → category
// "Игры", name "🎮 {user}", limit 5; "Создать дуо" → limit 2.
const MAX_EXTRA = 25;
const SNOWFLAKE = /^\d{15,25}$/;

function extraTriggers(settings) {
  let list = [];
  try { list = JSON.parse(settings?.tempVoiceTriggers || '[]'); } catch { list = []; }
  return (Array.isArray(list) ? list : [])
    .filter((t) => t && SNOWFLAKE.test(String(t.channelId)))
    .slice(0, MAX_EXTRA)
    .map((t) => ({
      channelId: String(t.channelId),
      categoryId: SNOWFLAKE.test(String(t.categoryId || '')) ? String(t.categoryId) : null,
      name: String(t.name || '').slice(0, 90),
      limit: Math.max(0, Math.min(99, Math.trunc(Number(t.limit) || 0))),
      kind: t.kind === 'stage' ? 'stage' : 'voice'
    }));
}

/** The trigger this channel is, with everything filled in (empty name/limit of an extra one fall back to the main settings), or null. */
function triggerFor(settings, channelId) {
  if (!settings || !channelId) return null;
  const main = { channelId: settings.tempVoiceJoinChannelId, categoryId: settings.tempVoiceCategoryId || null, name: settings.tempVoiceNameTemplate || 'Комната {user}', limit: Math.max(0, Math.min(99, Number(settings.tempVoiceUserLimit) || 0)), kind: settings.tempVoiceKind === 'stage' ? 'stage' : 'voice' };
  if (main.channelId && main.channelId === channelId) return main;
  const extra = extraTriggers(settings).find((t) => t.channelId === channelId);
  if (!extra) return null;
  return { channelId, categoryId: extra.categoryId, name: extra.name || main.name, limit: extra.limit, kind: extra.kind };
}

const ids = (text) => { try { const v = JSON.parse(text || '[]'); return Array.isArray(v) ? v.filter((x) => SNOWFLAKE.test(String(x))).map(String) : []; } catch { return []; } };
/**
 * May this member create a room? A role of «Запрет» says no; a non-empty «Только для» list needs one of its roles.
 * Returns null (yes) or the reason. Pure.
 */
function triggerAccess(settings) {
  let data;
  try { data = JSON.parse(settings?.tempVoiceTriggerAccess || '{}'); } catch { data = {}; }
  const rules = new Map();
  for (const rule of Array.isArray(data?.rules) ? data.rules.slice(0, MAX_EXTRA + 1) : []) {
    if (!SNOWFLAKE.test(String(rule?.channelId))) continue;
    const clean = (list) => Array.isArray(list) ? list.filter((id) => SNOWFLAKE.test(String(id))).map(String).slice(0, 50) : [];
    rules.set(String(rule.channelId), { deny: clean(rule.deny), allow: clean(rule.allow) });
  }
  return { bypass: data?.bypass !== false, rules };
}

function mayCreate(settings, member, channelId) {
  const { bypass, rules } = triggerAccess(settings);
  if (bypass && member?.permissions?.has?.(require('discord.js').PermissionFlagsBits.ManageChannels)) return null;
  const rule = rules.get(channelId);
  const has = (id) => Boolean(member?.roles?.cache?.has?.(id));
  const deny = rule?.deny ?? ids(settings?.tempVoiceDenyRoles); const allow = rule?.allow ?? ids(settings?.tempVoiceAllowRoles);
  const hit = deny.find(has);
  if (hit) return { why: 'deny', roleId: hit };
  if (allow.length && !allow.some(has)) return { why: 'allow' };
  return null;
}

/** Is there any trigger at all? (cheap check before work) */
const hasTriggers = (settings) => Boolean(settings?.tempVoiceJoinChannelId) || extraTriggers(settings).length > 0;

module.exports = { extraTriggers, triggerFor, hasTriggers, triggerAccess, mayCreate, roleIds: ids, MAX_EXTRA };
