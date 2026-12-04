const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild } = require('../../discordApi');
const { clampInt, saved, getSettings } = require('../../utils/common');

// «Музыка»: what plays on this server now (with the same controls as the buttons in Discord) and the signed-in person's
// own playlists — create, rename, fill (link or search), reorder, share by code, import, delete.
const router = express.Router();
const pl = () => require('../../../bot/modules/music/playlists');
const player = () => require('../../../bot/modules/music/player');
const back = (req, id, flag) => (id ? `/dashboard/${req.params.guildId}/music/playlist/${id}?${flag}=1` : saved(req.params.guildId, 'music', flag));
const errText = (err) => encodeURIComponent(String(err?.userText || err?.message || 'Ошибка').slice(0, 200));

const keyOf = (t) => String(t?.url || t?.query || t?.title || '').slice(0, 80);
const wantsJson = (req) => require('../../middleware/fetchProtocol').wantsJson(req);

/** What plays and what waits (up to 100 tracks): the page and its live widget read the same thing. */
function nowPlaying(guildId) {
  const q = player().getQueue(guildId);
  if (!q || !q.playing) return null;
  return { title: q.playing.title, url: q.playing.url, thumbnail: q.playing.thumbnail, duration: q.playing.duration, position: q.position(), durationSec: q.playing.durationSec || player().parseDurationSec(q.playing.duration),
    requestedBy: q.playing.requestedBy, paused: q.paused, loop: q.loop, volume: Math.round(q.volume * 100), channel: q.voiceChannel?.name, playlist: q.playlist?.name || null,
    votes: q._votes ? q._votes.users.size : 0,
    next: q.tracks.slice(0, 100).map((t, i) => ({ i, key: keyOf(t), title: t.title, duration: t.duration, requestedBy: t.requestedBy || null })), more: Math.max(0, q.tracks.length - 100), total: q.tracks.length };
}

router.get('/:guildId/music', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const { getGuildRoles } = require('../../discordApi');
  const [guild, settings, roles] = await Promise.all([getGuild(guildId), getSettings(guildId), getGuildRoles(guildId).catch(() => [])]);
  const [mine, server] = await Promise.all([req.user?.id ? pl().listOf(req.user.id) : [], pl().listOf(pl().guildOwner(guildId))]);
  res.render('dashboard/music', { guild, settings, now: nowPlaying(guildId), mine, server, max: pl().MAX_PLAYLISTS, roles: roles.filter((r) => r.name !== '@everyone' && !r.managed),
    cfg: require('../../../bot/utils/moduleConfig').read(settings, 'music'), spotifyKeys: require('../../../bot/modules/music/spotify').hasKeys(), fail: String(req.query.fail || '').slice(0, 200), active: 'music' });
});

// The live widget: polled every few seconds (web/public/js/music-live.js).
router.get('/:guildId/music/state', ensureGuildAccess, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, now: nowPlaying(req.params.guildId) });
});

/** The answer of a control: JSON for the live widget, a redirect for a plain form. */
function answer(req, res, flag, ok = true) {
  if (wantsJson(req)) return res.status(ok ? 200 : 400).json({ ok, flag, now: nowPlaying(req.params.guildId) });
  return res.redirect(saved(req.params.guildId, 'music', flag));
}

// The player's controls from the panel (the same as the buttons under the player in Discord), and the queue: take out, move.
router.post('/:guildId/music/control', ensureGuildAccess, async (req, res) => {
  const q = player().getQueue(req.params.guildId);
  if (!q || !q.playing) return answer(req, res, 'notplaying', false);
  const a = String(req.body.action || '');
  // a track of the queue is named by its index and its key: if the queue changed meanwhile, nothing wrong is touched
  const at = (name) => { const i = clampInt(req.body[name], 0, 100000, -1); return i >= 0 && keyOf(q.tracks[i]) === String(req.body.key || '') ? i : -1; };
  if (a === 'skip') { q._votes = null; q.skip(); }
  else if (a === 'toggle') { if (q.paused) q.resume(); else q.pause(); }
  else if (a === 'shuffle') q.shuffle();
  else if (a === 'stop') player().destroyQueue(req.params.guildId, 'Остановлено из панели.');
  else if (a === 'loop') { if (!q.setLoop(String(req.body.mode))) return answer(req, res, 'invalid', false); }
  else if (a === 'volume') q.setVolume(clampInt(req.body.volume, 0, 150, 50) / 100);
  else if (a === 'remove') { const i = at('index'); if (i < 0 || !q.removeAt(i)) return answer(req, res, 'invalid', false); }
  else if (a === 'move') { const i = at('index'); if (i < 0 || !q.move(i, clampInt(req.body.to, 0, 100000, -1))) return answer(req, res, 'invalid', false); }
  else if (a === 'jump') { const i = at('index'); if (i < 0) return answer(req, res, 'invalid', false); const t = q.removeAt(i); q.tracks.unshift(t); q._votes = null; q.skip(); }
  else return answer(req, res, 'invalid', false);
  if (a !== 'stop' && a !== 'skip' && a !== 'jump') q.refreshPanel();
  return answer(req, res, 'musicok');
});

// Add a track (a link or a name) to what plays now, from the browser.
router.post('/:guildId/music/queue/add', ensureGuildAccess, async (req, res) => {
  const q = player().getQueue(req.params.guildId);
  if (!q || !q.voiceChannel) return answer(req, res, 'notplaying', false);
  const query = String(req.body.query || '').trim().slice(0, 300);
  if (!query) return answer(req, res, 'invalid', false);
  try {
    const tracks = await player().resolveQuery(query, req.user?.id || null);
    if (!tracks.length) throw new Error('Ничего не найдено.');
    const isList = tracks.length > 1 && /list=|playlist|album|sets\//i.test(query);
    (isList ? tracks.slice(0, 100) : tracks.slice(0, 1)).forEach((t) => q.enqueue(t));
    if (!q.playing) q.playNext().catch(() => {});
    else q.refreshPanel();
    return answer(req, res, 'musicok');
  } catch (err) {
    if (wantsJson(req)) return res.status(400).json({ ok: false, error: String(err?.userText || err?.message || 'Ошибка').slice(0, 200) });
    return res.redirect(`/dashboard/${req.params.guildId}/music?fail=${errText(err)}`);
  }
});

// ---- the server's playlists: everyone with access to «Музыка» manages them; anyone on the server plays them ----
const serverOwner = (req) => pl().guildOwner(req.params.guildId);
router.post('/:guildId/music/server-playlists', ensureGuildAccess, async (req, res) => {
  try {
    const p = await pl().create(serverOwner(req), req.body.name);
    // «Сохранить очередь в плейлист сервера»: what plays now and what waits
    if (req.body.fromQueue === '1') {
      const q = player().getQueue(req.params.guildId);
      const tracks = q ? [q.playing, ...q.tracks].filter(Boolean) : [];
      if (tracks.length) await pl().addTracks(serverOwner(req), String(p.id), tracks, req.user?.id || null);
    }
    res.redirect(back(req, p.id, 'saved'));
  } catch (err) { res.redirect(`/dashboard/${req.params.guildId}/music?fail=${errText(err)}#server`); }
});
router.post('/:guildId/music/server-playlists/:id(\\d+)/enqueue', ensureGuildAccess, async (req, res) => {
  const q = player().getQueue(req.params.guildId);
  if (!q || !q.voiceChannel) return answer(req, res, 'notplaying', false);
  try {
    const p = await pl().own(serverOwner(req), String(req.params.id));
    const tracks = pl().toPlayerTracks(await pl().tracksOf(p.id), req.user?.id || null);
    tracks.forEach((t) => q.enqueue(t));
    if (!q.playing) q.playNext().catch(() => {});
    else q.refreshPanel();
    return answer(req, res, 'musicok');
  } catch (err) { return res.redirect(`/dashboard/${req.params.guildId}/music?fail=${errText(err)}`); }
});

// ---- personal playlists (always the signed-in person's own) ----
const mustUser = (req, res) => { if (!req.user?.id) { res.redirect(saved(req.params.guildId, 'music', 'invalid')); return false; } return true; };

router.post('/:guildId/music/playlists', ensureGuildAccess, async (req, res) => {
  if (!mustUser(req, res)) return;
  try {
    const p = await pl().create(req.user.id, req.body.name);
    res.redirect(back(req, p.id, 'saved'));
  } catch (err) { res.redirect(`/dashboard/${req.params.guildId}/music?fail=${errText(err)}`); }
});

// Import a playlist or album by link: names now, YouTube links when each track plays.
router.post('/:guildId/music/import', ensureGuildAccess, async (req, res) => {
  if (!mustUser(req, res)) return;
  const url = String(req.body.url || '').trim().slice(0, 300);
  try {
    if (!/^https?:\/\//i.test(url) && !/^spotify:/i.test(url)) throw new Error('Нужна ссылка на плейлист или альбом.');
    const tracks = await player().resolveQuery(url, req.user.id);
    if (!tracks.length) throw new Error('По ссылке ничего не нашлось.');
    const p = await pl().create(req.user.id, req.body.name || tracks.meta?.name || 'Импорт', { source: url.slice(0, 250) });
    await pl().addTracks(req.user.id, p.id, tracks);
    res.redirect(back(req, p.id, 'imported'));
  } catch (err) { res.redirect(`/dashboard/${req.params.guildId}/music?fail=${errText(err)}`); }
});

/** The playlist of this page: the person's own, or the server's. `owner` is who changes it. */
async function ownPlaylist(req) {
  const id = String(clampInt(req.params.id, 1, 2147483647, 0));
  try { return await pl().own(req.user?.id || '-', id); } catch (err) {
    const p = await pl().own(serverOwner(req), id).catch(() => null);
    if (p) return p;
    throw err;
  }
}

router.get('/:guildId/music/playlist/:id', ensureGuildAccess, async (req, res) => {
  const [guild, settings] = await Promise.all([getGuild(req.params.guildId), getSettings(req.params.guildId)]);
  let p;
  try { p = await ownPlaylist(req); } catch { return res.status(404).render('error', { message: 'Плейлист не найден.' }); }
  const rows = await pl().tracksOf(p.id);
  res.render('dashboard/music-playlist', { guild, settings, p, rows, isServer: pl().isGuildOwner(p.ownerId), fmt: player().formatSeconds, max: pl().MAX_TRACKS, fail: String(req.query.fail || '').slice(0, 200), active: 'music' });
});

router.post('/:guildId/music/playlist/:id/:action', ensureGuildAccess, async (req, res) => {
  if (!mustUser(req, res)) return;
  const id = clampInt(req.params.id, 1, 2147483647, 0);
  let me = req.user.id;
  try {
    const p = await ownPlaylist(req);
    me = p.ownerId; // the person's own, or the server's
    const a = req.params.action;
    if (a === 'rename') await pl().rename(me, String(p.id), req.body.name);
    else if (a === 'delete') { await pl().remove(me, String(p.id)); return res.redirect(saved(req.params.guildId, 'music', 'deleted')); }
    else if (a === 'share') await pl().share(me, String(p.id), req.body.on === '1');
    else if (a === 'remove') await pl().removeTrack(me, String(p.id), clampInt(req.body.number, 1, 1000, 0));
    else if (a === 'move') await pl().moveTrack(me, String(p.id), clampInt(req.body.from, 1, 1000, 0), clampInt(req.body.to, 1, 1000, 0));
    else if (a === 'add') {
      const q = String(req.body.query || '').trim().slice(0, 300);
      if (!q) throw new Error('Укажите ссылку или название.');
      const tracks = await player().resolveQuery(q, req.user.id);
      if (!tracks.length) throw new Error('Ничего не найдено.');
      const isList = tracks.length > 1 && /list=|playlist|album|sets\//i.test(q);
      await pl().addTracks(me, String(p.id), isList ? tracks : tracks.slice(0, 1), req.user.id);
    } else return res.redirect(back(req, id, 'invalid'));
    res.redirect(back(req, id, 'saved'));
  } catch (err) { res.redirect(`/dashboard/${req.params.guildId}/music/playlist/${id}?fail=${errText(err)}`); }
});

module.exports = router;
