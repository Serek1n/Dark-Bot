// /playlist show on Discord Components V2: a container with the playlist's title and owner, six tracks a page (a link,
// the author, when it was added, the album), a footer with the page, the number of tracks and plays, and the page arrows.
// Paging buttons: plpage:prev:{playlistId}:{page} / plpage:next:{playlistId}:{page} (the page shown now).
const { ButtonStyle } = require('discord.js');
const { meta } = require('./trackMeta');
const { T, payloadOf, esc, link } = require('./panelView');

const PER_PAGE = 6;
const ACCENT = 0x9a93ff; // the brand violet (COLORS.primary)

const pagesOf = (count) => Math.max(1, Math.ceil(count / PER_PAGE));
const clampPage = (page, count) => Math.min(pagesOf(count), Math.max(1, Math.floor(Number(page) || 1)));

/** One track: «[Name](url) от **Author**» and, under it, when it was added and the album (or the length / the source). */
function trackLine(row, playlistName) {
  const m = meta(row);
  const name = link(m.title, row.url, 120);
  const when = m.addedAt && !Number.isNaN(m.addedAt.getTime()) ? `<t:${Math.floor(m.addedAt.getTime() / 1000)}:f>` : null;
  const album = m.album || m.duration || m.source || playlistName;
  const under = [when, album ? `*${esc(album, 80)}*` : null].filter(Boolean).join(' • ');
  // whole lines, so an English server gets «by» in the same place
  return m.artist ? `${name} от **${esc(m.artist, 80)}**\n-# ${under}` : `${name}\n-# ${under}`;
}

/**
 * The page of a playlist as a V2 message.
 * @param {{ playlist: { id: number, name: string, ownerId: string, plays?: number }, rows: object[], page?: number,
 *   ownerName: string, ephemeral?: boolean }} d
 */
function renderPlaylistPage({ playlist, rows, page = 1, ownerName, ephemeral = false }) {
  const count = rows.length;
  const pages = pagesOf(count);
  const at = clampPage(page, count);
  const owner = /^\d{5,25}$/.test(String(playlist.ownerId)) ? `[${esc(ownerName, 60)}](https://discord.com/users/${playlist.ownerId})` : esc(ownerName, 60);
  const parts = [{ type: T.TEXT, content: `### Плейлист «${esc(playlist.name, 60)}» • ${owner}` }, { type: T.SEPARATOR, divider: true, spacing: 1 }];
  if (!count) {
    parts.push({ type: T.TEXT, content: 'В этом плейлисте пока нет треков. Добавьте через /playlist add.' });
  } else {
    rows.slice((at - 1) * PER_PAGE, at * PER_PAGE).forEach((r, i) => {
      if (i) parts.push({ type: T.SEPARATOR, divider: true, spacing: 1 });
      parts.push({ type: T.TEXT, content: trackLine(r, playlist.name) });
    });
  }
  parts.push({ type: T.SEPARATOR, divider: true, spacing: 1 });
  parts.push({ type: T.TEXT, content: `-# ${at}/${pages} — у ${esc(ownerName, 60)} ${count} треков (${Number(playlist.plays) || 0} запусков)` });
  parts.push({ type: T.ROW, components: [
    { type: T.BUTTON, style: ButtonStyle.Secondary, emoji: require('../appEmojis').forButton('⬅️'), custom_id: `plpage:prev:${playlist.id}:${at}`, disabled: at <= 1 },
    { type: T.BUTTON, style: ButtonStyle.Secondary, emoji: require('../appEmojis').forButton('➡️'), custom_id: `plpage:next:${playlist.id}:${at}`, disabled: at >= pages }
  ] });
  return payloadOf([{ type: T.CONTAINER, accent_color: ACCENT, spoiler: false, components: parts }], { ephemeral });
}

/** The same message in the reference shape of the master TZ (v2, flags, components, mentions: none) — for export and tests. */
const asReference = (payload) => ({ v2: true, flags: 32768, components: payload.components, mentions: 'none' });

const isPlaylistPage = (interaction) => interaction.isButton?.() && /^(plpage:(prev|next):\d+:\d+|prev_page|next_page)$/.test(String(interaction.customId));

/** ◀ / ▶ on a playlist page: the owner, the server's members, or viewers of a shared personal playlist. */
async function handlePlaylistPage(interaction) {
  const m = /^plpage:(prev|next):(\d+):(\d+)$/.exec(String(interaction.customId));
  const { MessageFlags } = require('discord.js');
  const embeds = require('../../utils/embeds');
  const deny = (t) => interaction.reply({ embeds: [embeds.error(t)], flags: MessageFlags.Ephemeral });
  if (!m) return deny('Откройте плейлист заново: /playlist show');
  const { Playlist } = require('../../../db');
  const p = await Playlist.findByPk(Number(m[2]));
  if (!p) return deny('Этого плейлиста больше нет.');
  const { guildOwner, isGuildOwner, tracksOf } = require('./playlists');
  const serverPlaylist = isGuildOwner(p.ownerId);
  const guildId = interaction.guildId || interaction.guild?.id;
  const canView = serverPlaylist ? Boolean(guildId && p.ownerId === guildOwner(guildId))
    : p.ownerId === interaction.user.id || Boolean(p.shareCode);
  if (!canView) return deny('Это чужой плейлист, и доступ к нему закрыт.');
  const rows = await tracksOf(p.id);
  const page = Number(m[3]) + (m[1] === 'next' ? 1 : -1);
  const ownerName = serverPlaylist ? interaction.guild?.name || 'Сервер'
    : p.ownerId === interaction.user.id ? (interaction.user.globalName || interaction.user.username)
    : (await interaction.client?.users?.fetch(p.ownerId).catch(() => null))?.username || 'владелец';
  const payload = renderPlaylistPage({ playlist: p, rows, page, ownerName });
  return interaction.update(payload);
}

module.exports = { renderPlaylistPage, trackLine, asReference, isPlaylistPage, handlePlaylistPage, PER_PAGE, pagesOf, clampPage };
