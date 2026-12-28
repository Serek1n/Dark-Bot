// Safety net for a bot that was removed by accident: everything about the server (settings, levels, shop,
// roles, warnings...) stays in the database for 14 days. Add the bot back within that time and it all
// works as before; after that the server's data is deleted.
const { Op } = require('sequelize');
const { sequelize, GuildSettings, inTransaction } = require('../../db');
const CHILDREN = require('../../db/guildChildren');
const logger = require('../utils/logger');

const RETENTION_DAYS = 14;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const CHECK_MS = 60 * 60 * 1000;

/** Marks the server as left. Keeps the first moment if the bot was already marked. */
async function markLeft(guildId, now = new Date()) {
  const [settings] = await GuildSettings.findOrCreate({ where: { guildId } });
  if (!settings.leftAt) await settings.update({ leftAt: now });
  return settings;
}

/**
 * The bot is back: clear the mark. The old log webhook died with the bot, so it is forgotten here;
 * pressing "Сохранить" on the "Логи сервера" page makes a new one and reuses the existing posts.
 * Returns true when saved data was restored.
 */
async function restore(guildId) {
  const settings = await GuildSettings.findOne({ where: { guildId } });
  if (!settings || !settings.leftAt) return false;
  const changes = { leftAt: null };
  if (settings.logWebhookId) Object.assign(changes, { logWebhookId: null, logWebhookToken: null });
  await settings.update(changes);
  return true;
}

/** Servers with saved data that the bot is no longer in (it may have been removed while it was offline). */
async function reconcile(client) {
  const rows = await GuildSettings.findAll({ where: { leftAt: null }, attributes: ['guildId'] });
  let marked = 0;
  for (const { guildId } of rows) {
    if (client.guilds.cache.has(guildId)) continue;
    await markLeft(guildId);
    marked++;
  }
  // A server the bot is in again (re-invited while it was offline) is restored.
  const absent = await GuildSettings.findAll({ where: { leftAt: { [Op.ne]: null } }, attributes: ['guildId'] });
  for (const { guildId } of absent) if (client.guilds.cache.has(guildId) && (await restore(guildId))) logger.info(`Server ${guildId}: saved data restored.`);
  return marked;
}

const PORTION = 2000;
/** Deletes the rows of a model that match `where`, a portion per transaction. */
async function inPortions(model, where) {
  const pk = model.primaryKeyAttribute;
  if (!pk || pk === 'guildId') return inTransaction((transaction) => model.destroy({ where, transaction }));
  for (;;) {
    const n = await inTransaction(async (transaction) => {
      const ids = (await model.findAll({ where, attributes: [pk], limit: PORTION, raw: true, transaction })).map((r) => r[pk]);
      if (ids.length) await model.destroy({ where: { [pk]: ids }, transaction });
      return ids.length;
    });
    if (n < PORTION) return;
    await new Promise((r) => setImmediate(r)); // let the queued work of other servers run
  }
}

/** Deletes the data of servers that have been gone for more than 14 days. Returns their ids. */
async function purgeExpired(client, now = Date.now()) {
  const expired = await GuildSettings.findAll({ where: { leftAt: { [Op.lt]: new Date(now - RETENTION_MS) } }, attributes: ['guildId'] });
  const purged = [];
  for (const { guildId } of expired) {
    if (client.guilds.cache.has(guildId)) { await restore(guildId); continue; } // came back: never delete
    // In portions of PORTION rows, each its own short transaction through the one queue (db/index.js): a big server's data
    // no longer holds that queue for a long time — experience, voice and the economy of all other servers keep going in between.
    // The server's settings row goes last, so a stop in the middle simply continues next time.
    // the catalog card with what hangs on it by its id (reviews, votes, statistics) and its pictures on disk
    try {
      await require('./communities').remove(guildId, { force: true });
      for (const [parent, child, ref] of CHILDREN) {
        if (client.guilds.cache.has(guildId)) break;
        const ids = (await sequelize.models[parent].findAll({ where: { guildId }, attributes: ['id'], raw: true })).map((row) => row.id);
        for (let k = 0; k < ids.length && !client.guilds.cache.has(guildId); k += 500) {
          await inPortions(sequelize.models[child], { [ref]: ids.slice(k, k + 500) });
        }
      }
      for (const model of Object.values(sequelize.models)) {
        if (client.guilds.cache.has(guildId)) break;
        if (model.rawAttributes.guildId && model !== GuildSettings) await inPortions(model, { guildId });
      }
      const deleted = await inTransaction((transaction) => client.guilds.cache.has(guildId) ? 0
        : GuildSettings.destroy({ where: { guildId, leftAt: { [Op.lt]: new Date(now - RETENTION_MS) } }, transaction }));
      if (deleted) {
        purged.push(guildId);
        logger.info(`Server ${guildId}: ${RETENTION_DAYS} days passed since the bot was removed, saved data deleted.`);
      }
    } catch (err) {
      logger.warn(`Server ${guildId}: cleanup incomplete, will retry: ${err.message}`);
    }
  }
  return purged;
}

function startGuildBackup(client) {
  const { oneAtATime, registerStopHook } = require('../utils/scheduler');
  const run = oneAtATime(() => reconcile(client).then(() => purgeExpired(client)), (err) => logger.error('Guild backup error:', err));
  run();
  const timer = setInterval(run, CHECK_MS);
  timer.unref?.();
  registerStopHook('guild-backup', () => clearInterval(timer));
}

module.exports = { RETENTION_DAYS, markLeft, restore, reconcile, purgeExpired, startGuildBackup };
