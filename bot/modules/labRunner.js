// The sandbox of «Скрытые функции» (/platform → «Лаборатория»): a separate process started by platformLab.js with
// DATABASE_PATH pointing to a fresh COPY of the database. Here the real functions of the bot run — payments, Support Pack,
// the ad exchange — but Discord is a fake client (messages are written into the report, never sent) and Platega is a fake
// API (no request leaves the machine). Nothing here touches the real database, wallets or servers: the copy is deleted
// when the run ends. It gets { scenario, params, actorId } over IPC and answers { ok, steps, sent, error }.
const DAY = 86400000;
const steps = [];
const sent = [];
const step = (title, data = {}, ok = true) => { steps.push({ title, ok, data }); };
const fmt = (n) => fmtNum(Number(n || 0));
const when = (d) => (d ? fmtDate(d, 'dateTime') : '—');

// a person who may press ads: an account from 2020 (old enough for any «minimum account age»)
const OLD_USER = String((BigInt(Date.parse('2020-03-01T00:00:00Z') - 1420070400000) << 22n) + 4242n);

// ---- the fake Discord ----
let memberHere = () => false; // whether the person is on a server (the scenario decides)
function fakeGuild(id) {
  const channel = (chId) => ({
    id: chId, name: 'канал',
    send: async (m) => { sent.push({ guildId: id, channelId: chId, message: m }); return { id: String(Date.now()) + sent.length }; },
    messages: { delete: async () => {} },
    permissionsFor: () => ({ has: () => true })
  });
  return {
    id, name: `Сервер ${id}`, memberCount: 0, icon: null, nsfwLevel: 0,
    members: { me: {}, fetch: async (u) => { if (memberHere(id, String(u))) return { id: String(u) }; throw Object.assign(new Error('Unknown Member'), { code: 10007 }); } },
    channels: { cache: { get: (chId) => channel(String(chId)) } },
    client: { guilds: { fetch: async () => null } }
  };
}
const guilds = new Map();
const fakeClient = { isReady: () => true, guilds: { cache: { get: (id) => { if (!guilds.has(String(id))) guilds.set(String(id), fakeGuild(String(id))); return guilds.get(String(id)); }, size: 0, values: () => [][Symbol.iterator]() } } };

// a message of the bot as text for the report
function asText(m) {
  const j = (x) => (x && typeof x.toJSON === 'function' ? x.toJSON() : x);
  const out = { content: m.content || '', embeds: [], buttons: [] };
  for (const e of (m.embeds || []).map(j)) out.embeds.push({ title: e.title || '', description: e.description || '', footer: e.footer?.text || '' });
  for (const row of (m.components || []).map(j)) for (const b of row.components || []) out.buttons.push(b.label || b.custom_id || '');
  return out;
}

async function main({ scenario, params = {}, actorId }) {
  const db = require('../../db');
  await db.init();
  require('../../web/botBridge').setClient(fakeClient);
  const rub = require('./rubShop');
  // the fake Platega: a form is «created», nothing is sent anywhere
  rub._setFetch(async (url, opts) => ({ ok: true, status: 200, json: async () => ({ transactionId: `lab-${Date.now()}`, redirect: 'https://pay.platega.example/lab', status: 'PENDING', url, sent: opts?.method }) }));
  const run = SCENARIOS[scenario];
  if (!run) throw new Error('Нет такого сценария.');
  await run(params, actorId);
  return { ok: true, steps, sent: sent.map((s) => ({ guildId: s.guildId, channelId: s.channelId, ...asText(s.message) })) };
}

// ---- helpers ----
const coins = () => require('./darkCoins');
const sp = () => require('./supportPack');
const ads = () => require('./communityAds');
const { fmtDate, fmtNum } = require('../../shared/time');
const db = () => require('../../db');
const userOf = (v, actorId) => (/^\d{15,25}$/.test(String(v || '')) ? String(v) : String(actorId));
async function spLine(userId) {
  const s = await sp().status(userId);
  return s.active ? `действует до ${when(s.until)}` : (s.alumni ? `Support Alumni, закончился ${when(s.until)}` : 'нет');
}
async function community(guildId) {
  const c = await db().Community.findOne({ where: { guildId: String(guildId || '') }, raw: true });
  if (!c) throw new Error(`Сервер ${guildId || '(не выбран)'} не найден в каталоге.`);
  return c;
}
async function planLine(c) {
  const p = await ads().planOf(c.id);
  if (!p) return 'плана нет';
  return `тариф «${ads().TARIFFS[p.tariff]?.label || p.tariff}», кредит ${fmt(p.credit)}, бюджет ${fmt(p.buyBudget)}/день, сила ${Math.round((1 - (p.deficit ?? 0.6)) * 100)}%`;
}

const SCENARIOS = {
  /** A payment in rubles from the order to Platega's answer: success, refusal, a wrong sum, a chargeback. */
  async pay(p, actorId) {
    const userId = userOf(p.userId, actorId);
    const pkg = String(p.pkg || 'sp_month');
    const outcome = ['paid', 'canceled', 'mismatch', 'chargeback'].includes(p.outcome) ? p.outcome : 'paid';
    const rub = require('./rubShop');
    const before = { balance: await coins().balanceOf(userId), sp: await spLine(userId) };
    step('Было', { 'Пользователь': userId, 'DARK Coins': fmt(before.balance), 'Support Pack': before.sp });
    let q;
    try { q = await rub.quote({ pkg }); } catch (e) { step('Тариф', { 'Ошибка': e.message }, false); return; }
    step('1. Тариф и цена', { 'Тариф': q.title || `${fmt(q.coins)} DARK Coins`, 'Цена': `${fmt(q.amount)} ₽`, 'Лимит одной оплаты': `${fmt(rub.MAX_RUB)} ₽` });
    if (!(await rub.emailOf(userId))) { await rub.setEmail(userId, 'lab@example.com'); step('Почты не было', { 'В песочнице': 'подставлен lab@example.com — на сайте человек увидел бы форму «Укажите почту»' }); }
    let order;
    try { ({ order } = await rub.createPayment(userId, { pkg })); } catch (e) { step('2. Заказ', { 'Ошибка': e.message, 'Что увидит человек': e.stub ? 'заглушку «Оплата пока недоступна»' : e.message }, false); return; }
    step('2. «Оплатить»: заказ создан, Platega вернула форму', { 'Заказ': `№${order.id}`, 'Сумма': `${fmt(order.amount)} ₽`, 'Форма оплаты': order.payUrl, 'Возврат после оплаты': `${q.title ? '/support-pack' : '/wallet'}?paid=${order.id}` });
    const tx = order.transactionId;
    const say = async (title, status, amount) => { const r = await rub.applyStatus(await db().RubOrder.findByPk(order.id), { status, amount, currency: 'RUB', transactionId: tx }); step(title, { 'Ответ Platega': status, 'Итог': r, 'Заказ': (await db().RubOrder.findByPk(order.id)).status }); };
    if (outcome === 'canceled') await say('3. Человек отменил оплату', 'CANCELED', order.amount);
    else if (outcome === 'mismatch') await say('3. Platega прислала другую сумму', 'CONFIRMED', order.amount + 1);
    else {
      await say('3. Оплата подтверждена', 'CONFIRMED', order.amount);
      await say('3а. Повтор того же уведомления', 'CONFIRMED', order.amount);
      if (outcome === 'chargeback') await say('4. Банк вернул платёж (chargeback)', 'CHARGEBACKED', order.amount);
    }
    step('Стало бы', { 'DARK Coins': `${fmt(before.balance)} → ${fmt(await coins().balanceOf(userId))}`, 'Support Pack': `${before.sp} → ${await spLine(userId)}` });
  },

  /** A month of Support Pack for DARK Coins. */
  async sp_coins(p, actorId) {
    const userId = userOf(p.userId, actorId);
    const s = await sp().settings(); const st = await sp().status(userId);
    step('Было', { 'Пользователь': userId, 'Support Pack': await spLine(userId), 'Месяцев оплачено рублями': st.rubMonths, 'Можно за монеты': st.coinsLeft === Infinity ? 'без ограничения' : `${st.coinsLeft} мес.`, 'Цена': `${fmt(s.coinMonth)} DARK Coins`, 'Кошелёк': fmt(await coins().balanceOf(userId)) });
    if (p.topUp === 'on') { await coins().move(userId, s.coinMonth, { kind: 'grant', opKey: `lab:${Date.now()}`, note: 'Песочница' }); step('Пополнено в песочнице', { 'DARK Coins': `+${fmt(s.coinMonth)}` }); }
    try {
      const r = await sp().buyWithCoins(userId, `lab${Date.now()}`);
      step('«Продлить за монеты»', { 'Итог': r.duplicate ? 'повтор формы — ничего не списано' : 'продлено на месяц' });
    } catch (e) { step('«Продлить за монеты»', { 'Отказ': e.message }, false); }
    step('Стало бы', { 'Support Pack': await spLine(userId), 'Кошелёк': fmt(await coins().balanceOf(userId)) });
  },

  /** Support Pack ends: what the person's servers keep, and what is cut after 90 days. */
  async sp_end(p, actorId) {
    const userId = userOf(p.userId, actorId);
    const now = new Date();
    const comms = await db().Community.findAll({ where: { ownerId: userId }, raw: true });
    step('Было', { 'Пользователь': userId, 'Support Pack': await spLine(userId), 'Серверов в каталоге': comms.length });
    const show = async (title, at) => {
      const rows = {};
      for (const c of comms) {
        const o = await ads().overview(c.guildId, at);
        const plan = o.plan;
        rows[c.name] = plan ? `тариф «${ads().TARIFFS[plan.tariff]?.label}», работает как «${o.working.label}», категорий ${plan.categories ? plan.categories.split(',').length : 0} (до ${o.maxCats}), сила до ${100 - Math.round(o.floor * 100)}%` : 'плана обмена рекламой нет';
      }
      step(title, Object.keys(rows).length ? rows : { 'Серверы': 'нет серверов в каталоге' });
    };
    await show('Сейчас', now);
    let row = await db().SupportPack.findOne({ where: { userId } });
    if (!row) { await sp().extend(userId, 1, 'grant'); row = await db().SupportPack.findOne({ where: { userId } }); step('Подписки не было', { 'В песочнице': 'выдан месяц, чтобы показать окончание' }); await show('С подпиской', now); }
    await row.update({ until: new Date(now.getTime() - 60000) });
    step('Подписка закончилась', { 'Статус': await spLine(userId), 'Значок в каталоге': 'Support Alumni' });
    await show('Сразу после окончания', now);
    const cut = await ads().lapse(new Date(now.getTime() + 89 * DAY));
    step('Через 89 дней', { 'Урезано планов': cut, 'Продлит сейчас': 'всё вернётся как было' });
    const cut2 = await ads().lapse(new Date(now.getTime() + 91 * DAY));
    step('Через 91 день', { 'Урезано планов': cut2 });
    await show('После урезания', new Date(now.getTime() + 91 * DAY));
  },

  /** One round of a host's showcase: who may be shown in each market, with what weight, and the message itself. */
  async ads_round(p) {
    const host = await community(p.hostGuildId);
    const plan = await ads().planOf(host.id);
    step('Площадка', { 'Сервер': host.name, 'Владелец': `${host.ownerId} · Support Pack: ${await spLine(host.ownerId)}`, 'План': await planLine(host) });
    if (!plan || plan.tariff === 'off') { step('Подборки нет', { 'Почему': 'у сервера тариф «Выключено» — он только покупает показы' }, false); return; }
    const ctx = await ads()._test.context();
    for (const market of ['paid', 'free']) {
      const list = await ads().candidates(host, plan, market, ctx);
      const total = list.reduce((n, x) => n + x.w, 0);
      step(`Кого можно показать: ${market === 'paid' ? 'платный рынок' : 'обмен'}`, list.length
        ? Object.fromEntries(list.sort((a, b) => b.w - a.w).slice(0, 15).map((x) => [x.c.name, `шанс ${Math.round(x.w / total * 100)}%${ctx.sp.has(String(x.c.ownerId)) ? ' · Support Pack ×1,25' : ''}`]))
        : { '—': 'никого: нет серверов этих категорий с кредитом обмена или бюджетом' });
    }
    if (!plan.channelId) { step('Канал не выбран', { 'Итог': 'подборка не отправится' }, false); return; }
    const shown = await ads().post(plan, host, ctx);
    step('Подборка отправлена бы', shown.length ? Object.fromEntries(shown.map((a, i) => [`${i + 1}. ${a.c.name}`, a.market === 'paid' ? 'платная' : 'обмен'])) : { 'Итог': (await ads().planOf(host.id)).lastError || 'некого показать' }, shown.length > 0);
  },

  /** A person presses «Присоединиться» under an ad, joins, stays (or leaves); the payment and the settlement. */
  async ads_join(p) {
    const host = await community(p.hostGuildId);
    const target = await community(p.targetGuildId);
    const userId = /^\d{15,25}$/.test(String(p.userId || '')) ? String(p.userId) : OLD_USER;
    const market = p.market === 'free' ? 'free' : 'paid';
    const stays = p.stays !== 'no';
    const earn = await coins().earnSettings();
    const money = async () => ({
      [`Кошелёк «${host.name}»`]: fmt(await coins().balanceOf(coins().guildWallet(host.guildId))),
      [`Кредит «${host.name}»`]: fmt((await ads().planOf(host.id))?.credit),
      [`Кошелёк «${target.name}»`]: fmt(await coins().balanceOf(coins().guildWallet(target.guildId))),
      [`Кредит «${target.name}»`]: fmt((await ads().planOf(target.id))?.credit)
    });
    const before = await money();
    step('Было', { 'Площадка': host.name, 'Рекламодатель': target.name, 'Рынок': market === 'paid' ? 'платный' : 'обмен', 'Человек': userId === OLD_USER ? `${userId} (тестовый, аккаунт 2020 года)` : userId, ...before });
    let now = new Date();
    memberHere = () => false;
    const r = await ads().press({ hostId: host.id, targetId: target.id, market, userId }, now);
    const WHY = { owner: 'нажал владелец одного из серверов — не засчитывается', young: `аккаунт моложе ${earn.joinMinAgeDays} дн. — не засчитывается`, member: 'он уже на сервере', cap: 'площадка исчерпала переходы на сегодня', again: 'он уже нажимал эту рекламу', gone: 'рекламодателя нет в каталоге' };
    step('1. Нажал «Присоединиться»', { 'Итог': r.counted ? 'засчитано, ждём вход в течение суток' : WHY[r.why] || r.why }, r.counted);
    if (!r.counted) return;
    now = new Date(now.getTime() + 10 * 60000);
    memberHere = (g) => g === target.guildId;
    const row = await ads().onMemberJoined(target.guildId, userId, now);
    step('2. Зашёл на сервер (через 10 мин)', row ? { 'Статус': row.status, 'Цена': `${fmt(row.price)} ${market === 'paid' ? 'DARK Coins' : 'кредита'}`, 'Примечание': row.note || '—', 'Проверка': row.settleAt ? when(row.settleAt) : '—' } : { 'Итог': 'вход не связан с рекламой' }, Boolean(row && row.status === 'joined'));
    if (!row || row.status !== 'joined') return;
    memberHere = (g) => stays && g === target.guildId;
    const later = new Date(new Date(row.settleAt).getTime() + 60000);
    const out = await ads().settle(later);
    const after = await db().PromoJoin.findByPk(row.id);
    step(`3. Проверка через ${earn.holdHours} ч: ${stays ? 'остался' : 'ушёл'}`, { 'Статус': after.status, 'Площадке': after.status === 'settled' ? `${fmt(after.payout)} ${market === 'paid' ? 'DARK Coins' : 'кредита'}` : '0', 'Рекламодателю': after.status === 'refunded' ? 'вернули всё' : 'не возвращается', 'Заодно рассчитано других ожидающих': out.settled + out.refunded - 1 });
    const now2 = await money();
    step('Стало бы', Object.fromEntries(Object.keys(before).map((k) => [k, `${before[k]} → ${now2[k]}`])));
  },

  /** The cluster of servers: a ban, an unban, the shared quarantine and a linked role go round three servers once. */
  async cluster_sync(p, actorId) {
    const cl = require('./clusters');
    const ownerId = String(actorId);
    const S = [['990000000000000701', 'Главный'], ['990000000000000702', 'Второй'], ['990000000000000703', 'Третий']];
    const VIP = '990000000000000711'; const OPEN = '990000000000000712'; const MOD = '990000000000000713';
    const U = '990000000000000721'; // a test member who is on all three servers
    const cguilds = new Map();
    const client = { guilds: { cache: cguilds }, user: { id: '990000000000000700' } };
    const said = []; // what Discord would have been asked to do
    const make = (id, name) => {
      const bans = new Map(); const people = new Map();
      const g = { id, name, ownerId, client,
        roles: { cache: new Map() },
        members: { me: { permissions: { has: () => true } },
          fetch: async (q) => { if (q && typeof q === 'object') return new Map(people); const m = people.get(String(q)); if (!m) throw new Error('Unknown Member'); return m; } },
        bans: { cache: bans,
          fetch: async ({ user }) => { const b = bans.get(user); if (!b) throw new Error('Unknown Ban'); return b; },
          create: async (user, { reason }) => { bans.set(user, { user: { id: user }, reason }); said.push(`бан ${user} на «${name}»`); await cl.onBanChange('ban', { guild: g, user: { id: user } }); },
          remove: async (user) => { bans.delete(user); said.push(`разбан ${user} на «${name}»`); await cl.onBanChange('unban', { guild: g, user: { id: user } }); } },
        people };
      cguilds.set(id, g); return g;
    };
    for (const [id, name] of S) make(id, name);
    const [A, B, C] = S.map(([id]) => cguilds.get(id));
    const person = (g, id, roles = []) => {
      const set = new Set(roles);
      const m = { id, user: { id, bot: false }, guild: g, client, partial: false,
        roles: { cache: { has: (r) => set.has(r) }, add: async (r) => { set.add(r); said.push(`роль ${g.roles.cache.get(r)?.name} → ${id} на «${g.name}»`); }, remove: async (r) => { set.delete(r); said.push(`роль ${g.roles.cache.get(r)?.name} снята у ${id} на «${g.name}»`); } },
        _set: set };
      g.people.set(id, m); return m;
    };
    A.roles.cache.set(VIP, { id: VIP, name: 'VIP', permissions: { bitfield: 0n }, managed: false, editable: true });
    B.roles.cache.set(OPEN, { id: OPEN, name: 'Закрытые каналы', permissions: { bitfield: 0n }, managed: false, editable: true });
    B.roles.cache.set(MOD, { id: MOD, name: 'Модератор', permissions: { bitfield: 1n << 2n }, managed: false, editable: true });
    person(A, U); person(B, U);

    const c = await cl.create({ client, guildId: A.id, userId: ownerId, name: 'Песочница' });
    for (const g of [B, C]) await cl.addNode({ client, clusterId: c.id, guildId: g.id, userId: ownerId });
    await db().ServerCluster.update({ syncBans: true, syncUnbans: true, syncQuarantine: true }, { where: { id: c.id } });
    step('Кластер из трёх серверов', { 'Владелец': ownerId, 'Серверы': S.map(([, n]) => n).join(', '), 'Синхронизация': 'баны, разбаны, карантин' });

    // a ban by a moderator on the main server
    const before = said.length;
    A.bans.cache.set(U, { user: { id: U }, reason: 'спам' });
    const ban = await cl.onBanChange('ban', { guild: A, user: { id: U }, reason: 'спам' });
    const banOk = ban?.ok === 2 && B.bans.cache.has(U) && C.bans.cache.has(U) && said.length - before === 2;
    step('1. Бан на «Главном»', { 'Разослано': ban?.ok, 'Действия Discord': said.slice(before).join('; ') || '—', 'Петля': said.length - before === 2 ? 'нет — эхо со «Второго» и «Третьего» не вернулось' : 'ЕСТЬ' }, banOk);
    const b2 = said.length;
    A.bans.cache.delete(U);
    const unban = await cl.onBanChange('unban', { guild: A, user: { id: U } });
    step('2. Разбан на «Главном»', { 'Разослано': unban?.ok, 'Действия Discord': said.slice(b2).join('; ') || '—' }, unban?.ok === 2 && !B.bans.cache.has(U) && !C.bans.cache.has(U));

    // the shared quarantine: the real sync code, the punishment itself only written down (no role is given in the sandbox)
    const pun = require('./punishments');
    pun.apply = async (g, m, kind, o) => { said.push(`карантин ${m.id} на «${g.name}»`); const row = await db().RolePunishment.create({ guildId: g.id, userId: m.id, kind, roleId: '0', reason: o.reason, active: true }); await cl.onModCase({ guildId: g.id, action: 'quarantine', userId: m.id, duration: o.ms }, client); return { row }; };
    pun.lift = async (g, row) => { said.push(`карантин снят с ${row.userId} на «${g.name}»`); await row.update({ active: false }); await cl.onModCase({ guildId: g.id, action: 'unquarantine', userId: row.userId }, client); return { ok: true }; };
    const q0 = said.length;
    const q = await cl.onModCase({ guildId: A.id, action: 'quarantine', userId: U, duration: 3600000 }, client);
    step('3. Карантин на «Главном» на час', { 'Передан': q?.ok, 'Пропущено (участника нет на сервере)': q?.skipped, 'Действия': said.slice(q0).join('; ') || '—' }, q?.ok === 1 && q?.skipped === 1 && said.length - q0 === 1);
    const q1 = said.length;
    const lift = await cl.onModCase({ guildId: A.id, action: 'unquarantine', userId: U }, client);
    step('4. Карантин снят на «Главном»', { 'Передано': lift?.ok, 'Действия': said.slice(q1).join('; ') || '—' }, lift?.ok === 1);

    // linked roles
    try { await cl.setLinks({ client, clusterId: c.id, userId: ownerId, links: [{ fromGuild: A.id, fromRole: VIP, toGuild: B.id, toRole: MOD }] }); step('5. Связь VIP → «Модератор»', { 'Итог': 'ПРИНЯТА — так быть не должно' }, false); } catch (e) { step('5. Связь VIP → «Модератор»', { 'Отказ': e.message }); }
    await cl.setLinks({ client, clusterId: c.id, userId: ownerId, links: [{ fromGuild: A.id, fromRole: VIP, toGuild: B.id, toRole: OPEN }] });
    const r0 = said.length;
    const oldM = A.people.get(U); const newM = person(A, U, [VIP]);
    await cl.onMemberUpdate(oldM, newM);
    const got = B.people.get(U)._set.has(OPEN);
    await cl.onMemberUpdate(newM, person(A, U, []));
    step('6. VIP выдан и снят на «Главном»', { 'Действия': said.slice(r0).join('; ') || '—' }, got && !B.people.get(U)._set.has(OPEN));
    const log = cl.logOf(await db().ServerCluster.findByPk(c.id));
    step('Журнал кластера', Object.fromEntries(log.map((x, i) => [`${i + 1}. ${x.kind}`, `успешно ${x.ok}, ошибок ${x.failed}, пропущено ${x.skipped}`])), log.length === 4);
  }
};

process.on('message', async (msg) => {
  let out;
  try { out = await main(msg); } catch (e) { out = { ok: false, error: String(e.message || e).slice(0, 500), steps, sent: [] }; }
  try { await db().sequelize.close(); } catch { /* the parent waits for exit before cleanup */ }
  process.send(out, () => process.exit(0));
});
module.exports = { SCENARIOS };
