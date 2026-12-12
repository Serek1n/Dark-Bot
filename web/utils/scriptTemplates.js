// «Свои команды» → «Код»: ready examples to start from. Each one is a working script; role and channel IDs are asked
// for in the code with a clear placeholder that the test run reports.
const T = (key, title, trigger, word, code) => ({ key, title, trigger, word, code: code.trim() });

module.exports = [
  T('dice', 'Кубик и монетка', 'command', 'кубик, монетка', `
// !кубик — число от 1 до 6, !кубик 20 — от 1 до 20; !монетка — орёл или решка
if (event.command === 'монетка') return reply(pick(['🪙 Орёл', '🪙 Решка']));
const sides = Math.min(1000, Math.max(2, Number(event.args[0]) || 6));
reply(\`🎲 \${event.user.displayName} бросает d\${sides}: **\${random(1, sides)}**\`);
`),
  T('cookies', 'Печеньки друг другу', 'command', 'печенька', `
// !печенька @участник — дать печеньку; !печенька — посмотреть свои
const to = event.message.mentions.users[0];
if (!to) return reply(\`🍪 У тебя \${store.get('cookies:' + event.user.id, 0)} печенек\`);
if (to === event.user.id) return reply('Себе нельзя 🙂');
const n = store.add('cookies:' + to, 1);
reply(\`🍪 <@\${event.user.id}> угощает <@\${to}> печенькой! Теперь у него \${n}.\`);
`),
  T('roles', 'Роли по кнопкам', 'command', 'роли', `
// !роли — сообщение с кнопками; нажатие выдаёт роль или снимает её.
// Впишите ID своих ролей (ПКМ по роли → «Копировать ID») вместо нулей.
const ROLES = { games: '000000000000000000', news: '000000000000000000' };
if (event.type === 'button') {
  const role = ROLES[event.button.id];
  if (!role) return;
  if (event.user.roles.includes(role)) { removeRole(role); reply({ content: 'Роль снята', ephemeral: true }); }
  else { addRole(role); reply({ content: 'Роль выдана', ephemeral: true }); }
  return;
}
reply({
  embed: { title: 'Выберите роли', description: 'Нажмите ещё раз, чтобы снять', color: '#9a93ff' },
  buttons: [{ label: '🎮 Игры', id: 'games', style: 'primary' }, { label: '📰 Новости', id: 'news' }]
});
`),
  T('welcome', 'Приветствие новичка', 'join', '', `
// Срабатывает, когда участник зашёл. Канал выберите в поле «Канал» выше.
const n = store.add('joined', 1);
reply({
  embed: {
    title: 'Добро пожаловать!',
    description: \`Привет, <@\${event.user.id}>! Ты \${event.guild.memberCount}-й участник «\${event.guild.name}».\`,
    thumbnail: event.user.avatar, color: '#57f287', footer: 'Всего встретили: ' + n
  }
});
`),
  T('guess', 'Угадай число', 'command', 'угадай', `
// !угадай — загадать число 1–100; !угадай 42 — попытка. Одно число на сервер.
const secret = store.get('guess:secret');
const n = Number(event.args[0]);
if (!secret || !n) {
  if (!secret) store.set('guess:secret', random(1, 100));
  return reply('🤔 Я загадал число от 1 до 100. Пиши !угадай <число>');
}
if (n === secret) {
  store.delete('guess:secret');
  const wins = store.add('guess:wins:' + event.user.id, 1);
  return reply(\`🎉 <@\${event.user.id}> угадал — это \${secret}! Побед: \${wins}\`);
}
reply(n < secret ? 'Больше ⬆️' : 'Меньше ⬇️');
`),
  T('keyword', 'Ответ на слово в чате', 'message', '', `
// Срабатывает на каждое сообщение (можно выбрать один канал). Здесь — ответ на «спасибо».
const text = event.message.content.toLowerCase();
if (!/\\bспасибо\\b/.test(text)) return;
const n = store.add('thanks:' + event.user.id, 1);
react('💜');
if (n % 10 === 0) reply(\`<@\${event.user.id}> сказал «спасибо» уже \${n} раз — вежливость уровня бог!\`);
`),
  T('timer', 'Сообщение по таймеру', 'timer', '60', `
// Раз в N минут (поле «Каждые, минут») пишет в выбранный канал. Здесь — совет дня по очереди.
const tips = ['Пейте воду 💧', 'Сделайте перерыв от экрана 👀', 'Загляните в #правила 📜'];
const i = store.add('tip', 1) % tips.length;
reply({ embed: { title: 'Совет', description: tips[i], color: '#fee75c' } });
`)
];
