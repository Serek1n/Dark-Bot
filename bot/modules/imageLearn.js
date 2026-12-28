// «Картинки (ИИ)» learn from the server's moderators — the networks themselves are not retrained:
// 1. Under each picture the AI removed, a message in the mod-log (or the «Выдача наказаний» thread of the «Логи» forum)
//    asks «Верно» / «Ошибка». A mistake raises the threshold of that category on this server by STEP_BAD, a confirmation
//    lowers it by STEP_OK, never beyond MIN_OFF…MAX_OFF of the sensitivity's own threshold. The panel shows and resets it.
// 2. After the answer the same message offers to add the picture to the banned (or allowed) pictures of imageBans.js — by
//    its fingerprints, made when it was removed (the message and its picture are gone by then).
// 3. «Память примеров» (off by default): a picture marked «Запомнить как нарушение» / «Запомнить как нормальную» is kept as
//    CLIP's 512 numbers; a new picture very close to one of them is removed or let through without the threshold.
// 4. The AI learning channel (cfg.learnChannelId, optional): members post pictures there to teach the AI. No warnings and
//    no punishments: the AI answers each picture with what it thinks (the picture stays; only 18+ is removed unless the
//    channel is 18+), everyone who sees the channel votes «Верно» / «Ошибка», and the threshold moves only when a moderator
//    approves. A missed violation lowers the threshold. Votes, approvals and follow-ups go to the learning log.
// The picture itself is kept only in memory, shrunk, for PREVIEW_MS — for «Посмотреть», shown to the one who asks.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
const { Op } = require('sequelize');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');
const { increment } = require('../utils/aiMetrics');

const db = () => require('../../db');
const imageMod = () => require('./imageMod');

const PREFIX = 'imgl:';
const STEP_BAD = 0.02; // «Ошибка»: the category removes a little less
const STEP_OK = 0.01; // «Верно»: a little more
const MIN_OFF = -0.05;
const MAX_OFF = 0.1;
const KEEP_MS = 14 * 24 * 3600_000; // the answers wait this long
const PREVIEW_MS = 6 * 3600_000;
const PREVIEW_MAX = 200;
const PREVIEW_SIDE = 512;
const EXAMPLES_MAX = 200; // per server, both kinds
const SIM = { bad: 0.92, ok: 0.9 }; // cosine of CLIP's numbers: from here two pictures count as «the same thing»
const PER_HOUR = 30; // review messages per server an hour: a flood of removals doesn't flood the mod-log
const PER_HOUR_CHANNEL = 60; // pictures of the AI learning channel answered per server an hour
const CACHE_MS = 5 * 60_000;

const ACTS = new Set(['ok', 'bad', 'vok', 'vbad', 'show', 'ban', 'allow', 'membad', 'memok']);
const MOD_ACTS = new Set(['ok', 'bad', 'ban', 'allow', 'membad', 'memok']); // need «Управлять сообщениями»

const round = (x) => Math.round(x * 1000) / 1000;
const clampOff = (x) => Math.min(MAX_OFF, Math.max(MIN_OFF, round(x)));
/**
 * The offset after one answer. flagged: the AI removed the picture — «Ошибка» raises the threshold, «Верно» lowers it a
 * little; let through — «Ошибка» (a missed violation) lowers it, «Верно» keeps it. Pure.
 */
const nextOffset = (offset, verdict, flagged = true) => clampOff((Number(offset) || 0) + (flagged ? (verdict === 'bad' ? STEP_BAD : -STEP_OK) : (verdict === 'bad' ? -STEP_BAD : 0)));

// ---- the thresholds ----
const calibCache = new Map(); // guildId → { at, map: { category: offset } }
async function offsets(guildId) {
  const c = calibCache.get(guildId);
  if (c && Date.now() - c.at < CACHE_MS) return c.map;
  const rows = await db().ImageModCalib.findAll({ where: { guildId }, attributes: ['category', 'offset'], raw: true });
  const map = Object.fromEntries(rows.map((r) => [r.category, Number(r.offset) || 0]));
  calibCache.set(guildId, { at: Date.now(), map });
  if (calibCache.size > 5000) calibCache.delete(calibCache.keys().next().value);
  return map;
}
async function adjust(guildId, category, verdict, flagged = true) {
  return withLock(`imgcalib:${guildId}:${category}`, async () => {
    const [row] = await db().ImageModCalib.findOrCreate({ where: { guildId, category }, defaults: { guildId, category } });
    row.offset = nextOffset(row.offset, verdict, flagged);
    if (verdict === 'bad') row.bad += 1; else row.ok += 1;
    await row.save();
    calibCache.delete(guildId);
    return row.offset;
  });
}
/** Back to the sensitivity's own thresholds: one category or all. */
async function reset(guildId, category = null) {
  const n = await db().ImageModCalib.destroy({ where: { guildId, ...(category ? { category } : {}) } });
  calibCache.delete(guildId);
  return n;
}
/** For the panel: every category with its threshold now. */
async function table(guildId, cfg) {
  const rows = await db().ImageModCalib.findAll({ where: { guildId }, raw: true });
  const by = Object.fromEntries(rows.map((r) => [r.category, r]));
  const im = imageMod();
  return Object.entries(im.CATEGORIES).map(([key, c]) => {
    const r = by[key] || { offset: 0, ok: 0, bad: 0 };
    return { key, reason: c.reason, on: Boolean(cfg?.[key]), base: im.thresholdFor({ level: cfg?.level }, key), offset: Number(r.offset) || 0, now: im.thresholdFor({ level: cfg?.level, calib: { [key]: r.offset } }, key), ok: r.ok, bad: r.bad };
  });
}

// ---- «Память примеров» ----
const toB64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString('base64');
const fromB64 = (s) => new Float32Array(new Uint8Array(Buffer.from(String(s || ''), 'base64')).buffer);
const memCache = new Map(); // guildId → { at, list: [{ id, kind, category, v }] }
async function examples(guildId) {
  const c = memCache.get(guildId);
  if (c && Date.now() - c.at < CACHE_MS) return c.list;
  const rows = await db().ImageModExample.findAll({ where: { guildId }, attributes: ['id', 'kind', 'category', 'emb'], raw: true });
  const list = rows.map((r) => ({ id: r.id, kind: r.kind, category: r.category, v: fromB64(r.emb) }));
  memCache.set(guildId, { at: Date.now(), list });
  if (memCache.size > 2000) memCache.delete(memCache.keys().next().value);
  return list;
}
/** The closest remembered picture that is close enough: { id, kind, category, sim } or null. Pure. */
function nearest(list, emb) {
  if (!emb || !list?.length) return null;
  let best = null;
  for (const x of list) {
    if (x.v.length !== emb.length) continue;
    let s = 0;
    for (let i = 0; i < emb.length; i++) s += x.v[i] * emb[i];
    if (s >= (SIM[x.kind] ?? 1) && (!best || s > best.sim)) best = { id: x.id, kind: x.kind, category: x.category, sim: s };
  }
  return best;
}
async function remember(guildId, kind, category, emb, addedBy) {
  const { ImageModExample, inTransaction } = db();
  const encoded = typeof emb === 'string' ? emb : toB64(emb);
  const vector = fromB64(encoded);
  const result = await inTransaction(async (transaction) => {
    const saved = await ImageModExample.findAll({ where: { guildId }, attributes: ['id', 'kind', 'category', 'emb'], raw: true, transaction });
    const sameKind = saved.filter((item) => item.kind === kind);
    if (sameKind.some((item) => item.emb === encoded)) return { ok: true, already: true };
    const same = nearest(sameKind.map((item) => ({ ...item, v: fromB64(item.emb) })), vector);
    if (same && same.sim > 0.98) return { ok: true, already: true };
    if (saved.length >= EXAMPLES_MAX) return { ok: false, why: 'full' };
    await ImageModExample.create({ guildId, kind, category, emb: encoded, addedBy: addedBy || null }, { transaction });
    return { ok: true };
  });
  memCache.delete(guildId);
  return result;
}
async function forget(guildId) {
  const n = await db().ImageModExample.destroy({ where: { guildId } });
  await db().ImageModEvent.update({ emb: null }, { where: { guildId } });
  memCache.delete(guildId);
  return n;
}
async function counts(guildId) {
  const rows = await db().ImageModExample.findAll({ where: { guildId }, attributes: ['kind', [db().sequelize.fn('COUNT', db().sequelize.col('id')), 'n']], group: ['kind'], raw: true });
  const out = { bad: 0, ok: 0 };
  for (const r of rows) out[r.kind] = Number(r.n) || 0;
  return out;
}
const hitExample = (id) => db().ImageModExample.increment('hits', { where: { id } }).catch(() => {});

// ---- the picture, in memory only ----
const previews = new Map(); // eventId → { at, buf }
async function shrink(buf) {
  try {
    const { createCanvas } = require('@napi-rs/canvas');
    const img = await require('../utils/decoded').decode(buf);
    const k = Math.min(1, PREVIEW_SIDE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
    const c = createCanvas(w, h); const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    return await c.encode('jpeg', 80);
  } catch { return null; }
}
function keepPreview(id, buf) {
  if (!buf) return;
  const now = Date.now();
  for (const [k, p] of previews) if (now - p.at > PREVIEW_MS) previews.delete(k); else break;
  previews.set(id, { at: now, buf });
  while (previews.size > PREVIEW_MAX) previews.delete(previews.keys().next().value);
}
function previewOf(id) {
  const p = previews.get(id);
  return p && Date.now() - p.at <= PREVIEW_MS ? p.buf : null;
}

// ---- the review message ----
const doneOf = (ev) => new Set(String(ev.done || '').split(',').filter(Boolean));
const pct = (x) => `${Math.round(Number(x) * 100)}%`;

const voteLine = (votes) => `Голоса участников: Верно — ${votes?.ok || 0} · Ошибка — ${votes?.bad || 0}`;

/**
 * The message under a removed picture, for its state. votes: { ok, bad } — given, the card is the one of the AI learning
 * channel: members vote, moderators approve. Pure (besides discord.js builders).
 */
function view(ev, { thresholdNow = null, memory = false, votes = null } = {}) {
  const c = imageMod().CATEGORIES[ev.category];
  const done = doneOf(ev);
  const community = Boolean(votes);
  const flagged = ev.flagged !== false;
  const violation = ev.verdict ? (ev.verdict === 'ok') === flagged : null; // what the answer says the picture is
  const lines = [
    `Участник: <@${ev.userId}>${ev.channelId && !community ? ` · канал <#${ev.channelId}>` : ''}`,
    flagged ? `Причина: ${c?.reason || ev.category}` : `Больше всего похожа на: ${c?.reason || ev.category}`,
    `Уверенность нейросети: ${pct(ev.score)} при пороге ${pct(ev.threshold)}`
  ];
  if (ev.place) lines.push(`Где нейросеть это увидела: ${ev.place}`);
  if (community) lines.push('', voteLine(votes));
  if (ev.verdict) {
    lines.push('', `${ev.verdict === 'ok' ? '✅ Верно' : '❌ Ошибка'} (${violation ? 'нарушение' : 'нарушения нет'}) — ${community ? 'утвердил(а)' : 'отметил(а)'} <@${ev.decidedBy}>.${thresholdNow != null ? ` Порог этой категории на сервере теперь ${pct(thresholdNow)}.` : ''}`);
    if (done.has('ban')) lines.push('Картинка и её копии добавлены в запрещённые.');
    if (done.has('allow')) lines.push('Картинка и её копии добавлены в разрешённые.');
    if (done.has('membad')) lines.push('Запомнено как нарушение: похожие картинки будут удаляться.');
    if (done.has('memok')) lines.push('Запомнено как нормальная: похожие картинки нейросеть пропустит.');
  }
  const embed = embeds.baseEmbed(violation === false ? embeds.COLORS.success : violation ? embeds.COLORS.danger : undefined)
    .setTitle(!flagged ? 'ИИ счёл картинку нормальной — верно?' : community || ev.removed === false ? 'ИИ счёл картинку нарушением — верно?' : 'ИИ удалил картинку — проверьте')
    .setDescription(lines.join('\n'));
  if (!ev.verdict) {
    embed.setFooter({ text: community
      ? 'Голосовать может каждый, кто видит канал. Порог меняется, когда модератор утвердит ответ.'
      : 'Ответ подстроит чувствительность этой категории на сервере. Кнопки — для тех, у кого есть право «Управлять сообщениями».' });
  }
  const b = (act, label, style, disabled = false) => new ButtonBuilder().setCustomId(`${PREFIX}${ev.id}:${act}`).setLabel(label).setStyle(style).setDisabled(disabled);
  const show = b('show', 'Посмотреть', ButtonStyle.Secondary);
  const rows = [];
  if (!ev.verdict && community) {
    rows.push([b('vok', 'Верно', ButtonStyle.Success), b('vbad', 'Ошибка', ButtonStyle.Danger), show]);
    rows.push([b('ok', 'Утвердить «Верно»', ButtonStyle.Secondary), b('bad', 'Утвердить «Ошибка»', ButtonStyle.Secondary)]);
  } else if (!ev.verdict) {
    rows.push([b('ok', 'Верно', ButtonStyle.Success), b('bad', 'Ошибка', ButtonStyle.Danger), show]);
  } else if (violation) {
    const row = [];
    if (ev.hashes) row.push(b('ban', done.has('ban') ? 'В запрете ✓' : 'Добавить в запрет картинок', ButtonStyle.Danger, done.has('ban')));
    if (memory && ev.emb) row.push(b('membad', done.has('membad') ? 'Запомнено ✓' : 'Запомнить как нарушение', ButtonStyle.Secondary, done.has('membad')));
    row.push(show);
    rows.push(row);
  } else if (flagged) {
    const row = [];
    if (ev.hashes) row.push(b('allow', done.has('allow') ? 'Разрешена ✓' : 'Добавить в разрешённые', ButtonStyle.Success, done.has('allow')));
    if (memory && ev.emb) row.push(b('memok', done.has('memok') ? 'Запомнено ✓' : 'Запомнить как нормальную', ButtonStyle.Secondary, done.has('memok')));
    row.push(show);
    rows.push(row);
  } else {
    rows.push([show]); // let through, and rightly: nothing to add
  }
  return { embeds: [embed], components: rows.map((r) => new ActionRowBuilder().addComponents(...r)) };
}

/** Votes under one event: { ok, bad }. */
async function votesOf(eventId) {
  const rows = await db().ImageModVote.findAll({ where: { eventId }, attributes: ['vote'], raw: true });
  const out = { ok: 0, bad: 0 };
  for (const r of rows) if (r.vote in out) out[r.vote]++;
  return out;
}

/** A line in the learning log (cfg.learnLogChannelId). Never throws. */
async function learnLog(guild, cfg, { title, lines, color, url = null }) {
  try {
    if (!cfg?.learnLogChannelId || !guild) return false;
    const ch = await guild.channels.fetch(cfg.learnLogChannelId).catch(() => null);
    if (!ch?.isTextBased?.()) return false;
    const e = embeds.baseEmbed(color).setTitle(title).setDescription([...lines, ...(url ? [`[К проверке](${url})`] : [])].join('\n'));
    return Boolean(await ch.send({ embeds: [e], allowedMentions: { parse: [] } }).catch(() => null));
  } catch { return false; }
}

/** For the panel: the latest questions with their votes and answers. */
async function journal(guildId, limit = 20) {
  const { ImageModEvent, ImageModVote } = db();
  const evs = await ImageModEvent.findAll({ where: { guildId }, order: [['id', 'DESC']], limit, attributes: ['id', 'userId', 'category', 'score', 'flagged', 'verdict', 'decidedBy', 'done', 'createdAt'], raw: true });
  if (!evs.length) return [];
  const votes = await ImageModVote.findAll({ where: { eventId: { [Op.in]: evs.map((e) => e.id) } }, attributes: ['eventId', 'vote'], raw: true });
  const by = {};
  for (const v of votes) { const o = (by[v.eventId] ||= { ok: 0, bad: 0 }); if (v.vote in o) o[v.vote]++; }
  return evs.map((e) => ({ ...e, votes: by[e.id] || { ok: 0, bad: 0 }, done: String(e.done || '').split(',').filter(Boolean) }));
}

const hourly = new Map(); // guildId → { hour, n }
function takeSlot(guildId, now = Date.now()) {
  const hour = Math.floor(now / 3600_000);
  const h = hourly.get(guildId);
  if (!h || h.hour !== hour) { hourly.set(guildId, { hour, n: 1 }); if (hourly.size > 5000) hourly.delete(hourly.keys().next().value); return true; }
  if (h.n >= PER_HOUR) return false;
  h.n++;
  return true;
}
let lastPurge = 0;
async function purge(now = Date.now()) {
  if (now - lastPurge < 3600_000) return 0;
  lastPurge = now;
  const where = { createdAt: { [Op.lt]: new Date(now - KEEP_MS) } };
  await db().ImageModVote.destroy({ where }).catch(() => 0);
  return db().ImageModEvent.destroy({ where }).catch(() => 0);
}

/**
 * The AI removed a picture: write the event and post the question under it. v: imageMod.verdict(); threshold: the one
 * used; buf: the picture; emb: CLIP's numbers if «Память примеров» made them. Never throws; the event or null.
 */
async function record({ message, settings, cfg, v, threshold, buf, emb = null, place = null, removed = null }) {
  try {
    if (cfg?.learn === false || !message?.guild) return null;
    const guild = message.guild;
    if (!takeSlot(guild.id)) return null;
    purge().catch(() => {});
    const ib = require('./imageBans');
    const fp = await ib.fingerprints(buf, { all: true }).catch(() => null);
    const ev = await db().ImageModEvent.create({
      guildId: guild.id, channelId: message.channelId || null, userId: message.author?.id || null, category: v.key, score: v.score,
      threshold, removed, place: place ? String(place).slice(0, 80) : null, hashes: fp?.length ? fp.join(':') : null, emb: cfg.memory && emb ? toB64(emb) : null
    });
    keepPreview(ev.id, await shrink(buf));
    const payload = view(ev, { memory: Boolean(cfg.memory) });
    if (settings?.modLogChannelId) {
      const ch = await guild.channels.fetch(settings.modLogChannelId).catch(() => null);
      if (ch?.isTextBased?.() && (await ch.send({ ...payload, allowedMentions: { parse: [] } }).catch(() => null))) return ev;
    }
    await require('./serverLog').sendLog(guild.id, 'punishments', payload.embeds[0], { components: payload.components });
    return ev;
  } catch (err) {
    logger.warn(`Image learning: record failed: ${err.message}`);
    return null;
  }
}

/** Is the message in the AI learning channel (or a thread of it)? Pure. */
const inLearnChannel = (cfg, message) => Boolean(cfg?.learnChannelId && message?.channelId &&
  (message.channelId === cfg.learnChannelId || message.channel?.parentId === cfg.learnChannelId));

const hourlyChannel = new Map();
/**
 * A picture posted in the AI learning channel: no warning, no punishment — the AI's opinion as a question under it.
 * v: { key, score, min } — the category it flagged or, let through, the closest one; flagged: did it pass the threshold;
 * removed: the message was removed (flagged, not an 18+ channel). Never throws; the event or null.
 */
async function recordChannel({ message, cfg, v, flagged, removed, removedForPicture = removed, buf, emb = null }) {
  try {
    if (!message?.guild) return null;
    const guild = message.guild;
    const hour = Math.floor(Date.now() / 3600_000);
    const h = hourlyChannel.get(guild.id);
    if (h && h.hour === hour && h.n >= PER_HOUR_CHANNEL) return null;
    if (!h || h.hour !== hour) { hourlyChannel.set(guild.id, { hour, n: 1 }); if (hourlyChannel.size > 5000) hourlyChannel.delete(hourlyChannel.keys().next().value); } else h.n++;
    purge().catch(() => {});
    const fp = await require('./imageBans').fingerprints(buf, { all: true }).catch(() => null);
    const ev = await db().ImageModEvent.create({
      guildId: guild.id, channelId: message.channelId || null, userId: message.author?.id || null, category: v.key, score: v.score,
      threshold: v.min, flagged: Boolean(flagged), removed: Boolean(removedForPicture), hashes: fp?.length ? fp.join(':') : null, emb: cfg.memory && emb ? toB64(emb) : null
    });
    keepPreview(ev.id, await shrink(buf));
    const payload = { ...view(ev, { memory: Boolean(cfg.memory), votes: { ok: 0, bad: 0 } }), allowedMentions: { parse: [] } };
    const sent = (!removed && (await message.reply?.(payload).catch(() => null))) || (await message.channel?.send?.(payload).catch(() => null));
    if (!sent) logger.warn(`Image learning: cannot post in the AI channel of ${guild.id}`);
    return ev;
  } catch (err) {
    logger.warn(`Image learning: channel record failed: ${err.message}`);
    return null;
  }
}

async function imagesCfg(guildId) {
  const { getOrCreateSettings } = require('./leveling');
  const settings = await getOrCreateSettings(guildId);
  return require('../utils/moduleConfig').read(settings, 'images');
}
async function thresholdNow(guildId, category) {
  const cfg = await imagesCfg(guildId);
  return { cfg, now: imageMod().thresholdFor({ ...cfg, calib: await offsets(guildId) }, category) };
}

const isLearnButton = (i) => Boolean(i.isButton?.() && String(i.customId || '').startsWith(PREFIX));

const VERDICT = { ok: '✅ Верно', bad: '❌ Ошибка' };
const msgUrl = (i) => (i.message?.id ? `https://discord.com/channels/${i.guildId}/${i.channelId}/${i.message.id}` : null);
const evLine = (ev) => `Проверка №${ev.id} · ${ev.flagged === false ? 'ИИ: нормальная' : 'ИИ: нарушение'} · ${imageMod().CATEGORIES[ev.category]?.reason || ev.category} · ${pct(ev.score)}`;

async function handleLearnButton(interaction) {
  const [, idStr, act] = String(interaction.customId).split(':');
  const id = Number(idStr) || 0;
  const tell = (text, kind = 'error') => interaction.reply({ embeds: [embeds[kind](text)], flags: MessageFlags.Ephemeral });
  if (!interaction.inGuild?.() || !ACTS.has(act)) return null;
  const isMod = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages));
  const cfg0 = await imagesCfg(interaction.guildId);
  const inChannel = inLearnChannel(cfg0, interaction);
  if (!isMod && (MOD_ACTS.has(act) || !inChannel)) {
    return tell(inChannel ? 'Утверждать ответ могут те, у кого есть право «Управлять сообщениями». Проголосуйте кнопками «Верно» или «Ошибка».' : 'Отвечать могут те, у кого есть право «Управлять сообщениями».');
  }
  const { ImageModEvent, ImageModVote } = db();
  const ev = await ImageModEvent.findOne({ where: { id, guildId: interaction.guildId } });
  if (!ev) return tell('Эта проверка устарела: ответы ждут 14 дней.', 'info');
  const votes = inChannel ? await votesOf(ev.id) : null;
  const log = (title, lines, color) => learnLog(interaction.guild, cfg0, { title, lines: [evLine(ev), ...lines], color, url: msgUrl(interaction) });

  if (act === 'show') {
    // 18+ is shown to members only in a channel Discord marks age-restricted
    if (!isMod && ev.category === 'sexual' && !(interaction.channel?.nsfw || interaction.channel?.parent?.nsfw)) return tell('Картинки 18+ участникам показываются, только если канал обучения отмечен в Discord как 18+.', 'info');
    const buf = previewOf(ev.id);
    if (!buf) return tell('Картинки уже нет: бот держит её в памяти 6 часов и никуда не сохраняет.', 'info');
    return interaction.reply({ content: 'Удалённая картинка — видна только вам.', files: [new AttachmentBuilder(buf, { name: 'SPOILER_picture.jpg' })], flags: MessageFlags.Ephemeral });
  }

  if (act === 'vok' || act === 'vbad') {
    if (ev.verdict) return tell('Модератор уже утвердил ответ — голосование закрыто.', 'info');
    const vote = act === 'vok' ? 'ok' : 'bad';
    const old = await ImageModVote.findOne({ where: { eventId: ev.id, userId: interaction.user.id } });
    if (old?.vote === vote) return tell('Ваш голос уже учтён.', 'info');
    if (old) { old.vote = vote; await old.save(); } else await ImageModVote.create({ eventId: ev.id, guildId: ev.guildId, userId: interaction.user.id, vote });
    const now = await votesOf(ev.id);
    log(old ? 'Голос изменён' : 'Голос', [`<@${interaction.user.id}>: ${VERDICT[vote]}`, voteLine(now)]);
    return interaction.update(view(ev, { memory: Boolean(cfg0.memory), votes: now }));
  }

  if (act === 'ok' || act === 'bad') {
    const [n] = await ImageModEvent.update({ verdict: act, decidedBy: interaction.user.id }, { where: { id: ev.id, verdict: null } });
    if (!n) return tell('На эту картинку уже ответили.', 'info');
    if (ev.removed && ev.flagged && act === 'bad') increment('ai_image_false_removal_total');
    await adjust(ev.guildId, ev.category, act, ev.flagged !== false);
    await ev.reload();
    const { cfg, now } = await thresholdNow(ev.guildId, ev.category);
    logger.info(`Image learning: ${act} on ${ev.category} in ${ev.guildId} by ${interaction.user.id}`);
    log('Ответ утверждён', [`${VERDICT[act]} (${(act === 'ok') === (ev.flagged !== false) ? 'нарушение' : 'нарушения нет'}) — <@${interaction.user.id}>`, ...(votes ? [voteLine(votes)] : []), `Порог категории теперь ${pct(now)}`], act === 'bad' ? embeds.COLORS.success : embeds.COLORS.danger);
    return interaction.update(view(ev, { thresholdNow: now, memory: Boolean(cfg.memory), votes }));
  }

  return withLock(`image-learn-action:${ev.id}`, () => learnAction(interaction, act, ev, votes, tell, log));
}

async function learnAction(interaction, act, ev, votes, tell, log) {
  await ev.reload();
  if (!ev.verdict) return tell('Сначала ответьте «Верно» или «Ошибка».', 'info');
  const done = doneOf(ev);
  if (done.has(act)) return tell('Это уже сделано.', 'info');
  const { cfg, now } = await thresholdNow(ev.guildId, ev.category);
  if (act === 'ban' || act === 'allow') {
    if (!ev.hashes) return tell('У этой картинки нет отпечатка — добавьте её командой «Ban picture» или «Allow picture».');
    const r = await require('./imageBans').ban(ev.guildId, previewOf(ev.id), interaction.user.id, act, { fp: String(ev.hashes).split(':') });
    if (!r.ok) return tell(r.why === 'full' ? `Список полон (${require('./imageBans').MAX_PER_GUILD}). Уберите ненужные картинки в панели: «Автомодерация» → «Картинки (ИИ)».` : 'Не получилось добавить картинку.');
  } else {
    if (!cfg.memory) return tell('«Память примеров» выключена. Включите её в панели: «Автомодерация» → «Картинки (ИИ)».', 'info');
    if (!ev.emb) return tell('Для этой картинки нет данных для памяти: она была удалена, когда память была выключена.', 'info');
    const r = await remember(ev.guildId, act === 'membad' ? 'bad' : 'ok', ev.category, ev.emb, interaction.user.id);
    if (!r.ok) return tell(`Память полна (${EXAMPLES_MAX} примеров). Очистите её в панели: «Автомодерация» → «Картинки (ИИ)».`);
  }
  done.add(act);
  const { ImageModEvent } = db();
  const [updated] = await ImageModEvent.update({ done: [...done].join(',') }, { where: { id: ev.id, done: ev.done } });
  if (!updated) return tell('Состояние проверки изменилось. Нажмите ещё раз.', 'info');
  await ev.reload();
  log({ ban: 'Добавлена в запрещённые', allow: 'Добавлена в разрешённые', membad: 'Запомнена как нарушение', memok: 'Запомнена как нормальная' }[act], [`<@${interaction.user.id}>`]);
  return interaction.update(view(ev, { thresholdNow: now, memory: Boolean(cfg.memory), votes }));
}

module.exports = {
  offsets, adjust, reset, table, examples, nearest, remember, forget, counts, hitExample, record, recordChannel, inLearnChannel, view, previewOf, votesOf, journal,
  isLearnButton, handleLearnButton, nextOffset, toB64, fromB64,
  STEP_BAD, STEP_OK, MIN_OFF, MAX_OFF, EXAMPLES_MAX, SIM, PREFIX,
  _test: { previews, keepPreview, hourly, hourlyChannel, takeSlot, calibCache, memCache, resetPurge: () => { lastPurge = 0; }, purge }
};
