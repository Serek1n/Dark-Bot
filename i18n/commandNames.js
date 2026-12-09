// Russian names of the commands: each command, subcommand and option gets a Russian name (name_localizations.ru), so a
// member whose Discord is in Russian sees only /баланс, the others only /balance — one set each, never both. Discord
// sends the English names back whatever the member typed, so the commands themselves know only the English ones.
// Context menus (Profile, Ban picture…) get Russian names the same way.
// Discord's rules for a name: lowercase, 1–32 letters, digits, «-» or «_».

const COMMANDS = {
  deal: 'сделка', balance: 'баланс', daily: 'ежедневно', pay: 'перевод', gift: 'подарок', quests: 'задания', shop: 'магазин',
  work: 'работа', dice: 'кубик', coinflip: 'монетка', '8ball': 'шар', rps: 'камень-ножницы-бумага', tictactoe: 'крестики-нолики',
  blackjack: 'блэкджек', gamestats: 'статистика-игр', achievements: 'достижения', level: 'уровень', profile: 'профиль', top: 'топ',
  calc: 'калькулятор', appeal: 'апелляция', lockdown: 'тревога', mod: 'модерация', report: 'жалоба', temprole: 'временная-роль',
  play: 'играть', repeat: 'повтор', playlist: 'плейлист', diagnostics: 'диагностика', giveaway: 'розыгрыш', help: 'помощь',
  userinfo: 'участник', serverinfo: 'сервер', platform: 'платформа', poll: 'опрос', remind: 'напомнить', setup: 'настройка',
  stats: 'статистика', ticket: 'тикет', vote: 'голос-за-сервер', webhook: 'вебхук', voice: 'комната'
};

const SUBCOMMANDS = {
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
  region: 'регион', bitrate: 'битрейт', transfer: 'передать', claim: 'забрать'
};

const OPTIONS = {
  user: 'участник', amount: 'сумма', what: 'за-что', currency: 'валюта', code: 'код', sides: 'граней', count: 'количество',
  opponent: 'соперник', bet: 'ставка', side: 'сторона', question: 'вопрос', choice: 'выбор', achievement: 'достижение',
  rating: 'рейтинг', level: 'уровень', action: 'действие', mode: 'режим', reason: 'причина', minutes: 'минуты',
  invites: 'приглашения', points: 'баллы', preset: 'шаблон', silent: 'тихо', number: 'номер', duration: 'срок',
  delete_days: 'удалить-за-дни', id: 'id', bots: 'боты', contains: 'содержит', links: 'ссылки', attachments: 'вложения',
  text: 'текст', seconds: 'секунды', channel: 'канал', kind: 'вид', category: 'категория', role: 'роль', dm: 'в-лс',
  query: 'запрос', name: 'название', page: 'страница', new_name: 'новое-название', from: 'откуда', to: 'куда',
  shuffle: 'перемешать', url: 'ссылка', off: 'выключить', prize: 'приз', winners: 'победители', reward: 'награда',
  reward_amount: 'сумма-награды', reward_role: 'роль-награда', reward_time: 'время-награды', options: 'варианты',
  single: 'один-ответ', anonymous: 'анонимно', time: 'время', profile: 'профиль', channels: 'каналы', days: 'дни',
  avatar: 'аватар', frame: 'рамка', title: 'заголовок', username: 'имя', avatar_url: 'ссылка-на-аватар', region: 'регион', kbps: 'кбит'
};
// where the general word does not fit: «command.sub.option» or «command.option»
const OVERRIDES = { 'level.add.amount': 'количество', 'level.remove.amount': 'количество', 'level.set.amount': 'количество', 'voice.limit.count': 'мест' };

const CONTEXT_MENUS = {
  Profile: 'Профиль', 'Allow picture': 'Разрешить картинку', 'Ban picture': 'Запретить картинку',
  'Report message': 'Пожаловаться на сообщение', 'Report member': 'Пожаловаться на участника'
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

module.exports = { COMMANDS, SUBCOMMANDS, OPTIONS, CONTEXT_MENUS, russianCopy, localizeNames, localizeMenu, problems };
