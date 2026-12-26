// «Скрытые функции» of the platform's owners (/platform?tab=lab):
//   features() — what ordinary people don't see or what is switched by keys and settings, with its state now;
//   «Смотреть как» — web/middleware/viewAs.js shows pages as a guest, without Support Pack, with it or as Support Alumni;
//   run() — the sandbox: a scenario of real functions in a child process (labRunner.js) on a copy of the database made
//   by SQLite's VACUUM INTO. The copy gets a fake Discord client and a fake Platega, and it is deleted after the run, so
//   nothing real changes: no wallet, no order, no message. One run at a time, at most RUN_MS long.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { fork } = require('child_process');

class LabError extends Error {}
const db = () => require('../../db');
const coins = () => require('./darkCoins');

const RUN_MS = 60 * 1000;
const KEEP = 20; // reports kept in memory for the page
const DIR = () => path.join(path.dirname(path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/dark.sqlite')), 'lab');

const SCENARIOS = {
  pay: { title: 'Оплата в рублях (Platega)', desc: 'Тариф → «Оплатить» → ответ Platega: успех, отмена, другая сумма или возврат через банк. Сколько монет или месяцев Support Pack пришло бы.', params: ['userId', 'pkg', 'outcome'] },
  sp_coins: { title: 'Support Pack за DARK Coins', desc: 'Можно ли продлить за монеты, сколько спишется, до какого числа продлится.', params: ['userId', 'topUp'] },
  sp_end: { title: 'Окончание Support Pack', desc: 'Что остаётся у серверов человека сразу после окончания, через 89 и через 91 день (урезание).', params: ['userId'] },
  ads_round: { title: 'Подборка обмена рекламой', desc: 'Кого площадка может показать на каждом рынке, с каким шансом, и какое сообщение бот отправил бы в канал.', params: ['hostGuildId'] },
  ads_join: { title: 'Переход по рекламе и расчёт', desc: 'Нажатие «Присоединиться» → вход → проверка через время ожидания: оплата площадке или возврат рекламодателю.', params: ['hostGuildId', 'targetGuildId', 'market', 'stays', 'userId'] },
  cluster_sync: { title: 'Кластер серверов', desc: 'Три тестовых сервера: бан, разбан, общий карантин и связанная роль проходят по кластеру один раз, без петли; роль с правами модерации не связывается.', params: [] }
};

const reports = new Map(); // id → { id, at, actorId, scenario, params, ok, steps, sent, error, ms }
let busy = false;

function clean(params = {}) {
  const out = {};
  const id = (v) => (/^\d{15,25}$/.test(String(v || '').trim()) ? String(v).trim() : '');
  out.userId = id(params.userId);
  out.hostGuildId = id(params.hostGuildId);
  out.targetGuildId = id(params.targetGuildId);
  out.pkg = /^[a-z_]{1,12}$/.test(String(params.pkg || '')) ? String(params.pkg) : 'sp_month';
  out.outcome = ['paid', 'canceled', 'mismatch', 'chargeback'].includes(params.outcome) ? params.outcome : 'paid';
  out.market = params.market === 'free' ? 'free' : 'paid';
  out.stays = params.stays === 'no' ? 'no' : 'yes';
  out.topUp = params.topUp === 'on' ? 'on' : '';
  return out;
}

/** Runs a scenario on a copy of the database. Returns the report (also kept for the page by its id). */
async function run(actorId, scenario, params) {
  if (!coins().isPlatformOwner(actorId)) throw new LabError('Это может только владелец платформы.');
  if (!SCENARIOS[scenario]) throw new LabError('Нет такого сценария.');
  if (busy) throw new LabError('Песочница занята другим запуском — подождите несколько секунд.');
  busy = true;
  const started = Date.now();
  const dir = DIR();
  const file = path.join(dir, `lab-${crypto.randomBytes(6).toString('hex')}.sqlite`);
  const p = clean(params);
  let out;
  try {
    fs.mkdirSync(dir, { recursive: true });
    await db().sequelize.query('VACUUM INTO ?', { replacements: [file] }); // a consistent copy, the live database is not locked for long
    out = await new Promise((resolve) => {
      const env = { ...process.env, DATABASE_PATH: file, DARK_LAB: '1', DISCORD_TOKEN: '', TELEGRAM_BOT_TOKEN: '', PLATEGA_MERCHANT_ID: 'lab', PLATEGA_SECRET: 'lab', PLATEGA_API_URL: 'https://platega.invalid', DB_BACKUP: 'off' };
      if (!/^https:\/\//.test(String(env.WEB_BASE_URL || ''))) env.WEB_BASE_URL = 'https://darkbot.example';
      const child = fork(path.join(__dirname, 'labRunner.js'), [], { env, silent: true });
      const failed = (error) => ({ ok: false, error, steps: [], sent: [] });
      let result;
      let timedOut = false;
      child.stdout?.resume();
      child.stderr?.resume();
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, RUN_MS);
      child.once('message', (message) => { result = message; });
      child.on('error', () => { result ||= failed('Не удалось запустить процесс песочницы.'); });
      child.once('close', (code) => {
        clearTimeout(timer);
        resolve(timedOut ? failed(`Сценарий не уложился в ${RUN_MS / 1000} с.`) : result || failed(`Процесс песочницы завершился (код ${code}).`));
      });
      child.send({ scenario, params: p, actorId: String(actorId) }, (err) => {
        if (err) { result = failed('Не удалось передать сценарий в процесс песочницы.'); child.kill('SIGKILL'); }
      });
    });
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      try { fs.rmSync(file + suffix, { force: true }); }
      catch (err) { require('../utils/logger').warn(`Lab database cleanup failed: ${err.code || err.name}`); }
    }
    busy = false;
  }
  const id = crypto.randomBytes(6).toString('hex');
  const report = { id, at: new Date(), actorId: String(actorId), scenario, title: SCENARIOS[scenario].title, params: p, ms: Date.now() - started, ...out };
  reports.set(id, report);
  while (reports.size > KEEP) reports.delete(reports.keys().next().value);
  return report;
}
const report = (id) => reports.get(String(id || '')) || null;
const recent = () => [...reports.values()].reverse();

/** The hidden parts of the platform and their state now. */
async function features() {
  const sp = require('./supportPack'); const rub = require('./rubShop');
  const shop = require('./telegramShop'); const cm = require('./communities');
  const { SupportPack, PromoPlan, PromoJoin, SpTag, SpTagLink, ServerCluster, ClusterNode } = db();
  const { Op } = require('sequelize');
  const now = new Date();
  const [spActive, spAll, s, plans, waiting, plat, spPlus, tagsOk, tagsWait, tagLinks, clusters, clusterNodes] = await Promise.all([
    SupportPack.count({ where: { until: { [Op.gt]: now } } }), SupportPack.count(), sp.settings(),
    PromoPlan.findAll({ attributes: ['tariff', 'modes', 'markup', 'bid'], raw: true }), PromoJoin.count({ where: { status: 'joined' } }), cm.platform(),
    SupportPack.count({ where: { until: { [Op.gt]: now }, plusUntil: { [Op.gt]: now } } }), SpTag.count({ where: { status: 'approved' } }), SpTag.count({ where: { status: 'pending' } }), SpTagLink.count(),
    ServerCluster.count(), ClusterNode.count()
  ]);
  const by = (k) => plans.filter((x) => x.tariff === k).length;
  const off = (name) => String(process.env[name] || '').trim().toLowerCase() === 'off';
  const site = String(process.env.WEB_BASE_URL || '');
  const demo = String(process.env.DEMO_LOGIN_KEY || '');
  return [
    { key: 'sp', name: 'Support Pack', who: 'Владельцы серверов с подпиской; значок — всем на карточке сервера', on: true, state: `действует у ${spActive}, Support Alumni — ${spAll - spActive}; ${s.rubMonth} ₽ / мес, ${s.rubYear} ₽ / год, ${s.coinMonth} DARK Coins`, view: ['none', 'active', 'plus', 'alumni'], lab: ['pay', 'sp_coins', 'sp_end'], link: '/support-pack' },
    { key: 'spplus', name: 'Support Pack+: наценка на показы, ставки и аукцион', who: 'Владельцы с Support Pack+ (наценка); ставки и аукцион — с Support Pack', on: true, state: `Support Pack+ у ${spPlus}; ${s.rubPlusMonth} ₽ / мес, ${s.rubPlusYear} ₽ / год, ${s.coinPlusMonth} DARK Coins; с наценкой ${plans.filter((x) => x.markup > 0).length}, со ставкой ${plans.filter((x) => x.bid > 0).length}`, view: ['active', 'plus'], lab: ['ads_round'], link: '/support-pack' },
    { key: 'sptags', name: 'SP-теги', who: 'Серверы владельцев с Support Pack; голос — у Support Pack+', on: true, state: `принято ${tagsOk}, ждут проверки ${tagsWait}, на серверах ${tagLinks}`, view: ['none', 'active', 'plus'], link: '/support-pack/tags' },
    { key: 'sptariffs', name: 'Тарифы «Партнёр» и «Витрина», тонкая настройка рынков', who: 'Только серверы владельцев с Support Pack', on: true, state: `«Партнёр» — ${by('partner')}, «Витрина» — ${by('showcase')}, с тонкой настройкой — ${plans.filter((x) => x.modes).length}`, view: ['none', 'active', 'plus', 'alumni'], lab: ['ads_round', 'sp_end'] },
    { key: 'ads', name: 'Обмен рекламой', who: 'Серверы, опубликованные в каталоге', on: true, state: `планов ${plans.length}: «Обмен» ${by('exchange')}, «Стандарт» ${by('standard')}, выключено ${by('off')}; ждут проверки ${waiting}`, lab: ['ads_round', 'ads_join'] },
    { key: 'platega', name: 'Оплата в рублях (Platega)', who: 'Все вошедшие: кошелёк и Support Pack', on: rub.enabled() && site.startsWith('https://'), state: rub.enabled() ? (site.startsWith('https://') ? 'ключи заданы, оплата работает' : 'ключи заданы, но у сайта нет https — показывается заглушка') : 'ключей нет — кнопка «Оплатить» показывает заглушку', lab: ['pay'], link: '/platform?tab=payments' },
    { key: 'cluster', name: 'Кластеры серверов', who: 'Владельцы нескольких серверов: до 3 бесплатно, до 10 с Support Pack', on: true, state: `кластеров ${clusters}, серверов в них ${clusterNodes}`, lab: ['cluster_sync'] },
    { key: 'stars', name: 'Telegram Stars', who: 'Все вошедшие, в кошельке', on: shop.enabled(), state: shop.enabled() ? 'включено' : 'выключено (TELEGRAM_STARS_ENABLED / TELEGRAM_BOT_TOKEN)' },
    { key: 'demo', name: 'Тестовый вход для модераторов Platega', who: 'Тот, у кого есть ссылка /auth/demo/<ключ>', on: demo.length >= 24, state: demo.length >= 24 ? 'включён (DEMO_LOGIN_KEY задан)' : 'выключен: DEMO_LOGIN_KEY не задан или короче 24 символов' },
    { key: 'premod', name: 'Предмодерация каталога', who: 'Новые карточки ждут решения владельцев платформы', on: Boolean(plat.premoderation), state: plat.premoderation ? 'включена' : 'выключена — карточки публикуются сразу', link: '/platform?tab=settings' },
    { key: 'imgai', name: 'ИИ-модерация картинок', who: 'Серверы, включившие её в автомодерации', on: !off('IMAGE_MOD_VIT') || !off('IMAGE_MOD_CLIP') || !off('IMAGE_MOD_OCR'), state: [['ViT', 'IMAGE_MOD_VIT'], ['CLIP', 'IMAGE_MOD_CLIP'], ['OCR', 'IMAGE_MOD_OCR'], ['ключевые точки', 'IMAGE_BAN_KEYPOINTS']].map(([n, k]) => `${n}: ${off(k) ? 'запрещено' : 'разрешено'}`).join(', ') }
  ];
}

const VIEWS = { guest: 'Гость (не вошёл)', none: 'Без Support Pack', active: 'С Support Pack', plus: 'С Support Pack+', alumni: 'Support Alumni' };

module.exports = { LabError, SCENARIOS, VIEWS, RUN_MS, run, report, recent, features, _clean: clean };
