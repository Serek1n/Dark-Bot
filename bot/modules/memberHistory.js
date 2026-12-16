// A member's history on a server, gathered from everywhere the bot keeps it: cases (punishments, lifted punishments,
// automod, notes), reports about them, shared verdicts about them and pictures the AI removed. Shown by /mod history,
// under «История участника» on a verdict card and on the member's page in the panel.
// Each moderator chooses how it looks to them (UserPref.historyView): which kinds, how far back, how many, newest or
// oldest first, compact or detailed, a summary of counts on top. Only how it looks — the history itself is the same for all.
const { Op } = require('sequelize');
const embeds = require('../utils/embeds');

const db = () => require('../../db');

// the kinds of entries and the actions of cases each one takes
const KINDS = {
  punish: { label: 'Наказания', actions: ['warn', 'mute', 'kick', 'ban', 'role_mute', 'quarantine', 'restrict', 'temprole'] },
  lifted: { label: 'Снятые наказания', actions: ['unwarn', 'unmute', 'unban', 'unrole_mute', 'unquarantine', 'unrestrict', 'untemprole'] },
  automod: { label: 'Автомодерация', actions: ['automod'] },
  notes: { label: 'Заметки', actions: ['note'] },
  reports: { label: 'Жалобы на участника' },
  verdicts: { label: 'Общие вердикты' },
  ai: { label: 'Картинки, удалённые ИИ' }
};
const PERIODS = { all: 0, 365: 365, 90: 90, 30: 30, 7: 7 };
const LIMITS = [10, 15, 25, 50];
const DEFAULT_VIEW = { kinds: Object.keys(KINDS), period: 'all', limit: 15, order: 'new', style: 'compact', summary: true };

/** A view from anything (stored JSON, a form): unknown parts fall back to the defaults. Pure. */
function cleanView(raw) {
  let o = raw;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = {}; } }
  if (!o || typeof o !== 'object') o = {};
  const kinds = Array.isArray(o.kinds) ? o.kinds.filter((k) => KINDS[k]) : DEFAULT_VIEW.kinds;
  return {
    kinds: kinds.length ? [...new Set(kinds)] : DEFAULT_VIEW.kinds,
    period: Object.prototype.hasOwnProperty.call(PERIODS, String(o.period)) ? String(o.period) : DEFAULT_VIEW.period,
    limit: LIMITS.includes(Number(o.limit)) ? Number(o.limit) : DEFAULT_VIEW.limit,
    order: o.order === 'old' ? 'old' : 'new',
    style: o.style === 'detailed' ? 'detailed' : 'compact',
    summary: o.summary === undefined ? DEFAULT_VIEW.summary : Boolean(o.summary) && o.summary !== '0' && o.summary !== 'false'
  };
}

/** A moderator's view (the defaults when they never chose). */
async function viewOf(userId) {
  const row = await db().UserPref.findByPk(String(userId), { attributes: ['userId', 'historyView'] }).catch(() => null);
  return cleanView(row?.historyView);
}
async function saveView(userId, raw) {
  const view = cleanView(raw);
  await db().UserPref.upsert({ userId: String(userId), historyView: JSON.stringify(view) });
  return view;
}

/** A form of the panel (checkboxes kinds[], selects) as a view. Pure. */
function viewFromForm(body = {}) {
  const kinds = [].concat(body.kinds || []).map(String);
  return cleanView({ kinds, period: body.period, limit: body.limit, order: body.order, style: body.style, summary: body.summary === 'on' || body.summary === '1' || body.summary === true });
}

/**
 * The entries: [{ kind, at, title, text, caseNumber, by, extra }], in the view's order, at most view.limit, plus the counts
 * of every kind in the period (for the summary) and whether there are more.
 */
async function entries(guildId, userId, view = DEFAULT_VIEW) {
  const v = cleanView(view);
  const { ModLog, Report, ImageModEvent } = db();
  const since = PERIODS[v.period] ? new Date(Date.now() - PERIODS[v.period] * 86400_000) : null;
  const when = since ? { createdAt: { [Op.gte]: since } } : {};
  const take = v.limit + 1;
  const order = [['createdAt', v.order === 'old' ? 'ASC' : 'DESC']];
  const actions = v.kinds.flatMap((k) => KINDS[k].actions || []);
  const kindOfAction = (a) => Object.keys(KINDS).find((k) => (KINDS[k].actions || []).includes(a)) || 'punish';
  const [cases, reports, verdicts, ai] = await Promise.all([
    actions.length ? ModLog.findAll({ where: { guildId, userId, action: { [Op.in]: actions }, ...when }, order, limit: take, raw: true }) : [],
    v.kinds.includes('reports') ? Report.findAll({ where: { guildId, targetId: userId, ...when }, order, limit: take, raw: true }) : [],
    v.kinds.includes('verdicts') ? db().Verdict.findAll({ where: { guildId, targetId: userId, ...when }, order, limit: take, raw: true }) : [],
    v.kinds.includes('ai') ? ImageModEvent.findAll({ where: { guildId, userId, flagged: true, ...when }, order, limit: take, raw: true }) : []
  ]);
  const { LABELS } = require('../utils/modlog');
  const { formatDuration } = require('../utils/duration');
  const vd = require('./verdicts');
  const list = [
    ...cases.map((r) => ({ kind: kindOfAction(r.action), at: r.createdAt, title: LABELS[r.action] || r.action, text: `${r.reason || '—'}${r.duration ? ` (${formatDuration(Number(r.duration))})` : ''}`, caseNumber: r.caseNumber, by: r.moderatorId })),
    ...reports.map((r) => ({ kind: 'reports', at: r.createdAt, title: '📣 Жалоба', text: `${require('./reports').CATEGORIES?.[r.category] || r.category}${r.reason ? `: ${r.reason}` : ''}`, by: r.reporterId, extra: r.status === 'open' ? 'не разобрана' : r.decision || r.status })),
    ...verdicts.map((r) => ({ kind: 'verdicts', at: r.createdAt, title: `⚖️ Общий вердикт #${r.id}`, text: r.reason || '—', by: r.source === 'manual' ? r.createdBy : null, caseNumber: r.caseNumber, extra: r.status === 'decided' ? vd.choiceName(r.decision, 60).replace(/ на .*/, '') : vd.STATUS[r.status] || r.status })),
    ...ai.map((r) => ({ kind: 'ai', at: r.createdAt, title: '🖼️ Картинка удалена ИИ', text: `${require('./imageMod').CATEGORIES?.[r.category]?.reason || r.category} · ${Math.round(Number(r.score) * 100)}%`, extra: r.verdict === 'bad' ? 'модераторы: ошибка ИИ' : r.verdict === 'ok' ? 'модераторы: верно' : null }))
  ];
  const t = (x) => new Date(x.at).getTime();
  list.sort((a, b) => (v.order === 'old' ? t(a) - t(b) : t(b) - t(a)));
  const counts = {};
  if (v.summary) {
    const c = await Promise.all([
      actions.length ? ModLog.findAll({ where: { guildId, userId, action: { [Op.in]: actions }, ...when }, attributes: ['action'], raw: true }) : [],
      v.kinds.includes('reports') ? Report.count({ where: { guildId, targetId: userId, ...when } }) : 0,
      v.kinds.includes('verdicts') ? db().Verdict.count({ where: { guildId, targetId: userId, ...when } }) : 0,
      v.kinds.includes('ai') ? ImageModEvent.count({ where: { guildId, userId, flagged: true, ...when } }) : 0
    ]);
    for (const r of c[0]) counts[kindOfAction(r.action)] = (counts[kindOfAction(r.action)] || 0) + 1;
    if (c[1]) counts.reports = c[1];
    if (c[2]) counts.verdicts = c[2];
    if (c[3]) counts.ai = c[3];
  }
  return { view: v, items: list.slice(0, v.limit), more: list.length > v.limit, counts };
}

const short = (s, n) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const day = (d) => `<t:${Math.floor(new Date(d).getTime() / 1000)}:d>`;

/** The history as a Discord message (an embed), in the moderator's view. */
async function embedFor(guild, userId, view) {
  const h = await entries(guild.id, userId, view);
  const v = h.view;
  const lines = h.items.map((x) => {
    const head = `${x.caseNumber ? `**#${x.caseNumber}** ` : ''}${x.title}`;
    if (v.style === 'compact') return `${head} — ${short(x.text, 90)} · ${day(x.at)}`;
    return `${head} · ${day(x.at)}\n${short(x.text, 300)}${x.by ? `\nКто: <@${x.by}>` : ''}${x.extra ? ` · ${x.extra}` : ''}`;
  });
  const sum = v.summary ? Object.entries(h.counts).filter(([, n]) => n).map(([k, n]) => `${KINDS[k].label}: **${n}**`).join(' · ') : '';
  // nothing at all — as /mod history always said; nothing in the chosen kinds or period — said so
  const filtered = v.period !== 'all' || v.kinds.length < Object.keys(KINDS).length;
  const none = filtered ? 'Записей нет — для выбранных видов и срока.' : `В истории <@${userId}> пусто.`;
  const desc = [`<@${userId}>`, sum, '', ...(lines.length ? lines : [none]), h.more ? `\n…показаны ${v.limit} (меняется в настройках вида истории)` : ''].filter((x) => x !== undefined).join('\n');
  const e = embeds.baseEmbed().setTitle('История участника').setDescription(desc.slice(0, 4000))
    .setFooter({ text: `Вид: ${v.order === 'old' ? 'сначала старые' : 'сначала новые'}, ${v.style === 'compact' ? 'кратко' : 'подробно'}${PERIODS[v.period] ? `, за ${v.period} дн.` : ''} · /history view` });
  return { embeds: [e], allowedMentions: { parse: [] } };
}

module.exports = { KINDS, PERIODS, LIMITS, DEFAULT_VIEW, cleanView, viewOf, saveView, viewFromForm, entries, embedFor };
