const { Routes, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder, UserSelectMenuBuilder } = require('discord.js');
// Polls. By reactions (the default) or, when anonymous, by buttons: then the bot keeps the votes itself and nobody sees
// who chose what. A poll may allow one answer only (another reaction takes the first one back). When the time is up the
// bot counts the votes and posts the result in the server's look (GuildSettings.pollConfig, bot/utils/moduleConfig.js).
// Advanced button polls (Poll.rules): who may vote (a role, days on the server), the weight of a vote by role (the panel's
// «Вес голоса по ролям», the largest counts), ranked choice (each member orders the options; the last option is dropped
// round by round until one has more than half — instant runoff) and handing one's vote to another member for this poll
// (one step only: a member who got votes cannot hand theirs on, and one's own vote cancels the handing).
// Quadratic: each member gets credits (rules.credits) and puts several votes on the options they care about most;
// k votes on one option cost k² credits. A ballot is stored as option indexes with repeats ([0, 0, 2]: two votes on 0).
const { Op } = require('sequelize');
const { Poll } = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const { createScheduler } = require('../utils/scheduler');
const { withLock } = require('../utils/lock');
const mc = require('../utils/moduleConfig');

const VOTE = 'poll:v:'; // + poll id + ':' + option index
const EXTRA = 'poll:x:'; // poll:x:<rank|pick|dlg|dlgto|undlg|qv|qadd|qdel>:<id> — ranked and quadratic ballots, handing the vote
const isPollButton = (i) => i.isButton?.() && typeof i.customId === 'string' && i.customId.startsWith(VOTE);
const NEVER = new Date('9999-01-01T00:00:00Z'); // a poll without a time limit, kept for its one-answer rule

const parseOptions = (p) => { try { const v = JSON.parse(p.options || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const parseVotes = (p) => { try { const v = JSON.parse(p.votes || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const unix = (d) => Math.floor(new Date(d).getTime() / 1000);
const parseJson = (t) => { try { const v = JSON.parse(t || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const rulesOf = (p) => ({ mode: 'plain', roleId: null, minDays: 0, weighted: false, delegation: false, credits: QV_CREDITS, ...parseJson(p.rules) });
const extraOf = (p) => { const x = parseJson(p.extra); return { weights: x.weights && typeof x.weights === 'object' ? x.weights : {}, delegates: x.delegates && typeof x.delegates === 'object' ? x.delegates : {} }; };
const isAdvanced = (r) => r.mode === 'ranked' || r.mode === 'quadratic' || r.weighted || r.delegation || Boolean(r.roleId) || r.minDays > 0;
const DAY = 86400000;
const QV_CREDITS = 16; // the default budget of a quadratic poll
const QV_MIN = 4; const QV_MAX = 100;
/** Credits spent by a quadratic ballot: the sum of k² over the options. */
const qvCost = (list) => { const c = new Map(); for (const i of list || []) c.set(i, (c.get(i) || 0) + 1); let s = 0; for (const k of c.values()) s += k * k; return s; };

/** Why this member may not vote in this poll (text), or null. */
function voteRefusal(member, rules, now = Date.now()) {
  if (rules.roleId && !member?.roles?.cache?.has?.(rules.roleId)) return `Голосовать могут только участники с ролью <@&${rules.roleId}>.`;
  if (rules.minDays > 0) {
    const joined = member?.joinedTimestamp || (member?.joinedAt ? new Date(member.joinedAt).getTime() : null);
    if (!joined || now - joined < rules.minDays * DAY) return `Голосовать можно через ${rules.minDays} дн. после входа на сервер.`;
  }
  return null;
}
/** The weight of a member's vote: the largest weight among their roles from the panel's list, else 1. */
function weightOf(member, cfg) {
  let w = 1;
  for (const r of cfg.roleWeights || []) if (r.roleId && member?.roles?.cache?.has?.(r.roleId)) w = Math.max(w, Number(r.weight) || 1);
  return w;
}

/**
 * Counts a button poll. votes: { userId: [option] } (ranked: the order); weights: { userId: n }; delegates: { from: to }.
 * A delegate who voted carries the weight of everyone who handed them a vote and did not vote themselves.
 * Returns { counts (first choices, weighted), total, rounds: [[counts by option, null for dropped]], winner (index|null) }.
 */
function tally(n, votes, { weights = {}, delegates = {}, ranked = false, quadratic = false } = {}) {
  const w = (u) => Math.max(1, Number(weights[u]) || 1);
  const power = new Map();
  for (const u of Object.keys(votes)) if (Array.isArray(votes[u]) && votes[u].length) power.set(u, w(u));
  for (const [from, to] of Object.entries(delegates)) {
    if (power.has(from) || !power.has(to)) continue; // voted themselves, or the delegate did not vote
    power.set(to, power.get(to) + w(from));
  }
  const ballots = [...power].map(([u, p]) => ({ list: votes[u].filter((i) => Number.isInteger(i) && i >= 0 && i < n), p })).filter((b) => b.list.length);
  const counts = Array(n).fill(0);
  if (quadratic) {
    for (const b of ballots) for (const i of b.list) counts[i] += b.p; // each repeat is one more vote
    return { counts, total: counts.reduce((s, x) => s + x, 0), voters: ballots.length, rounds: [], winner: null };
  }
  if (!ranked) {
    for (const b of ballots) for (const i of new Set(b.list)) counts[i] += b.p;
    return { counts, total: ballots.reduce((s, b) => s + b.p, 0), rounds: [], winner: null };
  }
  for (const b of ballots) counts[b.list[0]] += b.p;
  const active = new Set(Array.from({ length: n }, (_, i) => i));
  const rounds = []; let winner = null;
  while (active.size) {
    const round = Array(n).fill(null); for (const i of active) round[i] = 0;
    let total = 0;
    for (const b of ballots) { const top = b.list.find((i) => active.has(i)); if (top !== undefined) { round[top] += b.p; total += b.p; } }
    rounds.push(round);
    if (!total) break;
    const best = Math.max(...[...active].map((i) => round[i]));
    if (best * 2 > total || active.size === 1) { winner = [...active].find((i) => round[i] === best); break; }
    const least = Math.min(...[...active].map((i) => round[i]));
    const drop = [...active].filter((i) => round[i] === least);
    if (drop.length === active.size) break; // a full tie: no winner
    for (const i of drop) active.delete(i);
  }
  return { counts, total: ballots.reduce((s, b) => s + b.p, 0), rounds, winner };
}
const colorNum = (hex, fallback) => (hex ? parseInt(hex.slice(1), 16) : fallback);

async function lookOf(guildId) {
  const { GuildSettings } = require('../../db');
  return mc.read(await GuildSettings.findByPk(guildId).catch(() => null), 'polls');
}

/** Results embed: votes per option with a bar (the bot's own reaction is not counted). */
function resultEmbed(poll, counts, look = mc.defaults('polls'), result = null) {
  const options = parseOptions(poll);
  const rules = rulesOf(poll);
  const total = counts.reduce((a, b) => a + b, 0);
  // ranked: the trophy goes to the instant-runoff winner, not to the most first choices
  const best = result && rules.mode === 'ranked' ? (result.winner === null ? -1 : counts[result.winner]) : Math.max(0, ...counts);
  const lines = options.map((o, i) => {
    const share = total ? Math.round((counts[i] / total) * 100) : 0;
    const bar = look.barFull.repeat(Math.round(share / 10)) + look.barEmpty.repeat(10 - Math.round(share / 10));
    const top = result && rules.mode === 'ranked' ? result.winner === i : best > 0 && counts[i] === best;
    return `${top ? '🏆 ' : ''}${o.emoji} ${o.label}\n\`${bar}\` ${counts[i]} (${share}%)`;
  });
  const notes = [];
  if (rules.mode === 'ranked') {
    notes.push('Рейтинговое голосование: полосы — первые места. Пока ни у кого нет больше половины, вариант с наименьшим числом голосов выбывает, его голоса уходят следующему выбору.');
    if (result?.rounds?.length > 1) notes.push(...result.rounds.map((r, k) => `Тур ${k + 1}: ${r.map((x, i) => (x === null ? null : `${options[i]?.emoji || ''} ${x}`)).filter(Boolean).join(' · ')}`));
    if (result && result.winner === null && total) notes.push('Победителя нет: варианты сравнялись.');
  }
  if (rules.mode === 'quadratic') {
    notes.push(`Квадратичное голосование: у каждого ${rules.credits} кредитов, k голосов за один вариант стоят k² кредитов.`);
    if (result?.voters) notes.push(`Проголосовали: ${result.voters}.`);
  }
  if (rules.weighted) notes.push('Голоса посчитаны с весом ролей.');
  if (result?.delegated) notes.push(`Переданных голосов: ${result.delegated}.`);
  const e = embeds.baseEmbed(colorNum(look.resultColor, embeds.COLORS.neutral)).setTitle(`${poll.question} — итоги`)
    .setDescription(`${lines.join('\n\n')}\n\n${rules.weighted || result?.delegated ? 'Всего (с весом)' : 'Всего голосов'}: **${total}**${notes.length ? `\n\n${notes.join('\n')}` : ''}`.slice(0, 4000));
  if (look.footer) e.setFooter({ text: look.footer });
  return e;
}

/** The buttons of an anonymous poll. */
function voteButtons(poll) {
  const options = parseOptions(poll);
  const rules = rulesOf(poll);
  const rows = [];
  const tools = [];
  if (rules.mode === 'ranked') tools.push(new ButtonBuilder().setCustomId(`${EXTRA}rank:${poll.id}`).setStyle(ButtonStyle.Primary).setLabel('Расставить варианты'));
  if (rules.delegation) tools.push(new ButtonBuilder().setCustomId(`${EXTRA}dlg:${poll.id}`).setStyle(ButtonStyle.Secondary).setLabel('Передать голос'));
  if (rules.mode === 'quadratic') tools.unshift(new ButtonBuilder().setCustomId(`${EXTRA}qv:${poll.id}`).setStyle(ButtonStyle.Primary).setLabel('Распределить голоса'));
  if (rules.mode === 'ranked' || rules.mode === 'quadratic') return tools.length ? [new ActionRowBuilder().addComponents(tools)] : [];
  for (let i = 0; i < options.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(options.slice(i, i + 5).map((o, k) => new ButtonBuilder().setCustomId(`${VOTE}${poll.id}:${i + k}`).setStyle(ButtonStyle.Secondary).setEmoji(o.emoji).setLabel(String(o.label).slice(0, 80)))));
  }
  if (tools.length) rows.push(new ActionRowBuilder().addComponents(tools));
  return rows;
}

/** The checks of an advanced poll for this member, and their weight kept for the count. Returns a refusal text or null. */
async function admit(poll, interaction, extra) {
  const rules = rulesOf(poll);
  if (!isAdvanced(rules)) return null;
  const member = interaction.member;
  const why = voteRefusal(member, rules);
  if (why) return why;
  if (rules.weighted) extra.weights[interaction.user.id] = weightOf(member, mc.read(await require('../../db').GuildSettings.findByPk(poll.guildId).catch(() => null), 'polls'));
  delete extra.delegates[interaction.user.id]; // one's own vote cancels the handing
  return null;
}

/** A press on an anonymous poll: the vote is kept (one answer replaces the other; a second press takes it back). */
async function handlePollButton(interaction) {
  const [, , id, idx] = interaction.customId.split(':');
  const n = Number(idx);
  return withLock(`poll:${id}`, async () => {
    const poll = await Poll.findByPk(Number(id));
    if (!poll || poll.ended) return interaction.reply({ embeds: [embeds.info('Голосование уже закончилось.')], flags: MessageFlags.Ephemeral });
    const options = parseOptions(poll);
    if (!(n >= 0 && n < options.length)) return interaction.reply({ embeds: [embeds.error('Такого варианта нет.')], flags: MessageFlags.Ephemeral });
    if (['ranked', 'quadratic'].includes(rulesOf(poll).mode)) return interaction.reply({ embeds: [embeds.error('В этом голосовании голосуют кнопкой под ним.')], flags: MessageFlags.Ephemeral });
    const extra = extraOf(poll);
    const refused = await admit(poll, interaction, extra);
    if (refused) return interaction.reply({ embeds: [embeds.error(refused)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    const votes = parseVotes(poll);
    const mine = new Set(votes[interaction.user.id] || []);
    let text;
    if (mine.has(n)) { mine.delete(n); text = `Голос за «${options[n].label}» отменён.`; } else {
      if (poll.multi === false) mine.clear();
      mine.add(n); text = `Голос за «${options[n].label}» учтён. Никто не увидит, кто как голосовал.`;
    }
    if (mine.size) votes[interaction.user.id] = [...mine]; else delete votes[interaction.user.id];
    poll.votes = JSON.stringify(votes);
    if (isAdvanced(rulesOf(poll))) poll.extra = JSON.stringify(extra);
    await poll.save();
    return interaction.reply({ embeds: [embeds.success(text)], flags: MessageFlags.Ephemeral });
  });
}

/** Another reaction of the same member on a one-answer poll takes the first one back. */
async function oneAnswer(reaction, user) {
  const poll = await Poll.findOne({ where: { messageId: reaction.message.id, ended: false, multi: false, anonymous: false } }).catch(() => null);
  if (!poll) return;
  const emojis = parseOptions(poll).map((o) => o.emoji);
  const mine = reaction.emoji?.id ? `<:${reaction.emoji.name}:${reaction.emoji.id}>` : reaction.emoji?.name;
  if (!emojis.includes(mine)) return;
  // the reaction cache is off (bot/index.js): the other answers are taken back over REST, without reading the message
  const rest = reaction.client?.rest;
  if (!rest) return;
  for (const e of emojis) {
    if (e === mine) continue;
    const m = /^<a?:(\w+):(\d+)>$/.exec(e);
    const enc = encodeURIComponent(m ? `${m[1]}:${m[2]}` : e);
    await rest.delete(Routes.channelMessageUserReaction(reaction.message.channelId, reaction.message.id, enc, user.id)).catch(() => {});
  }
}

// ---------------------------------------------------------------- ranked ballots and handing the vote
const isPollExtra = (i) => typeof i.customId === 'string' && i.customId.startsWith(EXTRA);

/** The private step of a ranked ballot: the order so far and a menu with what is left. */
function rankView(poll, ballot) {
  const options = parseOptions(poll);
  const left = options.map((o, i) => ({ o, i })).filter((x) => !ballot.includes(x.i));
  const order = ballot.map((i, k) => `${k + 1}. ${options[i].emoji} ${options[i].label}`).join('\n');
  const done = !left.length;
  const text = done ? `Ваш порядок сохранён:\n${order}\n\nЧтобы изменить, нажмите «Расставить варианты» ещё раз.`
    : `${order ? `Пока так:\n${order}\n\n` : 'Выберите вариант, который нравится больше всего. '}${ballot.length ? `Что на ${ballot.length + 1}-м месте? Можно остановиться — порядок уже сохранён.` : 'Потом — второй и дальше по порядку.'}`;
  const components = done ? [] : [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${EXTRA}pick:${poll.id}:${ballot.length}`)
    .setPlaceholder(`${ballot.length + 1}-е место`).addOptions(left.map((x) => ({ label: String(x.o.label).slice(0, 100), value: String(x.i), emoji: x.o.emoji }))))];
  return { embeds: [embeds.info(text)], components, allowedMentions: { parse: [] } };
}

/** The private quadratic ballot: votes per option, credits spent, menus to add and take a vote. */
function qvView(poll, list, rules = rulesOf(poll)) {
  const options = parseOptions(poll);
  const per = options.map((_, i) => (list || []).filter((x) => x === i).length);
  const spent = qvCost(list); const left = rules.credits - spent;
  const lines = options.map((o, i) => `${o.emoji} ${o.label} — **${per[i]}**${per[i] ? ` (${per[i] * per[i]} кр.)` : ''}`);
  const text = `${lines.join('\n')}\n\nПотрачено **${spent}** из ${rules.credits} кредитов. Ещё один голос за вариант стоит (k+1)² − k² кредитов: 1, 3, 5, 7…\nГолос сохраняется сразу, никто не увидит, кто как ответил.`;
  const canAdd = options.map((o, i) => ({ o, i, cost: 2 * per[i] + 1 })).filter((x) => x.cost <= left);
  const canDel = options.map((o, i) => ({ o, i })).filter((x) => per[x.i] > 0);
  const rows = [];
  if (canAdd.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${EXTRA}qadd:${poll.id}`).setPlaceholder('Добавить голос за…')
    .addOptions(canAdd.map((x) => ({ label: String(x.o.label).slice(0, 80), value: String(x.i), emoji: x.o.emoji, description: `ещё ${x.cost} кр.` })))));
  if (canDel.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`${EXTRA}qdel:${poll.id}`).setPlaceholder('Убрать голос с…')
    .addOptions(canDel.map((x) => ({ label: String(x.o.label).slice(0, 80), value: String(x.i), emoji: x.o.emoji })))));
  return { embeds: [embeds.info(text)], components: rows, allowedMentions: { parse: [] } };
}

async function handleExtra(interaction) {
  const [, , act, id, step] = interaction.customId.split(':');
  const me = interaction.user.id;
  const say = (text, ok = false) => interaction.reply({ embeds: [ok ? embeds.success(text) : embeds.error(text)], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const swap = (text, ok = true) => interaction.update({ embeds: [ok ? embeds.success(text) : embeds.error(text)], components: [], allowedMentions: { parse: [] } });
  return withLock(`poll:${id}`, async () => {
    const poll = await Poll.findByPk(Number(id));
    if (!poll || poll.ended || (interaction.guildId && poll.guildId !== interaction.guildId)) return say('Голосование уже закончилось.');
    const rules = rulesOf(poll);
    const extra = extraOf(poll);
    const votes = parseVotes(poll);
    const save = async () => { poll.votes = JSON.stringify(votes); poll.extra = JSON.stringify(extra); await poll.save(); };
    if (act === 'rank' || act === 'pick') {
      if (rules.mode !== 'ranked') return say('Это голосование не рейтинговое.');
      const refused = await admit(poll, interaction, extra);
      if (refused) return say(refused);
      if (act === 'rank') { await save(); return interaction.reply({ ...rankView(poll, []), flags: MessageFlags.Ephemeral }); }
      const n = Number(interaction.values?.[0]);
      const at = Number(step);
      const ballot = at === 0 ? [] : (votes[me] || []).slice();
      if (ballot.length !== at) return interaction.update(rankView(poll, ballot)); // an old menu: show the ballot as it is now
      if (!(n >= 0 && n < parseOptions(poll).length) || ballot.includes(n)) return interaction.update(rankView(poll, ballot));
      ballot.push(n);
      const left = parseOptions(poll).map((_, i) => i).filter((i) => !ballot.includes(i));
      if (left.length === 1) ballot.push(left[0]); // the last place is what is left
      votes[me] = ballot;
      await save();
      return interaction.update(rankView(poll, ballot));
    }
    if (act === 'qv' || act === 'qadd' || act === 'qdel') {
      if (rules.mode !== 'quadratic') return say('Это голосование не квадратичное.');
      const refused = await admit(poll, interaction, extra);
      if (refused) return say(refused);
      const list = (votes[me] || []).slice();
      if (act === 'qv') { await save(); return interaction.reply({ ...qvView(poll, list, rules), flags: MessageFlags.Ephemeral }); }
      const n = Number(interaction.values?.[0]);
      if (!(n >= 0 && n < parseOptions(poll).length)) return interaction.update(qvView(poll, list, rules));
      if (act === 'qadd') { if (qvCost([...list, n]) <= rules.credits) list.push(n); } else { const at = list.lastIndexOf(n); if (at >= 0) list.splice(at, 1); }
      if (list.length) votes[me] = list.sort((a, b) => a - b); else delete votes[me];
      await save();
      return interaction.update(qvView(poll, list, rules));
    }
    if (!rules.delegation) return say('В этом голосовании голос не передают.');
    const why = voteRefusal(interaction.member, rules);
    if (why) return say(why);
    if (act === 'dlg') {
      const now = extra.delegates[me];
      const row = new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`${EXTRA}dlgto:${poll.id}`).setPlaceholder('Кому передать голос').setMinValues(1).setMaxValues(1));
      const rows = [row];
      if (now) rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${EXTRA}undlg:${poll.id}`).setStyle(ButtonStyle.Secondary).setLabel('Вернуть голос себе')));
      return interaction.reply({ embeds: [embeds.info(`${now ? `Сейчас ваш голос у <@${now}>. ` : ''}Выберите участника: в этом голосовании его голос будет весить и за вас. Если проголосуете сами, передача отменится. Передать дальше полученные голоса нельзя.`)], components: rows, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
    if (act === 'undlg') {
      delete extra.delegates[me]; await save();
      return swap('Голос снова ваш.');
    }
    if (act === 'dlgto') {
      const to = String(interaction.values?.[0] || '');
      if (!to || to === me) return swap('Себе голос передать нельзя.', false);
      if (interaction.users?.get?.(to)?.bot) return swap('Боты не голосуют.', false);
      if (extra.delegates[to]) return swap('Этот участник сам передал свой голос — выберите другого.', false);
      if (Object.values(extra.delegates).includes(me)) return swap('Вам уже передали голоса — передать их дальше нельзя. Проголосуйте сами.', false);
      if (rules.weighted) extra.weights[me] = weightOf(interaction.member, mc.read(await require('../../db').GuildSettings.findByPk(poll.guildId).catch(() => null), 'polls'));
      extra.delegates[me] = to;
      delete votes[me];
      await save();
      return swap(`Ваш голос в этом голосовании у <@${to}>. Если <@${to}> не проголосует, голос не засчитается.`);
    }
    return say('Неизвестное действие.');
  });
}

async function finish(client, poll) {
  const options = parseOptions(poll);
  const look = await lookOf(poll.guildId);
  const channel = await client.channels.fetch(poll.channelId).catch(() => null);
  const message = channel ? await channel.messages.fetch(poll.messageId).catch(() => null) : null;
  let counts;
  let result = null;
  if (poll.anonymous) {
    const extra = extraOf(poll);
    result = tally(options.length, parseVotes(poll), { ...extra, ranked: rulesOf(poll).mode === 'ranked', quadratic: rulesOf(poll).mode === 'quadratic' });
    result.delegated = Object.keys(extra.delegates).filter((f) => !parseVotes(poll)[f]).length;
    counts = result.counts;
  } else {
    // The reaction cache is switched off (bot/index.js), so the counts come from the message itself over REST.
    // `count` includes the bot's own reaction (`me`), which is taken off.
    const raw = message && client.rest?.get ? await client.rest.get(Routes.channelMessage(poll.channelId, poll.messageId)).catch(() => null) : null;
    counts = options.map((o) => {
      const r = (raw?.reactions || []).find((x) => (x.emoji?.id ? String(o.emoji).includes(x.emoji.id) : x.emoji?.name === o.emoji));
      return r ? Math.max(0, Number(r.count || 0) - (r.me ? 1 : 0)) : 0;
    });
    if (message && !raw) {
      for (const [i, o] of options.entries()) {
        const reaction = message.reactions?.cache?.get(o.emoji);
        if (!reaction) continue;
        const users = await reaction.users.fetch().catch(() => null);
        counts[i] = users ? [...users.values()].filter((u) => !u.bot).length : Math.max(0, (reaction.count || 1) - 1);
      }
    }
  }
  const embed = resultEmbed(poll, counts, look, result);
  if (message) {
    await message.edit({ embeds: [embeds.baseEmbed(colorNum(look.color, embeds.COLORS.neutral)).setTitle(poll.question).setDescription('Голосование завершено.')], components: [], allowedMentions: { parse: [] } }).catch(() => {});
    await message.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => channel.send({ embeds: [embed] }).catch(() => {}));
  } else if (channel) {
    await channel.send({ embeds: [embed] }).catch(() => {});
  }
  // a treasury vote: the bot carries out the winning option (bot/modules/econ/treasury.js)
  if (poll.action) await require('./econ/treasury').runVote(poll, counts).catch((err) => logger.error(`Treasury vote ${poll.id} failed:`, err.message));
  return counts;
}

async function tick(client) {
  const due = await Poll.findAll({ where: { ended: false, endsAt: { [Op.lte]: new Date() } }, limit: 20 });
  for (const poll of due) {
    await withLock(`poll:${poll.id}`, async () => {
      await poll.reload();
      if (poll.ended) return;
      poll.ended = true; // first, so a slow send can never post the results twice
      await poll.save();
      await finish(client, poll);
    }).catch((err) => logger.error(`Poll ${poll.id} failed:`, err.message));
  }
}

/** From the panel: the poll ends now (the scheduler posts the result within a moment). */
async function endNow(guildId, id) {
  const [n] = await Poll.update({ endsAt: new Date() }, { where: { id, guildId, ended: false } });
  if (n) require('../utils/scheduler').poke('polls');
  return n > 0;
}

let scheduler = null;
function startPollScheduler(client) {
  if (scheduler) scheduler.stop();
  scheduler = createScheduler({ name: 'polls', nextDue: () => Poll.min('endsAt', { where: { ended: false } }), run: () => tick(client) }).start();
}

module.exports = { startPollScheduler, tick, finish, resultEmbed, voteButtons, handlePollButton, isPollButton, isPollExtra, handleExtra, oneAnswer, endNow, unix, lookOf, NEVER, VOTE, EXTRA, parseVotes, rulesOf, extraOf, isAdvanced, voteRefusal, weightOf, tally, qvCost, qvView, QV_CREDITS, QV_MIN, QV_MAX };
