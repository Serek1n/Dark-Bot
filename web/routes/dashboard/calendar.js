const router = require('express').Router();
const { Op } = require('sequelize');
const { Giveaway, Poll, MeetPoll } = require('../../../db');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { getSettings } = require('../../utils/common');
const { canOpen } = require('../../modules');
const { zoneFor } = require('../../../shared/time');
const { nonOrphaned } = require('../../../bot/modules/giveaways');
const plans = require('../../../bot/modules/giveawayPlans');

const DAY = 86400000;
const LIMIT = 150;
const TYPES = { giveaway: 'Розыгрыши', poll: 'Голосования', meeting: 'Встречи' };
const PAGES = { giveaway: 'giveaways', poll: 'polls', meeting: 'groups-meet' };
const monthKey = date => date.toISOString().slice(0, 7);

router.get('/:guildId/calendar', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  const zone = zoneFor(settings);
  const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = localDay.format(new Date());
  const month = typeof req.query.month === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(req.query.month)
    ? req.query.month : today.slice(0, 7);
  const [year, number] = month.split('-').map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1));
  const next = new Date(Date.UTC(year, number, 1));

  // UTC bounds are padded for local time zones. Membership in the selected month is checked after formatting.
  const range = { [Op.gte]: new Date(+start - DAY), [Op.lt]: new Date(+next + DAY) };
  const enabled = Object.keys(TYPES).filter(type => res.locals.access && canOpen(res.locals.access, PAGES[type]));
  const type = enabled.includes(req.query.type) ? req.query.type : '';
  const show = key => enabled.includes(key) && (!type || type === key);
  const canPlan = Boolean(req.guildAccess?.manageable || req.guildAccess?.owner);
  const path = '/dashboard/' + guildId;
  const [giveaways, polls, meetings, drafts] = await Promise.all([
    show('giveaway') ? Giveaway.findAll({ where: { guildId, ...nonOrphaned, endsAt: range }, order: [['endsAt', 'ASC']], limit: LIMIT + 1 }) : [],
    show('poll') ? Poll.findAll({ where: { guildId, action: null, endsAt: range }, order: [['endsAt', 'ASC']], limit: LIMIT + 1 }) : [],
    show('meeting') ? MeetPoll.findAll({ where: { guildId, status: 'chosen',
      chosen: { [Op.gte]: +range[Op.gte], [Op.lt]: +range[Op.lt] } }, order: [['chosen', 'ASC']], limit: LIMIT + 1 }) : [],
    show('giveaway') && canPlan ? plans.list(guildId) : []
  ]);

  const dates = new Map();
  function add(at, label, title, page, fragment = '') {
    if (!Number.isFinite(at)) return;
    const day = localDay.format(new Date(at));
    if (!day.startsWith(month + '-')) return;
    if (!dates.has(day)) dates.set(day, []);
    dates.get(day).push({ at, label, title, href: path + '/' + page + fragment });
  }
  for (const g of giveaways.slice(0, LIMIT)) add(+g.endsAt, 'Конец розыгрыша', g.prize, 'giveaways', '#giveaway-' + g.id);
  for (const p of polls.slice(0, LIMIT)) add(+p.endsAt, 'Конец голосования', p.question, 'polls', (p.ended ? '?status=ended' : '') + '#poll-' + p.id);
  for (const m of meetings.slice(0, LIMIT)) add(Number(m.chosen), 'Встреча', m.title, 'groups-meet');
  for (const { value } of drafts) {
    if (value.state === 'scheduled') add(Number(value.at), 'Публикация розыгрыша', value.form?.prize, 'giveaways', '#giveaway-plans');
  }
  for (const entries of dates.values()) entries.sort((a, b) => a.at - b.at);
  res.render('dashboard/calendar', {
    guild, settings, active: 'calendar', zone, month, today, type, enabled, types: TYPES, start,
    previous: month > '2000-01' ? monthKey(new Date(Date.UTC(year, number - 2, 1))) : null,
    following: month < '2099-12' ? monthKey(next) : null,
    days: Math.round((next - start) / DAY),
    offset: (start.getUTCDay() + 6) % 7,
    entries: [...dates].sort(([a], [b]) => a.localeCompare(b)),
    counts: Object.fromEntries([...dates].map(([day, items]) => [day, items.length])),
    truncated: [giveaways, polls, meetings].some(rows => rows.length > LIMIT)
  });
});

module.exports = router;
