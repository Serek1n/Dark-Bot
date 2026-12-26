const { randomUUID } = require('node:crypto');
const { Op, QueryTypes } = require('sequelize');
const { GuildRecord, sequelize, inTransaction } = require('../../db');
const records = require('../utils/records');
const { ChannelType } = require('discord.js');
const { isAdmin } = require('../utils/permissions');
const { isEnabled } = require('../utils/features');
const { channelError, prepare, rewardOf } = require('../utils/giveawaySetup');
const { createScheduler, poke: pokeScheduler } = require('../utils/scheduler');
const { getOrCreateSettings } = require('./leveling');

const KIND = 'giveaway_plan';
const active = new Set();
const RECORD_TTL = 30 * 86400000;
const fields = ['channelId', 'prize', 'duration', 'winners', 'requiredRoleId', 'reward', 'amount', 'rewardRoleId', 'rewardTime'];
const validKey = (key) => /^[\da-f-]{36}$/i.test(key || '');
const postableType = (type) => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(type);
const readForm = (body) => Object.fromEntries(fields.map((key) => [key, typeof body[key] === 'string' ? body[key].trim().slice(0, 200) : '']));
const expires = () => new Date(Date.now() + RECORD_TTL);

async function validate(guild, actorId, form) {
  const [settings, member] = await Promise.all([
    getOrCreateSettings(guild.id), guild.members.fetch({ user: actorId, force: true }).catch(() => null)
  ]);
  if (!member || !isAdmin(member)) return { denied: true };
  if (!isEnabled(settings, 'giveaways')) return { error: 'Розыгрыши на этом сервере отключены.' };
  const channel = guild.channels.cache.get(form.channelId);
  if (!channel || !postableType(channel.type)) return { error: 'Выберите текстовый канал для розыгрыша.' };
  const problem = channelError(channel, member, guild.members.me);
  if (problem) return { error: problem };
  const roleId = form.requiredRoleId;
  if (roleId && (!guild.roles.cache.has(roleId) || roleId === guild.id)) return { error: 'Выберите существующую роль для участия.' };
  const organizer = { guild, member, user: member.user || { id: actorId } };
  const { reward, error } = form.reward ? rewardOf({
    type: form.reward, amount: Number(form.amount),
    role: guild.roles.cache.get(form.rewardRoleId), time: form.rewardTime
  }, organizer) : { reward: null };
  if (error) return { error };
  return { ...prepare({ prize: form.prize, duration: form.duration, winners: Number(form.winners || 1), reward, roleId, channel }, settings),
    organizer, settings };
}

function list(guildId) {
  return GuildRecord.findAll({ where: { guildId, kind: KIND, [Op.or]: [{ expires: null }, { expires: { [Op.gt]: new Date() } }] },
    order: [['updatedAt', 'DESC']], limit: 30 });
}

async function save(guildId, userId, form, { key, at = null } = {}) {
  const result = await inTransaction(async (transaction) => {
    const current = validKey(key) && await records.get(guildId, KIND, key, transaction);
    if (key && (!current || !['draft', 'failed'].includes(current.state))) return null;
    const count = await GuildRecord.count({ where: { guildId, kind: KIND, [Op.or]: [{ expires: null },
      { expires: { [Op.gt]: new Date() } }] }, transaction });
    if (!current && count >= 30) return null;
    const id = key || randomUUID();
    await records.set(guildId, KIND, id, { form, userId, at, state: at ? 'scheduled' : 'draft' }, at ? null : expires(), transaction);
    return id;
  });
  if (result && at) pokeScheduler('giveaway-plans');
  return result;
}

async function cancel(guildId, key) {
  return inTransaction(async (transaction) => {
    const current = validKey(key) && await records.get(guildId, KIND, key, transaction);
    if (!current || (current.state === 'publishing' && (active.has(guildId + ':' + key) || Date.now() - current.startedAt <= 60000))) return false;
    await records.remove(guildId, KIND, key, transaction);
    return true;
  });
}

async function publishPlan(client, guildId, key, now = Date.now(), actorId = null, overrideForm = null) {
  const plan = await inTransaction(async (transaction) => {
    const current = validKey(key) && await records.get(guildId, KIND, key, transaction);
    if (!current) return null;
    const eligible = actorId ? ['draft', 'failed'].includes(current.state) : current.state === 'scheduled' && current.at <= now;
    if (!eligible) return null;
    const claimed = { ...current, form: overrideForm || current.form, userId: actorId || current.userId, state: 'publishing', startedAt: now };
    await records.set(guildId, KIND, key, claimed, null, transaction);
    return claimed;
  });
  if (!plan) return {};
  const activeKey = guildId + ':' + key;
  active.add(activeKey);
  let giveaway;
  let error;
  try {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) error = 'Бот недоступен на этом сервере.';
    else {
      const prepared = await validate(guild, plan.userId, plan.form);
      if (prepared.denied) error = 'Организатор больше не может проводить розыгрыши.';
      else if (prepared.error) error = prepared.error;
      else {
        const giveaways = require('./giveaways');
        giveaway = await giveaways.publishGiveaway(prepared.organizer, prepared.options);
        if (!giveaway) error = `Одновременно можно держать не больше ${giveaways.MAX_ACTIVE} розыгрышей.`;
      }
    }
  } catch (err) {
    require('../utils/logger').warn(`Giveaway plan failed (${key}): ${err.code || err.name}`);
    error = 'Не удалось опубликовать розыгрыш в Discord. Проверьте права бота в канале и повторите.';
  }
  try {
    await records.set(guildId, KIND, key, { ...plan, state: giveaway ? 'published' : 'failed', giveawayId: giveaway?.id, error }, expires());
    return { giveaway, error };
  } finally { active.delete(activeKey); }
}

const dueQuery = "FROM guild_records WHERE kind = 'giveaway_plan' AND json_extract(value, '$.state') = 'scheduled'";
async function tick(client, now = Date.now()) {
  const due = await sequelize.query(`SELECT guildId, key ${dueQuery} AND CAST(json_extract(value, '$.at') AS INTEGER) <= ?
    ORDER BY CAST(json_extract(value, '$.at') AS INTEGER) LIMIT 20`, { replacements: [now], type: QueryTypes.SELECT });
  for (const { guildId, key } of due) {
    await publishPlan(client, guildId, key, now).catch((err) => require('../utils/logger').warn(`Giveaway plan ${key}: ${err.name}`));
  }
}

let scheduler;
function start(client) {
  scheduler?.stop();
  scheduler = createScheduler({ name: 'giveaway-plans', nextDue: async () => {
    const [row] = await sequelize.query(`SELECT min(CAST(json_extract(value, '$.at') AS INTEGER)) AS at ${dueQuery}`, { type: QueryTypes.SELECT });
    return row.at == null ? null : new Date(row.at);
  }, run: () => tick(client) }).start();
}

module.exports = { readForm, postableType, validate, list, save, cancel, publishPlan, tick, start };
