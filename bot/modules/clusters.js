// Кластеры серверов (Hub & Spoke): серверы одного проекта — основной (hub) и связанные с ним — под одним владельцем.
//   · Связать серверы может только владелец каждого из них (Discord: guild.ownerId). Сервер, у которого сменился владелец,
//     перестаёт участвовать (не шлёт и не принимает общие действия), пока владелец снова не тот же.
//   · Сервер — не больше чем в одном кластере. В кластере до 3 серверов бесплатно, до 10 — с Support Pack владельца (DEC-11).
//   · Общие баны и разбаны (каждое — свой переключатель): бан на одном сервере ставится на остальных. Бан, поставленный
//     самим кластером, помечается и не рассылается обратно (защита от петли), уже забаненный не трогается.
//   · Объявления с основного сервера: в выбранный канал каждого сервера, русский или английский текст по языку канала.
const { PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');

const LIMIT_FREE = 3;
const LIMIT_SP = 10;
const LOG_KEEP = 30;
const ECHO_MS = 120_000; // how long a ban the cluster made itself is remembered as «ours»
const ANNOUNCE_GAP_MS = 60_000; // one announcement a minute per cluster

class ClusterError extends Error { constructor(m) { super(m); this.user = true; } }
const db = () => require('../../db');

const echoes = new Map(); // `${guildId}:${userId}:${kind}` → until
const lastAnnounce = new Map(); // clusterId → at
function markEcho(guildId, userId, kind, now = Date.now()) {
  if (echoes.size > 20_000) for (const [k, until] of echoes) if (until < now) echoes.delete(k);
  echoes.set(`${guildId}:${userId}:${kind}`, now + ECHO_MS);
}
function takeEcho(guildId, userId, kind, now = Date.now()) {
  const k = `${guildId}:${userId}:${kind}`; const until = echoes.get(k);
  if (until === undefined) return false;
  echoes.delete(k);
  return until >= now;
}

/** How many servers this owner's cluster may hold. */
async function limitFor(ownerId, { fresh = false } = {}) {
  const sp = await require('./supportPack').ownerHasSp(ownerId, { fresh }).catch(() => false);
  return sp ? LIMIT_SP : LIMIT_FREE;
}

/** The cluster of a server with its nodes: { cluster, nodes } or null. */
async function clusterOf(guildId) {
  const { ClusterNode, ServerCluster } = db();
  const node = await ClusterNode.findOne({ where: { guildId: String(guildId) } });
  if (!node) return null;
  const cluster = await ServerCluster.findByPk(node.clusterId);
  if (!cluster) { await node.destroy().catch(() => {}); return null; }
  const nodes = await ClusterNode.findAll({ where: { clusterId: cluster.id }, order: [['id', 'ASC']] });
  return { cluster, nodes, node };
}

const guildOf = (client, id) => client?.guilds?.cache?.get(String(id)) || null;
/** Does this person own this server now (by the bot's view of it)? */
const ownsGuild = (client, guildId, userId) => { const g = guildOf(client, guildId); return Boolean(g && userId && String(g.ownerId) === String(userId)); };
const canBan = (g) => { try { return Boolean(g?.members?.me?.permissions?.has(PermissionFlagsBits.BanMembers)); } catch { return false; } };

/** The servers of the cluster as the panel shows them: name, in the bot, owner confirmed, can ban, announce channel. */
function status(client, cluster, nodes) {
  return nodes.map((n) => {
    const g = guildOf(client, n.guildId);
    return { guildId: n.guildId, name: g?.name || null, inBot: Boolean(g), verified: Boolean(g && String(g.ownerId) === String(cluster.ownerId)), canBan: canBan(g),
      hub: n.guildId === cluster.hubGuildId, announceChannelId: n.announceChannelId || null };
  });
}

/** Servers this person owns where the bot is, not in any cluster yet (to add). */
async function candidates(client, userId) {
  const mine = [...(client?.guilds?.cache?.values?.() || [])].filter((g) => String(g.ownerId) === String(userId));
  if (!mine.length) return [];
  const taken = new Set((await db().ClusterNode.findAll({ where: { guildId: mine.map((g) => g.id) }, attributes: ['guildId'], raw: true })).map((r) => r.guildId));
  return mine.filter((g) => !taken.has(g.id)).map((g) => ({ id: g.id, name: g.name }));
}

/** A new cluster with this server as its main one. Only its owner. */
async function create({ client, guildId, userId, name }) {
  const n = String(name || '').trim().slice(0, 60);
  if (n.length < 2) throw new ClusterError('Название кластера — от 2 символов.');
  if (!ownsGuild(client, guildId, userId)) throw new ClusterError('Кластер создаёт только владелец сервера.');
  return withLock(`cluster:guild:${guildId}`, async () => {
    const { ServerCluster, ClusterNode } = db();
    if (await ClusterNode.findOne({ where: { guildId: String(guildId) } })) throw new ClusterError('Этот сервер уже в кластере.');
    return db().inTransaction(async (t) => {
      const c = await ServerCluster.create({ name: n, ownerId: String(userId), hubGuildId: String(guildId) }, { transaction: t });
      await ClusterNode.create({ clusterId: c.id, guildId: String(guildId), addedBy: String(userId) }, { transaction: t });
      return c;
    });
  });
}

/** Adds a server the same person owns. The limit: 3 servers, 10 with Support Pack. */
async function addNode({ client, clusterId, guildId, userId }) {
  return withLock(`cluster:${clusterId}`, async () => {
    const { ServerCluster, ClusterNode } = db();
    const c = await ServerCluster.findByPk(clusterId);
    if (!c) throw new ClusterError('Кластер не найден.');
    if (String(c.ownerId) !== String(userId) || !ownsGuild(client, c.hubGuildId, userId)) throw new ClusterError('Менять кластер может только владелец всех его серверов.');
    if (!guildOf(client, guildId)) throw new ClusterError('Бота нет на этом сервере — сначала добавьте его туда.');
    if (!ownsGuild(client, guildId, userId)) throw new ClusterError('Вы не владелец этого сервера: в кластер входят только ваши серверы.');
    if (await ClusterNode.findOne({ where: { guildId: String(guildId) } })) throw new ClusterError('Этот сервер уже в кластере.');
    const count = await ClusterNode.count({ where: { clusterId: c.id } });
    const limit = await limitFor(userId, { fresh: true });
    if (count >= limit) throw new ClusterError(limit === LIMIT_SP ? `В кластере уже ${limit} серверов — это наибольший размер.` : `Бесплатно в кластере до ${LIMIT_FREE} серверов, с Support Pack — до ${LIMIT_SP}.`);
    const node = await ClusterNode.create({ clusterId: c.id, guildId: String(guildId), addedBy: String(userId) });
    require('../utils/domainEvents').emit('cluster.joined', { guildId: String(guildId), clusterId: c.id, name: c.name, hubGuildId: c.hubGuildId, by: String(userId) });
    return node;
  });
}

/** Takes a server out. The main server leaves last: then the cluster is gone. */
async function removeNode({ client, clusterId, guildId, userId }) {
  return withLock(`cluster:${clusterId}`, async () => {
    const { ServerCluster, ClusterNode } = db();
    const c = await ServerCluster.findByPk(clusterId);
    if (!c) throw new ClusterError('Кластер не найден.');
    // the owner of the cluster; or the owner of that one server (a server may always leave a cluster it was put in)
    const isOwner = String(c.ownerId) === String(userId) && ownsGuild(client, c.hubGuildId, userId);
    if (!isOwner && !ownsGuild(client, guildId, userId)) throw new ClusterError('Убрать сервер может владелец кластера или самого сервера.');
    const node = await ClusterNode.findOne({ where: { clusterId: c.id, guildId: String(guildId) } });
    if (!node) throw new ClusterError('Этого сервера нет в кластере.');
    const count = await ClusterNode.count({ where: { clusterId: c.id } });
    if (guildId === c.hubGuildId && count > 1) throw new ClusterError('Основной сервер уходит последним: сначала уберите остальные или распустите кластер.');
    await node.destroy();
    if (count <= 1) await c.destroy();
    return { dissolved: count <= 1 };
  });
}

/** Removes the cluster and all its links (bans already made stay). Only its owner. */
async function dissolve({ client, clusterId, userId }) {
  return withLock(`cluster:${clusterId}`, async () => {
    const { ServerCluster, ClusterNode } = db();
    const c = await ServerCluster.findByPk(clusterId);
    if (!c) return false;
    if (String(c.ownerId) !== String(userId) || !ownsGuild(client, c.hubGuildId, userId)) throw new ClusterError('Распустить кластер может только его владелец.');
    await db().inTransaction(async (t) => {
      await ClusterNode.destroy({ where: { clusterId: c.id }, transaction: t });
      await c.destroy({ transaction: t });
    });
    return true;
  });
}

async function pushLog(cluster, entry) {
  let list = [];
  try { list = JSON.parse(cluster.log || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  list.unshift({ at: Date.now(), ...entry });
  cluster.log = JSON.stringify(list.slice(0, LOG_KEEP));
  await cluster.save().catch((e) => logger.warn(`[cluster] log: ${e.message}`));
}
const logOf = (cluster) => { try { const l = JSON.parse(cluster.log || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };

/**
 * A ban or unban on a server of a cluster: put on the other servers. kind: 'ban' | 'unban'. Returns { ok, failed, skipped }
 * or null when nothing is shared (not in a cluster, switched off, an echo of the cluster's own action, owner not confirmed).
 */
async function onBanChange(kind, ban) {
  const guild = ban?.guild; const userId = ban?.user?.id;
  if (!guild || !userId) return null;
  if (takeEcho(guild.id, userId, kind)) return null; // made by the cluster itself
  const found = await clusterOf(guild.id).catch(() => null);
  if (!found) return null;
  const { cluster, nodes } = found;
  if (kind === 'ban' ? !cluster.syncBans : !cluster.syncUnbans) return null;
  if (String(guild.ownerId) !== String(cluster.ownerId)) return null; // the owner changed: this server no longer speaks for the cluster
  const client = guild.client;
  return withLock(`cluster:sync:${cluster.id}`, async () => {
    let reason = null;
    if (kind === 'ban') {
      try { reason = ban.reason ?? (await guild.bans.fetch({ user: userId, force: true }))?.reason ?? null; } catch { reason = null; }
    }
    const base = `Кластер «${cluster.name}»: ${kind === 'ban' ? 'бан' : 'разбан'} на сервере «${guild.name}»`;
    const text = (reason ? `${base}: ${reason}` : base).slice(0, 450);
    const res = { ok: 0, failed: 0, skipped: 0 };
    for (const n of nodes) {
      if (n.guildId === guild.id) continue;
      const g = guildOf(client, n.guildId);
      if (!g || String(g.ownerId) !== String(cluster.ownerId) || !canBan(g)) { res.failed++; continue; }
      try {
        if (kind === 'ban') {
          const already = await g.bans.fetch({ user: userId, force: false }).catch(() => null);
          if (already) { res.skipped++; continue; }
          markEcho(g.id, userId, 'ban');
          await g.bans.create(userId, { reason: text });
        } else {
          const banned = await g.bans.fetch({ user: userId, force: false }).catch(() => null);
          if (!banned) { res.skipped++; continue; }
          markEcho(g.id, userId, 'unban');
          await g.bans.remove(userId, text);
        }
        res.ok++;
        require('../utils/domainEvents').emit('cluster.synced', { guildId: g.id, userId, clusterId: cluster.id, fromGuildId: guild.id, kind });
      } catch (e) {
        takeEcho(g.id, userId, kind);
        res.failed++;
        logger.warn(`[cluster] ${kind} ${userId} on ${g.id}: ${e.message}`);
      }
    }
    await pushLog(cluster, { kind, from: guild.id, userId, ok: res.ok, failed: res.failed, skipped: res.skipped });
    return res;
  });
}

/** An announcement from the main server to every server's chosen channel, in the language of that channel. */
async function announce({ client, clusterId, userId, ru, en, now = Date.now() }) {
  const textRu = String(ru || '').trim().slice(0, 2000); const textEn = String(en || '').trim().slice(0, 2000);
  if (!textRu && !textEn) throw new ClusterError('Напишите текст объявления.');
  const { ServerCluster, ClusterNode } = db();
  const c = await ServerCluster.findByPk(clusterId);
  if (!c) throw new ClusterError('Кластер не найден.');
  if (String(c.ownerId) !== String(userId) || !ownsGuild(client, c.hubGuildId, userId)) throw new ClusterError('Объявления кластера отправляет только его владелец.');
  const last = lastAnnounce.get(c.id) || 0;
  if (now - last < ANNOUNCE_GAP_MS) throw new ClusterError('Объявления кластера — не чаще раза в минуту.');
  lastAnnounce.set(c.id, now);
  const i18n = require('../../i18n');
  const nodes = await ClusterNode.findAll({ where: { clusterId: c.id } });
  const res = { sent: 0, failed: 0, noChannel: 0 };
  for (const n of nodes) {
    if (!n.announceChannelId) { res.noChannel++; continue; }
    const g = guildOf(client, n.guildId);
    if (!g || String(g.ownerId) !== String(c.ownerId)) { res.failed++; continue; }
    const ch = g.channels?.cache?.get(n.announceChannelId) || await g.channels?.fetch?.(n.announceChannelId).catch(() => null);
    if (!ch || typeof ch.send !== 'function') { res.failed++; continue; }
    const lang = i18n.langOf(g.id, ch.id, ch.parentId || null);
    const content = lang === 'en' ? (textEn || textRu) : (textRu || textEn);
    try { await ch.send({ content, allowedMentions: { parse: [] } }); res.sent++; } catch (e) { res.failed++; logger.warn(`[cluster] announce on ${g.id}: ${e.message}`); }
  }
  await pushLog(c, { kind: 'announce', from: c.hubGuildId, userId: String(userId), ok: res.sent, failed: res.failed, skipped: res.noChannel });
  return res;
}

module.exports = { LIMIT_FREE, LIMIT_SP, ClusterError, limitFor, clusterOf, status, candidates, create, addNode, removeNode, dissolve, onBanChange, announce, logOf, ownsGuild, markEcho, takeEcho, echoes, lastAnnounce };
