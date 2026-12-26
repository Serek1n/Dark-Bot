// Russian names of the commands. Each server chooses in the panel («Язык команд»): auto — each command, subcommand and
// option gets a Russian name (name_localizations.ru), so a member whose Discord is in Russian sees only /баланс, the
// others only /balance, and Discord sends the English names back; ru or en — everyone on the server sees one language
// (russianBase / englishBase), and Russian names that come back are turned into the English ones before the command runs
// (normalize), so the commands themselves know only the English names. Context menus (Profile, Ban picture…) too.
// Discord's rules for a name: lowercase, 1–32 letters, digits, «-» or «_».

const COMMANDS = {
  deal: 'сделка', balance: 'баланс', daily: 'ежедневно', pay: 'перевод', gift: 'подарок', quests: 'задания', shop: 'магазин',
  work: 'работа', dice: 'кубик', coinflip: 'монетка', '8ball': 'шар', rps: 'камень-ножницы-бумага', tictactoe: 'крестики-нолики',
  blackjack: 'блэкджек', gamestats: 'статистика-игр', achievements: 'достижения', level: 'уровень', profile: 'профиль', top: 'топ',
  calc: 'калькулятор', appeal: 'апелляция', lockdown: 'изоляция', mod: 'модерация', report: 'жалоба', temprole: 'временная-роль',
  play: 'играть', repeat: 'повтор', playlist: 'плейлист', diagnostics: 'диагностика', giveaway: 'розыгрыш', help: 'помощь', assistant: 'помощник',
  userinfo: 'участник', serverinfo: 'сервер', platform: 'платформа', poll: 'опрос', remind: 'напомнить', setup: 'настройка',
  stats: 'статистика', space: 'пространство', stage: 'сцена', lfg: 'сбор', queue: 'очередь', tournament: 'турнир', wiki: 'вики', meet: 'встреча', board: 'доска', passport: 'паспорт', kudos: 'благодарность', auction: 'аукцион', bounty: 'заказ', ticket: 'тикет', vote: 'голос-за-сервер', webhook: 'вебхук', voice: 'комната',
  history: 'история', verdict: 'вердикт'
};

const SUBCOMMANDS = {
  reward: 'награда', editor: 'редактор', notes: 'конспект', privacy: 'приватность', breakout: 'группы', gather: 'собрать', focus: 'фокус', 'focus-stop': 'фокус-стоп', ask: 'спросить', questions: 'вопросы',
  create: 'создать', redeem: 'активировать', list: 'список', all: 'все', grant: 'выдать', revoke: 'отнять', add: 'добавить',
  remove: 'убрать', set: 'установить', warn: 'предупреждение', unwarn: 'снять-предупреждение', warnings: 'предупреждения',
  clearwarns: 'очистить-предупреждения', mute: 'мьют', unmute: 'снять-мьют', kick: 'кик', ban: 'бан', unban: 'разбан',
  clear: 'очистить', note: 'заметка', case: 'дело', history: 'история', reason: 'причина', slowmode: 'медленный-режим',
  lock: 'закрыть', unlock: 'открыть', rolemute: 'мьют-ролью', unrolemute: 'снять-мьют-ролью', quarantine: 'карантин',
  unquarantine: 'снять-карантин', restrict: 'ограничить', unrestrict: 'снять-ограничение', casenote: 'заметка-к-делу',
  duration: 'срок', give: 'выдать', extend: 'продлить', show: 'показать', rename: 'переименовать', delete: 'удалить',
  move: 'переместить', play: 'включить', save: 'сохранить', import: 'импорт', share: 'поделиться', copy: 'копировать',
  start: 'начать', end: 'завершить', reroll: 'перевыбрать', cancel: 'отменить', panel: 'панель', close: 'закрыть', send: 'отправить',
  info: 'инфо', name: 'название', limit: 'лимит', access: 'доступ', trust: 'доверять', untrust: 'снять-доверие', invite: 'пригласить',
  region: 'регион', bitrate: 'битрейт', transfer: 'передать', claim: 'забрать', view: 'вид',
  macro: 'ответ', assign: 'назначить', card: 'карточка', setup: 'подготовить', top: 'топ', user: 'участник'
};

const OPTIONS = {
  article: 'статья', voters: 'кто-голосует', min_days: 'дней-на-сервере', weighted: 'с-весом', delegation: 'передача-голоса', credits: 'кредиты', public: 'всем', step: 'шаг', forum: 'форум',
  slots: 'места', host_role: 'роль-ведущих', team_size: 'игроков-в-команде', max_teams: 'мест', judge_role: 'роль-судей', work_minutes: 'минут-работы', break_minutes: 'минут-перерыва', rounds: 'кругов', silence: 'тишина',
  user: 'участник', amount: 'сумма', what: 'за-что', currency: 'валюта', code: 'код', sides: 'граней', count: 'количество',
  opponent: 'соперник', bet: 'ставка', side: 'сторона', question: 'вопрос', choice: 'выбор', achievement: 'достижение',
  layout: 'разметка', target: 'кому', search: 'поиск', rating: 'рейтинг', level: 'уровень', action: 'действие', mode: 'режим', reason: 'причина', minutes: 'минуты',
  invites: 'приглашения', points: 'баллы', preset: 'шаблон', silent: 'тихо', number: 'номер', duration: 'срок',
  delete_days: 'удалить-за-дни', id: 'id', bots: 'боты', contains: 'содержит', links: 'ссылки', attachments: 'вложения',
  text: 'текст', seconds: 'секунды', channel: 'канал', kind: 'вид', category: 'категория', role: 'роль', dm: 'в-лс',
  query: 'запрос', name: 'название', page: 'страница', new_name: 'новое-название', from: 'откуда', to: 'куда',
  shuffle: 'перемешать', url: 'ссылка', off: 'выключить', prize: 'приз', winners: 'победители', reward: 'награда',
  reward_amount: 'сумма-награды', reward_role: 'роль-награда', reward_time: 'время-награды', options: 'варианты',
  single: 'один-ответ', anonymous: 'анонимно', time: 'время', profile: 'профиль', channels: 'каналы', days: 'дни',
  avatar: 'аватар', frame: 'рамка', title: 'заголовок', username: 'имя', avatar_url: 'ссылка-на-аватар', region: 'регион', kbps: 'кбит',
  order: 'порядок', style: 'вид-записи', period: 'период', summary: 'сводка', kinds: 'какие-записи', reset: 'сбросить'
};
// where the general word does not fit: «command.sub.option» or «command.option»
const OVERRIDES = { 'lfg.title': 'название', 'lfg.minutes': 'через-минут', 'voice.breakout.count': 'групп', 'level.add.amount': 'количество', 'level.remove.amount': 'количество', 'level.set.amount': 'количество', 'voice.limit.count': 'мест', 'history.view.limit': 'сколько-записей', 'auction.create.title': 'лот', 'auction.create.start': 'стартовая-цена', 'auction.create.hours': 'часов', 'auction.create.description': 'описание', 'auction.create.note': 'что-получит', 'auction.create.days': 'дней-роли', 'meet.create.title': 'что', 'meet.create.from': 'с-часа', 'meet.create.to': 'до-часа', 'meet.create.start': 'с-даты', 'board.card.title': 'задача', 'bounty.create.title': 'что-сделать', 'bounty.create.description': 'подробности', 'bounty.create.days': 'срок-дней' };

const CONTEXT_MENUS = {
  Profile: 'Профиль', 'Allow picture': 'Разрешить картинку', 'Ban picture': 'Запретить картинку',
  'Report message': 'Пожаловаться на сообщение', 'Report member': 'Пожаловаться на участника',
  'Shared verdict': 'Общий вердикт', 'Mark helpful': 'Отметить пользу'
};

const NAME = /^[-_\p{L}\p{N}]{1,32}$/u;
const isGroup = (o) => o.type === 1 || o.type === 2;

/** The Russian name of one part of a command. path: [command, sub?, option]. */
function ruOf(path, en, kind) {
  const over = OVERRIDES[[...path, en].join('.')];
  if (over) return over;
  return (kind === 'cmd' ? COMMANDS : kind === 'sub' ? SUBCOMMANDS : OPTIONS)[en] || null;
}

/** The command as a Russian client sees it (all names Russian), or null when it has no Russian name — for the checks. */
function russianCopy(json) {
  if (json.type && json.type !== 1) return null;
  const name = COMMANDS[json.name];
  if (!name) return null;
  const copy = JSON.parse(JSON.stringify(json));
  copy.name = name;
  delete copy.name_localizations;
  const walk = (options, path) => (options || []).forEach((o) => {
    const ru = ruOf(path, o.name, isGroup(o) ? 'sub' : 'opt');
    const next = [...path, o.name];
    if (ru) o.name = ru;
    walk(o.options, next);
  });
  walk(copy.options, [json.name]);
  return copy;
}

/** A command with Russian names for Russian clients on it, its subcommands and options (the English ones stay the names). */
function localizeNames(json) {
  const out = JSON.parse(JSON.stringify(json));
  if (out.type === 2 || out.type === 3) return localizeMenu(out);
  const add = (o, ru) => { if (ru) o.name_localizations = { ...(o.name_localizations || {}), ru }; };
  add(out, COMMANDS[json.name]);
  const walk = (options, path) => (options || []).forEach((o) => {
    add(o, ruOf(path, o.name, isGroup(o) ? 'sub' : 'opt'));
    walk(o.options, [...path, o.name]);
  });
  walk(out.options, [json.name]);
  return out;
}

/** Context menus: a Russian name for Russian clients (the English one stays the name). */
function localizeMenu(json) {
  const ru = CONTEXT_MENUS[json.name];
  if (!ru || (json.type !== 2 && json.type !== 3)) return json;
  return { ...json, name_localizations: { ...(json.name_localizations || {}), ru } };
}

// Russian name → English, per command: { en, names: Map(«ru path» → en name) }. Used on servers whose commands are
// registered with Russian names (the «Язык команд» setting): Discord then sends the Russian names in the interaction.
let reverse = null;
function reverseOf(commands) {
  const out = new Map();
  for (const c of commands) {
    const json = typeof c.data?.toJSON === 'function' ? c.data.toJSON() : c;
    if (json.type === 2 || json.type === 3) { if (CONTEXT_MENUS[json.name]) out.set(CONTEXT_MENUS[json.name], { en: json.name, names: new Map() }); continue; }
    const copy = russianCopy(json);
    if (!copy) continue;
    const names = new Map();
    const walk = (en, ru, path) => (en || []).forEach((o, i) => { names.set([...path, ru[i].name].join('.'), o.name); walk(o.options, ru[i].options, [...path, ru[i].name]); });
    walk(json.options, copy.options, []);
    out.set(copy.name, { en: json.name, names });
  }
  return out;
}

/**
 * The command came with Russian names: the interaction gets the English ones back (command, subcommands, options), so
 * the command reads interaction.options.getUser('user') as always. Returns true when something was renamed.
 */
function normalize(interaction, commands) {
  if (!interaction?.commandName || !/[^\x20-\x7e]/.test(interaction.commandName)) return false;
  reverse = reverse || reverseOf([...commands.values()]);
  const r = reverse.get(interaction.commandName);
  if (!r) return false;
  interaction.commandName = r.en;
  if (typeof interaction.isContextMenuCommand === 'function' && interaction.isContextMenuCommand()) return true;
  const rename = (list, path) => (list || []).map((o) => {
    const key = [...path, o.name].join('.');
    return { ...o, name: r.names.get(key) || o.name, ...(o.options ? { options: rename(o.options, [...path, o.name]) } : {}) };
  });
  const { CommandInteractionOptionResolver } = require('discord.js');
  const data = rename(interaction.options?.data, []);
  interaction.options = new CommandInteractionOptionResolver(interaction.client, data, interaction.options?.resolved);
  return true;
}
const resetReverse = () => { reverse = null; };

/** The command with Russian names for everyone (a server whose command language is Russian). */
function russianBase(json) {
  if (json.type === 2 || json.type === 3) {
    const out = { ...json, name: CONTEXT_MENUS[json.name] || json.name };
    delete out.name_localizations;
    return out;
  }
  const out = russianCopy(json) || JSON.parse(JSON.stringify(json));
  const strip = (o) => { delete o.name_localizations; delete o.description_localizations; (o.choices || []).forEach((c) => delete c.name_localizations); (o.options || []).forEach(strip); };
  strip(out);
  return out;
}

/** The command in English for everyone: the English texts (from localizeCommand's en-US) become the base ones. */
function englishBase(json) {
  const out = JSON.parse(JSON.stringify(json));
  const lift = (o, key, locKey) => { const t = o[locKey]?.['en-US']; if (t) o[key] = t; delete o[locKey]; };
  const walk = (o) => {
    delete o.name_localizations;
    lift(o, 'description', 'description_localizations');
    (o.choices || []).forEach((c) => lift(c, 'name', 'name_localizations'));
    (o.options || []).forEach(walk);
  };
  walk(out);
  return out;
}

/**
 * The «auto» set (and the DM set): English is the base, Russian is the ru locale. Discord shows the base to every locale
 * without its own text, so a Ukrainian, German or Polish Discord sees English names with English descriptions, not
 * English names with Russian descriptions. Takes what localizeNames(localizeCommand(json)) gives.
 */
function englishFirst(json) {
  const out = JSON.parse(JSON.stringify(json));
  const flip = (o, key, locKey) => {
    const en = o[locKey]?.['en-US'];
    if (!en) return;
    const ru = o[key];
    const rest = { ...o[locKey] }; delete rest['en-US']; delete rest['en-GB'];
    o[key] = en;
    o[locKey] = { ...rest, ru };
  };
  const walk = (o) => {
    flip(o, 'description', 'description_localizations');
    (o.choices || []).forEach((c) => flip(c, 'name', 'name_localizations'));
    (o.options || []).forEach(walk);
  };
  walk(out);
  return out;
}

/** Every name valid for Discord, unique on its level? The problems found (for the tests). */
function problems(commands) {
  const out = [];
  const bodies = commands.map((c) => russianCopy(typeof c.data?.toJSON === 'function' ? c.data.toJSON() : c)).filter(Boolean);
  const seen = new Set();
  for (const b of bodies) {
    if (seen.has(b.name)) out.push(`duplicate command ${b.name}`);
    seen.add(b.name);
    const walk = (list, path) => {
      const names = new Set();
      for (const o of list || []) {
        if (!NAME.test(o.name) || o.name !== o.name.toLowerCase()) out.push(`bad name ${[...path, o.name].join(' ')}`);
        if (names.has(o.name)) out.push(`duplicate ${[...path, o.name].join(' ')}`);
        names.add(o.name);
        walk(o.options, [...path, o.name]);
      }
    };
    if (!NAME.test(b.name)) out.push(`bad name ${b.name}`);
    walk(b.options, [b.name]);
  }
  return out;
}

module.exports = { COMMANDS, SUBCOMMANDS, OPTIONS, CONTEXT_MENUS, russianCopy, localizeNames, localizeMenu, russianBase, englishBase, englishFirst, normalize, resetReverse, problems };
