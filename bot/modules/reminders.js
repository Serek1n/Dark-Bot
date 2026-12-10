// Reminders: "remind me in 2 hours to ...". A timer checks the table every 15 seconds.
const { Op } = require('sequelize');
const { Reminder } = require('../../db');
const logger = require('../utils/logger');
const { createScheduler } = require('../utils/scheduler');

const MAX_PENDING = 25;
const MIN_MS = 10_000;
const MAX_MS = 365 * 24 * 60 * 60 * 1000;

const SILENT = 4096; // MessageFlags.SuppressNotifications: no sound and no notification

async function deliver(client, reminder) {
  const text = `⏰ <@${reminder.userId}>, напоминание: ${reminder.text}`;
  // «Тихие напоминания» of the person (/me): the same message, delivered silently
  const quiet = Boolean((await require('./userData').prefsOf(reminder.userId).catch(() => null))?.quietReminders);
  const flags = quiet ? SILENT : undefined;
  let sent = false;
  if (reminder.channelId) {
    const channel = await client.channels.fetch(reminder.channelId).catch(() => null);
    if (channel) sent = Boolean(await channel.send({ content: text, allowedMentions: { users: [reminder.userId] }, nonce: `r${reminder.id}`, enforceNonce: true, flags }).catch(() => null));
  }
  if (!sent) {
    const user = await client.users.fetch(reminder.userId).catch(() => null);
    await user?.send?.({ content: `⏰ Напоминание: ${reminder.text}`, flags }).catch(() => {});
  }
}

async function tick(client) {
  const due = await Reminder.findAll({ where: { remindAt: { [Op.lte]: new Date() } }, order: [['remindAt', 'ASC']], limit: 50 });
  for (const reminder of due) {
    try {
      // delivered first, removed after: a stop in between sends it again on start instead of losing it (the nonce makes
      // Discord drop a second copy in the channel); the scheduler runs one tick at a time, so it is never sent twice while running
      await deliver(client, reminder);
      await reminder.destroy();
    } catch (err) {
      logger.error(`Reminder ${reminder.id} failed:`, err.message);
    }
  }
}

let scheduler = null;
function startReminderScheduler(client) {
  if (scheduler) scheduler.stop();
  scheduler = createScheduler({ name: 'reminders', nextDue: () => Reminder.min('remindAt'), run: () => tick(client) }).start();
}

module.exports = { startReminderScheduler, tick, deliver, MAX_PENDING, MIN_MS, MAX_MS };
