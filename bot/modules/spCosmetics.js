// Support Pack cosmetics: a frame around the person's profile card (/profile). Only looks — it changes nothing in moderation,
// levels or any server's economy, and the free card stays whole without it.
// Protection from forgery: what may be drawn is decided here, on the server, from the row in support_packs at the moment of
// drawing. The choice the person saved (UserPref.cardFrame) is only a wish: after Support Pack ends the frame is not drawn,
// and it comes back by itself if the person returns. Nothing the browser sends is taken as a status.
const sp = () => require('./supportPack');
const prefs = () => require('./userData');

// tier: 'active' — any Support Pack; 'plus' — Support Pack+ only
const FRAMES = {
  aurora: { title: 'Аврора', from: '#7c6cff', to: '#3fd4c4', tier: 'active' },
  ember: { title: 'Угли', from: '#ff7a45', to: '#ffcf5c', tier: 'active' },
  frost: { title: 'Иней', from: '#9fd8ff', to: '#e8f4ff', tier: 'active' },
  prism: { title: 'Призма', from: '#ff5fa2', to: '#5fb8ff', tier: 'plus' },
  gold: { title: 'Золото', from: '#d9a520', to: '#fff1b8', tier: 'plus' }
};

const allowed = (key, status) => {
  const f = FRAMES[key];
  if (!f || !status) return false;
  return f.tier === 'plus' ? Boolean(status.plus) : Boolean(status.active);
};

/** The frames this person may choose now (by the status in the database), with the one he chose. */
async function choicesFor(userId) {
  const [status, p] = await Promise.all([sp().status(userId), prefs().prefsOf(userId)]);
  return {
    status,
    chosen: p.cardFrame || null,
    frames: Object.entries(FRAMES).map(([key, f]) => ({ key, ...f, available: allowed(key, status) }))
  };
}

/** The frame to draw on this person's card right now, or null. Reads the status from the database every time. */
async function frameFor(userId) {
  const key = (await prefs().prefsOf(userId).catch(() => null))?.cardFrame;
  if (!key || !FRAMES[key]) return null;
  const status = await sp().status(userId).catch(() => null);
  if (!allowed(key, status)) return null;
  return { key, from: FRAMES[key].from, to: FRAMES[key].to };
}

/** Saves the person's choice. '' or 'none' takes the frame off (always allowed). A frame above his status is refused. */
async function setFrame(userId, key) {
  const k = String(key || '').trim();
  if (!k || k === 'none') { await prefs().setPrefs(userId, { cardFrame: null }); return null; }
  if (!FRAMES[k]) throw new (sp().SupportError)('Такой рамки нет.');
  const status = await sp().status(userId);
  if (!allowed(k, status)) throw new (sp().SupportError)(FRAMES[k].tier === 'plus' ? 'Эта рамка — для Support Pack+.' : 'Рамки доступны с активным Support Pack.');
  await prefs().setPrefs(userId, { cardFrame: k });
  return k;
}

module.exports = { FRAMES, allowed, choicesFor, frameFor, setFrame };
