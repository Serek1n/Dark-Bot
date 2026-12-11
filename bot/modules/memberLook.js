// What the members of a server see of Dark besides the messages («Оформление → Для участников», GuildSettings.memberLook):
//  - the bot's profile on this server: a banner and a description of its own (Discord's per-server profile of a bot).
//    The name and the avatar are never touched: the bot stays Dark with Dark's logo everywhere;
//  - the theme of the pages the members open (the public leaderboard /top/<server>): a panel theme of the server owner's
//    choice, the same checked data as a theme of the gallery (bot/modules/designs.js). The name and the logo of Dark on
//    those pages are in the page itself; a theme recolours and rebuilds the page but cannot write text of its own.
const BIO_MAX = 190; // Discord's limit of a profile description
const APPLY_GAP_MS = 60_000; // the profile on Discord at most once a minute per server
const BANNER = { w: 1020, h: 360 }; // a still banner is drawn anew as PNG at this size (cover); a GIF goes as it is

class LookError extends Error {}
const db = () => require('../../db');
const D = () => require('./designs');
const M = () => require('./designMedia');

const text = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

/** The stored look, every field checked: { bot: { banner, bio, at }, page: { title, data } }. */
function read(settings) {
  let raw = {};
  try { raw = JSON.parse(settings?.memberLook || '{}') || {}; } catch { raw = {}; }
  const b = raw.bot || {}; const p = raw.page || {};
  const data = p.data ? D().cleanPanel(p.data) : null;
  return {
    bot: { banner: M().isLocal(b.banner) ? b.banner : null, bio: text(b.bio, BIO_MAX), at: Number(b.at) || null },
    page: { title: text(p.title, 80), data: data && !Object.keys(data.errors).length ? data.data : null }
  };
}
async function write(guildId, look) {
  const { GuildSettings } = db();
  const [row] = await GuildSettings.findOrCreate({ where: { guildId: String(guildId) }, defaults: { guildId: String(guildId) } });
  await row.update({ memberLook: JSON.stringify(look) });
  pageCache.delete(String(guildId));
}

// ---- the bot's profile on the server ----
/** The banner as Discord takes it: a data URI (a GIF as it is, anything else drawn anew as PNG). */
async function bannerData(url) {
  const file = M().fileOf(url);
  if (!file) throw new LookError('Выберите картинку из «Моих файлов».');
  const buf = await require('fs').promises.readFile(file).catch(() => null);
  if (!buf) throw new LookError('Файл картинки не найден — загрузите его заново.');
  if (M().isAnimated(url)) return `data:image/gif;base64,${buf.toString('base64')}`;
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const img = await loadImage(buf);
  const c = createCanvas(BANNER.w, BANNER.h); const ctx = c.getContext('2d');
  const k = Math.max(BANNER.w / img.width, BANNER.h / img.height);
  const w = img.width * k; const h = img.height * k;
  ctx.drawImage(img, (BANNER.w - w) / 2, (BANNER.h - h) / 2, w, h);
  return `data:image/png;base64,${(await c.encode('png')).toString('base64')}`;
}

const lastApply = new Map(); // guildId → time
/**
 * Puts the banner and the description on the bot's profile of this server and keeps them. guild: a discord.js Guild.
 * banner: a gallery file of the person (checked by the caller) or null to remove; bio: text or '' to remove.
 */
async function applyBot(guild, { banner, bio }, { userId = null } = {}) {
  if (!guild || !guild.members || typeof guild.members.editMe !== 'function') throw new LookError('Бот сейчас не в сети — попробуйте через минуту.');
  const id = String(guild.id);
  const wait = (lastApply.get(id) || 0) + APPLY_GAP_MS - Date.now();
  if (wait > 0) throw new LookError(`Профиль бота можно менять раз в минуту. Подождите ${Math.ceil(wait / 1000)} с.`);
  const b = banner ? String(banner) : null;
  if (b && !M().isLocal(b)) throw new LookError('Выберите картинку из «Моих файлов».');
  if (b && userId && !(await M().owns(userId, b)) && !(await M().isDark(b))) throw new LookError('Эта картинка не из ваших файлов.');
  const about = text(bio, BIO_MAX);
  lastApply.set(id, Date.now());
  try {
    await guild.members.editMe({ banner: b ? await bannerData(b) : null, bio: about || null, reason: 'Оформление → Для участников' });
  } catch (err) {
    if (err?.status !== 429) lastApply.delete(id); // a refused picture may be fixed at once; Discord's «wait» keeps the pause
    if (err instanceof LookError) throw err;
    const code = Number(err?.code);
    if (code === 50013 || code === 50001) throw new LookError('Discord не разрешил боту изменить свой профиль на этом сервере.');
    if (code === 50035 || err?.status === 400) throw new LookError('Discord не принял картинку или описание. Попробуйте другую картинку (PNG, JPEG или GIF) или короче текст.');
    if (err?.status === 429) throw new LookError('Discord просит подождать. Попробуйте через несколько минут.');
    throw new LookError('Discord не ответил. Попробуйте ещё раз позже.');
  }
  const { GuildSettings } = db();
  const look = read(await GuildSettings.findByPk(id));
  look.bot = { banner: b, bio: about, at: Date.now() };
  await write(id, look);
  return look.bot;
}

// ---- the pages of the members ----
/** The theme of the members' pages: checked panel data (a theme of the gallery the person has, or their own) or null. */
async function setPage(guildId, data, title = '') {
  const { GuildSettings } = db();
  const look = read(await GuildSettings.findByPk(String(guildId)));
  if (data) {
    const c = D().cleanPanel(data);
    if (Object.keys(c.errors).length) throw new LookError('В этой теме есть ошибки — откройте её в «Теме панели» и сохраните заново.');
    look.page = { title: text(title, 80), data: c.data };
  } else look.page = { title: '', data: null };
  await write(guildId, look);
  return look.page;
}

const pageCache = new Map(); // guildId → { at, css }
/** The CSS of the server's theme for its members' pages ('' — the standard look). */
async function pageCss(guildId) {
  const id = String(guildId);
  const hit = pageCache.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.css;
  const look = read(await db().GuildSettings.findByPk(id).catch(() => null));
  const css = look.page.data ? D().panelCss(look.page.data) : '';
  pageCache.set(id, { at: Date.now(), css });
  if (pageCache.size > 2000) pageCache.delete(pageCache.keys().next().value);
  return css;
}

module.exports = { BIO_MAX, APPLY_GAP_MS, LookError, read, applyBot, setPage, pageCss, bannerData, _reset: () => { lastApply.clear(); pageCache.clear(); } };
