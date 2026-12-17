// The member's passport (/passport): one picture of what the member did on the server, from the records the bot keeps —
// nothing is guessed. How long they are here (Discord's join date), level and experience, messages and time in voice,
// achievements, the newcomer tour, tournaments won, people helped in live queues, tasks closed on the forum board,
// groups gathered with them, and the activity of the last 30 days. The activity is the coins the member got per day for
// chat and voice (economy_earn): where the server gives no coins for activity, or the member was quiet, the chart says
// there is no data instead of drawing zeros as if they were measured.
const { Op, QueryTypes } = require('sequelize');
const db = require('../../db');
const { cardKit } = require('./rankCard');
const { count } = require('../../shared/plural');

const { finish, ensureFonts, makeCanvas, paintCard, paintTile, paintWatermark, prepareStyle, drawSquareAvatar, truncateToWidth, roundRect, fmt, COLORS } = cardKit;
const DAY = 86400000;
const DAYS = 30;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** «3 года 2 месяца», «5 месяцев», «12 дней», «меньше дня» — how long a member is on the server. */
function tenure(joinedMs, now = Date.now()) {
  if (!joinedMs) return null;
  const days = Math.floor((now - joinedMs) / DAY);
  if (days < 1) return 'меньше дня';
  if (days < 31) return count(days, 'day', 'ru');
  const a = new Date(joinedMs); const b = new Date(now);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  months = Math.max(1, months);
  const years = Math.floor(months / 12); const rest = months % 12;
  if (!years) return count(rest, 'month', 'ru');
  return rest ? `${count(years, 'year', 'ru')} ${count(rest, 'month', 'ru')}` : count(years, 'year', 'ru');
}

/** The activity of the last 30 days: [{ day, value }] oldest first, and whether any day has a record. */
async function activity(guildId, userId, now = Date.now()) {
  const since = utcDay(now - (DAYS - 1) * DAY);
  const rows = await db.sequelize.query(
    "SELECT day AS d, SUM(amount) AS s FROM economy_earn WHERE guildId = ? AND userId = ? AND kind IN ('chat', 'voice') AND day >= ? GROUP BY day",
    { replacements: [guildId, userId, since], type: QueryTypes.SELECT });
  const by = new Map(rows.map((r) => [r.d, Number(r.s) || 0]));
  const days = [];
  for (let i = DAYS - 1; i >= 0; i--) { const d = utcDay(now - i * DAY); days.push({ day: d, value: by.get(d) || 0 }); }
  return { days, any: rows.some((r) => Number(r.s) > 0), activeDays: days.filter((x) => x.value > 0).length };
}

/** Everything the passport shows, from the tables. member — the guild member (for the join date), may be null. */
async function gather(guildId, userId, { member = null, now = Date.now() } = {}) {
  const [profile, achievements, tour, wins, played, helped, done, working, groups, act, kudos] = await Promise.all([
    db.MemberProfile.findOne({ where: { guildId, userId }, attributes: ['level', 'xp', 'messageCount', 'voiceSeconds'], raw: true }),
    db.MemberAchievement.count({ where: { guildId, userId } }),
    db.OnboardRun.findOne({ where: { guildId, userId }, attributes: ['status', 'finishedAt'], raw: true }),
    db.sequelize.query('SELECT COUNT(*) AS n FROM tournaments t JOIN tournament_entrants e ON e.id = t.winnerId WHERE t.guildId = ? AND e.captainId = ? AND t.status = \'finished\'',
      { replacements: [guildId, userId], type: QueryTypes.SELECT }).then((r) => Number(r[0]?.n) || 0),
    db.sequelize.query('SELECT COUNT(*) AS n FROM tournament_entrants e JOIN tournaments t ON t.id = e.tournamentId WHERE t.guildId = ? AND e.captainId = ? AND t.status = \'finished\'',
      { replacements: [guildId, userId], type: QueryTypes.SELECT }).then((r) => Number(r[0]?.n) || 0),
    db.QueueEntry.count({ where: { guildId, calledBy: userId, status: { [Op.in]: ['called', 'done'] } } }),
    // closed tasks: the forum board's cards and the accepted work of the task board (bot/modules/bounties.js)
    Promise.all([db.BoardCard.count({ where: { guildId, assigneeId: userId, stage: 'done' } }), db.Bounty.count({ where: { guildId, workerId: userId, status: 'done' } })]).then(([a, b]) => a + b),
    Promise.all([db.BoardCard.count({ where: { guildId, assigneeId: userId, stage: { [Op.in]: ['doing', 'check'] } } }), db.Bounty.count({ where: { guildId, workerId: userId, status: { [Op.in]: ['taken', 'review'] } } })]).then(([a, b]) => a + b),
    db.sequelize.query('SELECT COUNT(*) AS n FROM lfg_members m JOIN lfg_groups g ON g.id = m.groupId WHERE g.guildId = ? AND m.userId = ? AND m.state = \'main\' AND g.status = \'started\'',
      { replacements: [guildId, userId], type: QueryTypes.SELECT }).then((r) => Number(r[0]?.n) || 0).catch(() => 0),
    activity(guildId, userId, now),
    require('./kudos').summary(guildId, userId, { now }).catch(() => ({ total: 0, rating: 0, skills: [] }))
  ]);
  const joinedMs = member?.joinedTimestamp || (member?.joinedAt ? new Date(member.joinedAt).getTime() : null);
  return {
    joinedMs, tenure: tenure(joinedMs, now),
    level: Number(profile?.level) || 0, xp: Number(profile?.xp) || 0,
    messages: Number(profile?.messageCount) || 0, voiceHours: Math.floor((Number(profile?.voiceSeconds) || 0) / 3600),
    achievements, tour: tour ? tour.status : null,
    tournaments: { won: wins, played }, helped, tasks: { done, working }, groups, activity: act, kudos
  };
}

// ---------------------------------------------------------------- the picture
async function render(d) {
  ensureFonts();
  const C = d.colors || COLORS;
  await prepareStyle(C);
  const W = 1000; const H = 560;
  const { canvas, ctx } = makeCanvas(W, H);
  paintCard(ctx, W, H, C);
  const left = 44; const right = W - 44;
  ctx.textBaseline = 'alphabetic';
  // the head: avatar, name, the server and how long the member is on it
  await drawSquareAvatar(ctx, d.avatarURL, d.name || '?', left, 36, 104, 24, d.frame || C.ember, 4, C);
  const tx = left + 128; const tw = right - tx;
  ctx.fillStyle = C.ember; ctx.font = '19px CardSansBold, CardFallbackBold';
  ctx.fillText(truncateToWidth(ctx, `ПАСПОРТ УЧАСТНИКА · ${String(d.guildName || '').toUpperCase()}`, tw), tx, 62);
  ctx.fillStyle = C.paper; ctx.font = '40px CardSansBold, CardFallbackBold';
  ctx.fillText(truncateToWidth(ctx, d.name || '', tw), tx, 106);
  ctx.fillStyle = C.fog; ctx.font = '22px CardSans, CardFallback';
  const sub = [d.tenure ? `на сервере ${d.tenure}` : 'дата входа неизвестна', `${d.level} уровень`, d.tour === 'passed' ? 'тур новичка пройден' : null].filter(Boolean).join(' · ');
  ctx.fillText(truncateToWidth(ctx, sub, tw), tx, 140);
  // the confirmed skills: the kinds of thanks the member got (bot/modules/kudos.js)
  if (d.kudos?.skills?.length) {
    ctx.fillStyle = C.ember; ctx.font = '19px CardSansBold, CardFallbackBold';
    ctx.fillText(truncateToWidth(ctx, `НАВЫКИ: ${d.kudos.skills.map((k) => `${k.skill} · ${k.count}`).join('   ')}`.toUpperCase(), right - tx), tx, 172);
  }

  // the tiles: 4 × 2
  const tiles = [
    ['Сообщений', fmt(d.messages)], ['Часов в голосе', fmt(d.voiceHours)], ['Достижений', fmt(d.achievements)], ['Побед в турнирах', d.tournaments.played ? `${d.tournaments.won} из ${d.tournaments.played}` : '0'],
    ['Благодарностей', fmt(d.kudos.total)], ['Рейтинг пользы', String(d.kudos.rating).replace('.', ',')], ['Задач закрыто', fmt(d.tasks.done)], ['Помог в очередях', fmt(d.helped)]
  ];
  const gap = 14; const cols = 4; const tileW = (right - left - gap * (cols - 1)) / cols; const tileH = 86; const top = 190;
  tiles.forEach(([label, value], i) => {
    const x = left + (i % cols) * (tileW + gap); const y = top + Math.floor(i / cols) * (tileH + gap);
    paintTile(ctx, x, y, tileW, tileH, null, null, C);
    ctx.fillStyle = C.fog; ctx.font = '17px CardSansBold, CardFallbackBold'; ctx.fillText(truncateToWidth(ctx, label.toUpperCase(), tileW - 32), x + 16, y + 30);
    ctx.fillStyle = C.paper; ctx.font = '32px CardMonoBold, CardFallbackBold'; ctx.fillText(truncateToWidth(ctx, String(value), tileW - 32), x + 16, y + 70);
  });

  // the chart: 30 days of activity
  const cy = top + 2 * (tileH + gap) + 8; const ch = H - cy - 58;
  ctx.fillStyle = C.fog; ctx.font = '17px CardSansBold, CardFallbackBold';
  ctx.fillText('АКТИВНОСТЬ ЗА 30 ДНЕЙ', left, cy + 18);
  const a = d.activity;
  ctx.textAlign = 'right'; ctx.font = '17px CardSans, CardFallback';
  ctx.fillText(a.any ? `активных дней: ${a.activeDays} · по начислениям за чат и голос` : 'нет данных', right, cy + 18);
  ctx.textAlign = 'left';
  const by = cy + 32; const bh = ch - 32;
  if (!a.any) {
    ctx.fillStyle = C.fog; ctx.globalAlpha = 0.8; ctx.font = '20px CardSans, CardFallback';
    ctx.fillText(truncateToWidth(ctx, 'Сервер не начисляет монеты за активность, или участник не писал и не говорил 30 дней.', right - left), left, by + bh / 2 + 6);
    ctx.globalAlpha = 1;
  } else {
    const max = Math.max(...a.days.map((x) => x.value));
    const bw = (right - left) / a.days.length;
    a.days.forEach((x, i) => {
      const h = x.value ? Math.max(4, Math.round((x.value / max) * bh)) : 2;
      ctx.fillStyle = x.value ? C.ember : C.hairline || C.fog;
      roundRect(ctx, left + i * bw + 2, by + bh - h, Math.max(2, bw - 4), h, Math.min(4, (bw - 4) / 2)); ctx.fill();
    });
  }
  ctx.fillStyle = C.fog; ctx.globalAlpha = 0.7; ctx.font = '15px CardSans, CardFallback';
  ctx.fillText(truncateToWidth(ctx, 'По записям, которые хранит бот: турниры — 30 дней после окончания.', right - left - 120), left, H - 26);
  ctx.globalAlpha = 1;
  paintWatermark(ctx, W, H, C);
  return finish(canvas, C, { still: true });
}

/** The passport as text (when the picture could not be drawn). */
function text(d) {
  return [
    `**На сервере:** ${d.tenure || 'дата входа неизвестна'}${d.tour === 'passed' ? ' · тур новичка пройден' : ''}`,
    `**Уровень:** ${d.level} · **сообщений:** ${fmt(d.messages)} · **часов в голосе:** ${fmt(d.voiceHours)} · **достижений:** ${fmt(d.achievements)}`,
    `**Турниры:** побед ${d.tournaments.won} из ${d.tournaments.played} · **помог в очередях:** ${fmt(d.helped)}`,
    `**Задачи:** закрыто ${fmt(d.tasks.done)}, в работе ${fmt(d.tasks.working)} · **сборов с группой:** ${fmt(d.groups)}`,
    `**Благодарностей:** ${fmt(d.kudos.total)} · **рейтинг пользы:** ${String(d.kudos.rating).replace('.', ',')}${d.kudos.skills.length ? ` · **навыки:** ${d.kudos.skills.map((k) => `${k.skill} (${k.count})`).join(', ')}` : ''}`,
    d.activity.any ? `**Активных дней за 30:** ${d.activity.activeDays}` : '**Активность за 30 дней:** нет данных'
  ].join('\n');
}

const { limited } = require('../utils/renderQueue');
module.exports = { DAYS, tenure, activity, gather, render: limited(render), text };
