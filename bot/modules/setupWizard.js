// The setup wizard (/setup and «Быстрая настройка» in the panel): a community profile → the recommended modules, the theme,
// the automod, the ladder of punishments and the channels, in one click.
// The wizard only adds: it switches modules ON, turns automod filters ON and sets limits that are off, fills an EMPTY
// ladder, and binds channels that are not set (an existing channel with a fitting name first, else a new one). What the
// admins already set up stays as it is. The same steps are shown first (plan) and then done (apply).
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const mc = require('../utils/moduleConfig');
const { FEATURES } = require('../utils/features');
const logger = require('../utils/logger');

const AUTOMOD = {
  soft: { title: 'мягкая', on: ['automodBlockInvites', 'automodAntiSpam', 'automodZalgo'], limits: { automodMentionLimit: 6 } },
  medium: { title: 'средняя', on: ['automodBlockInvites', 'automodAntiSpam', 'automodZalgo', 'automodDuplicates', 'automodProfanity'], limits: { automodMentionLimit: 5, automodCapsPercent: 70, automodEmojiLimit: 10 } },
  strict: { title: 'строгая', on: ['automodBlockInvites', 'automodAntiSpam', 'automodZalgo', 'automodDuplicates', 'automodProfanity', 'automodBlockLinks', 'automodNicknames', 'automodDehoist'], limits: { automodMentionLimit: 4, automodCapsPercent: 60, automodEmojiLimit: 8 } }
};
const LADDERS = {
  soft: [[3, 'timeout', 60], [5, 'timeout', 1440]],
  medium: [[3, 'timeout', 60], [5, 'timeout', 1440], [7, 'kick', 0]],
  strict: [[2, 'timeout', 60], [4, 'timeout', 1440], [6, 'tempban', 10080], [8, 'ban', 0]]
};
// channels: the field, the name of a new one, other names that count as «already there», private (only the team sees it)
const CHANNELS = {
  modLog: { field: 'modLogChannelId', title: 'журнал наказаний', name: 'журнал-наказаний', alt: ['mod-log', 'modlog', 'логи-модерации', 'наказания'], type: ChannelType.GuildText, private: true },
  welcome: { field: 'welcomeChannelId', title: 'приветствия', name: 'добро-пожаловать', alt: ['welcome', 'приветствие', 'приветствия'], type: ChannelType.GuildText },
  starboard: { field: 'starboardChannelId', title: 'доска лучших сообщений', name: 'лучшее', alt: ['starboard', 'избранное', 'лучшие'], type: ChannelType.GuildText },
  reports: { field: 'reportChannelId', title: 'жалобы', name: 'жалобы', alt: ['reports', 'репорты'], type: ChannelType.GuildText, private: true },
  tickets: { field: 'ticketCategoryId', title: 'категория обращений', name: 'Обращения', alt: ['tickets', 'тикеты', 'поддержка'], type: ChannelType.GuildCategory },
  tempVoice: { field: 'tempVoiceJoinChannelId', title: 'канал создания голосовых комнат', name: '➕ Создать комнату', alt: ['создать комнату', 'create room', '➕ создать'], type: ChannelType.GuildVoice }
};

const PROFILES = {
  gaming: {
    title: 'Игровой', badge: 'fun', theme: 'neon', automod: 'soft', ladder: 'soft', antiRaid: false,
    desc: 'Уровни и экономика, мини-игры с дуэлями, квесты, музыка, временные голосовые комнаты',
    modules: ['leveling', 'achievements', 'economy', 'fun', 'music', 'tempVoice', 'giveaways', 'polls', 'welcome', 'automod', 'moderation'],
    channels: ['modLog', 'welcome', 'tempVoice']
  },
  creative: {
    title: 'Творческий', badge: 'appearance', theme: 'violet', automod: 'soft', ladder: 'soft', antiRaid: false, starboard: true,
    desc: 'Доска лучших работ, роли по реакциям, уровни и достижения, приветствие с карточкой',
    modules: ['leveling', 'achievements', 'economy', 'reactionRoles', 'polls', 'giveaways', 'welcome', 'automod', 'moderation'],
    channels: ['modLog', 'welcome', 'starboard']
  },
  clan: {
    title: 'Обучение / клан', badge: 'tickets', theme: 'ocean', automod: 'medium', ladder: 'medium', antiRaid: false,
    desc: 'Обращения к команде, голосования, напоминания, уровни, журнал наказаний',
    modules: ['tickets', 'polls', 'reminders', 'leveling', 'achievements', 'welcome', 'automod', 'moderation', 'report'],
    channels: ['modLog', 'welcome', 'tickets']
  },
  hub: {
    title: 'Публичный хаб', badge: 'moderation', theme: 'graphite', automod: 'strict', ladder: 'strict', antiRaid: true,
    desc: 'Строгая автомодерация, анти-рейд, жалобы и обращения, лестница наказаний, статистика',
    modules: ['automod', 'moderation', 'report', 'tickets', 'welcome', 'serverStats', 'polls'],
    channels: ['modLog', 'welcome', 'reports', 'tickets']
  }
};
const ACTION = { timeout: 'тайм-аут', kick: 'кик', tempban: 'временный бан', ban: 'бан' };
const mins = (m) => { const { count } = require('../../shared/plural'); return m >= 1440 ? count(Math.round(m / 1440), 'day') : m >= 60 ? count(Math.round(m / 60), 'hour') : count(m, 'minute'); };
const parse = (s) => { try { const o = JSON.parse(s || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };

/** A channel this server already has for the spec: the one set in the field, or one with a fitting name. */
function findChannel(guild, settings, spec) {
  const cache = guild?.channels?.cache;
  if (!cache) return { set: null, byName: null };
  const set = settings[spec.field] ? cache.get(settings[spec.field]) : null;
  if (set) return { set, byName: null };
  const names = [spec.name, ...spec.alt].map((n) => n.toLowerCase());
  const byName = [...cache.values()].find((c) => c.type === spec.type && names.includes(String(c.name).toLowerCase())) || null;
  return { set: null, byName };
}

/**
 * The steps of a profile for this server: [{ key, group, text, change, run }]. `change` false — already as wanted (shown
 * greyed, not done). `run(settings)` changes the settings row (saved once after all) or Discord.
 */
function steps(guild, settings, profileKey, { createChannels = true } = {}) {
  const p = PROFILES[profileKey];
  if (!p) throw new Error('Unknown profile: ' + profileKey);
  const out = [];
  // modules
  for (const key of p.modules) {
    const f = FEATURES.find((x) => x.key === key);
    if (!f) continue;
    out.push({ key: `module:${key}`, group: 'modules', text: `Включить «${f.title}»`, change: settings[f.field] === false || settings[f.field] === 0, run: (s) => { s[f.field] = true; } });
  }
  // the theme of the bot's cards and messages
  const look = parse(settings.appearance);
  const themeTitle = require('./appearance').THEMES[p.theme]?.title || p.theme;
  out.push({ key: 'theme', group: 'look', text: `Тема оформления «${themeTitle}»`, change: look.theme !== p.theme,
    run: (s) => { const cur = parse(s.appearance); cur.theme = p.theme; s.appearance = JSON.stringify(cur); } });
  // automod
  const am = AUTOMOD[p.automod];
  const amOff = am.on.filter((k) => !settings[k]);
  const amLimits = Object.entries(am.limits).filter(([k]) => !Number(settings[k]));
  out.push({ key: 'automod', group: 'automod', text: `Автомодерация: ${am.title} — приглашения, спам${p.automod !== 'soft' ? ', повторы, мат, капс' : ''}${p.automod === 'strict' ? ', ссылки, ники' : ''}`,
    change: !settings.automodEnabled || amOff.length > 0 || amLimits.length > 0,
    run: (s) => { s.automodEnabled = true; for (const k of am.on) s[k] = true; for (const [k, v] of Object.entries(am.limits)) if (!Number(s[k])) s[k] = v; } });
  // the ladder of punishments (only an empty one is filled)
  const mod = mc.read(settings, 'mod');
  const ladder = LADDERS[p.ladder];
  out.push({ key: 'ladder', group: 'moderation', text: `Лестница наказаний: ${ladder.map(([at, a, m]) => `${at} пред. → ${require('../../i18n').t(ACTION[a])}${m && a !== 'ban' && a !== 'kick' ? ' ' + mins(m) : ''}`).join(', ')}`,
    change: !mod.ladder.length,
    run: (s) => {
      if (mc.read(s, 'mod').ladder.length) return;
      mc.write(s, 'mod', { ladder: ladder.map(([at, action, minutes], i) => ({ id: `setup${i + 1}`, at, action, minutes, roleId: null, punishRoleId: '', reason: `Автоматически: ${at} предупреждений`, sortOrder: i })) });
    } });
  if (p.antiRaid) {
    out.push({ key: 'antiRaid', group: 'moderation', text: 'Анти-рейд: 10 входов за 15 сек — медленный режим, пауза приглашений', change: !mod.antiRaid, run: (s) => { mc.write(s, 'mod', { antiRaid: true }); } });
  }
  if (p.starboard) {
    out.push({ key: 'starboard', group: 'modules', text: 'Доска лучших сообщений: ⭐ от 3 реакций', change: settings.starboardEnabled === false || settings.starboardEnabled === 0, run: (s) => { s.starboardEnabled = true; } });
  }
  // channels: bind what is there, create what is not (when allowed)
  for (const ck of p.channels) {
    const spec = CHANNELS[ck];
    const { set, byName } = findChannel(guild, settings, spec);
    const prefix = spec.type === ChannelType.GuildCategory ? '' : spec.type === ChannelType.GuildVoice ? '🔊 ' : '#';
    if (set) { out.push({ key: `channel:${ck}`, group: 'channels', text: `Канал «${spec.title}»: уже ${prefix}${set.name}`, change: false, run: () => {} }); continue; }
    if (byName) { out.push({ key: `channel:${ck}`, group: 'channels', text: `Канал «${spec.title}»: привязать ${prefix}${byName.name}`, change: true, run: (s) => { s[spec.field] = byName.id; } }); continue; }
    if (!createChannels) { out.push({ key: `channel:${ck}`, group: 'channels', text: `Канал «${spec.title}»: не выбран (создание каналов выключено)`, change: false, run: () => {} }); continue; }
    out.push({ key: `channel:${ck}`, group: 'channels', text: `Канал «${spec.title}»: создать ${prefix}${spec.name}${spec.private ? ' (видит только команда)' : ''}`, change: true, discord: true,
      run: async (s) => {
        const me = guild.members.me;
        const overwrites = spec.private ? [{ id: guild.id, deny: [P.ViewChannel] }, ...(me ? [{ id: me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles] }] : [])] : undefined;
        let parent;
        if (ck === 'tempVoice') parent = await guild.channels.create({ name: 'Голосовые комнаты', type: ChannelType.GuildCategory, reason: 'Мастер настройки' });
        const ch = await guild.channels.create({ name: spec.name, type: spec.type, permissionOverwrites: overwrites, parent: parent?.id, reason: 'Мастер настройки' });
        s[spec.field] = ch.id;
        if (ck === 'tempVoice' && parent) s.tempVoiceCategoryId = parent.id;
      } });
  }
  return out;
}

/** What the wizard would do: [{ key, group, text, change }] (no functions — for the panel and the /setup preview). */
function plan(guild, settings, profileKey, opts) {
  return steps(guild, settings, profileKey, opts).map(({ key, group, text, change, discord }) => ({ key, group, text, change, discord: Boolean(discord) }));
}

/**
 * Does the profile: every step that changes something (minus `skip` keys), then saves the settings once.
 * Returns { done: [text], failed: [{ text, error }] }.
 */
async function apply(guild, settings, profileKey, { createChannels = true, skip = [], by = null } = {}) {
  const list = steps(guild, settings, profileKey, { createChannels }).filter((st) => st.change && !skip.includes(st.key));
  const done = []; const failed = [];
  for (const st of list) {
    try { await st.run(settings); done.push(st.text); } catch (err) {
      failed.push({ text: st.text, error: String(err?.message || err).slice(0, 150) });
      logger.warn(`Setup step ${st.key} failed in ${guild.id}: ${err.message}`);
    }
  }
  settings.setupProfile = profileKey;
  settings.setupAt = new Date();
  await settings.save();
  try { require('./appearance').forget(guild.id); } catch { /* no cache */ }
  logger.info?.(`Setup wizard: profile ${profileKey} on ${guild.id} by ${by || '?'} — ${done.length} done, ${failed.length} failed`);
  return { done, failed };
}

module.exports = { PROFILES, AUTOMOD, LADDERS, CHANNELS, steps, plan, apply };
