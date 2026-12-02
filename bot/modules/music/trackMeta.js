// What a track card shows about a track, filled in for older rows too (they have no artist / album / addedAt):
//   artist  — the stored one, else «Artist - Title» split from the title, else the author the source gave, else the source
//   album   — the stored one, else null (the card shows the duration and the source instead)
//   addedAt — the stored one, else createdAt
const SOURCES = { youtube: 'YouTube', spotify: 'Spotify', soundcloud: 'SoundCloud', apple: 'Apple Music', yandex: 'Яндекс Музыка', vk: 'VK' };
const DASH = /^\s*(.{1,120}?)\s+[-–—]\s+(.{1,200})$/;

function sourceName(t) {
  const src = String(t?.source || '').toLowerCase();
  if (SOURCES[src]) return SOURCES[src];
  const url = String(t?.url || '');
  if (/youtu\.?be/i.test(url)) return 'YouTube';
  if (/spotify\.com/i.test(url)) return 'Spotify';
  if (/soundcloud\.com/i.test(url)) return 'SoundCloud';
  if (/music\.apple\.com/i.test(url)) return 'Apple Music';
  return null;
}

const fmtDuration = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (!s) return null;
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

/** { title, artist, album, source, duration, addedBy, addedAt } of a track row or a queue item. */
function meta(t = {}) {
  const rawTitle = String(t.title || '').trim();
  let title = rawTitle || 'Без названия';
  let artist = String(t.artist || '').trim() || null;
  if (!artist) {
    const m = rawTitle.match(DASH);
    if (m) { artist = m[1].trim(); title = m[2].trim(); }
  }
  if (!artist) artist = String(t.author || '').trim() || sourceName(t);
  const added = t.addedAt || t.createdAt || null;
  return {
    title,
    artist: artist || null,
    album: String(t.album || '').trim() || null,
    source: sourceName(t),
    duration: fmtDuration(t.duration ?? t.durationSec),
    addedBy: t.addedBy || t.requestedBy || null,
    addedAt: added ? new Date(added) : null
  };
}

module.exports = { meta, sourceName, fmtDuration };
