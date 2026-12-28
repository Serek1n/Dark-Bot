// Tournaments (/tournament): single elimination with a bracket drawn as a picture.
//   - Registration: «Записаться» asks for the name of the player or team; the one who signs up is its captain.
//   - The organizer may call the roll («Перекличка»): at the start only those who answered «На месте» play.
//   - «Начать»: the order is drawn at random; when the number is not a power of two, the first ones skip round 1 (a bye).
//     Each match gets a message with both captains and «Сообщить счёт».
//   - Each captain reports the score on their own. The same score — the match is done; different — a private
//     thread is opened with the judges (the judge role, the organizer, «Управлять сервером»), who pick the winner.
//   - A round is over — the next one starts; the final decides the winner. The bracket picture on the card is redrawn
//     with the server's colours, at most once in 10 s (bot/utils/liveEdit.js, COL-04).
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const live = require('../utils/liveEdit');
const { withLock } = require('../utils/lock');

const P = PermissionFlagsBits;
const PREFIX = 'trn:'; // trn:<action>:<id>[:<side>]
const KEEP_DAYS = 30;
const MAX_OPEN = 5; // tournaments not ended on a server

class TournamentError extends Error {}
const fail = (text) => { throw new TournamentError(text); };

const isOrganizer = (member, t) => Boolean(member && (member.id === t.ownerId || member.permissions?.has?.(P.ManageGuild)));
const isJudge = (member, t) => Boolean(isOrganizer(member, t) || (t.judgeRoleId && member?.roles?.cache?.has?.(t.judgeRoleId)));
const pow2 = (n) => { let p = 2; while (p < n) p *= 2; return p; };
const roundsOf = (n) => Math.max(1, Math.round(Math.log2(pow2(Math.max(2, n)))));
const roundName = (round, total) => (round === total ? 'Финал' : round === total - 1 ? 'Полуфинал' : `Раунд ${round}`);

// ---------------------------------------------------------------- the bracket picture
async function drawBracket(t, entrants, matches, look) {
  const { createCanvas } = require('@napi-rs/canvas');
  const kit = require('./rankCard').cardKit;
  kit.ensureFonts();
  const pal = require('./appearance').palette(look || {});
  const byId = new Map(entrants.map((e) => [e.id, e]));
  const total = roundsOf(entrants.filter((e) => e.seed != null).length);
  const first = Math.max(1, matches.filter((m) => m.round === 1).length);
  const BOX_W = 230; const BOX_H = 56; const GAP_X = 50; const PAD = 28; const HEAD = 70;
  const slotH = 76;
  const W = PAD * 2 + total * BOX_W + (total - 1) * GAP_X;
  const H = HEAD + PAD + first * slotH;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = pal.paper; ctx.font = 'bold 26px CardSansBold, CardFallbackBold';
  ctx.fillText(kit.truncateToWidth(ctx, t.name, W - PAD * 2), PAD, 40);
  const centers = new Map(); // `${round}:${slot}` -> y
  for (let r = 1; r <= total; r++) {
    const x = PAD + (r - 1) * (BOX_W + GAP_X);
    ctx.fillStyle = pal.fog; ctx.font = '15px CardSans, CardFallback';
    ctx.fillText(roundName(r, total), x, HEAD - 8);
    const count = first / 2 ** (r - 1);
    for (let s = 0; s < count; s++) {
      const y = r === 1 ? HEAD + s * slotH + (slotH - BOX_H) / 2 + BOX_H / 2 : (centers.get(`${r - 1}:${s * 2}`) + centers.get(`${r - 1}:${s * 2 + 1}`)) / 2;
      centers.set(`${r}:${s}`, y);
      const m = matches.find((x2) => x2.round === r && x2.slot === s);
      const top = y - BOX_H / 2;
      if (r > 1) { // the lines from the two matches before
        ctx.strokeStyle = pal.hairline; ctx.lineWidth = 2;
        const px = x - GAP_X; const mid = x - GAP_X / 2;
        for (const yy of [centers.get(`${r - 1}:${s * 2}`), centers.get(`${r - 1}:${s * 2 + 1}`)]) { ctx.beginPath(); ctx.moveTo(px, yy); ctx.lineTo(mid, yy); ctx.lineTo(mid, y); ctx.lineTo(x, y); ctx.stroke(); }
      }
      ctx.fillStyle = m?.status === 'disputed' ? pal.raised : pal.panel;
      kit.roundRect(ctx, x, top, BOX_W, BOX_H, 8); ctx.fill();
      if (m?.status === 'disputed') { ctx.strokeStyle = pal.ember; ctx.lineWidth = 2; ctx.stroke(); }
      const score = m?.score ? m.score.split(':') : [];
      [[m?.aId, 0], [m?.bId, 1]].forEach(([id, i]) => {
        const e = id ? byId.get(id) : null;
        const won = m?.winnerId && m.winnerId === id;
        ctx.fillStyle = won ? pal.ember : e ? pal.paper : pal.fog;
        ctx.font = `${won ? 'bold ' : ''}15px ${won ? 'CardSansBold, CardFallbackBold' : 'CardSans, CardFallback'}`;
        const label = e ? e.name : (m && m.status === 'done' && r === 1 ? '—' : '…');
        ctx.fillText(kit.truncateToWidth(ctx, label, BOX_W - 50), x + 12, top + 22 + i * 22);
        if (score[i] != null) { ctx.textAlign = 'right'; ctx.fillText(score[i], x + BOX_W - 12, top + 22 + i * 22); ctx.textAlign = 'left'; }
      });
    }
  }
  return canvas.encode('png');
}
const drawLimited = (...a) => require('../utils/renderQueue').run(() => drawBracket(...a));

// ---------------------------------------------------------------- the card
async function card(t, opts = {}) {
  const entrants = await db.TournamentEntrant.findAll({ where: { tournamentId: t.id }, order: [['id', 'ASC']] });
  const matches = await db.TournamentMatch.findAll({ where: { tournamentId: t.id }, order: [['round', 'ASC'], ['slot', 'ASC']] });
  const state = { registration: 'Идёт запись', checkin: 'Перекличка: капитаны, нажмите «На месте»', running: `Идёт: ${roundName(t.round, roundsOf(entrants.filter((e) => e.seed != null).length))}`, finished: 'Турнир окончен', cancelled: 'Турнир отменён' }[t.status];
  const e = new EmbedBuilder().setColor(t.status === 'cancelled' ? 0x5c5f66 : t.status === 'finished' ? 0x3ba55d : 0x9a93ff).setTitle(t.name)
    .setFooter({ text: `Турнир №${t.id} · организатор может отменить его в веб-панели` });
  const lines = [`**${state}** · ${t.teamSize > 1 ? `команды по ${t.teamSize}` : 'один на один'} · мест ${t.maxTeams} · организует <@${t.ownerId}>`];
  if (t.status === 'finished' && t.winnerId) lines.push(`Победитель: **${entrants.find((x) => x.id === t.winnerId)?.name || '—'}**`);
  if (['registration', 'checkin'].includes(t.status)) {
    lines.push(`Записались (${entrants.length}/${t.maxTeams}):`);
    lines.push(entrants.length ? entrants.slice(0, 40).map((x) => `${t.status === 'checkin' ? (x.checkedIn ? '✓ ' : '· ') : ''}${x.name} — <@${x.captainId}>`).join('\n') : 'пока никто');
    if (entrants.length > 40) lines.push(`…и ещё ${entrants.length - 40}`);
  }
  e.setDescription(lines.join('\n').slice(0, 4000));
  const payload = { embeds: [e], components: [], allowedMentions: { parse: [] }, files: [], attachments: [] };
  if (['running', 'finished'].includes(t.status) && matches.length && !opts.noImage) {
    const png = await drawLimited(t, entrants, matches, opts.look || await require('./appearance').forGuild(t.guildId).catch(() => null)).catch((err) => { logger.warn(`Bracket ${t.id}: ${err.message}`); return null; });
    if (png) { payload.files = [new AttachmentBuilder(png, { name: 'bracket.png' })]; e.setImage('attachment://bracket.png'); }
  }
  if (['registration', 'checkin'].includes(t.status)) {
    payload.components = [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}reg:${t.id}`).setLabel('Записаться').setStyle(ButtonStyle.Primary).setDisabled(entrants.length >= t.maxTeams),
        new ButtonBuilder().setCustomId(`${PREFIX}quit:${t.id}`).setLabel('Выйти').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`${PREFIX}here:${t.id}`).setLabel('На месте').setStyle(ButtonStyle.Success).setDisabled(t.status !== 'checkin')),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`${PREFIX}roll:${t.id}`).setLabel('Перекличка').setStyle(ButtonStyle.Secondary).setDisabled(t.status !== 'registration'),
        new ButtonBuilder().setCustomId(`${PREFIX}start:${t.id}`).setLabel('Начать').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${PREFIX}cancel:${t.id}`).setLabel('Отменить').setStyle(ButtonStyle.Danger))
    ];
  }
  return payload;
}

async function channelOf(client, t) { return client.channels?.cache?.get(t.channelId) || (await client.channels?.fetch?.(t.channelId).catch(() => null)); }
function refresh(client, t, final = false) {
  const key = `tournament:${t.id}`;
  const edit = async () => {
    const fresh = await db.Tournament.findByPk(t.id);
    if (!fresh) return;
    const ch = await channelOf(client, fresh);
    const msg = ch?.messages && fresh.messageId ? await ch.messages.fetch(fresh.messageId).catch(() => null) : null;
    if (!msg) throw Object.assign(new Error('the card is gone'), { code: 10008 });
    await msg.edit(await card(fresh));
  };
  if (final) return live.now(key, edit).catch(() => {});
  live.schedule(key, edit, { guildId: t.guildId, kind: 'tournament', ref: t.id, channelId: t.channelId, messageId: t.messageId });
  return Promise.resolve();
}

// ---------------------------------------------------------------- create, sign up
async function create(interaction, { name, teamSize, maxTeams, judgeRole }) {
  const say = (t, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(t) : embeds.error(t)], flags: MessageFlags.Ephemeral });
  const m = interaction.member;
  if (!m?.permissions?.has?.(P.ManageGuild) && !m?.permissions?.has?.(P.ManageEvents)) return say('Проводить турниры могут участники с правом «Управлять событиями» или «Управлять сервером».');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (clean.length < 2) return say('Название слишком короткое.');
  const channel = interaction.channel;
  if (!channel?.send) return say('В этот канал бот не может написать.');
  const t = await db.inTransaction(async (transaction) => {
    const where = { guildId: interaction.guild.id, status: { [Op.in]: ['registration', 'checkin', 'running'] } };
    if ((await db.Tournament.count({ where, transaction })) >= MAX_OPEN) return null;
    return db.Tournament.create({ guildId: interaction.guild.id, channelId: channel.id, ownerId: interaction.user.id, name: clean,
      teamSize: Math.max(1, Math.min(10, teamSize || 1)), maxTeams: Math.max(4, Math.min(64, maxTeams || 16)), judgeRoleId: judgeRole || null }, { transaction });
  });
  if (!t) return say(`На сервере уже идёт ${MAX_OPEN} турниров — дождитесь, пока какой-то закончится.`);
  const msg = await channel.send(await card(t)).catch((err) => { logger.warn(`Tournament card in ${interaction.guild.id}: ${err.message}`); return null; });
  if (!msg) { await t.destroy(); return say('Не удалось отправить карточку: проверьте права бота в этом канале.'); }
  t.messageId = msg.id;
  await t.save();
  return say('Турнир создан, запись открыта. Когда все соберутся, нажмите «Начать» на карточке (можно сначала устроить перекличку).', true);
}

function regForm(tid, teamSize) {
  return new ModalBuilder().setCustomId(`${PREFIX}regform:${tid}`).setTitle('Запись на турнир').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel(teamSize > 1 ? 'Название команды' : 'Как вас записать').setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(40).setRequired(true))
  );
}
async function signUp(t, userId, name) {
  if (t.status !== 'registration') fail('Запись уже закрыта.');
  const clean = String(name || '').replace(/[`*_~|<>@#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (clean.length < 2) fail('Название слишком короткое.');
  if (await db.TournamentEntrant.findOne({ where: { tournamentId: t.id, captainId: userId } })) fail('Вы уже записаны.');
  const all = await db.TournamentEntrant.findAll({ where: { tournamentId: t.id }, attributes: ['name'] });
  if (all.length >= t.maxTeams) fail('Мест больше нет.');
  if (all.some((x) => x.name.toLowerCase() === clean.toLowerCase())) fail('Такое название уже занято.');
  await db.TournamentEntrant.create({ tournamentId: t.id, name: clean, captainId: userId });
  return `Вы записаны как «${clean}».${t.teamSize > 1 ? ' Вы — капитан: счёт матчей сообщаете вы.' : ''}`;
}
async function quit(t, userId) {
  if (!['registration', 'checkin'].includes(t.status)) fail('Турнир уже идёт — выйти можно, только проиграв или попросив организатора отменить турнир.');
  const n = await db.TournamentEntrant.destroy({ where: { tournamentId: t.id, captainId: userId } });
  if (!n) fail('Вы не записаны.');
  return 'Вы больше не участвуете.';
}
async function here(t, userId) {
  if (t.status !== 'checkin') fail('Перекличка не идёт.');
  const e = await db.TournamentEntrant.findOne({ where: { tournamentId: t.id, captainId: userId } });
  if (!e) fail('Вы не записаны.');
  if (e.checkedIn) fail('Вы уже отметились.');
  e.checkedIn = true; await e.save();
  return 'Отмечено: вы на месте.';
}
async function roll(client, t) {
  if (t.status !== 'registration') fail('Перекличку можно начать только во время записи.');
  const all = await db.TournamentEntrant.findAll({ where: { tournamentId: t.id } });
  if (all.length < 2) fail('Записались меньше двух — перекличке не из кого выбирать.');
  t.status = 'checkin'; await t.save();
  const ch = await channelOf(client, t);
  await ch?.send?.({ content: `Перекличка турнира «${t.name}»: ${all.map((e) => `<@${e.captainId}>`).join(' ')} — нажмите «На месте» на карточке. Кто не отметится до начала, не сыграет.`, allowedMentions: { users: all.map((e) => e.captainId) } }).catch(() => {});
  return 'Перекличка начата. Когда капитаны отметятся, нажмите «Начать».';
}

// ---------------------------------------------------------------- matches
function matchRow(m, judged = false) {
  if (judged) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}judge:${m.id}:a`).setLabel('Победа первого').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`${PREFIX}judge:${m.id}:b`).setLabel('Победа второго').setStyle(ButtonStyle.Primary));
  }
  return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${PREFIX}score:${m.id}`).setLabel('Сообщить счёт').setStyle(ButtonStyle.Primary).setDisabled(m.status === 'done'));
}
async function postMatch(client, t, m, total) {
  const [a, b] = await Promise.all([db.TournamentEntrant.findByPk(m.aId), db.TournamentEntrant.findByPk(m.bId)]);
  const ch = await channelOf(client, t);
  const msg = await ch?.send?.({ content: `**${t.name} · ${roundName(m.round, total)}, матч ${m.slot + 1}:** ${a.name} (<@${a.captainId}>) против ${b.name} (<@${b.captainId}>). После игры оба капитана нажимают «Сообщить счёт».`,
    components: [matchRow(m)], allowedMentions: { users: [a.captainId, b.captainId] } }).catch(() => null);
  if (msg) { m.messageId = msg.id; await m.save(); }
}

/** Makes the matches of a round from the winners in bracket order; a match with one side is won at once. */
async function makeRound(client, t, round, sides, total) {
  t.round = round; await t.save();
  for (let s = 0; s < sides.length / 2; s++) {
    const a = sides[s * 2] ?? null; const b = sides[s * 2 + 1] ?? null;
    const lone = !a || !b;
    const m = await db.TournamentMatch.create({ tournamentId: t.id, round, slot: s, aId: a || b, bId: lone ? null : b, status: lone ? 'done' : 'pending', winnerId: lone ? (a || b) : null });
    if (!lone) await postMatch(client, t, m, total);
  }
  return advanceIfDone(client, t);
}

async function start(client, t, now = Date.now()) {
  if (!['registration', 'checkin'].includes(t.status)) fail('Турнир уже начат или окончен.');
  let list = await db.TournamentEntrant.findAll({ where: { tournamentId: t.id } });
  if (t.status === 'checkin') {
    const absent = list.filter((e) => !e.checkedIn);
    if (absent.length) await db.TournamentEntrant.destroy({ where: { id: { [Op.in]: absent.map((e) => e.id) } } });
    list = list.filter((e) => e.checkedIn);
  }
  if (list.length < 2) fail('Для турнира нужно хотя бы два участника.');
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  for (let i = 0; i < list.length; i++) { list[i].seed = i + 1; await list[i].save(); }
  t.status = 'running'; await t.save();
  // a bracket of P places: byes go to the first seeds — seed k meets seed P+1-k, missing seeds are byes
  const Pn = pow2(list.length);
  const order = bracketOrder(Pn);
  const sides = order.map((seed) => list[seed - 1]?.id ?? null);
  void now;
  await makeRound(client, t, 1, sides, roundsOf(list.length));
  return `Турнир начат: ${list.length} участников, ${roundsOf(list.length)} раунд(а). Матчи — в канале.`;
}
/** 1..P in the order of the classic bracket (1 meets P, the strongest meet late). */
function bracketOrder(Pn) {
  let order = [1, 2];
  while (order.length < Pn) { const n = order.length * 2; order = order.flatMap((s) => [s, n + 1 - s]); }
  return order;
}

async function advanceIfDone(client, t) {
  const round = await db.TournamentMatch.findAll({ where: { tournamentId: t.id, round: t.round }, order: [['slot', 'ASC']] });
  if (!round.length || round.some((m) => m.status !== 'done')) { await refresh(client, t); return null; }
  const losers = round.flatMap((m) => [m.aId, m.bId]).filter((id) => id && !round.some((m) => m.winnerId === id));
  if (losers.length) await db.TournamentEntrant.update({ out: true }, { where: { id: { [Op.in]: losers } } });
  const total = roundsOf(await db.TournamentEntrant.count({ where: { tournamentId: t.id, seed: { [Op.ne]: null } } }));
  if (round.length === 1) {
    t.status = 'finished'; t.winnerId = round[0].winnerId; t.endedAt = new Date();
    await t.save();
    const w = await db.TournamentEntrant.findByPk(t.winnerId);
    const ch = await channelOf(client, t);
    await ch?.send?.({ content: `Турнир «${t.name}» окончен. Победитель — **${w?.name}** (<@${w?.captainId}>)!`, allowedMentions: { users: w ? [w.captainId] : [] } }).catch(() => {});
    require('../utils/domainEvents').emit('tournament.finished', { guildId: t.guildId, userId: w?.captainId, tournamentId: t.id, name: t.name, winner: w?.name || '' });
    await refresh(client, t, true);
    return 'finished';
  }
  return makeRound(client, t, t.round + 1, round.map((m) => m.winnerId), total);
}

function scoreForm(mid) {
  return new ModalBuilder().setCustomId(`${PREFIX}scoreform:${mid}`).setTitle('Счёт матча').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('mine').setLabel('Ваши очки').setStyle(TextInputStyle.Short).setMaxLength(4).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('theirs').setLabel('Очки соперника').setStyle(TextInputStyle.Short).setMaxLength(4).setRequired(true))
  );
}

async function setWinner(client, t, m, winnerId, score, by) {
  m.winnerId = winnerId; m.status = 'done'; m.score = score; m.decidedBy = by;
  await m.save();
  const ch = await channelOf(client, t);
  const msg = ch?.messages && m.messageId ? await ch.messages.fetch(m.messageId).catch(() => null) : null;
  const w = await db.TournamentEntrant.findByPk(winnerId);
  if (msg) await msg.edit({ content: `${msg.content || ''}\n**Итог:** ${score || 'решение судьи'} — победил(а) ${w?.name}.`.slice(0, 2000), components: [], allowedMentions: { parse: [] } }).catch(() => {});
  if (m.threadId) { const th = ch?.guild?.channels?.cache?.get(m.threadId); await th?.setArchived?.(true, 'Матч решён').catch(() => {}); }
  return advanceIfDone(client, t);
}

/** A captain reports the score. Returns the text for them. */
async function report(client, t, m, userId, mine, theirs) {
  if (m.status === 'done') fail('Этот матч уже решён.');
  const [a, b] = await Promise.all([db.TournamentEntrant.findByPk(m.aId), db.TournamentEntrant.findByPk(m.bId)]);
  const side = a?.captainId === userId ? 'a' : b?.captainId === userId ? 'b' : null;
  if (!side) fail('Счёт сообщают капитаны этого матча.');
  const x = Number(mine); const y = Number(theirs);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > 999 || y > 999) fail('Очки — целые числа от 0 до 999.');
  if (x === y) fail('Ничьих на выбывание не бывает — доиграйте до победы.');
  const asA = side === 'a' ? `${x}:${y}` : `${y}:${x}`;
  if (side === 'a') m.reportA = asA; else m.reportB = asA;
  await m.save();
  const other = side === 'a' ? m.reportB : m.reportA;
  if (!other) return 'Счёт записан. Ждём, что скажет капитан соперника.';
  if (other === asA) {
    const [pa, pb] = asA.split(':').map(Number);
    await setWinner(client, t, m, pa > pb ? m.aId : m.bId, asA, null);
    return 'Счёт совпал — матч засчитан.';
  }
  if (m.status !== 'disputed') {
    m.status = 'disputed'; await m.save();
    await openDispute(client, t, m, a, b);
    await refresh(client, t);
  }
  return 'Ваш счёт не совпал со счётом соперника — открыта ветка с судьями, они решат.';
}

async function openDispute(client, t, m, a, b) {
  const ch = await channelOf(client, t);
  const msg = ch?.messages && m.messageId ? await ch.messages.fetch(m.messageId).catch(() => null) : null;
  const thread = await (ch?.threads?.create?.({ name: `Спор: ${a.name} — ${b.name}`.slice(0, 100), type: ChannelType.PrivateThread, invitable: false, reason: 'Спор о счёте' }) || Promise.resolve(null)).catch(() => null);
  const target = thread || ch;
  if (thread) { for (const id of [a.captainId, b.captainId, t.ownerId]) await thread.members?.add?.(id).catch(() => {}); m.threadId = thread.id; await m.save(); }
  const judges = t.judgeRoleId ? `<@&${t.judgeRoleId}>` : `<@${t.ownerId}>`;
  await target?.send?.({ content: `${judges}, спор о счёте: ${a.name} пишет ${m.reportA || '—'}, ${b.name} пишет ${m.reportB || '—'} (очки первого : очки второго). Первый — ${a.name}, второй — ${b.name}. Решите, кто победил.`,
    components: [matchRow(m, true)], allowedMentions: { roles: t.judgeRoleId ? [t.judgeRoleId] : [], users: t.judgeRoleId ? [] : [t.ownerId] } }).catch(() => {});
  if (msg) await msg.edit({ components: [], allowedMentions: { parse: [] } }).catch(() => {});
}

async function judge(client, t, m, member, side) {
  if (!isJudge(member, t)) fail('Решать споры могут судьи турнира, организатор и участники с «Управлять сервером».');
  if (m.status === 'done') fail('Этот матч уже решён.');
  const winner = side === 'a' ? m.aId : m.bId;
  const rep = side === 'a' ? [m.reportA, m.reportB] : [m.reportB, m.reportA];
  const score = rep.find((r) => r && ((side === 'a') === (Number(r.split(':')[0]) > Number(r.split(':')[1])))) || null;
  await setWinner(client, t, m, winner, score, member.id);
  return 'Победитель записан.';
}

async function cancel(client, t, by) {
  if (!['registration', 'checkin', 'running'].includes(t.status)) fail('Турнир уже окончен.');
  t.status = 'cancelled'; t.endedAt = new Date();
  await t.save();
  const ch = await channelOf(client, t);
  await ch?.send?.({ content: `Турнир «${t.name}» отменён (<@${by}>).`, allowedMentions: { parse: [] } }).catch(() => {});
  await refresh(client, t, true);
  return 'Турнир отменён.';
}

// ---------------------------------------------------------------- buttons and forms
const isTournamentComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, id, side] = interaction.customId.split(':');
  const say = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const client = interaction.client;
  try {
    const isMatch = ['score', 'scoreform', 'judge'].includes(act);
    const m = isMatch ? await db.TournamentMatch.findByPk(Number(id)) : null;
    if (isMatch && !m) fail('Этого матча уже нет.');
    const t = await db.Tournament.findByPk(isMatch ? m.tournamentId : Number(id));
    if (!t || t.guildId !== interaction.guild?.id) fail('Этого турнира уже нет.');
    if (act === 'reg') { if (t.status !== 'registration') fail('Запись уже закрыта.'); return interaction.showModal(regForm(t.id, t.teamSize)); }
    if (act === 'score') { if (m.status === 'done') fail('Этот матч уже решён.'); return interaction.showModal(scoreForm(m.id)); }
    const text = await withLock(`tournament:${t.id}`, async () => {
      await t.reload();
      if (m) await m.reload();
      if (act === 'regform') { const r = await signUp(t, interaction.user.id, interaction.fields?.getTextInputValue?.('name')); await refresh(client, t); return r; }
      if (act === 'quit') { const r = await quit(t, interaction.user.id); await refresh(client, t); return r; }
      if (act === 'here') { const r = await here(t, interaction.user.id); await refresh(client, t); return r; }
      if (act === 'scoreform') return report(client, t, m, interaction.user.id, interaction.fields?.getTextInputValue?.('mine'), interaction.fields?.getTextInputValue?.('theirs'));
      if (act === 'judge') return judge(client, t, m, interaction.member, side === 'b' ? 'b' : 'a');
      if (!isOrganizer(interaction.member, t)) fail('Это может только организатор турнира или участник с «Управлять сервером».');
      if (act === 'roll') { const r = await roll(client, t); await refresh(client, t); return r; }
      if (act === 'start') return start(client, t);
      if (act === 'cancel') return cancel(client, t, interaction.user.id);
      fail('Неизвестная кнопка.');
    });
    return say(text, true);
  } catch (err) {
    if (err instanceof TournamentError) return say(err.message);
    throw err;
  }
}

/** Cancels a tournament from the web panel (the card is closed when the bot is online). */
async function cancelFromPanel(client, guildId, id, by) {
  return withLock(`tournament:${id}`, async () => {
    const t = await db.Tournament.findOne({ where: { guildId, id: Number(id) } });
    if (!t || !['registration', 'checkin', 'running'].includes(t.status)) return false;
    await cancel(client || { channels: { cache: new Map() } }, t, by);
    return true;
  });
}

async function prune(now = Date.now()) {
  const old = await db.Tournament.findAll({ where: { status: { [Op.in]: ['finished', 'cancelled'] }, endedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } }, attributes: ['id'], limit: 200 });
  if (!old.length) return 0;
  const ids = old.map((t) => t.id);
  await db.TournamentMatch.destroy({ where: { tournamentId: { [Op.in]: ids } } });
  await db.TournamentEntrant.destroy({ where: { tournamentId: { [Op.in]: ids } } });
  return db.Tournament.destroy({ where: { id: { [Op.in]: ids } } });
}

let timer = null;
function start_(client) {
  void client;
  const { registerStopHook } = require('../utils/scheduler');
  clearInterval(timer);
  timer = setInterval(() => { prune().catch((err) => logger.warn(`Tournaments: ${err.message}`)); }, 6 * 3600 * 1000);
  timer.unref?.();
  registerStopHook('tournaments', () => { clearInterval(timer); timer = null; });
}

module.exports = { startJobs: start_, PREFIX, TournamentError, isOrganizer, isJudge, pow2, roundsOf, roundName, bracketOrder, drawBracket, card, refresh, create, signUp, quit, here, roll, start, makeRound, advanceIfDone, report, judge, cancel, cancelFromPanel, isTournamentComponent, handleComponent, prune, KEEP_DAYS, MAX_OPEN };
