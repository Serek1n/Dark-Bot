// «Оформление»: one design system for everything the bot draws and writes (bot/modules/appearance.js, appearance v2).
// Five tabs: Палитра и стиль · Профиль, уровни и достижения · Сообщество и вход · Игры, медиа и события · Служебные и
// модерация. The previews are the real cards, drawn by the bot's own code with sample data in the look the form holds now.
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, botApi } = require('../../discordApi');
const { saved, getSettings } = require('../../utils/common');
const { wantsJson } = require('../../middleware/fetchProtocol');

const router = express.Router();
const ap = () => require('../../../bot/modules/appearance');

// tab (page) -> its part of bot/modules/appearance.js → PAGES
const TABS = { appearance: 'palette', 'appearance-levels': 'levels', 'appearance-community': 'community', 'appearance-fun': 'fun', 'appearance-mod': 'mod' };
// the addresses of the tabs before appearance v2 lead to the tab that has their settings now
const OLD = { 'appearance-achievements': 'appearance-levels#look-achievement', 'appearance-voice': 'appearance-community#look-voicePanel' };

for (const [page, part] of Object.entries(TABS)) {
  const keys = () => ap().PAGES[part];
  router.get(`/:guildId/${page}`, ensureGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
    const mc = require('../../../bot/utils/moduleConfig');
    res.render('dashboard/appearance', {
      guild, settings, look: ap().read(settings), v2: ap().v2(settings), AP: ap(), keys: keys(), page, part, active: page,
      brand: mc.read(settings, 'brand'), polls: mc.read(settings, 'polls'),
      features: require('../../../bot/utils/features'),
      voiceSections: part === 'community' ? require('../../../bot/modules/voiceRoom').SECTIONS : null,
      // the bot designs of the gallery this person has (bot/modules/designs.js): put on the server in one click
      gallery: part === 'palette' ? await require('../../../bot/modules/designs').library(req.user?.id, 'bot').catch(() => []) : null,
      query: { design: req.query.design === '1', err: req.query.err ? String(req.query.err) : '' }
    });
  });

  router.post(`/:guildId/${page}`, ensureGuildAccess, async (req, res) => {
    const { guildId } = req.params;
    const settings = await getSettings(guildId);
    const look = ap().applyForm(settings, req.body, part === 'palette' ? [] : keys());
    const errors = look.errors || {};
    if (Object.keys(errors).length) { // nothing is saved: the texts go under the fields
      if (wantsJson(req)) return res.status(422).json({ ok: false, error: 'Не сохранено: проверьте отмеченные поля', code: 'invalid', fieldErrors: errors });
      return res.redirect(`/dashboard/${guildId}/${page}?invalid=1&err=${Object.keys(errors).join(',')}`);
    }
    await settings.save();
    ap().forget(guildId);
    try { require('../../../bot/modules/branding').forget(guildId); } catch { /* the bot is not in this process */ }
    let flag = 'saved';
    // the room panel already posted on the server takes the new look at once
    if (part === 'community' || part === 'palette') {
      const i18n = require('../../../i18n');
      const payload = require('../../../bot/modules/voiceRoom').panelPayload({ lang: i18n.langOf(guildId), look: ap().read(settings) });
      const edited = await require('../../../services/panelMessages').editPanel(botApi, settings, payload, { channel: 'tempVoicePanelChannelId', message: 'tempVoicePanelMessageId' },
        (b) => i18n.translatePayload(b, i18n.langOf(guildId))).catch(() => false);
      if (edited && part === 'community') flag = 'lookpanel';
    }
    res.redirect(saved(guildId, page, flag));
  });
}
// a design of the gallery (bot/modules/designs.js) put on this server: from the design's page or from «Дизайны из галереи»
router.post('/:guildId/appearance/design', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const D = require('../../../bot/modules/designs');
  const back = /^\/designs\/\d{1,10}$/.test(String(req.body.back || '')) ? String(req.body.back) : `/dashboard/${guildId}/appearance`;
  const sep = back.includes('?') ? '&' : '?';
  try {
    const settings = await getSettings(guildId);
    await D.installOnServer(req.user.id, req.body.designId, settings);
    try { require('../../../bot/modules/branding').forget(guildId); } catch { /* the bot is not in this process */ }
    if (wantsJson(req)) return res.json({ ok: true });
    res.redirect(back.startsWith('/designs/') ? `${back}?installed=${guildId}#use` : saved(guildId, 'appearance', 'design'));
  } catch (err) {
    const msg = err instanceof D.DesignError ? err.message : 'Не получилось поставить дизайн.';
    if (wantsJson(req)) return res.status(400).json({ ok: false, error: msg });
    res.redirect(`${back}${sep}err=${encodeURIComponent(msg)}`);
  }
});

// «Конструктор карточек»: the cards of this server made by hand (bot/modules/cardLayout.js, web/views/partials/card-builder.ejs).
// The form holds only the layouts; everything else of the look stays as it is.
const who = (req, guildId) => {
  const g = require('../../botBridge').getClient?.()?.guilds?.cache?.get(guildId);
  return { username: req.user?.global_name || req.user?.username || 'Участник', serverName: g?.name || 'Ваш сервер', memberCount: g?.memberCount || 128,
    avatarURL: req.user?.avatar ? `https://cdn.discordapp.com/avatars/${req.user.id}/${req.user.avatar}.png?size=256` : null };
};
router.get('/:guildId/appearance-cards', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings] = await Promise.all([getGuild(guildId), getSettings(guildId)]);
  res.render('dashboard/appearance-cards', { guild, settings, look: ap().read(settings), page: 'appearance-cards', active: 'appearance-cards', invalid: req.query.invalid === '1',
    CL: require('../../../bot/modules/cardLayout'), CF: require('../../../shared/cardFonts') });
});
router.post('/:guildId/appearance-cards', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const settings = await getSettings(guildId);
  const look = ap().applyForm(settings, { layouts: req.body.layouts }, []);
  if (Object.keys(look.errors || {}).length) {
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: look.errors.layouts || 'Не сохранено', code: 'invalid', fieldErrors: look.errors });
    return res.redirect(`/dashboard/${guildId}/appearance-cards?invalid=1`);
  }
  await settings.save();
  ap().forget(guildId);
  res.redirect(saved(guildId, 'appearance-cards'));
});
// the constructor's quick preview of one card: the server's look with the layouts of the form, still, sample figures
router.post('/:guildId/appearance-cards/:kind.png', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const L = require('../../../bot/modules/cardLayout');
  const kind = L.KINDS[req.params.kind] ? req.params.kind : null;
  if (!kind) return res.status(404).end();
  const settings = await getSettings(guildId);
  const look = ap().read(settings);
  let raw = {}; try { raw = JSON.parse(String(req.body.layouts || '{}')); } catch { raw = {}; }
  const layout = L.clean(raw[kind], kind);
  if (!layout) return res.status(204).end();
  const w = who(req, guildId);
  const headline = look.targets[kind]?.headline || null;
  try {
    const colors = ap().palette(look, { watermark: w.serverName, bgImageUrl: kind === 'welcome' ? look.targets.welcome.bgImageUrl : null });
    const png = await L.sketch(kind, layout, colors, { ...w, headline, currencyName: settings.currencyName || 'монеты', crystalName: settings.crystalName || 'кристаллы' });
    res.set('Content-Type', 'image/png').set('Cache-Control', 'no-store').send(png);
  } catch { res.status(500).end(); }
});

// «Тема панели»: the person's own theme of the panel (bot/modules/designs.js → saveOwnPanel) — the same fields as a panel
// design of the gallery, but kept for this person only, without moderation. Not a setting of the server: on any server's
// «Оформление» it is the same theme. It can be sent to the gallery from here.
async function panelPage(req, res, { form = null, error = null, fieldErrors = {}, status = 200 } = {}) {
  const { guildId } = req.params;
  const D = require('../../../bot/modules/designs');
  const userId = req.user?.id;
  const [guild, own, library] = await Promise.all([getGuild(guildId), D.ownPanel(userId), D.library(userId, 'panel').catch(() => [])]);
  let start = form;
  const from = String(req.query.from || '');
  if (!start && /^d\d{1,10}$/.test(from)) { // a theme of the gallery the person has, as the start
    const d = await D.get(from.slice(1));
    if (d && d.kind === 'panel' && (await D.owns(userId, d))) start = D.panelToForm(D.dataOf(d));
  }
  if (!start) start = D.panelToForm(own.data || {});
  // «Взять из другой темы»: some parts of a second theme of the gallery the person has, over the start
  const mix = String(req.query.mix || ''); const take = [].concat(req.query.take || []).map(String).filter((t) => D.PANEL_PARTS[t]);
  let mixed = null;
  if (!form && /^d\d{1,10}$/.test(mix) && take.length) {
    const d = await D.get(mix.slice(1));
    if (d && d.kind === 'panel' && (await D.owns(userId, d))) { start = D.mixPanelForm(start, D.panelToForm(D.dataOf(d)), take); mixed = { title: d.title, take }; }
  }
  const current = own.designId ? library.find((d) => d.id === own.designId) || null : null;
  res.status(status).render('dashboard/appearance-panel', { guild, page: 'appearance-panel', active: 'appearance-panel', own, current, library, from, D, CF: require('../../../shared/cardFonts'), form: start, mix, take, mixed, error, fieldErrors, done: req.query.done || null });
}
router.get('/:guildId/appearance-panel', ensureGuildAccess, (req, res) => panelPage(req, res));
router.post('/:guildId/appearance-panel', ensureGuildAccess, async (req, res) => {
  const D = require('../../../bot/modules/designs');
  try {
    await D.saveOwnPanel(req.user.id, D.panelFromForm(req.body || {}));
    res.redirect(saved(req.params.guildId, 'appearance-panel'));
  } catch (err) {
    if (!(err instanceof D.DesignError)) throw err;
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: err.message, code: 'invalid', fieldErrors: err.fieldErrors || {} });
    await panelPage(req, res, { form: req.body, error: err.message, fieldErrors: err.fieldErrors || {}, status: 400 });
  }
});
router.post('/:guildId/appearance-panel/off', ensureGuildAccess, async (req, res) => {
  await require('../../../bot/modules/designs').ownPanelOff(req.user.id, { remove: req.body.remove === '1' });
  res.redirect(`/dashboard/${req.params.guildId}/appearance-panel?done=${req.body.remove === '1' ? 'removed' : 'off'}`);
});

// ---- «Для участников»: the bot's banner and description on this server, the theme of the members' pages. Dark's name
// and logo are not changed anywhere (bot/modules/memberLook.js) ----
const ML = () => require('../../../bot/modules/memberLook');
async function membersPage(req, res, { error = null, status = 200, banner, bio } = {}) {
  const { guildId } = req.params;
  const D = require('../../../bot/modules/designs');
  const userId = req.user?.id;
  const [guild, settings, own, library] = await Promise.all([getGuild(guildId), getSettings(guildId), D.ownPanel(userId), D.library(userId, 'panel').catch(() => [])]);
  const look = ML().read(settings);
  const client = require('../../botBridge').getClient?.();
  res.status(status).render('dashboard/appearance-members', {
    guild, page: 'appearance-members', active: 'appearance-members', look, own, library, D,
    form: { banner: banner !== undefined ? banner : look.bot.banner || '', bio: bio !== undefined ? bio : look.bot.bio },
    botOnline: Boolean(client?.guilds?.cache?.get(guildId)), publicOn: Boolean(settings?.leaderboardPublic && settings?.levelingEnabled),
    BIO_MAX: ML().BIO_MAX, error, done: req.query.done || null
  });
}
router.get('/:guildId/appearance-members', ensureGuildAccess, (req, res) => membersPage(req, res));
router.post('/:guildId/appearance-members/bot', ensureGuildAccess, async (req, res) => {
  const reset = req.body.reset === '1';
  const banner = reset ? '' : String(req.body.media_banner || '').trim();
  const bio = reset ? '' : String(req.body.bio || '');
  const g = require('../../botBridge').getClient?.()?.guilds?.cache?.get(req.params.guildId);
  try {
    await ML().applyBot(g, { banner: banner || null, bio }, { userId: req.user.id });
    res.redirect(`/dashboard/${req.params.guildId}/appearance-members?done=${reset ? 'bot-reset' : 'bot'}`);
  } catch (err) {
    if (!(err instanceof ML().LookError)) throw err;
    await membersPage(req, res, { error: err.message, status: 400, banner, bio });
  }
});
router.post('/:guildId/appearance-members/page', ensureGuildAccess, async (req, res) => {
  const D = require('../../../bot/modules/designs');
  const src = String(req.body.page_theme || '');
  let data = null; let title = '';
  if (src === 'own') { const own = await D.ownPanel(req.user.id); data = own.data; title = 'Своя тема'; }
  else if (/^d\d{1,10}$/.test(src)) {
    const d = await D.get(src.slice(1));
    if (d && d.kind === 'panel' && (await D.owns(req.user.id, d))) { data = D.dataOf(d); title = d.title; }
  }
  try {
    await ML().setPage(req.params.guildId, data, title);
    res.redirect(saved(req.params.guildId, 'appearance-members'));
  } catch (err) {
    if (!(err instanceof ML().LookError)) throw err;
    if (wantsJson(req)) return res.status(422).json({ ok: false, error: err.message, code: 'invalid' });
    await membersPage(req, res, { error: err.message, status: 400 });
  }
});

for (const [old, to] of Object.entries(OLD)) {
  router.get(`/:guildId/${old}`, ensureGuildAccess, (req, res) => res.redirect(301, `/dashboard/${req.params.guildId}/${to}`));
}

// ---- previews: the real cards with sample data, in the look the form holds now (the query) or the saved one ----
const SAMPLE = { level: 12, xpIntoLevel: 340, xpNeeded: 900, balance: 1520, crystals: 7, messageCount: 812, voiceSeconds: 41000, chatXp: 5040, voiceXp: 3010, rank: 3, totalMembers: 120 };
const HEX6 = /^#?[0-9a-f]{6}$/i;
const hexQ = (v) => (HEX6.test(String(v || '')) ? `#${String(v).replace('#', '').toLowerCase()}` : null);

/** The look of the preview: the saved one with what the form changed (only known values are taken). */
function lookOf(settings, q) {
  const A = ap();
  const look = A.read(settings);
  if (A.THEMES[q.theme]) look.theme = q.theme;
  if ('accent' in q) look.accent = hexQ(q.accent);
  if ('pal' in q) for (const k of ['bg', 'panel', 'paper', 'fog']) look.palette[k] = hexQ(q[`pal_${k}`]);
  if ('radius' in q) {
    look.card = { ...look.card,
      radius: A.CARD_ENUMS.radius.includes(q.radius) ? q.radius : look.card.radius,
      avatarShape: A.CARD_ENUMS.avatarShape.includes(q.avatar) ? q.avatar : look.card.avatarShape,
      barStyle: A.CARD_ENUMS.barStyle.includes(q.bar) ? q.bar : look.card.barStyle,
      bgImageUrl: q.bg ? A.imageUrl(q.bg) : null,
      bgDim: Math.max(0, Math.min(85, Number(q.dim) || 0)),
      bgBlur: Math.max(0, Math.min(12, Number(q.blur) || 0)),
      watermark: q.wm === '1' };
  }
  if (q.m) { // the profile's metrics: "vcxr" — voice, coins, crystals, rank
    look.targets.profile.metrics = { voice: q.m.includes('v'), coins: q.m.includes('c'), crystals: q.m.includes('x'), rank: q.m.includes('r') };
  }
  return look;
}

router.get('/:guildId/appearance/preview/:kind.png', ensureGuildAccess, async (req, res) => {
  const { guildId, kind } = req.params;
  const settings = await getSettings(guildId);
  const look = lookOf(settings, req.query);
  const headline = String(req.query.headline || '').slice(0, 60) || null;
  const fmtOf = (key) => (['classic', 'wide', 'compact'].includes(req.query.format) && ap().formatsOf(key).includes(req.query.format) ? req.query.format : look.targets[key].format);
  const client = require('../../botBridge').getClient?.();
  const g = client?.guilds?.cache?.get(guildId);
  const serverName = g?.name || 'Ваш сервер';
  const colors = ap().palette(look, { watermark: serverName, bgImageUrl: kind === 'welcome' ? ap().imageUrl(req.query.wbg) || look.targets.welcome.bgImageUrl : null });
  const name = req.user?.global_name || req.user?.username || 'Участник';
  const avatarURL = req.user?.avatar ? `https://cdn.discordapp.com/avatars/${req.user.id}/${req.user.avatar}.png?size=256` : null;
  const cards = require('../../../bot/modules/lookCards');
  const rank = require('../../../bot/modules/rankCard');
  const welcome = require('../../../bot/modules/welcomeCard');
  let png;
  try {
    if (kind === 'levelup') png = await cards.renderLevelUpCard({ username: name, avatarURL, level: 12, oldLevel: 11, reward: `+3 ${settings.crystalName || 'кристаллы'} · роль Активист`, server: serverName, headline: headline || look.targets.levelUp.headline, format: fmtOf('levelUp'), colors });
    else if (kind === 'profile') png = await rank.renderRankCard({ ...SAMPLE, username: name, avatarURL, currencyName: settings.currencyName || 'монеты', crystalName: settings.crystalName || 'кристаллы', show: look.targets.profile.metrics, colors });
    else if (kind === 'top') png = await rank.renderLeaderboard({ heading: 'Таблица лидеров', title: serverName, page: 1, pages: 3, colors,
      rows: [[name, 31, 18400], ['Лиса', 27, 14100], ['Ник', 24, 11800], ['Макс', 19, 7600], ['Аня', 15, 5200]].map(([n, level, xp], i) => ({ rank: i + 1, name: n, level, xp, avatarURL: i === 0 ? avatarURL : null })) });
    else if (kind === 'achievement') png = await require('../../../bot/modules/achievements').renderCard({ achievement: { name: 'Болтун', description: 'Написать 1 000 сообщений на сервере', rarity: 'rare', category: 'messages' }, userName: name, avatarUrl: avatarURL, colors, headline: headline || look.targets.achievement.headline, format: fmtOf('achievement') });
    else if (kind === 'dice') png = await cards.renderGameCard({ game: 'dice', rolls: [3, 6, 2], sides: 6, player: name, colors });
    else if (kind === 'coin') png = await cards.renderGameCard({ game: 'coinflip', heads: true, player: name, colors });
    else if (kind === '8ball') png = await cards.renderGameCard({ game: '8ball', question: 'Повезёт ли мне сегодня?', answer: 'Знаки говорят: да.', mood: 'good', player: name, colors });
    else if (kind === 'rps') png = await cards.renderGameCard({ game: 'rps', you: 'paper', bot: 'rock', result: 'win', player: name, colors });
    else if (kind === 'duel') png = await cards.renderGameCard({ game: 'rps', you: 'scissors', bot: 'paper', result: 'win', player: name, opponent: 'Лиса', colors });
    else if (kind === 'welcome') png = await welcome.renderWelcomeCard({ username: name, avatarURL, serverName, memberCount: g?.memberCount || 128, format: fmtOf('welcome'), headline: headline || look.targets.welcome.headline, colors });
    else if (kind === 'leave') png = await welcome.renderWelcomeCard({ username: name, avatarURL, serverName, memberCount: (g?.memberCount || 128) - 1, format: fmtOf('leave'), headline: headline || look.targets.leave.headline, leave: true, colors });
    else return res.status(404).end();
  } catch (err) {
    return res.status(500).end();
  }
  res.set('Content-Type', require('../../../bot/modules/cardMotion').mimeOf(png)).set('Cache-Control', 'private, max-age=60').send(png);
});

module.exports = router;
module.exports.TABS = TABS;
module.exports.lookOf = lookOf;
