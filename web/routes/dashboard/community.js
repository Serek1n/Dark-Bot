// «Сообщество в каталоге»: the server's card in the public catalog (add, edit, hide, remove), its statistics and paid
// promotion with the admin's own DARK Coins. Only people who manage the server get here (ensureGuildAccess).
const express = require('express');
const { ensureGuildAccess } = require('../../middleware/ensureGuildAccess');
const { getGuild, getGuildChannels, getUsers } = require('../../discordApi');
const { getSettings } = require('../../utils/common');

const router = express.Router();
const cm = () => require('../../../bot/modules/communities');
const coins = () => require('../../../bot/modules/darkCoins');
const page = (guildId, q) => `/dashboard/${guildId}/community${q ? `?${q}` : ''}`;

router.get('/:guildId/community', ensureGuildAccess, async (req, res) => {
  const { guildId } = req.params;
  const [guild, settings, row] = await Promise.all([getGuild(guildId), getSettings(guildId), require('../../../db').Community.findOne({ where: { guildId } })]);
  const c = row ? await cm().one(row.id) : null;
  const [stats, plat, balance, mine, serverBalance, serverLog, earn] = await Promise.all([c ? cm().statsOf(c.id) : null, cm().platform(), coins().balanceOf(req.user?.id), coins().history(req.user?.id, 10),
    coins().balanceOf(coins().guildWallet(guildId)), coins().history(coins().guildWallet(guildId), 15), coins().earnSettings()]);
  const pendingServer = await require('../../../db').DarkCoinPending.sum('amount', { where: { wallet: coins().guildWallet(guildId), status: 'pending' } }) || 0;
  const [channels, reviews] = await Promise.all([getGuildChannels(guildId), c ? cm().reviewsOf(c.id, { page: req.query.rpage, all: true }) : null]);
  const users = reviews ? await getUsers(reviews.items.map((r) => r.userId)).catch(() => ({})) : {};
  const ads = await require('../../../bot/modules/communityAds').overview(guildId);
  const SPT = require('../../../bot/modules/spTags');
  const spTags = c ? await SPT.tagsOf(c.id) : [];
  res.render('dashboard/community', { spTags, SPT, guild, settings, c, stats, plat, balance, mine, serverBalance, serverLog, earn, pendingServer, key: coins().newKey(), C: cm(), active: 'community', ads, A: require('../../../bot/modules/communityAds'),
    channels: channels.filter((ch) => ch.type === 0 || ch.type === 5), reviews, users, chart: require('../../utils/statChart').forLang(req.lang),
    error: req.query.err ? String(req.query.err).slice(0, 200) : null, done: req.query.done || null });
});

const fail = (res, guildId, e, Cls) => { if (!Cls.some((K) => e instanceof K)) throw e; res.redirect(page(guildId, `err=${encodeURIComponent(e.message)}`)); };

router.post('/:guildId/community', ensureGuildAccess, async (req, res) => {
  try {
    await cm().save(req.params.guildId, req.user?.id, req.body);
    res.redirect(page(req.params.guildId, 'saved=1'));
  } catch (e) { fail(res, req.params.guildId, e, [cm().CommunityError]); }
});
router.post('/:guildId/community/visible', ensureGuildAccess, async (req, res) => {
  try {
    await cm().setVisible(req.params.guildId, req.body.visible === '1');
    res.redirect(page(req.params.guildId, 'saved=1'));
  } catch (e) { fail(res, req.params.guildId, e, [cm().CommunityError]); }
});
router.post('/:guildId/community/delete', ensureGuildAccess, async (req, res) => {
  try {
    await cm().remove(req.params.guildId);
    res.redirect(page(req.params.guildId, 'deleted=1'));
  } catch (e) { fail(res, req.params.guildId, e, [cm().CommunityError]); }
});
// a picture for the card (screenshot or banner) sent as the file itself; answers { url } of the kept picture
router.post('/:guildId/community/upload', ensureGuildAccess, express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  const media = require('../../../bot/modules/communityMedia');
  try {
    const url = await media.store(req.params.guildId, req.body);
    res.json({ url });
  } catch (e) {
    if (!(e instanceof media.MediaError)) throw e;
    res.status(400).json({ error: e.message });
  }
});

router.post('/:guildId/community/review/:rid/reply', ensureGuildAccess, async (req, res) => {
  try {
    await cm().replyReview(req.params.guildId, req.params.rid, req.user?.id, req.body.reply);
    res.redirect(page(req.params.guildId, 'done=replied') + '#reviews');
  } catch (e) { fail(res, req.params.guildId, e, [cm().CommunityError]); }
});
// «Обмен рекламой»: the server's plan (tariff, channel, categories) and how it buys shows of itself
router.post('/:guildId/community/ads', ensureGuildAccess, async (req, res) => {
  const A = require('../../../bot/modules/communityAds');
  try {
    await A.savePlan(req.params.guildId, req.user?.id, req.body);
    res.redirect(page(req.params.guildId, 'done=ads') + '#ads');
  } catch (e) { if (!(e instanceof A.AdError)) throw e; res.redirect(page(req.params.guildId, `err=${encodeURIComponent(e.message)}`) + '#ads'); }
});
// SP-tags (bot/modules/spTags.js): propose / put on, stake the server's coins, take off
const spt = () => require('../../../bot/modules/spTags');
const spFail = (res, guildId, e) => { if (!(e instanceof spt().TagError) && !(e instanceof coins().CoinError)) throw e; res.redirect(page(guildId, `err=${encodeURIComponent(e.message)}`) + '#sptags'); };
router.post('/:guildId/community/sptags', ensureGuildAccess, async (req, res) => {
  try {
    const { created, tag } = await spt().add(req.params.guildId, req.user?.id, req.body.name);
    res.redirect(page(req.params.guildId, `done=${created || tag.status === 'pending' ? 'sptagwait' : 'sptag'}`) + '#sptags');
  } catch (e) { spFail(res, req.params.guildId, e); }
});
router.post('/:guildId/community/sptags/:tagId/stake', ensureGuildAccess, async (req, res) => {
  try {
    const { duplicate } = await spt().stake(req.params.guildId, req.user?.id, req.params.tagId, req.body.amount, String(req.body.key || ''));
    res.redirect(page(req.params.guildId, `done=${duplicate ? 'dup' : 'sptagstake'}`) + '#sptags');
  } catch (e) { spFail(res, req.params.guildId, e); }
});
router.post('/:guildId/community/sptags/:tagId/remove', ensureGuildAccess, async (req, res) => {
  try {
    await spt().removeOwn(req.params.guildId, req.params.tagId);
    res.redirect(page(req.params.guildId, 'done=sptagoff') + '#sptags');
  } catch (e) { spFail(res, req.params.guildId, e); }
});
router.post('/:guildId/community/buy', ensureGuildAccess, async (req, res) => {
  try {
    const { duplicate } = await cm().buy(req.params.guildId, req.user?.id, String(req.body.kind || ''), req.body.days, String(req.body.key || ''), req.body.from === 'server' ? 'server' : 'me');
    res.redirect(page(req.params.guildId, `done=${duplicate ? 'dup' : 'bought'}`));
  } catch (e) { fail(res, req.params.guildId, e, [cm().CommunityError, coins().CoinError]); }
});

module.exports = router;
