// Кластеры серверов (Hub & Spoke): серверы одного проекта — основной (hub) и связанные с ним — под одним владельцем.
//   · Связать серверы может только владелец каждого из них (Discord: guild.ownerId). Сервер, у которого сменился владелец,
//     перестаёт участвовать (не шлёт и не принимает общие действия), пока владелец снова не тот же.
//   · Сервер — не больше чем в одном кластере. В кластере до 3 серверов бесплатно, до 10 — с Support Pack владельца (DEC-11).
//   · Общие баны и разбаны (каждое — свой переключатель): бан на одном сервере ставится на остальных. Бан, поставленный
//     самим кластером, помечается и не рассылается обратно (защита от петли), уже забаненный не трогается.
//   · Объявления с основного сервера: в выбранный канал каждого сервера, русский или английский текст по языку канала.
//   · Общий карантин (переключатель): карантин и его снятие на одном сервере повторяются на остальных, где участник есть
//     и настроена роль карантина. Карантин, выданный самим кластером, тоже помечается и обратно не рассылается.
//   · Связанные роли (VIP): роль «куда» на одном сервере держится только у тех, у кого есть роль «откуда» на другом.
//     Выдаётся при получении роли-источника и при входе на сервер-цель, снимается при потере роли или уходе с
//     сервера-источника; «Проверить всех» сверяет всех сразу. Роль с правами управления или модерации связать нельзя.
const { PermissionFlagsBits } = require('discord.js');
const logger = require('../utils/logger');
const { withLock } = require('../utils/lock');

const LIMIT_FREE = 3;
const LIMIT_SP = 10;
const LOG_KEEP = 30;
const MAX_LINKS = 20;
const RECONCILE_MAX = 5000; // members looked at by one «Проверить всех»
const ECHO_MS = 120_000; // how long a ban the cluster made itself is remembered as «ours»
const ANNOUNCE_GAP_MS = 60_000; // one announcement a minute per cluster

class ClusterError extends Error { constructor(m) { super(m); this.user = true; } }
const db = () => require('../../db');

const echoes = new Map(); // `${guildId}:${userId}:${kind}` → until
const lastAnnounce = new Map(); // clusterId → at
async function markEcho(guildId, userId, kind, now = Date.now()) {
  if (echoes.size > 20_000) for (const [k, until] of echoes) if (until < now) echoes.delete(k);
  await require('../utils/records').set(guildId, 'echo', userId + ':' + kind, now + ECHO_MS, new Date(now + ECHO_MS));
  echoes.set(`${guildId}:${userId}:${kind}`, now + ECHO_MS);
}
async function takeEcho(guildId, userId, kind, now = Date.now()) {
  const k = `${guildId}:${userId}:${kind}`; const until = echoes.get(k) ?? await require('../utils/records').get(guildId, 'echo', userId + ':' + kind);
  if (until == null) return false;
  if (!await require('../utils/records').remove(guildId, 'echo', userId + ':' + kind)) return false;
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
    const node = await db().inTransaction(async (transaction) => {
      await forgetNodeLinks(c, guildId, transaction);
      return ClusterNode.create({ clusterId: c.id, guildId: String(guildId), addedBy: String(userId) }, { transaction });
    });
    await loadLinks();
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
    await db().inTransaction(async (transaction) => {
      await node.destroy({ transaction });
      if (count <= 1) await c.destroy({ transaction });
      else await forgetNodeLinks(c, guildId, transaction);
    });
    await loadLinks();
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
    await loadLinks();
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
  if (await takeEcho(guild.id, userId, kind)) return null; // made by the cluster itself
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
          await markEcho(g.id, userId, 'ban');
          await g.bans.create(userId, { reason: text });
        } else {
          const banned = await g.bans.fetch({ user: userId, force: false }).catch(() => null);
          if (!banned) { res.skipped++; continue; }
          await markEcho(g.id, userId, 'unban');
          await g.bans.remove(userId, text);
        }
        res.ok++;
        require('../utils/domainEvents').emit('cluster.synced', { guildId: g.id, userId, clusterId: cluster.id, fromGuildId: guild.id, kind });
      } catch (e) {
        await takeEcho(g.id, userId, kind);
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

// ---------------------------------------------------------------- the shared quarantine
/**
 * A case of a server of a cluster (the bus, modcase.created): a quarantine or its lift goes to the other servers.
 * Returns { ok, failed, skipped } or null when nothing is shared.
 */
async function onModCase(e, client) {
  const kind = e?.action === 'quarantine' ? 'quarantine' : e?.action === 'unquarantine' ? 'unquarantine' : null;
  if (!kind || !e.guildId || !e.userId) return null;
  if (await takeEcho(e.guildId, e.userId, kind)) return null; // made by the cluster itself
  const guild = guildOf(client, e.guildId);
  if (!guild) return null;
  const found = await clusterOf(guild.id).catch(() => null);
  if (!found || !found.cluster.syncQuarantine) return null;
  const { cluster, nodes } = found;
  if (String(guild.ownerId) !== String(cluster.ownerId)) return null;
  const pun = require('./punishments');
  const { RolePunishment } = db();
  return withLock(`cluster:sync:${cluster.id}`, async () => {
    const res = { ok: 0, failed: 0, skipped: 0 };
    const reason = `Кластер «${cluster.name}»: ${kind === 'quarantine' ? 'карантин' : 'карантин снят'} на сервере «${guild.name}»`.slice(0, 450);
    for (const n of nodes) {
      if (n.guildId === guild.id) continue;
      const g = guildOf(client, n.guildId);
      if (!g || String(g.ownerId) !== String(cluster.ownerId)) { res.failed++; continue; }
      const member = await g.members.fetch(e.userId).catch(() => null);
      if (!member) { res.skipped++; continue; } // not on that server
      const active = await RolePunishment.findOne({ where: { guildId: g.id, userId: e.userId, kind: 'quarantine', active: true } });
      try {
        if (kind === 'quarantine') {
          if (active) { res.skipped++; continue; }
          await markEcho(g.id, e.userId, 'quarantine');
          await pun.apply(g, member, 'quarantine', { ms: e.duration ? Number(e.duration) : null, moderatorId: client.user?.id || null, reason });
        } else {
          if (!active) { res.skipped++; continue; }
          await markEcho(g.id, e.userId, 'unquarantine');
          await pun.lift(g, active, { by: client.user?.id || null, reason });
        }
        res.ok++;
        require('../utils/domainEvents').emit('cluster.synced', { guildId: g.id, userId: e.userId, clusterId: cluster.id, fromGuildId: guild.id, kind });
      } catch (err) {
        await takeEcho(g.id, e.userId, kind);
        res.failed++;
        logger.warn(`[cluster] ${kind} ${e.userId} on ${g.id}: ${err.message}`);
      }
    }
    await pushLog(cluster, { kind, from: guild.id, userId: e.userId, ok: res.ok, failed: res.failed, skipped: res.skipped });
    return res;
  });
}

// ---------------------------------------------------------------- linked roles
const linksOf = (cluster) => { try { const l = JSON.parse(cluster.roleLinks || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
async function forgetNodeLinks(cluster, guildId, transaction) {
  const links = linksOf(cluster);
  const kept = links.filter((link) => link?.fromGuild !== String(guildId) && link?.toGuild !== String(guildId));
  if (kept.length !== links.length) await cluster.update({ roleLinks: JSON.stringify(kept) }, { transaction });
}
const bySource = new Map(); // guildId → [{ clusterId, link }]
const byTarget = new Map();
/** Reads every cluster's links into memory (at the start and after a change). */
async function loadLinks() {
  const rows = await db().ServerCluster.findAll({ attributes: ['id', 'roleLinks'], raw: true });
  bySource.clear(); byTarget.clear();
  for (const r of rows) {
    for (const link of linksOf(r)) {
      const add = (m, k) => { if (!m.has(k)) m.set(k, []); m.get(k).push({ clusterId: r.id, link }); };
      add(bySource, link.fromGuild); add(byTarget, link.toGuild);
    }
  }
  return rows.length;
}

/** Why the bot may not hand this role by a link (text), or null. */
function linkRoleRefusal(role, guild) {
  const { selfGiveRefusal, DANGEROUS } = require('../utils/safeRole');
  const why = selfGiveRefusal(role, guild);
  if (why) return `роль «${role?.name || '?'}» не подходит: ${why}`;
  let bits = 0n;
  try { bits = BigInt(role.permissions?.bitfield ?? role.permissions ?? 0); } catch { bits = 0n; }
  if ((bits & DANGEROUS) !== 0n) return `роль «${role.name}» даёт права модерации — такие роли не связывают`;
  return null;
}

/** Saves the links of a cluster: both servers in it, both roles exist, the role given is safe. Only the owner. */
async function setLinks({ client, clusterId, userId, links }) {
  return withLock(`cluster:${clusterId}`, async () => {
    const { ServerCluster, ClusterNode } = db();
    const c = await ServerCluster.findByPk(clusterId);
    if (!c) throw new ClusterError('Кластер не найден.');
    if (String(c.ownerId) !== String(userId) || !ownsGuild(client, c.hubGuildId, userId)) throw new ClusterError('Менять кластер может только владелец всех его серверов.');
    const ids = new Set((await ClusterNode.findAll({ where: { clusterId: c.id }, attributes: ['guildId'], raw: true })).map((r) => r.guildId));
    const out = []; const seen = new Set();
    for (const l of (links || []).slice(0, MAX_LINKS + 1)) {
      const x = { fromGuild: String(l.fromGuild || ''), fromRole: String(l.fromRole || ''), toGuild: String(l.toGuild || ''), toRole: String(l.toRole || '') };
      if (!x.fromRole && !x.toRole) continue;
      if (!ids.has(x.fromGuild) || !ids.has(x.toGuild)) throw new ClusterError('Оба сервера связи должны быть в кластере.');
      if (x.fromGuild === x.toGuild) throw new ClusterError('Связь — между двумя разными серверами.');
      const gf = guildOf(client, x.fromGuild); const gt = guildOf(client, x.toGuild);
      if (!gf?.roles?.cache?.get(x.fromRole)) throw new ClusterError('Роль-источник не найдена на своём сервере.');
      const why = linkRoleRefusal(gt?.roles?.cache?.get(x.toRole), gt);
      if (why) throw new ClusterError(`Нельзя: ${why}.`);
      const key = `${x.toGuild}:${x.toRole}`;
      if (seen.has(key)) throw new ClusterError('Одна и та же роль-цель указана дважды.');
      seen.add(key); out.push(x);
    }
    if (out.length > MAX_LINKS) throw new ClusterError(`Связей — не больше ${MAX_LINKS}.`);
    c.roleLinks = JSON.stringify(out);
    await c.save();
    await loadLinks();
    return out;
  });
}

/** Gives or takes the linked role on the target server. Returns 'added' | 'removed' | null. */
async function setLinkedRole(client, link, userId, has, clusterId) {
  const g = guildOf(client, link.toGuild);
  if (!g) return null;
  const { ServerCluster, ClusterNode } = db();
  const c = await ServerCluster.findByPk(clusterId).catch(() => null);
  if (!c || String(g.ownerId) !== String(c.ownerId) || String(guildOf(client, link.fromGuild)?.ownerId) !== String(c.ownerId)) return null; // owner changed: no sync
  if (!linksOf(c).some((current) => current?.fromGuild === link.fromGuild && current.fromRole === link.fromRole && current.toGuild === link.toGuild && current.toRole === link.toRole)) return null;
  const membersInCluster = await ClusterNode.count({ where: { clusterId: c.id, guildId: [link.fromGuild, link.toGuild] } });
  if (membersInCluster !== 2) return null;
  const member = await g.members.fetch(userId).catch(() => null);
  if (!member) return null;
  const role = g.roles.cache.get(link.toRole);
  if (!role) return null;
  const now = member.roles.cache.has(role.id);
  if (has && !now) {
    if (linkRoleRefusal(role, g)) return null; // the role got rights later: not given
    await member.roles.add(role.id, 'Кластер: связанная роль с другого сервера').catch((e) => logger.warn(`[cluster] link add: ${e.message}`));
    return 'added';
  }
  if (!has && now) { await member.roles.remove(role.id, 'Кластер: нет роли-источника на другом сервере').catch((e) => logger.warn(`[cluster] link remove: ${e.message}`)); return 'removed'; }
  return null;
}

/** A member's roles changed on a server: the links from it follow. */
async function onMemberUpdate(oldMember, newMember) {
  const list = bySource.get(newMember?.guild?.id);
  if (!list?.length || newMember.user?.bot) return 0;
  let n = 0;
  for (const { link, clusterId } of list) {
    const had = oldMember?.partial ? null : Boolean(oldMember?.roles?.cache?.has(link.fromRole));
    const has = newMember.roles.cache.has(link.fromRole);
    if (had === has) continue;
    if (await setLinkedRole(newMember.client, link, newMember.id, has, clusterId)) n++;
  }
  return n;
}
/** A member joined: as a target, they get the linked roles their roles on the source servers open. */
async function onMemberAdd(member) {
  const list = byTarget.get(member?.guild?.id);
  if (!list?.length || member.user?.bot) return 0;
  let n = 0;
  for (const { link, clusterId } of list) {
    const src = guildOf(member.client, link.fromGuild);
    const there = src ? await src.members.fetch(member.id).catch(() => null) : null;
    if (there?.roles?.cache?.has(link.fromRole) && await setLinkedRole(member.client, link, member.id, true, clusterId)) n++;
  }
  return n;
}
/** A member left a source server: the roles it opened are taken. */
async function onMemberRemove(member) {
  const list = bySource.get(member?.guild?.id);
  if (!list?.length) return 0;
  let n = 0;
  for (const { link, clusterId } of list) if (await setLinkedRole(member.client, link, member.id, false, clusterId)) n++;
  return n;
}

/** «Проверить всех»: every link of the cluster — the target role exactly for those with the source role. */
async function listMembers(guild) {
  const members = [];
  let after;
  for (;;) {
    const limit = Math.min(1000, RECONCILE_MAX + 1 - members.length);
    const page = await guild.members.list({ limit, after, cache: false }).catch(() => {
      throw new ClusterError('Discord не вернул список участников. Повторите проверку позже.');
    });
    const batch = [...page.values()];
    members.push(...batch);
    if (members.length > RECONCILE_MAX) throw new ClusterError('Проверка всех участников доступна для серверов до 5000 участников.');
    if (batch.length < limit) return members;
    const cursor = batch.at(-1)?.id;
    if (!cursor || cursor === after) throw new ClusterError('Discord не вернул список участников. Повторите проверку позже.');
    after = cursor;
  }
}

async function reconcile({ client, clusterId, userId }) {
  const c = await db().ServerCluster.findByPk(clusterId);
  if (!c) throw new ClusterError('Кластер не найден.');
  if (String(c.ownerId) !== String(userId) || !ownsGuild(client, c.hubGuildId, userId)) throw new ClusterError('Проверять связи может только владелец кластера.');
  return withLock(`cluster:sync:${c.id}`, async () => {
    const res = { added: 0, removed: 0 };
    const links = linksOf(c).filter((link) => guildOf(client, link.fromGuild) && guildOf(client, link.toGuild));
    const guildIds = new Set(links.flatMap((link) => [link.fromGuild, link.toGuild]));
    const byGuild = new Map();
    // Load every full list before changing a role. A failed page says nothing about who holds the source role.
    for (const guildId of guildIds) byGuild.set(guildId, await listMembers(guildOf(client, guildId)));
    for (const link of links) {
      const holders = new Set(byGuild.get(link.fromGuild).filter((m) => m.roles.cache.has(link.fromRole)).map((m) => m.id));
      for (const m of byGuild.get(link.toGuild)) {
        if (m.user?.bot) continue;
        const want = holders.has(m.id); const now = m.roles.cache.has(link.toRole);
        if (want !== now) { const r = await setLinkedRole(client, link, m.id, want, c.id); if (r === 'added') res.added++; if (r === 'removed') res.removed++; }
      }
    }
    await pushLog(c, { kind: 'roles', from: c.hubGuildId, userId: String(userId), ok: res.added + res.removed, failed: 0, skipped: 0 });
    return res;
  });
}

let unsubscribe = null;
/** Starts the shared quarantine (the bus) and reads the role links. */
function start(client) {
  if (unsubscribe) unsubscribe();
  unsubscribe = require('../utils/domainEvents').on('modcase.created', (e) => onModCase(e, client).catch((err) => logger.warn(`[cluster] quarantine: ${err.message}`)));
  loadLinks().catch((e) => logger.warn(`[cluster] links: ${e.message}`));
}

module.exports = { MAX_LINKS, linksOf, loadLinks, linkRoleRefusal, setLinks, setLinkedRole, onMemberUpdate, onMemberAdd, onMemberRemove, reconcile, onModCase, start, bySource, byTarget,
  LIMIT_FREE, LIMIT_SP, ClusterError, limitFor, clusterOf, status, candidates, create, addNode, removeNode, dissolve, onBanChange, announce, logOf, ownsGuild, markEcho, takeEcho, echoes, lastAnnounce };
