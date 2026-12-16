// The newcomer tour: a card with «Начать тур» (the panel publishes it into a channel); the bot then shows the steps one
// by one in a message only the member sees. Each step is a text with up to five answer buttons. An answer:
//   - leads to the step named in it, or ends the tour;
//   - may add roles (interests, platforms, languages) — they are given at the end, whatever the result;
//   - may be marked right or wrong. The tour is passed when no wrong answer was picked: then the «passed» role is given
//     too (a short test on the rules, for example). After a wrong answer a new try is possible in retryMinutes.
// The steps live in onboard_steps (the panel edits them); a loop between steps is refused when they are saved.
// Roles are given only if the bot may give them by itself (bot/utils/safeRole.js), checked at the moment of giving.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require('discord.js');
const { Op } = require('sequelize');
const db = require('../../db');
const embeds = require('../utils/embeds');
const logger = require('../utils/logger');
const mc = require('../utils/moduleConfig');
const { withLock } = require('../utils/lock');
const { selfGiveRefusal } = require('../utils/safeRole');

const PREFIX = 'onb:'; // onb:start | onb:a:<step key>:<answer>
const MAX_STEPS = 20;
const MAX_OPTIONS = 5;
const MAX_PATH = 40;
const KEY_RE = /^[a-z0-9_-]{1,20}$/;
const KEEP_DAYS = 90; // finished tries, for the statistics
const STALE_DAYS = 7; // tries left in the middle

class OnboardError extends Error {}
const fail = (text) => { throw new OnboardError(text); };
const parse = (t, d = []) => { try { const v = JSON.parse(t || ''); return v ?? d; } catch { return d; } };
const cfgOf = async (guildId) => mc.read(await require('./leveling').getOrCreateSettings(guildId), 'onboard');

/** The steps of a server in order; options parsed. */
async function stepsOf(guildId) {
  const rows = await db.OnboardStep.findAll({ where: { guildId }, order: [['position', 'ASC'], ['id', 'ASC']] });
  return rows.map((s) => ({ id: s.id, key: s.key, position: s.position, text: s.text, options: parse(s.options) }));
}

/** Cleans one option from the panel; null when it has no label. */
function cleanOption(o) {
  const label = String(o?.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!label) return null;
  const next = String(o?.next || '').trim().toLowerCase();
  const roles = [...new Set((Array.isArray(o?.roles) ? o.roles : o?.roles ? [o.roles] : []).map(String).filter((x) => /^\d{15,25}$/.test(x)))].slice(0, 5);
  const correct = ['yes', 'no'].includes(o?.correct) ? o.correct : '';
  return { label, next, roles, correct };
}

/**
 * Checks a whole set of steps: unique keys of the right form, 1–5 answers each, every «next» names a step, no way back
 * to a step already passed (the tour must end). Returns the text of the first problem, or null.
 */
function validate(steps) {
  if (steps.length > MAX_STEPS) return `Шагов не больше ${MAX_STEPS}.`;
  const keys = new Set();
  for (const s of steps) {
    if (!KEY_RE.test(s.key)) return `Ключ шага «${s.key}»: только латинские буквы, цифры, «-» и «_», до 20 знаков.`;
    if (keys.has(s.key)) return `Ключ «${s.key}» встречается дважды.`;
    keys.add(s.key);
    if (!String(s.text || '').trim()) return `У шага «${s.key}» нет текста.`;
    if (!s.options.length) return `У шага «${s.key}» нет ни одного ответа.`;
    if (s.options.length > MAX_OPTIONS) return `У шага «${s.key}» больше ${MAX_OPTIONS} ответов.`;
  }
  for (const s of steps) for (const o of s.options) if (o.next && !keys.has(o.next)) return `Ответ «${o.label}» шага «${s.key}» ведёт на шаг «${o.next}», которого нет.`;
  // a loop: depth-first search over «next»
  const by = new Map(steps.map((s) => [s.key, s]));
  const state = new Map(); // 1 — on the way, 2 — done
  const visit = (k) => {
    if (state.get(k) === 2) return null;
    if (state.get(k) === 1) return k;
    state.set(k, 1);
    for (const o of by.get(k).options) if (o.next) { const loop = visit(o.next); if (loop) return loop; }
    state.set(k, 2);
    return null;
  };
  for (const s of steps) { const loop = visit(s.key); if (loop) return `Шаги замыкаются в круг через «${loop}»: тур никогда не кончится.`; }
  return null;
}

// ---------------------------------------------------------------- the card and the steps
function cardPayload(cfg) {
  const e = new EmbedBuilder().setColor(0x9a93ff).setTitle(cfg.title).setDescription(cfg.intro || ' ');
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`${PREFIX}start`).setLabel('Начать тур').setStyle(ButtonStyle.Primary));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] } };
}

/** Posts the card into a channel (or edits the one there before). Returns the message. */
async function publish(client, guildId, channelId) {
  const settings = await require('./leveling').getOrCreateSettings(guildId);
  const cfg = mc.read(settings, 'onboard');
  const ch = client.channels?.cache?.get(channelId) || await client.channels?.fetch?.(channelId).catch(() => null);
  if (!ch?.send) fail('Бот не видит этот канал или не может в него писать.');
  let msg = null;
  if (cfg.channelId === channelId && cfg.messageId) {
    const old = await ch.messages?.fetch?.(cfg.messageId).catch(() => null);
    if (old) { await old.edit(cardPayload(cfg)); msg = old; }
  }
  if (!msg) msg = await ch.send(cardPayload(cfg)).catch((err) => { logger.warn(`Onboarding card in ${guildId}: ${err.message}`); return null; });
  if (!msg) fail('Не удалось отправить карточку: проверьте права бота в этом канале.');
  mc.write(settings, 'onboard', { channelId, messageId: msg.id });
  await settings.save();
  return msg;
}

function stepView(cfg, step, number) {
  const e = new EmbedBuilder().setColor(0x9a93ff).setTitle(cfg.title).setDescription(step.text.slice(0, 4000)).setFooter({ text: `Шаг ${number}` });
  const row = new ActionRowBuilder().addComponents(step.options.slice(0, MAX_OPTIONS).map((o, i) =>
    new ButtonBuilder().setCustomId(`${PREFIX}a:${step.key}:${i}`).setLabel(o.label.slice(0, 80)).setStyle(ButtonStyle.Secondary)));
  return { embeds: [e], components: [row] };
}

// ---------------------------------------------------------------- a try
/** Starts (or restarts) the tour for a member. Returns the view of the first step. */
async function begin(guildId, userId, now = Date.now()) {
  const cfg = await cfgOf(guildId);
  if (!cfg.tourEnabled) fail('Тур новичка на этом сервере выключен.');
  const steps = await stepsOf(guildId);
  if (!steps.length) fail('В туре пока нет шагов — администрация ещё его настраивает.');
  const run = await db.OnboardRun.findOne({ where: { guildId, userId } });
  if (run?.status === 'failed' && cfg.retryMinutes && run.finishedAt) {
    const left = new Date(run.finishedAt).getTime() + cfg.retryMinutes * 60000 - now;
    if (left > 0) fail(`Новая попытка — через ${Math.ceil(left / 60000)} мин.`);
  }
  const fresh = { stepKey: steps[0].key, path: '[]', wrong: 0, roles: '[]', status: 'running', startedAt: new Date(now), finishedAt: null };
  if (run) await run.update(fresh); else await db.OnboardRun.create({ guildId, userId, ...fresh });
  return stepView(cfg, steps[0], 1);
}

/** Gives the roles the bot may give by itself; returns { given: [ids], skipped: [names] }. */
async function giveRoles(member, ids) {
  const given = []; const skipped = [];
  const guild = member?.guild;
  const ok = [];
  for (const id of [...new Set(ids)]) {
    const role = guild?.roles?.cache?.get?.(id);
    const why = selfGiveRefusal(role, guild);
    if (why) { skipped.push(role?.name || id); continue; }
    if (!member.roles?.cache?.has?.(id)) ok.push(id); else given.push(id);
  }
  if (ok.length) {
    try { await member.roles.add(ok, 'Тур новичка'); given.push(...ok); } catch (err) { logger.warn(`Onboarding roles in ${guild?.id}: ${err.message}`); skipped.push(...ok.map((id) => guild.roles.cache.get(id)?.name || id)); }
  }
  return { given, skipped };
}

/** A member picked an answer. Returns { view } for the next step or { done, text } at the end. */
async function answer(member, stepKey, index) {
  const guildId = member.guild.id; const userId = member.id;
  return withLock(`onboard:${guildId}:${userId}`, async () => {
    const run = await db.OnboardRun.findOne({ where: { guildId, userId } });
    if (!run || run.status !== 'running') fail('Этот тур уже окончен. Чтобы пройти его снова, нажмите «Начать тур» на карточке.');
    if (run.stepKey !== stepKey) fail('Этот шаг уже пройден — продолжайте с последнего сообщения тура.');
    const cfg = await cfgOf(guildId);
    const steps = await stepsOf(guildId);
    const step = steps.find((s) => s.key === stepKey);
    const opt = step?.options[index];
    if (!step || !opt) fail('Тур изменили, пока вы его проходили. Начните его заново кнопкой на карточке.');
    const path = parse(run.path); path.push([stepKey, index]);
    const roles = [...new Set([...parse(run.roles), ...opt.roles])];
    const wrong = run.wrong + (opt.correct === 'no' ? 1 : 0);
    const next = opt.next ? steps.find((s) => s.key === opt.next) : null;
    if (next && path.length < MAX_PATH) {
      await run.update({ stepKey: next.key, path: JSON.stringify(path), roles: JSON.stringify(roles), wrong });
      return { view: stepView(cfg, next, path.length + 1) };
    }
    const passed = wrong === 0;
    await run.update({ stepKey: null, path: JSON.stringify(path), roles: JSON.stringify(roles), wrong, status: passed ? 'passed' : 'failed', finishedAt: new Date() });
    const toGive = [...roles, ...(passed && cfg.passRoleId ? [cfg.passRoleId] : [])];
    const { given, skipped } = toGive.length ? await giveRoles(member, toGive) : { given: [], skipped: [] };
    if (passed) require('../utils/domainEvents').emit('onboarding.passed', { guildId, userId, roles: given });
    const lines = [passed ? '**Тур пройден!**' : `**Тур окончен.** Неверных ответов: ${wrong}.`];
    if (given.length) lines.push(`Выданы роли: ${given.map((id) => `<@&${id}>`).join(', ')}.`);
    if (!passed && cfg.passRoleId) lines.push(`Роль <@&${cfg.passRoleId}> выдаётся только без ошибок.${cfg.retryMinutes ? ` Попробовать снова можно через ${cfg.retryMinutes} мин.` : ' Попробуйте снова кнопкой на карточке.'}`);
    if (skipped.length) lines.push(`Не выданы (бот не может выдать эти роли сам — сообщите администрации): ${skipped.join(', ')}.`);
    return { done: true, passed, text: lines.join('\n') };
  });
}

// ---------------------------------------------------------------- buttons
const isOnboardComponent = (i) => typeof i.customId === 'string' && i.customId.startsWith(PREFIX);
async function handleComponent(interaction) {
  const [, act, key, idx] = interaction.customId.split(':');
  try {
    if (!interaction.guild || !interaction.member) fail('Тур проходят на сервере.');
    if (act === 'start') {
      const view = await begin(interaction.guild.id, interaction.user.id);
      return interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
    }
    if (act === 'a') {
      const r = await answer(interaction.member, key, Number(idx));
      if (r.view) return interaction.update(r.view);
      return interaction.update({ embeds: [r.passed ? embeds.success(r.text) : embeds.info(r.text)], components: [], allowedMentions: { parse: [] } });
    }
    fail('Неизвестная кнопка.');
  } catch (err) {
    if (err instanceof OnboardError) return interaction.reply({ embeds: [embeds.error(err.message)], flags: MessageFlags.Ephemeral });
    throw err;
  }
}

// ---------------------------------------------------------------- statistics for the panel
/** How the tour goes: tries by result, how many reached each step and the picks of each answer. Real rows only. */
async function stats(guildId, now = Date.now()) {
  const runs = await db.OnboardRun.findAll({ where: { guildId }, attributes: ['status', 'path', 'startedAt'], raw: true });
  const since = now - 30 * 86400000;
  const recent = runs.filter((r) => new Date(r.startedAt).getTime() >= since);
  const count = (s) => recent.filter((r) => r.status === s).length;
  const reached = {}; const picks = {};
  for (const r of recent) {
    for (const [k, i] of parse(r.path)) { reached[k] = (reached[k] || 0) + 1; picks[`${k}:${i}`] = (picks[`${k}:${i}`] || 0) + 1; }
  }
  return { started: recent.length, passed: count('passed'), failed: count('failed'), running: count('running'), reached, picks };
}

async function prune(now = Date.now()) {
  const a = await db.OnboardRun.destroy({ where: { status: { [Op.in]: ['passed', 'failed'] }, finishedAt: { [Op.lt]: new Date(now - KEEP_DAYS * 86400000) } } });
  const b = await db.OnboardRun.destroy({ where: { status: 'running', startedAt: { [Op.lt]: new Date(now - STALE_DAYS * 86400000) } } });
  return a + b;
}

let timer = null;
function startJobs() {
  const { registerStopHook } = require('../utils/scheduler');
  clearInterval(timer);
  const run = () => Promise.all([prune(), require('./wiki').prune()]).catch((err) => logger.warn(`Onboarding prune: ${err.message}`));
  timer = setInterval(run, 6 * 3600 * 1000);
  timer.unref?.();
  registerStopHook('onboarding', () => { clearInterval(timer); timer = null; });
}

module.exports = { startJobs, PREFIX, OnboardError, MAX_STEPS, MAX_OPTIONS, KEY_RE, stepsOf, cleanOption, validate, cardPayload, publish, stepView, begin, answer, giveRoles, isOnboardComponent, handleComponent, stats, prune, KEEP_DAYS };
