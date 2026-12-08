// The player's track card on Discord Components V2: a container (the theme's colour on its edge) with the status, the
// track (a link and its author), the cover, who asked for it, the progress, the volume and the repeat mode; the queue of the
// playlist (or the next tracks) under a line; exactly two rows of buttons. The texts are Russian: i18n/discord.js turns
// them into English on an English server.
const { ButtonStyle, MessageFlags, escapeMarkdown } = require('discord.js');
const { meta } = require('./trackMeta');

const EMBER = 0x9a93ff; // the brand violet (COLORS.primary)
const ENDED = 0x2b2d31;
const PREFIX = 'music';
const V2 = MessageFlags.IsComponentsV2; // 32768
const T = { ROW: 1, BUTTON: 2, SELECT: 3, SECTION: 9, TEXT: 10, THUMB: 11, SEPARATOR: 14, CONTAINER: 17 };
const NO_PINGS = { parse: [] };
const TEXT_MAX = 3800; // Discord: 4000 characters of text in one message

// ---- small builders of the raw JSON (discord.js sends it as it is) ----
const text = (content) => ({ type: T.TEXT, content: String(content).slice(0, 2000) });
const line = () => ({ type: T.SEPARATOR, divider: true, spacing: 1 });
const row = (...components) => ({ type: T.ROW, components });
function button(action, emoji, label, style = ButtonStyle.Secondary, disabled = false) {
  // the bot's own icon (bot/modules/appEmojis.js) once it is uploaded, the plain emoji until then
  const b = { type: T.BUTTON, style, custom_id: `${PREFIX}:${action}`, emoji: require('../appEmojis').forButton(emoji), disabled: Boolean(disabled) };
  if (label) b.label = label;
  return b;
}

/** Text that cannot break the markdown around it (a title with * or [ ] stays a title). */
const esc = (s, max = 200) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  const cut = v.length > max ? `${v.slice(0, max - 1)}…` : v;
  return escapeMarkdown(cut).replace(/\[/g, '\\[').replace(/\]/g, '\\]');
};
/** A link only when the address is a real http(s) one; otherwise the plain (escaped) text. */
const safeUrl = (u) => (/^https?:\/\/[^\s<>]+$/i.test(String(u || '')) ? String(u).replace(/\)/g, '%29') : null);
const link = (label, url, max) => { const u = safeUrl(url); return u ? `[${esc(label, max)}](${u})` : esc(label, max); };

function volumeBar(volume) {
  const pct = Math.round(volume * 100);
  const filled = Math.max(0, Math.min(10, Math.round(Math.min(volume, 1) * 10)));
  return `${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)} ${pct}%`;
}

const LOOP_VIEW = {
  off: { emoji: '🔁', label: 'Повтор выкл.', text: 'выключен' },
  track: { emoji: '🔂', label: 'Трек', text: 'текущий трек' },
  queue: { emoji: '🔁', label: 'Очередь', text: 'вся очередь' },
  playlist: { emoji: '🔁', label: 'Плейлист', text: 'плейлист' }
};
const SOURCE = { youtube: 'YouTube', soundcloud: 'SoundCloud', spotify: 'Spotify → YouTube', apple: 'Apple Music → YouTube', other: 'Ссылка' };

const fmt = (sec) => { const s2 = Math.max(0, Math.round(sec)); const h = Math.floor(s2 / 3600); const m = Math.floor((s2 % 3600) / 60); const r = String(s2 % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`; };
const toSec = (d) => String(d || '').split(':').map(Number).reduce((a, n) => (Number.isFinite(n) ? a * 60 + n : NaN), 0);

/** `1:23` ▬▬▬▬●▬▬▬▬▬▬ `3:45` — the length may be unknown (a live stream): then just the time played. */
function progressLine(position, track) {
  const total = Number(track.durationSec) || toSec(track.duration) || 0;
  if (!(total > 0)) return `\`${fmt(position)}\``;
  const pos = Math.min(position, total);
  const at = Math.min(13, Math.floor((pos / total) * 14));
  return `\`${fmt(pos)}\` ${'▬'.repeat(at)}●${'▬'.repeat(13 - at)} \`${fmt(total)}\``;
}

/** The message as Discord gets it: V2, no pings. */
const payloadOf = (components, { ephemeral = false } = {}) => ({ flags: ephemeral ? V2 | MessageFlags.Ephemeral : V2, components, allowedMentions: NO_PINGS });

/** The «what is next» part: the playlist with the place of this track in it, or the queue. */
function queueBlock(state, rows) {
  const out = [];
  const tracks = state.tracks || [];
  const pl = state.playlist;
  if (pl) {
    const total = Number(pl.total) || pl.tracks?.length || 0;
    const pos = Math.min(total || 1, Math.max(1, Number(state.playing?.plPos) || (total - tracks.length) || 1));
    out.push(`**Плейлист «${esc(pl.name, 60)}» — трек ${pos} из ${total || pos}**`);
  } else if (tracks.length && rows > 0) out.push(`**Далее · ${tracks.length}**`);
  if (!tracks.length) return out.length ? [...out, '-# Дальше в очереди ничего нет'] : [];
  if (rows > 0) {
    out.push(...tracks.slice(0, rows).map((t, i) => `\`${i + 1}.\` ${esc(t.title, 60)}${t.duration && t.duration !== '—' ? ` · ${t.duration}` : ''}`));
    if (tracks.length > rows) out.push(`…и ещё ${tracks.length - rows} треков`);
  } else out.push(`-# в очереди ${tracks.length}`);
  return out;
}

/**
 * The track card (the player panel): what plays, the queue and the buttons. Nothing plays: a short closing card.
 * @param {{ playing: any, tracks: any[], volume: number, paused: boolean, canBack?: boolean, loop?: string, playlist?: any, position?: number, look?: object }} state
 */
function renderPanel(state) {
  const track = state.playing;
  // «Оформление» → «Игры, медиа и события»: the style, the theme's colour, the queue rows, who asked for the track, the cover
  const ap = require('../appearance');
  const view = (state.look && state.look.targets && state.look.targets.musicPanel) || ap.read(null).targets.musicPanel;
  if (!track) return renderEnded('Очередь закончилась. Добавьте трек через `/play`.');
  const compact = view.style === 'v2_compact';
  const m = meta(track);
  const loop = LOOP_VIEW[state.loop] || LOOP_VIEW.off;

  const head = [`**${state.paused ? '⏸ На паузе' : '▶ Сейчас играет'}**`, `### ${link(m.title, track.url, 200)}`];
  if (m.artist) head.push(`от **${esc(m.artist, 100)}**`);
  const facts = [];
  if (view.showRequester && track.requestedBy && /^\d{5,25}$/.test(String(track.requestedBy))) facts.push(`Заказал <@${track.requestedBy}>`);
  const { forText } = require('../appEmojis');
  facts.push(`${forText('🔊')} ${Math.round((state.volume ?? 0.5) * 100)}%`, `${forText(loop.emoji)} ${loop.text}`);
  const sub = `-# ${progressLine(state.position || 0, track)}\n-# ${facts.join(' • ')}`;

  const cover = !compact && view.showCover && safeUrl(track.thumbnail);
  const body = [];
  if (cover) body.push({ type: T.SECTION, components: [text(head.join('\n')), text(sub)], accessory: { type: T.THUMB, media: { url: cover } } });
  else body.push(text(`${head.join('\n')}\n${sub}`));

  const queue = queueBlock(state, compact ? Math.min(2, view.showQueueCount) : view.showQueueCount);
  if (queue.length) body.push(line(), text(queue.join('\n')));
  const source = SOURCE[track.from] || SOURCE[track.source] || m.source;
  if (source && !compact) body.push(text(`-# ${esc(source, 60)}`));

  // exactly two rows: playback, then volume and the queue's tools (Discord: at most 5 buttons in a row)
  body.push(row(
    button('prev', '⏮️', null, ButtonStyle.Secondary, !state.canBack),
    button('toggle', state.paused ? '▶️' : '⏸️', null, ButtonStyle.Primary),
    button('skip', '⏭️', null),
    button('stop', '⏹️', null, ButtonStyle.Danger),
    button('queue', '📜', 'Очередь')
  ), row(
    button('voldown', '🔉', '-'),
    button('volup', '🔊', '+'),
    button('shuffle', '🔀', 'Перемешать', ButtonStyle.Secondary, (state.tracks || []).length < 2),
    button('loop', loop.emoji, loop.label, state.loop && state.loop !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary),
    button('save', '💾', 'В плейлист')
  ));
  const color = view.themeColor ? ap.embedColor(state.look) : EMBER;
  return payloadOf([{ type: T.CONTAINER, accent_color: color, components: body }]);
}

/** A closed card: one line, no buttons (a V2 message cannot go back to an embed). */
function renderEnded(note) {
  return payloadOf([{ type: T.CONTAINER, accent_color: ENDED, components: [text(note)] }]);
}

/** The queue (📜): what plays, up to 15 next tracks, and two menus — jump to a track, take one out of the queue. */
function renderQueue(state) {
  const tracks = state.tracks || [];
  const parts = [text('### Очередь')];
  if (state.playing) parts.push(text(`**Сейчас играет:** ${link(meta(state.playing).title, state.playing.url, 150)}`));
  if (!tracks.length) {
    parts.push(line(), text('Дальше в очереди ничего нет. Добавьте трек через `/play`.'));
    return payloadOf([{ type: T.CONTAINER, accent_color: EMBER, components: parts }], { ephemeral: true });
  }
  const lines = tracks.slice(0, 15).map((t, i) => `\`${i + 1}.\` ${esc(t.title, 70)}${t.duration && t.duration !== '—' ? ` · ${t.duration}` : ''}`);
  if (tracks.length > 15) lines.push(`…и ещё ${tracks.length - 15} треков`);
  parts.push(line(), text(lines.join('\n')));
  const options = tracks.slice(0, 25).map((t, i) => ({ label: `${i + 1}. ${String(t.title || '—').slice(0, 90)}`, value: `${i}|${keyOf(t)}`, ...(t.duration && t.duration !== '—' ? { description: t.duration } : {}) }));
  parts.push(
    row({ type: T.SELECT, custom_id: `${PREFIX}:qjump`, placeholder: 'Перейти к треку…', options }),
    row({ type: T.SELECT, custom_id: `${PREFIX}:qdel`, placeholder: 'Убрать трек из очереди…', options })
  );
  return payloadOf([{ type: T.CONTAINER, accent_color: EMBER, components: parts }], { ephemeral: true });
}
/** What a menu option points at, so a queue that changed meanwhile is not misread (the value holds at most 100 characters). */
const keyOf = (t) => String(t.url || t.query || t.title || '').slice(0, 80);

/** All the text of a V2 message (for the length limit and the tests). */
function textOf(payload) {
  const out = [];
  const walk = (c) => { if (!c) return; if (c.type === T.TEXT) out.push(c.content); (c.components || []).forEach(walk); };
  (payload.components || []).forEach(walk);
  return out.join('\n');
}

module.exports = { renderPanel, renderEnded, renderQueue, PREFIX, progressLine, LOOP_VIEW, V2, T, esc, link, safeUrl, keyOf, textOf, payloadOf, TEXT_MAX, volumeBar };
