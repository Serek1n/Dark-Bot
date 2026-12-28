const { PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const { Op } = require('sequelize');
const { GuildRecord } = require('../../db');
const records = require('../utils/records');
const { withLock } = require('../utils/lock');
const silent = { allowedMentions: { parse: [] } };
const MAX_COMPONENTS = 10;
const CLEANUP_BATCH = 200;
const ORPHAN_GRACE = 30 * 86400_000;
let client;
let cleanupCursor = null;
const connect = (bot) => { client = bot; cleanupCursor = null; };
const channel = (guildId, id) => client?.guilds.cache.get(guildId)?.channels.cache.get(id);
function privateChannel(ch) {
  const rules = ch?.permissionOverwrites?.cache;
  return !!rules?.get(ch.guild.id)?.deny.has(P.ViewChannel) &&
    ![...rules.values()].some((r) => r.allow.has(P.ViewChannel) && r.id !== ch.guild.members.me?.id);
}
function payload(text, layout = 'text') {
  if (!text || text.length > 4000) throw new RangeError('1–4000');
  const components = layout.trim().split(/\s+/).map((part) => {
    if (part === 'line') return { type: 14, divider: true, spacing: 1 };
    if (part === 'text') return { type: 10, content: text };
    if (/^https:\/\/cdn\.discordapp\.com\/attachments\/\S+$/.test(part))
      return { type: 12, items: [{ media: { url: part } }] };
    throw new Error('text / line / Discord CDN URL');
  });
  if (components.length > MAX_COMPONENTS || components.filter((c) => c.type === 10).length !== 1) throw new Error('Use text once');
  return { ...silent, flags: MessageFlags.IsComponentsV2, components };
}
async function capture(message, config) {
  const { guild, channelId, id, author } = message;
  if (!config?.sources?.includes(channelId) || !guild || message.channel?.isThread?.()) return;
  const dest = channel(guild.id, config.messages);
  if (!privateChannel(dest) || dest.id === channelId) return;
  const counter = require('./operations').counters;
  if (counter.archive_pending >= 100) return;
  counter.archive_pending++;
  try {
    await withLock('archive:' + dest.id, async () => {
      if (!privateChannel(dest)) return;
      const card = message.webhookId && await records.get(guild.id, 'webhookCard', message.webhookId);
      const hook = card?.url ? '[' + message.webhookId + '](' + card.url + ')' : message.webhookId;
      const who = message.webhookId ? 'вебхука ' + hook : '<@' + author.id + '>';
      const meta = await dest.send({ ...silent, embeds: [{ author: { name: author.username, icon_url: author.displayAvatarURL?.() },
        description: '> Сообщение ' + id + ' от ' + who + '\n-# ' + new Date(message.createdTimestamp).toISOString() }] });
      const keep = async (sent) => {
        try {
          await records.set(guild.id, 'snapshot', sent.id,
            { channel: dest.id, original: id, url: meta.url }, new Date(Date.now() + config.days * 86400000));
        } catch (e) {
          await sent.delete?.().catch(() => {});
          throw e;
        }
      };
      await keep(meta);
      const assets = [...(message.attachments?.values() || [])].slice(0, 10);
      let bytes = 0;
      const files = assets.filter((a) => /^https:\/\/cdn\.discordapp\.com\/attachments\//.test(a.url)
        && (bytes += a.size) <= 8 * 1024 * 1024).map((a) => ({ attachment: a.url, name: a.name }));
      const metaFiles = assets.filter((a) => !files.some((f) => f.attachment === a.url))
        .map((a) => a.name + ' · ' + a.size + ' B');
      const body = [message.content, ...metaFiles].filter(Boolean).join('\n') || '—';
      let fileIndex = 0;
      for (let i = 0; i < body.length || fileIndex < files.length;) {
        let end = i + 4000;
        if (/[\uD800-\uDBFF]/.test(body[end - 1])) end--;
        const data = i < body.length ? payload(body.slice(i, end)) : { ...silent, flags: MessageFlags.IsComponentsV2, components: [] };
        const batch = files.slice(fileIndex, fileIndex + MAX_COMPONENTS - data.components.length);
        batch.forEach((f, index) => {
          f.name = (fileIndex + index) + '-' + f.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
          data.components.push({ type: 13, file: { url: 'attachment://' + f.name } });
        });
        await keep(await dest.send({ ...data, files: batch }));
        fileIndex += batch.length;
        i = end;
      }
    });
  } finally { counter.archive_pending--; }
}
async function cleanup(now = new Date()) {
  if (!client || (client.isReady && !client.isReady())) return;
  const where = { kind: 'snapshot', expires: { [Op.lt]: now } };
  if (cleanupCursor) where[Op.or] = [
    { guildId: { [Op.gt]: cleanupCursor.guildId } },
    { guildId: cleanupCursor.guildId, key: { [Op.gt]: cleanupCursor.key } }
  ];
  const rows = await GuildRecord.findAll({ where, order: [['guildId', 'ASC'], ['key', 'ASC']], limit: CLEANUP_BATCH });
  const last = rows.at(-1);
  cleanupCursor = rows.length === CLEANUP_BATCH ? { guildId: last.guildId, key: last.key } : null;
  const checked = new Map();
  for (const row of rows) {
    const guild = client.guilds.cache.get(row.guildId);
    const channelId = row.value?.channel;
    if (!guild || !channelId) {
      if (Number(row.expires) <= +now - ORPHAN_GRACE) await row.destroy();
      continue;
    }
    const key = `${row.guildId}:${channelId}`;
    if (!checked.has(key)) {
      let dest = guild.channels.cache.get(channelId);
      if (!dest && guild.channels.fetch) {
        try { dest = await guild.channels.fetch(channelId); }
        catch (err) { if (Number(err.code) === 10003) dest = null; }
      }
      checked.set(key, dest);
    }
    const dest = checked.get(key);
    if (dest === null) { await row.destroy(); continue; } // Discord has confirmed the channel is gone
    if (!dest?.messages) continue;
    try { await dest.messages.delete(row.key); } catch (e) { if (Number(e.code) !== 10008) continue; }
    await row.destroy();
  }
}
async function mirror(guildId, id, embed) {
  const dest = channel(guildId, id);
  if (!privateChannel(dest)) return null;
  return dest.send({ ...silent, embeds: [embed] });
}
module.exports = { connect, privateChannel, capture, cleanup, mirror, payload };
