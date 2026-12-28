// «Свои команды» → «Код»: a server writes its own functionality in JavaScript (or builds it from blocks in the panel —
// they become the same code). The code runs in a sandbox (bot/modules/scriptWorker.js: QuickJS in its own thread, with
// limits of time and memory) and only *asks* for things: reply, send, give a role, react, store a value. This module
// checks every wish against the server and the bot's rights and then does it — so the code can do what the server's
// admins could do with the bot's own tools, and nothing outside the server:
//  - roles: not managed, not @everyone, below the bot's highest role and without dangerous permissions (administrator,
//    managing the server, roles, channels, webhooks, bans, kicks, timeouts, mentioning everyone);
//  - messages: only into channels of this server, at most MESSAGES a run; @everyone / @here and role pings never ping;
//  - a DM only to the member the run is about;
//  - stored values: STORE_KEYS keys and STORE_BYTES bytes a server, VALUE_BYTES a value.
// When: command (!word), message (every message — the code decides), join, leave, timer (every N minutes), and a
// button of a message the code sent (it runs the same script with event.button). The same limits for every server,
// free: SCRIPTS scripts, CODE_CHARS characters each, RUNS_PER_MIN runs a minute a server.
// Optional persona: the answers come under the script's own name and avatar — through a webhook of the channel.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, MessageFlags, ChannelType } = require('discord.js');
const path = require('path');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const { create: createWorker } = require('../utils/modelThread');
const { registerStopHook } = require('../utils/scheduler');

const TRIGGERS = ['command', 'message', 'join', 'leave', 'timer', 'media', 'board'];
const LIMITS = Object.freeze({
  SCRIPTS: 25, CODE_CHARS: 20000, MS: 50, MEMORY_MB: 8, EFFECTS: 10, MESSAGES: 3, RUNS_PER_MIN: 120,
  STORE_KEYS: 500, STORE_BYTES: 200_000, VALUE_BYTES: 4000, TIMER_MIN: 10, TIMER_MAX: 7 * 24 * 60, WORDS: 5, COOLDOWN_MS: 2000
});
const BUTTON = 'scr:';
const DANGEROUS = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers', 'KickMembers', 'ModerateMembers', 'MentionEveryone', 'ManageGuildExpressions', 'ManageEvents', 'ManageThreads', 'ManageMessages', 'ManageNicknames', 'ViewAuditLog'];
const SNOW = /^\d{15,25}$/;

// ---- the sandbox thread ----
const sandboxError = (msg) => Object.assign(new Error(`песочница: ${msg}`), { code: 'ESANDBOX' });
function sandbox(name, maxPending) {
  const worker = createWorker({
    file: path.join(__dirname, 'scriptWorker.js'), idleMs: 10 * 60_000, jobMs: 5000, memoryMb: 128, error: sandboxError
  });
  let pending = 0;
  let stopped = false;
  return ({ guildId, ...job }) => {
    if (stopped || pending >= maxPending) return Promise.reject(sandboxError('очередь занята, повторите позже'));
    pending++;
    registerStopHook(name, () => { stopped = true; worker.stop(); });
    return withLock(name, () => {
      if (stopped) throw sandboxError('поток модели остановился');
      return worker.run(job);
    }).finally(() => { pending--; });
  };
}
const threads = Array.from({ length: Math.min(4, Math.max(1, Number(process.env.SCRIPT_THREADS) || 2)) }, (_, index) => sandbox(`scripts:run:${index}`, 32));
const runTest = sandbox('scripts:check', 8);
let runCode = (job) => {
  const key = String(job.guildId);
  const hash = [...key].reduce((n, c) => (31 * n + c.charCodeAt(0)) >>> 0, 0);
  return threads[hash % threads.length](job);
};

// ---- the scripts of a server (kept in memory, cleared when the panel saves) ----
const cache = new Map(); // guildId -> { list, at }
const TTL_MS = 60_000;
let hooked = false;
function db() {
  const d = require('../../db');
  if (!hooked && d.GuildScript) {
    hooked = true;
    require('../utils/cacheHooks').dropOnChange(d.GuildScript, ['afterSave', 'afterUpsert', 'afterDestroy', 'afterBulkCreate', 'afterBulkUpdate', 'afterBulkDestroy'], cache);
  }
  return d;
}

const int = (v, min, max, def) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; };
/** The words a command script answers to: lower case, no prefix, no spaces. Pure. */
function wordsOf(key) {
  return [...new Set(String(key || '').toLowerCase().split(/[\s,]+/).map((w) => w.replace(/^[!./]+/, '')).filter((w) => /^[\p{L}\p{N}_-]{1,32}$/u.test(w)))].slice(0, LIMITS.WORDS);
}
/** A row as the runner reads it. Pure. */
function normalize(row) {
  const r = row?.get ? row.get({ plain: true }) : row;
  const trigger = TRIGGERS.includes(r.trigger) ? r.trigger : 'command';
  return {
    id: r.id, guildId: r.guildId, updatedBy: r.updatedBy, name: String(r.name || '').slice(0, 60), trigger, enabled: r.enabled !== false,
    words: trigger === 'command' ? wordsOf(r.key) : [],
    every: trigger === 'timer' ? int(r.key, LIMITS.TIMER_MIN, LIMITS.TIMER_MAX, 60) : null,
    channelId: SNOW.test(String(r.channelId || '')) ? String(r.channelId) : null,
    code: String(r.code || ''), personaName: r.personaName || null, personaAvatar: r.personaAvatar || null,
    lastRunAt: r.lastRunAt ? new Date(r.lastRunAt).getTime() : 0
  };
}
async function scriptsOf(guildId) {
  const c = cache.get(guildId);
  if (c && Date.now() - c.at < TTL_MS) return c.list;
  const rows = await db().GuildScript.findAll({ where: { guildId }, order: [['id', 'ASC']] });
  const list = rows.map(normalize);
  cache.set(guildId, { list, at: Date.now() });
  return list;
}

// ---- stored values ----
const stores = new Map(); // guildId -> Map(key -> json text)
async function storeOf(guildId) {
  let s = stores.get(guildId);
  if (!s) {
    const rows = await db().ScriptStore.findAll({ where: { guildId }, attributes: ['key', 'value'] });
    s = new Map(rows.map((r) => [r.key, r.value]));
    if (stores.size > 500) stores.delete(stores.keys().next().value);
    stores.set(guildId, s);
  }
  return s;
}
const storeBytes = (s) => { let n = 0; for (const [k, v] of s) n += k.length + v.length; return n; };
/** The changes a run asked for, checked against the limits; written at once. Returns the errors. */
async function applyStore(guildId, changed) {
  const keys = Object.keys(changed || {});
  if (!keys.length) return [];
  const s = await storeOf(guildId);
  const errors = [];
  const { ScriptStore } = db();
  for (const k of keys.slice(0, 50)) {
    const key = String(k).slice(0, 100);
    if (changed[k]?.del) {
      if (s.delete(key)) await ScriptStore.destroy({ where: { guildId, key } });
      continue;
    }
    const value = JSON.stringify(changed[k]?.v ?? null);
    if (value.length > LIMITS.VALUE_BYTES) { errors.push({ action: 'store', code: 'too_big', detail: `«${key}»: значение больше ${LIMITS.VALUE_BYTES} байт` }); continue; }
    if (!s.has(key) && s.size >= LIMITS.STORE_KEYS) { errors.push({ action: 'store', code: 'too_many', detail: `больше ${LIMITS.STORE_KEYS} ключей` }); continue; }
    if (storeBytes(s) - (s.get(key)?.length || 0) + value.length > LIMITS.STORE_BYTES) { errors.push({ action: 'store', code: 'full', detail: `хранилище больше ${LIMITS.STORE_BYTES / 1000} КБ` }); continue; }
    s.set(key, value);
    await ScriptStore.upsert({ guildId, key, value });
  }
  return errors;
}
/** «Очистить данные кода» in the panel: every stored value of the server. */
async function clearStore(guildId) {
  stores.delete(guildId);
  return db().ScriptStore.destroy({ where: { guildId } });
}
async function storeSnapshot(guildId) {
  const s = await storeOf(guildId);
  const out = {};
  for (const [k, v] of s) { try { out[k] = JSON.parse(v); } catch { /* a broken value is left out */ } }
  return out;
}

// ---- limits of a run ----
const rate = new Map(); // guildId -> { n, reset }
function overRate(guildId, now = Date.now()) {
  let r = rate.get(guildId);
  if (!r || r.reset <= now) { r = { n: 0, reset: now + 60_000 }; rate.set(guildId, r); }
  if (rate.size > 5000) for (const [k, v] of rate) if (v.reset <= now) rate.delete(k);
  r.n += 1;
  return r.n > LIMITS.RUNS_PER_MIN;
}
const cool = new Map(); // `${script}:${user}` -> time
function onCooldown(scriptId, userId, now = Date.now()) {
  const k = `${scriptId}:${userId}`;
  if (cool.get(k) > now) return true;
  if (cool.size > 20000) for (const [key, t] of cool) if (t <= now) cool.delete(key);
  cool.set(k, now + LIMITS.COOLDOWN_MS);
  return false;
}

// ---- what the code sees ----
function userOf(member, user) {
  const u = user || member?.user;
  if (!u) return null;
  return {
    id: u.id, name: u.username, displayName: member?.displayName || u.globalName || u.username, bot: Boolean(u.bot),
    avatar: u.displayAvatarURL?.({ extension: 'png', size: 256 }) || null,
    roles: member?.roles?.cache ? [...member.roles.cache.keys()].filter((id) => id !== member.guild?.id) : [],
    permissions: member?.permissions?.toArray ? member.permissions.toArray() : [],
    joinedAt: member?.joinedTimestamp || null, createdAt: u.createdTimestamp || null
  };
}
/** The event as plain data for the code. Pure except for reading the Discord objects. */
function eventOf(type, { guild, member = null, user = null, channel = null, message = null, args = [], command = null, button = null, prefix = '!' }) {
  return {
    type, time: Date.now(), prefix,
    guild: guild ? { id: guild.id, name: guild.name, memberCount: guild.memberCount || 0, ownerId: guild.ownerId || null } : null,
    user: userOf(member, user),
    channel: channel ? { id: channel.id, name: channel.name || null } : null,
    message: message ? {
      id: message.id, content: String(message.content || '').slice(0, 4000),
      mentions: { users: [...(message.mentions?.users?.keys?.() || [])], roles: [...(message.mentions?.roles?.keys?.() || [])], channels: [...(message.mentions?.channels?.keys?.() || [])] },
      attachments: message.attachments?.size || 0
    } : null,
    command, args, button
  };
}

// ---- turning a wish into a Discord message ----
const STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
const httpsUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.toString().slice(0, 500) : null; } catch { return null; } };
const colorOf = (c) => { if (typeof c === 'number' && c >= 0 && c <= 0xffffff) return Math.floor(c); const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); return m ? parseInt(m[1], 16) : null; };
/** A wished message → a Discord payload, every field cut to Discord's sizes. Throws a readable error. Pure. */
function payloadOf(msg, scriptId) {
  const m = msg && typeof msg === 'object' ? msg : { content: String(msg ?? '') };
  const content = String(m.content ?? '').slice(0, 2000);
  const embeds = (Array.isArray(m.embeds) ? m.embeds : m.embed ? [m.embed] : []).slice(0, 3).map((e) => {
    const x = e && typeof e === 'object' ? e : { description: String(e) };
    const out = {};
    if (x.title) out.title = String(x.title).slice(0, 256);
    if (x.description) out.description = String(x.description).slice(0, 4000);
    const color = colorOf(x.color); if (color !== null) out.color = color;
    const url = httpsUrl(x.url); if (url) out.url = url;
    if (Array.isArray(x.fields)) out.fields = x.fields.slice(0, 10).map((f) => ({ name: String(f?.name || '—').slice(0, 256), value: String(f?.value || '—').slice(0, 1024), inline: Boolean(f?.inline) }));
    if (x.footer) out.footer = { text: String(typeof x.footer === 'object' ? x.footer.text : x.footer).slice(0, 2048) };
    const img = httpsUrl(typeof x.image === 'object' ? x.image?.url : x.image); if (img) out.image = { url: img };
    const th = httpsUrl(typeof x.thumbnail === 'object' ? x.thumbnail?.url : x.thumbnail); if (th) out.thumbnail = { url: th };
    return out;
  }).filter((e) => Object.keys(e).length);
  const buttons = (Array.isArray(m.buttons) ? m.buttons : []).slice(0, 5).map((b, i) => {
    const label = String(b?.label ?? '').slice(0, 80);
    const url = httpsUrl(b?.url);
    const btn = new ButtonBuilder().setLabel(label || '…');
    if (b?.emoji) btn.setEmoji(String(b.emoji).slice(0, 60));
    if (url) return btn.setStyle(ButtonStyle.Link).setURL(url);
    const id = String(b?.id ?? i).replace(/[^\w-]/g, '').slice(0, 50) || String(i);
    return btn.setStyle(STYLES[b?.style] || ButtonStyle.Secondary).setCustomId(`${BUTTON}${scriptId}:${id}`).setDisabled(Boolean(b?.disabled));
  });
  if (!content && !embeds.length) throw Object.assign(new Error('пустое сообщение: нет ни текста, ни карточки'), { code: 'empty' });
  return {
    ...(content ? { content } : {}), embeds, components: buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : [],
    allowedMentions: { parse: ['users'], repliedUser: false }, ephemeral: Boolean(m.ephemeral)
  };
}

// ---- persona: the script's own name and avatar, through a webhook of the channel ----
const hooks = new Map(); // channelId -> Promise<Webhook|null>
async function webhookOf(channel) {
  const target = channel.isThread?.() ? channel.parent : channel;
  if (!target?.fetchWebhooks || !target.guild?.members?.me) return null;
  if (!target.permissionsFor(target.guild.members.me)?.has(PermissionFlagsBits.ManageWebhooks)) return null;
  if (!hooks.has(target.id)) {
    const p = (async () => {
      const list = await target.fetchWebhooks();
      const own = [...list.values()].find((w) => w.owner?.id === target.client.user.id && w.name === 'Dark · код');
      return own || target.createWebhook({ name: 'Dark · код', reason: '«Свои команды» → «Код»: ответы со своим именем' });
    })().catch(() => null);
    if (hooks.size > 1000) hooks.delete(hooks.keys().next().value);
    hooks.set(target.id, p);
  }
  return hooks.get(target.id);
}
async function sendTo(channel, payload, script, fallback = (message) => channel.send(message)) {
  const { ephemeral, ...rest } = payload;
  if (script.personaName) {
    const hook = await webhookOf(channel);
    if (hook) {
      try {
        return await hook.send({ ...rest, username: script.personaName.slice(0, 80), avatarURL: httpsUrl(script.personaAvatar) || undefined, ...(channel.isThread?.() ? { threadId: channel.id } : {}) });
      } catch (err) { if (err?.code === 10015) hooks.delete((channel.parent || channel).id); /* removed: a new one next time; any refusal — the bot writes itself */ }
    }
  }
  return fallback(rest);
}

// ---- doing what the code asked ----
function roleProblem(guild, role) {
  if (!role) return 'роли нет на сервере';
  if (role.managed || role.id === guild.id) return 'эту роль выдаёт Discord или интеграция';
  const me = guild.members.me;
  if (!me?.permissions?.has(PermissionFlagsBits.ManageRoles)) return 'у бота нет права «Управлять ролями»';
  if (me.roles?.highest && role.position >= me.roles.highest.position) return 'роль выше роли бота';
  const perms = role.permissions?.toArray ? role.permissions.toArray() : [];
  const bad = perms.filter((p) => DANGEROUS.includes(p));
  if (bad.length) return `у роли опасные права (${bad.slice(0, 3).join(', ')}) — код такие не выдаёт`;
  return null;
}
async function memberOf(guild, id) { return guild.members.cache.get(id) || guild.members.fetch(id).catch(() => null); }

function canUseChannel(author, channel, write = true) {
  if (!channel || !author) return false;
  const perms = channel.permissionsFor?.(author);
  // ThreadChannel.permissionsFor returns the parent permissions, even for private threads.
  if (channel.type === ChannelType.PrivateThread && !perms?.has(PermissionFlagsBits.ManageThreads) &&
      !channel.members?.cache?.has(author.id) && channel.ownerId !== author.id) return false;
  const send = channel.isThread?.() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  return Boolean(perms?.has(PermissionFlagsBits.ViewChannel) && (!write || perms.has(send)));
}

async function editor(guild, id) {
  if (!id) return null;
  return memberOf(guild, id);
}

/** Does the wishes of one run. ctx: { guild, member, user, channel, message, interaction, script }. → { done, errors } */
async function applyEffects(effects, ctx) {
  const { guild, script } = ctx;
  const author = ctx.author || await editor(guild, script.updatedBy);
  const owner = author && author.id === guild.ownerId;
  const top = owner ? Infinity : author?.roles?.highest?.position ?? 0;
  const done = []; const errors = [];
  let messages = 0; let answered = false;
  let privateReply = Boolean(ctx.interaction?.message?.flags?.has(MessageFlags.Ephemeral));
  const err = (action, code, detail) => errors.push({ action, code, detail });
  for (const fx of (Array.isArray(effects) ? effects : []).slice(0, LIMITS.EFFECTS)) {
    const t = fx?.type;
    try {
      if (!author) { err(t, 'no_access', 'Проверьте и сохраните код заново.'); continue; }
      if (t === 'reply' || t === 'send' || t === 'dm') {
        if (++messages > LIMITS.MESSAGES) { err(t, 'too_many', `больше ${LIMITS.MESSAGES} сообщений за запуск`); continue; }
        const payload = payloadOf(fx.message, script.id);
        if (t === 'dm') {
          const u = ctx.user || ctx.member?.user;
          if (!u || u.bot) { err(t, 'no_user', 'некому писать'); continue; }
          const { ephemeral, ...rest } = payload;
          await u.send(rest); done.push('dm'); continue;
        }
        if (t === 'reply' && ctx.interaction) {
          if (!canUseChannel(author, ctx.interaction.channel)) { err(t, 'no_access', 'Автор не может писать в этот канал.'); continue; }
          const i = ctx.interaction; const { ephemeral, ...rest } = payload;
          privateReply ||= ephemeral || Boolean(i.ephemeral);
          if (script.personaName && !privateReply) {
            if (!i.deferred && !i.replied && !answered) await i.deferUpdate();
            await sendTo(i.channel, payload, script, (message) => i.followUp(message));
          } else {
            const p = { ...rest, ...(privateReply ? { flags: MessageFlags.Ephemeral } : {}) };
            if (answered || i.deferred || i.replied) await i.followUp(p); else await i.reply(p);
          }
          answered = true; done.push('reply'); continue;
        }
        let channel = null;
        if (t === 'send') {
          channel = guild.channels.cache.get(fx.channelId) || await guild.channels.fetch(fx.channelId).catch(() => null);
          if (!channel || channel.guildId !== guild.id) { err(t, 'no_channel', 'канала нет на этом сервере'); continue; }
        } else channel = ctx.channel || (script.channelId ? guild.channels.cache.get(script.channelId) : null);
        if (!channel?.isTextBased?.()) { err(t, 'no_channel', t === 'reply' ? 'отвечать некуда: у этого события нет канала — выберите канал или используйте send' : 'в этот канал нельзя писать'); continue; }
        if (!canUseChannel(author, channel)) { err(t, 'no_access', 'Автор не может писать в этот канал.'); continue; }
        const me = guild.members.me;
        if (me && channel.permissionsFor && !canUseChannel(me, channel)) { err(t, 'no_access', `у бота нет права писать в #${channel.name}`); continue; }
        if (t === 'reply' && ctx.message && !script.personaName) {
          const { ephemeral, ...rest } = payload;
          await ctx.message.reply(rest);
        } else await sendTo(channel, payload, script);
        done.push(t); continue;
      }
      if (t === 'addRole' || t === 'removeRole') {
        const role = guild.roles.cache.get(fx.roleId);
        const why = roleProblem(guild, role);
        if (why) { err(t, 'role', why); continue; }
        if (!(role.position < top)) { err(t, 'role', 'Роль не ниже высшей роли автора.'); continue; }
        const target = fx.userId ? await memberOf(guild, fx.userId) : ctx.member;
        if (!target) { err(t, 'no_member', 'участника нет на сервере'); continue; }
        if (!owner && target.id !== author.id && (target.id === guild.ownerId || !(target.roles.highest?.position < top))) {
          err(t, 'role', 'Участник не ниже автора кода.'); continue;
        }
        if (fx.userId && fx.userId !== ctx.member?.id && !owner && !author.permissions.has(PermissionFlagsBits.ManageRoles)) {
          err(t, 'role', 'Автор не может менять роли других участников.'); continue;
        }
        if (t === 'addRole') await target.roles.add(role, `Код «${script.name}»`); else await target.roles.remove(role, `Код «${script.name}»`);
        done.push(t); continue;
      }
      if (t === 'react') {
        if (!ctx.message) { err(t, 'no_message', 'реакцию можно поставить только на сообщение-команду'); continue; }
        if (!ctx.channel?.permissionsFor?.(author)?.has(PermissionFlagsBits.AddReactions)) { err(t, 'no_access', 'Автор не может ставить реакции.'); continue; }
        await ctx.message.react(String(fx.emoji).slice(0, 60)); done.push('react'); continue;
      }
      if (t === 'deleteMessage') {
        if (!ctx.message) { err(t, 'no_message', 'удалить можно только сообщение, на которое ответил код'); continue; }
        if (!ctx.channel?.permissionsFor?.(author)?.has(PermissionFlagsBits.ManageMessages)) { err(t, 'no_access', 'Автор не может удалять сообщения.'); continue; }
        if (!ctx.message.deletable) { err(t, 'no_access', 'у бота нет права «Управлять сообщениями»'); continue; }
        await ctx.message.delete(); done.push('deleteMessage'); continue;
      }
      err(String(t), 'unknown', 'неизвестное действие');
    } catch (e) {
      err(String(t), e?.code ? String(e.code) : 'discord', require('../utils/discordErrors').errorText(e));
    }
  }
  if (ctx.interaction && !answered && !ctx.interaction.deferred && !ctx.interaction.replied) await ctx.interaction.deferUpdate().catch(() => {});
  return { done, errors };
}

// ---- the counters of a script (written every 30 seconds, not on every run) ----
const counters = new Map(); // id -> { runs, fails, lastRunAt, lastError, lastErrorAt }
let flushTimer = null;
function note(script, ok, error, now = Date.now()) {
  const c = counters.get(script.id) || { runs: 0, fails: 0 };
  c.runs += 1; c.lastRunAt = now; script.lastRunAt = now;
  if (!ok) { c.fails += 1; c.lastError = String(error || '').slice(0, 300); c.lastErrorAt = now; }
  counters.set(script.id, c);
  if (!flushTimer) { flushTimer = setTimeout(() => { flushTimer = null; flush().catch(() => {}); }, 30_000); flushTimer.unref?.(); }
}
async function flush() {
  const list = [...counters.entries()]; counters.clear();
  const { GuildScript, sequelize } = db();
  for (const [id, c] of list) {
    const set = { runs: sequelize.literal(`runs + ${c.runs}`), fails: sequelize.literal(`fails + ${c.fails}`), lastRunAt: new Date(c.lastRunAt) };
    if (c.lastError) Object.assign(set, { lastError: c.lastError, lastErrorAt: new Date(c.lastErrorAt) });
    await GuildScript.update(set, { where: { id }, hooks: false }).catch(() => {});
  }
}

/** Runs one script for one event: the code, then its wishes. → { ok, done, errors, logs, error, ms } */
async function run(script, ctx, event) {
  const guildId = ctx.guild.id;
  // Check visibility before the sandbox sees the event or can copy it to the shared store.
  const author = await editor(ctx.guild, script.updatedBy);
  if (!author || (ctx.channel && !canUseChannel(author, ctx.channel, false))) {
    const error = author ? 'Автору недоступен канал события.' : 'Автор недоступен. Проверьте и сохраните код заново.';
    note(script, false, error);
    return { ok: false, skipped: 'no_access', error };
  }
  if (overRate(guildId)) return { ok: false, skipped: 'rate' };
  let result;
  try {
    result = await runCode({ guildId, code: script.code, event, store: await storeSnapshot(guildId), limits: { ms: LIMITS.MS, memoryMb: LIMITS.MEMORY_MB, effects: LIMITS.EFFECTS } });
  } catch (e) {
    result = { ok: false, error: e.message, effects: [], store: {}, logs: [] };
  }
  let done = []; let errors = [];
  if (result.ok) {
    if (await require('./operations').observe(guildId, 'script:' + script.id, result.effects.map((fx) => fx.type).join(', '), event.user?.id)) return { ok: true, skipped: 'observation' };
    errors = await applyStore(guildId, result.store);
    const r = await applyEffects(result.effects, { ...ctx, script, author });
    done = r.done; errors = errors.concat(r.errors);
  } else errors = [{ action: 'code', code: 'error', detail: result.error }];
  const ok = result.ok && !errors.length;
  note(script, ok, result.ok ? errors.map((e) => `${e.action}: ${e.detail}`).join('; ') : result.error);
  require('./automationRuns').record({
    guildId, rule: { id: script.id, key: script.name, kind: 'script' }, userId: event?.user?.id || null, channelId: event?.channel?.id || null,
    outcome: ok ? 'ok' : done.length ? 'partial' : 'failed', done, errors
  });
  return { ok, done, errors, logs: result.logs || [], error: result.ok ? null : result.error, ms: result.ms };
}

// ---- events ----
const on = (settings) => Boolean(settings?.customCommandsEnabled);

/** A message: command scripts by their word, then message scripts. Returns how many ran. */
async function onData(type, message, settings, data, signal) {
  if (!on(settings) || !message.guild || !message.channel || message.author?.bot) return;
  const base = { guild: message.guild, member: message.member, user: message.author, channel: message.channel, message };
  for (const script of await scriptsOf(message.guild.id)) {
    if (signal?.aborted || !script.enabled || !script.code || script.trigger !== type || script.channelId !== message.channel.id) continue;
    if (type === 'board' && script.updatedBy !== message.guild.ownerId) continue;
    await run(script, base, { ...eventOf(type, base), data });
  }
}
async function onMessage(message, settings) {
  if (!on(settings) || !message.guild || message.author?.bot) return 0;
  const list = (await scriptsOf(message.guild.id)).filter((s) => s.enabled && s.code);
  if (!list.length) return 0;
  const prefix = settings.prefix || '!';
  const text = String(message.content || '');
  const base = { guild: message.guild, member: message.member, user: message.author, channel: message.channel, message };
  let n = 0;
  if (text.startsWith(prefix)) {
    const [word, ...args] = text.slice(prefix.length).trim().split(/\s+/);
    const w = String(word || '').toLowerCase();
    for (const s of list) {
      if (s.trigger !== 'command' || !s.words.includes(w)) continue;
      if (onCooldown(s.id, message.author.id)) continue;
      await run(s, base, eventOf('command', { ...base, args, command: w, prefix }));
      n++;
    }
  }
  for (const s of list) {
    if (s.trigger !== 'message' || (s.channelId && s.channelId !== message.channel.id && s.channelId !== message.channel.parentId)) continue;
    await run(s, base, eventOf('message', { ...base, prefix }));
    n++;
  }
  return n;
}
async function onMember(type, member, settings) {
  if (!on(settings) || member.user?.bot) return 0;
  const list = (await scriptsOf(member.guild.id)).filter((s) => s.enabled && s.code && s.trigger === type);
  let n = 0;
  for (const s of list) {
    const channel = s.channelId ? member.guild.channels.cache.get(s.channelId) : null;
    const base = { guild: member.guild, member: type === 'join' ? member : null, user: member.user, channel };
    await run(s, base, eventOf(type, { ...base, member, prefix: settings.prefix || '!' }));
    n++;
  }
  return n;
}
const onJoin = (member, settings) => onMember('join', member, settings);
const onLeave = (member, settings) => onMember('leave', member, settings);

const isScriptButton = (i) => i?.isButton?.() && typeof i.customId === 'string' && i.customId.startsWith(BUTTON);
async function handleButton(interaction) {
  const [, sid, bid] = interaction.customId.split(':');
  const settings = await require('./leveling').getOrCreateSettings(interaction.guildId);
  const script = (await scriptsOf(interaction.guildId)).find((s) => String(s.id) === sid);
  if (!on(settings) || !script || !script.enabled) {
    return interaction.reply({ content: 'Эта кнопка больше не работает: код выключен или удалён.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  if (onCooldown(`${script.id}:b`, interaction.user.id)) return interaction.deferUpdate().catch(() => {}); // its own pause: a button right after the command still works
  const base = { guild: interaction.guild, member: interaction.member, user: interaction.user, channel: interaction.channel, interaction };
  return run(script, base, eventOf('button', { ...base, button: { id: bid, messageId: interaction.message?.id || null }, prefix: settings.prefix || '!' }));
}

/** Timer scripts that are due. */
let timersRunning = false;
async function runTimers(client, now = Date.now()) {
  if (timersRunning) return 0;
  timersRunning = true;
  try {
    const rows = await db().GuildScript.findAll({ where: { trigger: 'timer', enabled: true } });
    let n = 0;
    for (const row of rows) {
      const s = normalize(row);
      if (s.lastRunAt && now - s.lastRunAt < s.every * 60_000) continue;
      const guild = client.guilds.cache.get(s.guildId);
      if (!guild) continue;
      const settings = await require('./leveling').getOrCreateSettings(s.guildId);
      if (!on(settings)) continue;
      await row.update({ lastRunAt: new Date(now) }, { hooks: false }); // reserve the scheduled time before running effects
      const channel = s.channelId ? guild.channels.cache.get(s.channelId) : null;
      await run(s, { guild, channel }, eventOf('timer', { guild, channel, prefix: settings.prefix || '!' })).catch((e) => logger.warn(`Timer script ${s.id} failed: ${e.message}`));
      n++;
    }
    return n;
  } finally {
    timersRunning = false;
  }
}
let timerLoop = null;
function start(client) {
  if (timerLoop) return;
  require('../utils/domainEvents').on('board.moved', async (e, signal) => {
    const guild = client.guilds.cache.get(e.guildId);
    if (!guild) return;
    const card = await require('../../db').BoardCard.findOne({ where: { guildId: e.guildId, id: e.cardId } });
    const channel = card && guild.channels.cache.get(card.channelId);
    if (!channel || signal.aborted) return;
    const settings = await require('./leveling').getOrCreateSettings(e.guildId);
    await onData('board', { guild, channel, member: guild.members.cache.get(e.userId) }, settings, { cardId: card.id, to: e.to, from: e.from }, signal);
  });
  timerLoop = setInterval(() => runTimers(client).catch((e) => logger.warn(`Timer scripts failed: ${e.message}`)), 60_000);
  timerLoop.unref?.();
  registerStopHook('scripts:timers', () => { clearInterval(timerLoop); timerLoop = null; });
}

/**
 * The panel's «Проверить»: runs the code on a made-up event and shows what it would do — nothing is done, nothing stored.
 */
async function dryRun(guildId, code, event) {
  const store = await storeSnapshot(guildId);
  const r = await runTest({ guildId, code, event, store, limits: { ms: LIMITS.MS, memoryMb: LIMITS.MEMORY_MB, effects: LIMITS.EFFECTS } });
  const checks = [];
  if (r.ok) {
    for (const fx of r.effects) {
      if (fx.type === 'reply' || fx.type === 'send' || fx.type === 'dm') {
        try { payloadOf(fx.message, 0); } catch (e) { checks.push(`${fx.type}: ${e.message}`); }
      }
    }
  }
  return { ...r, checks };
}

/** Is the code at least valid JavaScript? (the panel says so before saving) → null or the error. */
async function syntaxError(code) {
  const r = await runTest({ guildId: 0, code: `return; ${code}`, event: {}, store: {}, limits: { ms: 30, memoryMb: 4, effects: 1 } }).catch((e) => ({ ok: false, error: e.message }));
  return r.ok ? null : r.error;
}

const _test = { setRunCode: (fn) => { const old = runCode; runCode = fn; return old; }, reset: () => { cache.clear(); stores.clear(); rate.clear(); cool.clear(); counters.clear(); hooks.clear(); }, flush, applyEffects, roleProblem, runTimers };

module.exports = { onData, roleProblem, canUseChannel, TRIGGERS, LIMITS, BUTTON, DANGEROUS, wordsOf, normalize, scriptsOf, payloadOf, eventOf, run, onMessage, onJoin, onLeave, isScriptButton, handleButton, runTimers, start, dryRun, syntaxError, storeSnapshot, applyStore, clearStore, _test };
