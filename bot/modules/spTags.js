// SP-tags of «Сообщества DARK»: checked tags of the catalog («аниме», «майнкрафт»). Unlike the free tags of a card, an
// SP-tag is proposed by the owner of a server with Support Pack and checked before it counts:
//   — a new tag waits: the platform's owner accepts it, turns it down or merges it into a similar one, or the owners with
//     Support Pack+ vote (VOTE_YES votes ahead → accepted, VOTE_NO behind → turned down). Close spellings are one tag
//     already when proposed («мемы» and «мем» — the same stem);
//   — a server shows at most MAX_TAGS of them (more with SP+), a person proposes at most WEEK_NEW new ones a week.
// The level of a tag on a server (1–5) is the lower of two:
//   — the quality ceiling: how much the server deserves it — its value V in the ads exchange (marks, votes, people who
//     stay), plus one with SP+; never above MAX_LEVEL of the owner;
//   — the stake: DARK Coins of the server's wallet put on the tag (STAKE_LEVELS). Coins bring a server faster to the level
//     it deserves, never above it.
// A tag taken off by the owner gives back REFUND_OWN of the stake; taken off by the platform (the server does not fit
// it) — REFUND_MOD. So staking on tags at random does not pay.
// In the catalog a search by the tag puts its servers first, by level; in the ads exchange a level adds a little weight.
const { Op } = require('sequelize');

class TagError extends Error {}
const db = () => require('../../db');
const coins = () => require('./darkCoins');
const sp = () => require('./supportPack');

const MAX_TAGS = { active: 3, plus: 6 };
const MAX_LEVEL = { active: 4, plus: 5 };
const STAKE_LEVELS = [0, 100, 300, 700, 1500]; // the stake that opens level 1, 2, 3, 4, 5
const WEEK_NEW = 5;
const VOTE_YES = 3;
const VOTE_NO = 3;
const REFUND_OWN = 0.8;
const REFUND_MOD = 0.5;
const MAX_STAKE = 100000;

/** The tag as it is stored: lowercase, «е» for «ё», letters, digits, spaces and «-», 2–24 characters; null when not a tag. */
function normalize(v) {
  const t = String(v || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N} -]/gu, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= 2 && t.length <= 24 ? t : null;
}
/** The stem two spellings share («мемы», «мем» → «мем»): the endings of Russian and English plurals off. */
function stem(name) {
  return String(name).split(' ').map((w) => (w.length > 4 ? w.replace(/(ами|ями|ов|ев|ей|ах|ях|ы|и|а|я|ь|es|s)$/u, '') : w.replace(/(ы|и|s)$/u, ''))).join(' ');
}

const levelOfOwner = (tier) => (tier === 'plus' ? 'plus' : tier === 'active' ? 'active' : null);
async function ownerLevel(ownerId) { return levelOfOwner((await sp().tiersOf([ownerId])).get(String(ownerId))); }

/** The level the stake opens (1–5). */
const stakeLevel = (stake) => { let l = 1; STAKE_LEVELS.forEach((need, i) => { if (stake >= need) l = i + 1; }); return l; };
/** The quality ceiling of a server: 1 + 4·V (V of the ads exchange, 0.5 when unknown), +1 with SP+, at most MAX_LEVEL. */
function ceilingOf(value, lvl) {
  if (!lvl) return 0;
  const v = Number.isFinite(Number(value)) && value !== null ? Number(value) : 0.5;
  return Math.max(1, Math.min(MAX_LEVEL[lvl], 1 + Math.floor(4 * v) + (lvl === 'plus' ? 1 : 0)));
}
const levelOf = (stake, ceiling) => (ceiling ? Math.min(ceiling, stakeLevel(stake)) : 0);

async function communityOf(guildId) {
  const c = await db().Community.findOne({ where: { guildId: String(guildId) }, raw: true });
  if (!c) throw new TagError('Сначала добавьте сервер в каталог.');
  return c;
}
/** The tag a name means: itself, a tag of the same stem, or the one it was merged into. */
async function findTag(name) {
  const { SpTag } = db();
  let tag = await SpTag.findOne({ where: { name } });
  if (!tag) {
    const st = stem(name);
    const near = await SpTag.findAll({ where: { status: { [Op.in]: ['approved', 'pending', 'merged'] } } });
    tag = near.find((x) => stem(x.name) === st) || null;
  }
  for (let i = 0; tag && tag.status === 'merged' && tag.mergedInto && i < 5; i++) tag = await SpTag.findByPk(tag.mergedInto);
  return tag;
}

/** The SP-tags of a server: [{ id, name, status, stake, level, ceiling }]. */
async function tagsOf(communityId, { value, lvl } = {}) {
  const { SpTagLink, SpTag, PromoPlan, Community } = db();
  const links = await SpTagLink.findAll({ where: { communityId }, raw: true });
  if (!links.length) return [];
  if (lvl === undefined) { const c = await Community.findByPk(communityId, { raw: true }); lvl = c ? await ownerLevel(c.ownerId) : null; }
  if (value === undefined) value = (await PromoPlan.findOne({ where: { communityId }, attributes: ['value'], raw: true }))?.value ?? null;
  const tags = new Map((await SpTag.findAll({ where: { id: { [Op.in]: links.map((l) => l.tagId) } }, raw: true })).map((t) => [t.id, t]));
  const ceiling = ceilingOf(value, lvl);
  return links.map((l) => { const t = tags.get(l.tagId); return t && { id: t.id, name: t.name, status: t.status, stake: l.stake, level: t.status === 'approved' ? levelOf(l.stake, ceiling) : 0, ceiling }; })
    .filter(Boolean).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
}

/** Map communityId → the highest level of its accepted SP-tags (for the ads exchange). */
async function levelsByCommunity(ids) {
  const { SpTagLink, SpTag, Community, PromoPlan } = db();
  const out = new Map();
  if (!ids.length) return out;
  const links = await SpTagLink.findAll({ where: { communityId: { [Op.in]: ids } }, raw: true });
  if (!links.length) return out;
  const ok = new Set((await SpTag.findAll({ where: { id: { [Op.in]: [...new Set(links.map((l) => l.tagId))] }, status: 'approved' }, attributes: ['id'], raw: true })).map((t) => t.id));
  const cids = [...new Set(links.map((l) => l.communityId))];
  const comms = await Community.findAll({ where: { id: { [Op.in]: cids } }, attributes: ['id', 'ownerId'], raw: true });
  const tiers = await sp().tiersOf(comms.map((c) => c.ownerId));
  const values = new Map((await PromoPlan.findAll({ where: { communityId: { [Op.in]: cids } }, attributes: ['communityId', 'value'], raw: true })).map((p) => [p.communityId, p.value]));
  const lvlOf = new Map(comms.map((c) => [c.id, levelOfOwner(tiers.get(String(c.ownerId)))]));
  for (const l of links) {
    if (!ok.has(l.tagId)) continue;
    const lv = levelOf(l.stake, ceilingOf(values.get(l.communityId) ?? null, lvlOf.get(l.communityId)));
    if (lv > (out.get(l.communityId) || 0)) out.set(l.communityId, lv);
  }
  return out;
}

/** For the catalog: Map communityId → level of the accepted SP-tag `name` (servers whose owner has Support Pack now). */
async function levelsForTag(name) {
  const n = normalize(name);
  if (!n) return new Map();
  const tag = await findTag(n);
  if (!tag || tag.status !== 'approved') return new Map();
  const { SpTagLink, Community, PromoPlan } = db();
  const links = await SpTagLink.findAll({ where: { tagId: tag.id }, raw: true });
  if (!links.length) return new Map();
  const cids = links.map((l) => l.communityId);
  const comms = await Community.findAll({ where: { id: { [Op.in]: cids } }, attributes: ['id', 'ownerId'], raw: true });
  const tiers = await sp().tiersOf(comms.map((c) => c.ownerId));
  const values = new Map((await PromoPlan.findAll({ where: { communityId: { [Op.in]: cids } }, attributes: ['communityId', 'value'], raw: true })).map((p) => [p.communityId, p.value]));
  const owner = new Map(comms.map((c) => [c.id, levelOfOwner(tiers.get(String(c.ownerId)))]));
  const out = new Map();
  for (const l of links) { const lv = levelOf(l.stake, ceilingOf(values.get(l.communityId) ?? null, owner.get(l.communityId))); if (lv) out.set(l.communityId, lv); }
  return out;
}

/**
 * An owner with Support Pack puts an SP-tag on his server: an accepted tag works at once, a new one waits for the check.
 * Returns { tag, created }.
 */
async function add(guildId, actorId, rawName, now = new Date()) {
  const { SpTag, SpTagLink } = db();
  const c = await communityOf(guildId);
  if (c.status !== 'published') throw new TagError('SP-теги — для серверов, опубликованных в каталоге.');
  const lvl = await ownerLevel(c.ownerId);
  if (!lvl) throw new TagError('SP-теги — только с Support Pack владельца сервера.');
  const name = normalize(rawName);
  if (!name) throw new TagError('Тег — от 2 до 24 букв или цифр.');
  let tag = await findTag(name);
  if (tag && tag.status === 'rejected') throw new TagError(`Тег «${tag.name}» не принят в каталог.`);
  const count = await SpTagLink.count({ where: { communityId: c.id } });
  if (count >= MAX_TAGS[lvl]) throw new TagError(lvl === 'plus' ? `SP-тегов на сервере — не больше ${MAX_TAGS.plus}.` : `SP-тегов на сервере — не больше ${MAX_TAGS.active} (с Support Pack+ — до ${MAX_TAGS.plus}).`);
  let created = false;
  if (!tag) {
    const week = await SpTag.count({ where: { createdBy: String(c.ownerId), createdAt: { [Op.gte]: new Date(now.getTime() - 7 * 86400000) } } });
    if (week >= WEEK_NEW) throw new TagError(`Новых тегов — не больше ${WEEK_NEW} в неделю.`);
    tag = await SpTag.create({ name, createdBy: String(c.ownerId) });
    created = true;
  }
  if (await SpTagLink.findOne({ where: { communityId: c.id, tagId: tag.id } })) throw new TagError(`Тег «${tag.name}» уже есть у сервера.`);
  await SpTagLink.create({ communityId: c.id, tagId: tag.id, addedBy: actorId ? String(actorId) : null });
  return { tag: tag.get({ plain: true }), created };
}

/** Puts DARK Coins of the server's wallet on a tag of the server (a higher level, up to the quality ceiling). */
async function stake(guildId, actorId, tagId, amount, opKey) {
  const { SpTagLink, SpTag, inTransaction, sequelize } = db();
  const c = await communityOf(guildId);
  const n = Math.trunc(Number(amount));
  if (!(n >= 1 && n <= MAX_STAKE)) throw new TagError(`Ставка — от 1 до ${MAX_STAKE} DARK Coins.`);
  const link = await SpTagLink.findOne({ where: { communityId: c.id, tagId: Number(tagId) } });
  if (!link) throw new TagError('Этого тега нет у сервера.');
  const tag = await SpTag.findByPk(link.tagId);
  if (tag?.status !== 'approved') throw new TagError('Ставку можно сделать, когда тег принят.');
  if (!(await ownerLevel(c.ownerId))) throw new TagError('SP-теги — только с Support Pack владельца сервера.');
  if (link.stake + n > MAX_STAKE) throw new TagError(`На одном теге — не больше ${MAX_STAKE} DARK Coins.`);
  return inTransaction(async (t) => {
    const { duplicate } = await coins().charge(coins().guildWallet(c.guildId), n, { kind: 'sptag', opKey: `sptag:${c.id}:${link.tagId}:${opKey}`, actorId: actorId ? String(actorId) : null, note: `Ставка на SP-тег «${tag.name}»` }, t);
    if (duplicate) return { duplicate: true };
    await SpTagLink.update({ stake: sequelize.literal(`stake + ${n}`) }, { where: { id: link.id }, transaction: t });
    return { duplicate: false };
  });
}

/** Takes a tag off a server; the stake comes back in part (by the owner: REFUND_OWN, by the platform: REFUND_MOD). */
async function remove(communityId, tagId, { byPlatform = false, actorId = null } = {}) {
  const { SpTagLink, SpTag, Community } = db();
  const link = await SpTagLink.findOne({ where: { communityId: Number(communityId), tagId: Number(tagId) } });
  if (!link) throw new TagError('Этого тега нет у сервера.');
  const [c, tag] = await Promise.all([Community.findByPk(link.communityId, { raw: true }), SpTag.findByPk(link.tagId, { raw: true })]);
  const back = Math.floor(link.stake * (byPlatform ? REFUND_MOD : REFUND_OWN));
  if (back > 0 && c) await coins().move(coins().guildWallet(c.guildId), back, { kind: 'sptagback', opKey: `sptagback:${link.id}:${new Date(link.createdAt).getTime()}`, actorId, note: `Возврат ставки за SP-тег «${tag ? tag.name : '—'}»${byPlatform ? ' (снят платформой)' : ''}`, allowFrozen: true });
  await link.destroy();
  return { refunded: back };
}
async function removeOwn(guildId, tagId) { const c = await communityOf(guildId); return remove(c.id, tagId); }

/** Settles a tag: accepted, turned down (links go, stakes come back whole — nothing was staked on a waiting tag). */
async function settle(tag, status, by) {
  const { SpTagLink } = db();
  await tag.update({ status, decidedBy: String(by), decidedAt: new Date() });
  if (status === 'rejected') await SpTagLink.destroy({ where: { tagId: tag.id } });
  return tag;
}

/** A vote of an owner with Support Pack+ on a waiting tag. Returns the tag (maybe settled by this vote). */
async function vote(userId, tagId, yes) {
  const { SpTag, SpTagVote, sequelize } = db();
  if (!(await sp().isPlus(userId))) throw new TagError('Голосовать за новые теги могут владельцы с Support Pack+.');
  const tag = await SpTag.findByPk(Number(tagId));
  if (!tag || tag.status !== 'pending') throw new TagError('Этот тег уже не ждёт проверки.');
  if (String(tag.createdBy) === String(userId)) throw new TagError('За свой тег голосовать нельзя.');
  const v = yes ? 1 : -1;
  const was = await SpTagVote.findOne({ where: { tagId: tag.id, userId: String(userId) } });
  if (was && was.vote === v) return tag;
  if (was) await was.update({ vote: v }); else await SpTagVote.create({ tagId: tag.id, userId: String(userId), vote: v });
  const [rows] = await sequelize.query('SELECT SUM(CASE WHEN vote > 0 THEN 1 ELSE 0 END) AS y, SUM(CASE WHEN vote < 0 THEN 1 ELSE 0 END) AS n FROM sp_tag_votes WHERE tagId = ?', { replacements: [tag.id] });
  const y = Number(rows[0]?.y || 0); const n = Number(rows[0]?.n || 0);
  await tag.update({ yes: y, no: n });
  if (y >= VOTE_YES && y - n >= 2) return settle(tag, 'approved', 'vote');
  if (n >= VOTE_NO && n - y >= 2) return settle(tag, 'rejected', 'vote');
  return tag;
}

/** The platform's owner: accept, turn down, or merge into another tag (its links move there, without doubles). */
async function decide(actorId, tagId, action, intoName = null) {
  if (!coins().isPlatformOwner(actorId)) throw new TagError('Это может только владелец платформы.');
  const { SpTag, SpTagLink } = db();
  const tag = await SpTag.findByPk(Number(tagId));
  if (!tag) throw new TagError('Тега нет.');
  if (action === 'approve') return settle(tag, 'approved', actorId);
  if (action === 'reject') {
    // an accepted tag turned down later: the platform takes it off the servers (the stakes come back in part)
    for (const l of await SpTagLink.findAll({ where: { tagId: tag.id }, raw: true })) await remove(l.communityId, tag.id, { byPlatform: true, actorId });
    return settle(tag, 'rejected', actorId);
  }
  if (action === 'merge') {
    const n = normalize(intoName);
    const into = n ? await SpTag.findOne({ where: { name: n } }) : null;
    if (!into || into.id === tag.id) throw new TagError('Укажите другой существующий тег.');
    // all or nothing: a failure halfway must not leave links split between the two tags
    await db().inTransaction(async (transaction) => {
      if (into.status !== 'approved') await into.update({ status: 'approved', decidedBy: String(actorId), decidedAt: new Date() }, { transaction });
      for (const l of await SpTagLink.findAll({ where: { tagId: tag.id }, transaction })) {
        const dup = await SpTagLink.findOne({ where: { communityId: l.communityId, tagId: into.id }, transaction });
        if (dup) { await dup.update({ stake: dup.stake + l.stake }, { transaction }); await l.destroy({ transaction }); } else await l.update({ tagId: into.id }, { transaction });
      }
      await tag.update({ status: 'merged', mergedInto: into.id, decidedBy: String(actorId), decidedAt: new Date() }, { transaction });
    });
    return tag;
  }
  throw new TagError('Неизвестное действие.');
}

/** The tags waiting for a check, with the servers that asked for them and the viewer's own vote. */
async function pending(viewerId = null) {
  const { SpTag, SpTagLink, SpTagVote, Community } = db();
  const tags = await SpTag.findAll({ where: { status: 'pending' }, order: [['id', 'ASC']], limit: 100, raw: true });
  if (!tags.length) return [];
  const links = await SpTagLink.findAll({ where: { tagId: { [Op.in]: tags.map((t) => t.id) } }, raw: true });
  const comms = new Map((await Community.findAll({ where: { id: { [Op.in]: [...new Set(links.map((l) => l.communityId))] } }, attributes: ['id', 'name'], raw: true })).map((c) => [c.id, c]));
  const mine = viewerId ? new Map((await SpTagVote.findAll({ where: { userId: String(viewerId), tagId: { [Op.in]: tags.map((t) => t.id) } }, raw: true })).map((v) => [v.tagId, v.vote])) : new Map();
  return tags.map((t) => ({ ...t, servers: links.filter((l) => l.tagId === t.id).map((l) => comms.get(l.communityId)).filter(Boolean), myVote: mine.get(t.id) || 0 }));
}
/** All accepted tags with the number of servers (for the platform). */
async function approved() {
  const { SpTag, SpTagLink } = db();
  const tags = await SpTag.findAll({ where: { status: 'approved' }, order: [['name', 'ASC']], raw: true });
  const counts = new Map();
  for (const l of await SpTagLink.findAll({ attributes: ['tagId'], raw: true })) counts.set(l.tagId, (counts.get(l.tagId) || 0) + 1);
  return tags.map((t) => ({ ...t, servers: counts.get(t.id) || 0 }));
}

/** The community left the catalog: its SP-tags go, the stakes come back as if the owner took them off. */
async function forget(communityId) {
  const { SpTagLink } = db();
  for (const l of await SpTagLink.findAll({ where: { communityId }, raw: true })) await remove(communityId, l.tagId).catch(() => {});
}

module.exports = {
  TagError, MAX_TAGS, MAX_LEVEL, STAKE_LEVELS, WEEK_NEW, VOTE_YES, VOTE_NO, REFUND_OWN, REFUND_MOD,
  normalize, stem, stakeLevel, ceilingOf, levelOf, findTag, tagsOf, levelsByCommunity, levelsForTag, add, stake, remove, removeOwn, vote, decide, pending, approved, forget
};
