// «Модерация → Кластер»: servers of one project under one owner (bot/modules/clusters.js) — shared bans and unbans,
// announcements from the main server. Anyone with «Настройки сервера» sees the page and picks this server's channel for
// announcements; creating, adding, removing and announcing need the owner of the servers themselves (checked by the module
// against Discord, not by the panel's rights).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels } = require('../../discordApi');
const { saved } = require('../../utils/common');
const { rateLimit } = require('../../middleware/rateLimit');
const { getClient } = require('../../botBridge');

const router = express.Router();
const cl = () => require('../../../bot/modules/clusters');
const db = () => require('../../../db');
const limit = rateLimit({ windowMs: 60_000, max: 20, message: 'Слишком много действий с кластером. Подождите минуту.' });
const PAGE = 'moderation-cluster';
const TYPES = [0, 5]; // text, announcements
const back = (guildId, query) => `/dashboard/${guildId}/${PAGE}?${query}`;
const fail = (res, guildId, err) => {
  if (!err?.user) require('../../../bot/utils/logger').warn(`[cluster] panel: ${err?.message}`);
  res.redirect(back(guildId, `error=${encodeURIComponent(err?.user ? err.message : 'Не получилось — попробуйте ещё раз.')}`));
};
const SNOW = /^\d{15,25}$/;

router.get(`/:guildId/${PAGE}`, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const client = getClient();
  const [guild, all, found] = await Promise.all([getGuild(guildId), getGuildChannels(guildId).catch(() => []), cl().clusterOf(guildId)]);
  const me = req.user?.id || null;
  const isOwner = Boolean(guild && me && String(guild.owner_id) === String(me));
  const view = { guild, active: PAGE, channels: all.filter((c) => TYPES.includes(c.type)), cluster: null, nodes: [], log: [], candidates: [], limit: cl().LIMIT_FREE,
    LIMIT_FREE: cl().LIMIT_FREE, LIMIT_SP: cl().LIMIT_SP, isOwner, online: Boolean(client), node: null, manages: false,
    error: req.query.error ? String(req.query.error).slice(0, 200) : null, result: null, rolesResult: null, links: [], roleChoices: [], MAX_LINKS: cl().MAX_LINKS };
  if (req.query.added !== undefined) view.rolesResult = { added: Number(req.query.added) || 0, removed: Number(req.query.removed) || 0 };
  if (req.query.sent !== undefined) view.result = { sent: Number(req.query.sent) || 0, failed: Number(req.query.failed) || 0, noChannel: Number(req.query.nochannel) || 0 };
  if (found) {
    view.cluster = found.cluster; view.node = found.node;
    view.nodes = cl().status(client, found.cluster, found.nodes);
    view.log = cl().logOf(found.cluster);
    view.manages = Boolean(me && String(found.cluster.ownerId) === String(me) && cl().ownsGuild(client, found.cluster.hubGuildId, me));
    view.limit = await cl().limitFor(found.cluster.ownerId, { fresh: true });
    view.links = cl().linksOf(found.cluster);
    // the roles of every server of the cluster for the link rows: «Server — @role»; roles the bot may hand are marked
    view.roleChoices = view.nodes.flatMap((n) => {
      const g = client?.guilds?.cache?.get(n.guildId);
      if (!g?.roles?.cache) return [];
      return [...g.roles.cache.values()].filter((r) => r.id !== g.id && !r.managed).sort((a, b) => b.position - a.position)
        .map((r) => ({ value: `${g.id}:${r.id}`, label: `${g.name} — @${r.name}`, ok: !cl().linkRoleRefusal(r, g) }));
    });
  } else if (isOwner) {
    view.limit = await cl().limitFor(me, { fresh: true });
  }
  if (client && me && (view.manages || (!found && isOwner))) view.candidates = await cl().candidates(client, me);
  res.render(`dashboard/${PAGE}`, view);
});

router.post(`/:guildId/${PAGE}/create`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    await cl().create({ client: getClient(), guildId, userId: req.user?.id, name: req.body.name });
    res.redirect(saved(guildId, PAGE, 'clustermade'));
  } catch (e) { fail(res, guildId, e); }
});

router.post(`/:guildId/${PAGE}/add`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const target = String(req.body.guild || '');
    if (!SNOW.test(target)) throw new (cl().ClusterError)('Выберите сервер.');
    await cl().addNode({ client: getClient(), clusterId: found.cluster.id, guildId: target, userId: req.user?.id });
    res.redirect(saved(guildId, PAGE, 'clusteradd'));
  } catch (e) { fail(res, guildId, e); }
});

router.post(`/:guildId/${PAGE}/remove`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const target = String(req.body.guild || '');
    if (!found.nodes.some((n) => n.guildId === target)) throw new (cl().ClusterError)('Этого сервера нет в кластере.');
    const r = await cl().removeNode({ client: getClient(), clusterId: found.cluster.id, guildId: target, userId: req.user?.id });
    res.redirect(saved(guildId, PAGE, r.dissolved ? 'clustergone' : 'clusterleft'));
  } catch (e) { fail(res, guildId, e); }
});

router.post(`/:guildId/${PAGE}/dissolve`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (found) await cl().dissolve({ client: getClient(), clusterId: found.cluster.id, userId: req.user?.id });
    res.redirect(saved(guildId, PAGE, 'clustergone'));
  } catch (e) { fail(res, guildId, e); }
});

// what the cluster shares and its name: the owner of the cluster
router.post(`/:guildId/${PAGE}/options`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const { cluster } = found;
    if (String(cluster.ownerId) !== String(req.user?.id) || !cl().ownsGuild(getClient(), cluster.hubGuildId, req.user?.id)) throw new (cl().ClusterError)('Менять кластер может только владелец всех его серверов.');
    const name = String(req.body.name || '').trim().slice(0, 60);
    if (name.length < 2) throw new (cl().ClusterError)('Название кластера — от 2 символов.');
    await cluster.update({ name, syncBans: req.body.syncBans === 'on', syncUnbans: req.body.syncUnbans === 'on', syncQuarantine: req.body.syncQuarantine === 'on' });
    res.redirect(saved(guildId, PAGE));
  } catch (e) { fail(res, guildId, e); }
});

// linked roles: rows «server:role» → «server:role»; an empty row is skipped
router.post(`/:guildId/${PAGE}/roles`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const pair = (v) => { const m = /^(\d{15,25}):(\d{15,25})$/.exec(String(v || '')); return m ? [m[1], m[2]] : null; };
    const links = [];
    for (let i = 0; i < 40; i++) {
      const from = pair(req.body[`link_${i}_from`]); const to = pair(req.body[`link_${i}_to`]);
      if (!from && !to) continue;
      if (!from || !to) throw new (cl().ClusterError)('В строке связи выберите обе роли.');
      links.push({ fromGuild: from[0], fromRole: from[1], toGuild: to[0], toRole: to[1] });
    }
    await cl().setLinks({ client: getClient(), clusterId: found.cluster.id, userId: req.user?.id, links });
    res.redirect(saved(guildId, PAGE));
  } catch (e) { fail(res, guildId, e); }
});

router.post(`/:guildId/${PAGE}/reconcile`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const client = getClient();
    if (!client) throw new (cl().ClusterError)('Бот сейчас не в сети — попробуйте через минуту.');
    const r = await cl().reconcile({ client, clusterId: found.cluster.id, userId: req.user?.id });
    res.redirect(back(guildId, `added=${r.added}&removed=${r.removed}`));
  } catch (e) { fail(res, guildId, e); }
});

// this server's channel for the cluster's announcements: a setting of this server
router.post(`/:guildId/${PAGE}/channel`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    const ch = String(req.body.channelId || '');
    if (ch) {
      const all = await getGuildChannels(guildId);
      if (!all.some((c) => c.id === ch && TYPES.includes(c.type))) throw new (cl().ClusterError)('Выберите текстовый канал или канал объявлений этого сервера.');
    }
    await db().ClusterNode.update({ announceChannelId: ch || null }, { where: { guildId } });
    res.redirect(saved(guildId, PAGE));
  } catch (e) { fail(res, guildId, e); }
});

router.post(`/:guildId/${PAGE}/announce`, limit, ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  try {
    const found = await cl().clusterOf(guildId);
    if (!found) throw new (cl().ClusterError)('Этот сервер не в кластере.');
    if (found.cluster.hubGuildId !== guildId) throw new (cl().ClusterError)('Объявления кластера отправляются с основного сервера.');
    const client = getClient();
    if (!client) throw new (cl().ClusterError)('Бот сейчас не в сети — попробуйте через минуту.');
    const r = await cl().announce({ client, clusterId: found.cluster.id, userId: req.user?.id, ru: req.body.ru, en: req.body.en });
    res.redirect(back(guildId, `sent=${r.sent}&failed=${r.failed}&nochannel=${r.noChannel}`));
  } catch (e) { fail(res, guildId, e); }
});

module.exports = router;
