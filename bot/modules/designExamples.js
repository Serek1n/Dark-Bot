// Examples of Dark for the design gallery made with the newer tools (bot/modules/designs.js → OFFICIAL takes them in):
// bot designs whose cards are drawn by the constructor (bot/modules/cardLayout.js) — from its ready templates and from
// layouts of their own — and panel themes that change the build of the panel («Устройство панели», shared/panelShape.js),
// the fonts and the CSS, so that the panel does not look like itself. Pictures: 'asset:<file>' of assets/designs.
const L = require('./cardLayout');

const KINDS = Object.keys(L.KINDS);
const size = (k) => ({ w: L.KINDS[k].w, h: k === 'profile' ? 360 : L.KINDS[k].h });
const T = (o) => ({ type: 'text', font: 'manropeBold', size: 28, color: 'paper', align: 'left', valign: 'top', upper: false, spacing: 0, lineHeight: 120, shadow: 0, shadowColor: 'black', ...o });
// what each card says (the same variables the constructor offers)
const SAY = {
  profile: { top: 'ПРОФИЛЬ', big: '{level}', bigLabel: 'уровень', line: '{xp} / {xpNeeded} XP', foot: '{coins} {coinName} · {messages} сообщений · {voice} в голосе', bar: 'xp' },
  levelUp: { top: '{headline}', big: '{level}', bigLabel: 'новый уровень', line: 'Уровень {oldLevel} → {level}', foot: '{reward}', bar: 'fixed' },
  welcome: { top: '{headline}', big: '№{members}', bigLabel: 'участник', line: 'Добро пожаловать на {server}', foot: 'Загляните в правила и представьтесь', bar: null },
  leave: { top: '{headline}', big: '{members}', bigLabel: 'нас осталось', line: 'Будем рады видеть вас снова', foot: '{server}', bar: null }
};
const each = (make) => Object.fromEntries(KINDS.map((k) => { const { w, h } = size(k); return [k, L.clean({ w, h, items: make(k, w, h, SAY[k]) }, k)]; }));
const fromTemplate = (name) => Object.fromEntries(KINDS.map((k) => [k, L.template(name, k)]));

// «Билет»: a ticket — the stub with the avatar and the big number, a dashed tear line, the body with the name
const ticket = each((k, w, h, s) => {
  const stub = 250; const holes = []; const small = h < 300; const av = h < 300 ? 84 : h < 340 ? 100 : 112;
  for (let y = 26; y < h - 20; y += 22) holes.push({ type: 'box', name: 'Линия отрыва', x: stub - 3, y, w: 6, h: 12, fill: 'bg', radius: 3 });
  return [
    { type: 'box', name: 'Билет', x: 16, y: 16, w: w - 32, h: h - 32, fill: 'panel', stroke: 'accent', strokeW: 2, radius: 22 },
    { type: 'box', name: 'Корешок', x: 16, y: 16, w: stub - 16, h: h - 32, fill: 'accent', fill2: 'accentDeep', angle: 160, radius: 22 },
    { type: 'box', name: 'Вырез сверху', x: stub - 18, y: 4, w: 36, h: 24, fill: 'bg', radius: 18 },
    { type: 'box', name: 'Вырез снизу', x: stub - 18, y: h - 28, w: 36, h: 24, fill: 'bg', radius: 18 },
    ...holes,
    { type: 'avatar', name: 'Аватар', x: Math.round(stub / 2 - av / 2) + 8, y: 36, w: av, h: av, shape: 'circle', ring: 'white', ringW: 4 },
    T({ name: 'Большое число', x: 36, y: 36 + av + 8, w: stub - 56, h: 64, size: 54, font: 'unbounded', color: 'white', align: 'center', text: s.big }),
    T({ name: 'Подпись числа', x: 36, y: 36 + av + 72, w: stub - 56, h: 26, size: 18, font: 'oswald', color: 'white', align: 'center', upper: true, spacing: 3, opacity: 85, text: s.bigLabel }),
    T({ name: 'Строка сверху', x: stub + 40, y: small ? 38 : 44, w: w - stub - 90, h: 28, size: 20, font: 'oswald', color: 'accentLight', upper: true, spacing: 4, text: s.top }),
    T({ name: 'Имя', x: stub + 40, y: small ? 68 : 80, w: w - stub - 90, h: small ? 58 : 66, size: small ? 46 : 52, font: 'russo', text: '{name}' }),
    T({ name: 'Строка', x: stub + 40, y: small ? 130 : 152, w: w - stub - 90, h: 32, size: 24, font: 'manropeBold', color: 'fog', text: s.line }),
    ...(s.bar ? [{ type: 'bar', name: 'Полоса', x: stub + 40, y: small ? 172 : h - 92, w: w - stub - 90, h: 12, value: s.bar, fixed: 100, fill: 'accent', fill2: 'accentLight', track: 'track', radius: 6, segments: 0, gap: 4 }] : []),
    T({ name: 'Строка снизу', x: stub + 40, y: small ? 194 : h - 66, w: w - stub - 90, h: 28, size: 18, font: 'mono', color: 'fog', text: s.foot })
  ];
});

// «Терминал»: a console window — three dots, a title bar and lines of text as if typed
const terminal = each((k, w, h, s) => {
  const cmd = { profile: '$ profile --user', levelUp: '$ level --up', welcome: '$ join', leave: '$ leave' }[k];
  const small = h < 300; const av = small ? 100 : 128;
  return [
    { type: 'box', name: 'Окно', x: 18, y: 18, w: w - 36, h: h - 36, fill: '#0b0f0c', stroke: '#1f3a28', strokeW: 2, radius: 14 },
    { type: 'box', name: 'Полоса заголовка', x: 18, y: 18, w: w - 36, h: 40, fill: '#122017', radius: 14 },
    { type: 'box', name: 'Точка', x: 38, y: 32, w: 13, h: 13, fill: '#ff5f57', radius: 7 },
    { type: 'box', name: 'Точка', x: 58, y: 32, w: 13, h: 13, fill: '#febc2e', radius: 7 },
    { type: 'box', name: 'Точка', x: 78, y: 32, w: 13, h: 13, fill: '#28c840', radius: 7 },
    T({ name: 'Заголовок окна', x: 110, y: 28, w: w - 260, h: 22, size: 16, font: 'mono', color: '#7fbf95', align: 'center', text: 'dark@{server}: ~' }),
    { type: 'avatar', name: 'Аватар', x: w - av - 50, y: small ? 76 : 82, w: av, h: av, shape: 'square', ring: '#39ff88', ringW: 3 },
    T({ name: 'Команда', x: 48, y: small ? 70 : 78, w: w - av - 120, h: 30, size: 22, font: 'mono', color: '#7fbf95', text: `${cmd} {name}` }),
    T({ name: 'Ответ', x: 48, y: small ? 100 : 114, w: w - av - 120, h: small ? 46 : 52, size: small ? 34 : 40, font: 'mono', color: '#39ff88', text: k === 'profile' || k === 'levelUp' ? '> LVL {level}' : `> ${s.big}`, shadow: 14, shadowColor: '#39ff88' }),
    T({ name: 'Строка', x: 48, y: small ? 148 : 172, w: w - av - 120, h: 28, size: 20, font: 'mono', color: '#b6e8c6', text: `> ${s.line}` }),
    ...(s.bar ? [{ type: 'bar', name: 'Полоса', x: 48, y: small ? 186 : h - 96, w: small ? w - av - 120 : w - 120, h: small ? 12 : 16, value: s.bar, fixed: 100, fill: '#39ff88', track: '#173322', radius: 0, segments: 30, gap: 3 }] : []),
    T({ name: 'Строка снизу', x: 48, y: small ? 206 : h - 66, w: w - 120, h: 26, size: 18, font: 'mono', color: '#5f8f6f', text: `# ${s.foot}` })
  ];
});

// «Арена»: an esports card — the avatar inside the XP ring, a slanted stripe, the place in huge figures
const arena = each((k, w, h, s) => {
  const r = Math.min(220, h - 70); const cx = 40; const cy = Math.round((h - r) / 2);
  return [
    { type: 'box', name: 'Полоса', x: Math.round(w * 0.42), y: -40, w: 120, h: h + 80, fill: 'accent', opacity: 18, radius: 0 },
    { type: 'box', name: 'Полоса тонкая', x: Math.round(w * 0.42) + 140, y: -40, w: 18, h: h + 80, fill: 'accent', opacity: 30, radius: 0 },
    { type: 'ring', name: 'Кольцо', x: cx, y: cy, w: r, h: r, value: s.bar === 'xp' ? 'xp' : 'fixed', fixed: 100, fill: 'accent', fill2: 'accentLight', track: 'track', width: 12, start: -90, glow: 18 },
    { type: 'avatar', name: 'Аватар', x: cx + 22, y: cy + 22, w: r - 44, h: r - 44, shape: 'circle' },
    T({ name: 'Строка сверху', x: cx + r + 36, y: cy + 4, w: w - r - 110, h: 26, size: 18, font: 'oswald', color: 'accent', upper: true, spacing: 5, text: s.top }),
    T({ name: 'Имя', x: cx + r + 36, y: cy + 34, w: w - r - 110, h: 64, size: 50, font: 'oswald', upper: true, spacing: 1, text: '{name}' }),
    T({ name: 'Строка', x: cx + r + 36, y: cy + 102, w: w - r - 110, h: 30, size: 22, font: 'manropeBold', color: 'fog', text: k === 'profile' ? '{level} уровень · {xp} / {xpNeeded} XP' : s.line }),
    T({ name: 'Строка снизу', x: cx + r + 36, y: cy + 138, w: w - r - 260, h: 52, size: 16, font: 'manrope', color: 'fog', text: s.foot }),
    T({ name: 'Место', x: w - 250, y: h - 118, w: 220, h: 96, size: 86, font: 'russo', color: 'paper', align: 'right', opacity: 90, text: k === 'profile' ? '#{rank}' : s.big })
  ];
});

// cards of tiles: the figures of a card each in its own tile, as on the panel's settings pages with tiles
const STATS = {
  profile: [['Уровень', '{level}'], ['Место', '#{rank}'], ['{coinName}', '{coins}'], ['Сообщений', '{messages}'], ['В голосе', '{voice}'], ['Опыт', '{xp} / {xpNeeded}']],
  levelUp: [['Было', '{oldLevel}'], ['Стало', '{level}'], ['Место', '#{rank}'], ['Награда', '{reward}']],
  welcome: [['Вы', '№{members}'], ['Сервер', '{server}'], ['Начните с', 'правил']],
  leave: [['Нас', '{members}'], ['Сервер', '{server}'], ['Ждём', 'снова']]
};
// one tile: a box, a small label on top, the value at the bottom (long values — rewards, names — smaller)
const tile = (x, y, w, h, [label, value], o = {}) => {
  const long = /\{(reward|server|voice)\}|\{xp\}/.test(value);
  const size = Math.min(o.size || 40, Math.round(h * 0.42), long ? 24 : 99);
  return [
    { type: 'box', name: 'Плитка', x, y, w, h, fill: o.fill || 'panel', ...(o.fill2 ? { fill2: o.fill2, angle: 135 } : {}), ...(o.stroke ? { stroke: o.stroke, strokeW: 2 } : {}), radius: o.radius ?? 18 },
    ...(o.stripe ? [{ type: 'box', name: 'Полоса плитки', x, y, w, h: 5, fill: o.stripe, radius: 0 }] : []),
    T({ name: 'Подпись плитки', x: x + 16, y: y + 14, w: w - 32, h: 20, size: 14, font: o.labelFont || 'oswald', color: o.label || 'fog', upper: true, spacing: 2, text: label }),
    T({ name: 'Число плитки', x: x + 16, y: y + h - size - 18, w: w - 32, h: size + 8, size, font: long ? 'manropeBold' : (o.font || 'unbounded'), color: o.value || 'paper', align: o.align || 'left', text: value })
  ];
};
// tiles of a grid: n tiles in `cols` columns inside x, y, w, h
const grid = (x, y, w, h, stats, cols, gap, o, pick) => {
  const rows = Math.ceil(stats.length / cols); const tw = (w - gap * (cols - 1)) / cols; const th = (h - gap * (rows - 1)) / rows;
  return stats.flatMap((st, i) => tile(Math.round(x + (i % cols) * (tw + gap)), Math.round(y + Math.floor(i / cols) * (th + gap)), Math.round(tw), Math.round(th), st, pick ? pick(i, o) : o));
};

// «Бенто»: the avatar and the name in a tall tile on the left, the figures in a grid of tiles on the right
const bento = each((k, w, h, s) => {
  const P = 16; const G = 12; const lw = 280; const av = h < 300 ? 104 : 132; const rx = P + lw + G; const rw = w - P - rx;
  const stats = STATS[k]; const banner = k !== 'profile' ? (h < 300 ? 70 : 92) : 0;
  return [
    { type: 'box', name: 'Плитка аватара', x: P, y: P, w: lw, h: h - 2 * P, fill: 'raised', fill2: 'panel', angle: 160, radius: 22 },
    { type: 'avatar', name: 'Аватар', x: P + Math.round((lw - av) / 2), y: P + 22, w: av, h: av, shape: 'rounded', ring: 'accent', ringW: 4 },
    T({ name: 'Имя', x: P + 16, y: P + 34 + av, w: lw - 32, h: 40, size: 30, font: 'russo', align: 'center', text: '{name}' }),
    T({ name: 'Строка под именем', x: P + 16, y: P + 76 + av, w: lw - 32, h: 22, size: 15, font: 'oswald', color: 'accentLight', align: 'center', upper: true, spacing: 3, text: '{server}' }),
    ...(banner ? [
      { type: 'box', name: 'Плитка заголовка', x: rx, y: P, w: rw, h: banner, fill: 'accent', fill2: 'accentDeep', angle: 120, radius: 18 },
      T({ name: 'Заголовок', x: rx + 20, y: P + Math.round(banner / 2) - 17, w: rw - 40, h: 36, size: 28, font: 'russo', color: 'white', upper: true, text: k === 'levelUp' ? '{headline} · {level}' : '{headline}' })
    ] : []),
    ...grid(rx, P + (banner ? banner + G : 0), rw, h - 2 * P - (banner ? banner + G : 0), stats, k === 'levelUp' ? 4 : 3, G, { fill: 'panel', stroke: 'hairline' }),
    ...(k === 'profile' ? [{ type: 'bar', name: 'Полоса опыта', x: rx + Math.round(2 * (rw + G) / 3) + 16, y: h - P - 66, w: Math.round((rw - 2 * G) / 3) - 32, h: 8, value: 'xp', fixed: 100, fill: 'accent', fill2: 'accentLight', track: 'track', radius: 4, segments: 0, gap: 4 }] : [])
  ];
});

// «Табло»: a header with the avatar and the name, below a row of tiles with a stripe of the accent and big figures
const scoreboard = each((k, w, h, s) => {
  const P = 20; const G = 12; const small = h < 300; const av = small ? 76 : 96;
  const stats = k === 'profile' ? [STATS.profile[0], STATS.profile[1], STATS.profile[2], STATS.profile[4]] : STATS[k];
  const th = k === 'profile' ? 150 : small ? 112 : 124;
  return [
    { type: 'box', name: 'Фон табло', x: 0, y: 0, w, h, fill: 'bg', radius: 0 },
    { type: 'avatar', name: 'Аватар', x: P + 8, y: P + 4, w: av, h: av, shape: 'circle', ring: 'accent', ringW: 3 },
    T({ name: 'Строка сверху', x: P + av + 28, y: P + 6, w: w - av - 2 * P - 40, h: 22, size: 16, font: 'oswald', color: 'accent', upper: true, spacing: 4, text: s.top }),
    T({ name: 'Имя', x: P + av + 28, y: P + 30, w: w - av - 2 * P - 40, h: 50, size: small ? 38 : 44, font: 'russo', upper: true, text: '{name}' }),
    ...(k === 'profile' ? [
      { type: 'bar', name: 'Полоса опыта', x: P + av + 28, y: P + 92, w: w - av - 2 * P - 160, h: 10, value: 'xp', fixed: 100, fill: 'accent', fill2: 'accentLight', track: 'track', radius: 5, segments: 0, gap: 4 },
      T({ name: 'Процент', x: w - P - 120, y: P + 84, w: 112, h: 24, size: 18, font: 'oswald', color: 'fog', align: 'right', text: '{percent}%' })
    ] : [T({ name: 'Строка', x: P + av + 28, y: P + 82, w: w - av - 2 * P - 40, h: 24, size: 18, font: 'manropeBold', color: 'fog', text: s.line })]),
    ...grid(P, h - P - th, w - 2 * P, th, stats, stats.length, G, { fill: 'raised', stripe: 'accent', radius: 10, font: 'russo', size: 54, align: 'center' })
  ];
});

// «Мозаика»: tiles of the accent in different shades, the avatar in a big square tile of its own
const mosaic = each((k, w, h, s) => {
  const P = 14; const G = 10; const sq = h - 2 * P; const rx = P + sq + G; const rw = w - P - rx;
  const nameH = h < 300 ? 76 : 96; const stats = k === 'profile' ? STATS.profile.slice(0, 4) : STATS[k];
  const shades = [{ fill: 'accent', value: 'white', label: 'white' }, { fill: 'accentDeep', value: 'white', label: 'white' }, { fill: 'accentLight', value: 'black', label: 'black' }, { fill: 'raised', value: 'paper', label: 'fog' }];
  return [
    { type: 'box', name: 'Плитка аватара', x: P, y: P, w: sq, h: sq, fill: 'accentLight', fill2: 'accent', angle: 135, radius: 16 },
    { type: 'avatar', name: 'Аватар', x: P + 14, y: P + 14, w: sq - 28, h: sq - 28, shape: 'rounded' },
    { type: 'box', name: 'Плитка имени', x: rx, y: P, w: rw, h: nameH, fill: 'raised', radius: 16 },
    T({ name: 'Строка сверху', x: rx + 18, y: P + 12, w: rw - 36, h: 20, size: 14, font: 'oswald', color: 'accentLight', upper: true, spacing: 3, text: s.top }),
    T({ name: 'Имя', x: rx + 18, y: P + 32, w: rw - 36, h: nameH - 40, size: h < 300 ? 32 : 40, font: 'unbounded', text: '{name}' }),
    ...grid(rx, P + nameH + G, rw, h - 2 * P - nameH - G, stats, k === 'profile' || k === 'levelUp' ? 4 : 3, G, { radius: 16, font: 'unbounded' }, (i, o) => ({ ...o, ...shades[i % shades.length] }))
  ];
});

const BOT = [
  { slug: 'dark-neon-club', kind: 'bot', title: 'Неон-клуб', description: 'Карточки из конструктора: неоновая рамка, светящееся имя и бегущий синтвейв-фон. Все четыре карточки анимированные.',
    data: { theme: 'neon', accent: '#ff2a6d', palette: {}, card: { radius: 'sharp', avatarShape: 'circle', barStyle: 'segmented', bgImageUrl: 'asset:synth.gif', bgDim: 20, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'LEVEL UP', welcome: 'НОВЫЙ ИГРОК', leave: 'ИГРОК ВЫШЕЛ' }, formats: {}, modColors: {}, layouts: fromTemplate('neon') } },
  { slug: 'dark-poster', kind: 'bot', title: 'Афиша', description: 'Карточки как плакат: огромные цифры на цветной половине и шестиугольный аватар. Сделано шаблоном «Плакат» конструктора.',
    data: { theme: 'crimson', accent: '#ff7a45', palette: {}, card: { radius: 'soft', avatarShape: 'hexagon', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'НОВЫЙ УРОВЕНЬ', welcome: 'ДОБРО ПОЖАЛОВАТЬ', leave: 'ДО ВСТРЕЧИ' }, formats: {}, modColors: {}, layouts: fromTemplate('poster') } },
  { slug: 'dark-clean-sheet', kind: 'bot', title: 'Чистый лист', description: 'Светлые карточки без лишнего: аватар, имя, тонкая полоса и короткая черта акцента. Шаблон «Минимализм».',
    data: { theme: 'light', accent: '#2563eb', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'Новый уровень', welcome: 'Добро пожаловать', leave: 'До встречи' }, formats: {}, modColors: {}, layouts: fromTemplate('minimal') } },
  { slug: 'dark-ticket', kind: 'bot', title: 'Билет', description: 'Каждая карточка — билет с корешком и линией отрыва: на корешке аватар и большой номер, справа имя. Свой макет конструктора.',
    data: { theme: 'ocean', accent: '#f4b740', palette: {}, card: { radius: 'soft', avatarShape: 'circle', barStyle: 'gradient', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'ПРОПУСК НА УРОВЕНЬ', welcome: 'ВХОДНОЙ БИЛЕТ', leave: 'ОБРАТНЫЙ БИЛЕТ' }, formats: {}, modColors: {}, layouts: ticket } },
  { slug: 'dark-terminal', kind: 'bot', title: 'Терминал', description: 'Карточки — окно консоли: команды, зелёный моноширинный текст и полоса из блоков. Для IT-серверов и разработчиков.',
    data: { theme: 'graphite', accent: '#39ff88', palette: { bg: '#070a08', panel: '#0b0f0c', paper: '#d8f5e1', fog: '#7fbf95' }, card: { radius: 'sharp', avatarShape: 'rounded', barStyle: 'segmented', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'BUILD PASSED', welcome: 'NEW CONNECTION', leave: 'CONNECTION CLOSED' }, formats: {}, modColors: { warn: '#febc2e', mute: '#7fbf95', ban: '#ff5f57' }, layouts: terminal } },
  { slug: 'dark-arena', kind: 'bot', title: 'Арена', description: 'Киберспортивные карточки: аватар в светящемся кольце опыта, полосы акцента и место в рейтинге огромными цифрами.',
    data: { theme: 'violet', accent: '#7c5cff', palette: {}, card: { radius: 'sharp', avatarShape: 'circle', barStyle: 'gradient', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'РАНГ ПОВЫШЕН', welcome: 'НОВЫЙ БОЕЦ', leave: 'ПОКИНУЛ АРЕНУ' }, formats: {}, modColors: {}, layouts: arena } },
  // cards of tiles («Бенто», «Табло», «Мозаика»): every figure of a card in its own tile
  { slug: 'dark-bento', kind: 'bot', title: 'Бенто', description: 'Карточки из плиток: слева аватар и имя, справа сетка плиток с уровнем, местом, монетами, сообщениями и временем в голосе.',
    data: { theme: 'violet', accent: '#8b7bff', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'gradient', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'НОВЫЙ УРОВЕНЬ', welcome: 'ДОБРО ПОЖАЛОВАТЬ', leave: 'ДО ВСТРЕЧИ' }, formats: {}, modColors: {}, layouts: bento } },
  { slug: 'dark-scoreboard', kind: 'bot', title: 'Табло', description: 'Как спортивное табло: шапка с аватаром и именем, внизу ряд плиток с полосой акцента и крупными цифрами.',
    data: { theme: 'graphite', accent: '#ffb020', palette: {}, card: { radius: 'sharp', avatarShape: 'circle', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'УРОВЕНЬ ВЗЯТ', welcome: 'НОВЫЙ ИГРОК', leave: 'ИГРОК УШЁЛ' }, formats: {}, modColors: {}, layouts: scoreboard } },
  { slug: 'dark-mosaic', kind: 'bot', title: 'Мозаика', description: 'Яркие плитки разных оттенков акцента: аватар в своей большой плитке, имя и цифры — каждое в отдельной.',
    data: { theme: 'ocean', accent: '#0ea5a4', palette: {}, card: { radius: 'soft', avatarShape: 'rounded', barStyle: 'solid', bgDim: 45, bgBlur: 0, watermark: false },
      headlines: { levelUp: 'НОВЫЙ УРОВЕНЬ', welcome: 'ПРИВЕТ', leave: 'ПОКА' }, formats: {}, modColors: {}, layouts: mosaic } }
];

// panel themes that rebuild the panel: the menu, the cards, the buttons, the headings, the fonts, the pattern, some CSS
const PANEL = [
  { slug: 'dark-panel-terminal', kind: 'panel', title: 'Терминал', description: 'Панель как консоль: моноширинный шрифт, меню сверху, рамки вместо карточек, кнопки заглавными и сетка на фоне.',
    data: { ink: '#050806', rail: '#08100b', panel: '#0a120d', raised: '#0f1c14', hairline: '#1d3526', paper: '#d8f5e1', fog: '#86c79c', ember: '#39ff88', ember2: '#00d1ff', radius: 'sharp', font: 'jetbrains',
      shape: { nav: 'top', menu: 'line', cards: 'outline', buttons: 'caps', heads: 'upper', pattern: 'grid' },
      css: '.btn{border-radius:0}\n.card h2::before{content:"";display:inline-block;width:8px;height:8px;background:var(--ember);margin-right:4px}\n::selection{background:var(--ember);color:var(--on-ember)}' } },
  { slug: 'dark-panel-brutal', kind: 'panel', title: 'Брутализм', description: 'Жирные рамки, жёсткие тени, жёлтый акцент и огромные заголовки Unbounded. Меню справа. Панель, которую не узнать.',
    data: { ink: '#111111', rail: '#161616', panel: '#1b1b1b', raised: '#262626', hairline: '#3a3a3a', paper: '#f5f5f0', fog: '#c8c8bd', ember: '#ffd60a', radius: 'sharp', font: 'rubik', fontHead: 'unbounded',
      shape: { nav: 'right', menu: 'filled', cards: 'brutal', buttons: 'brutal', heads: 'big', size: 'l', pattern: 'none' },
      css: '.chip{border-width:2px;border-color:var(--paper)}\ninput,select,textarea{border-width:2px}' } },
  { slug: 'dark-panel-neon-city', kind: 'panel', title: 'Неоновый город', description: 'Свечение двух неоновых цветов, стеклянные карточки, кнопки-капсулы с градиентом и заголовки Russo One.',
    data: { ink: '#0a0614', rail: '#100a1f', panel: '#160f2a', raised: '#201640', hairline: '#33255c', paper: '#f4eefe', fog: '#b8a9dc', ember: '#ff2a6d', ember2: '#05d9e8', radius: 'round', font: 'manrope', fontHead: 'russo',
      shape: { menu: 'filled', cards: 'glass', buttons: 'gradient', heads: 'gradient', pattern: 'glow' },
      css: '.card{box-shadow:0 0 0 1px rgba(255,42,109,.12),0 20px 60px -30px rgba(5,217,232,.45)}' } },
  { slug: 'dark-panel-magazine', kind: 'panel', title: 'Журнал', description: 'Как страница журнала: заголовки Playfair, текст PT Serif, тёплая бумага в темноте, широкие страницы и линии вместо коробок.',
    data: { ink: '#14110d', rail: '#17130f', panel: '#1b1712', raised: '#241e17', hairline: '#3a3127', paper: '#f3ebdd', fog: '#c2b4a0', ember: '#e07a3f', radius: 'sharp', font: 'ptserif', fontHead: 'playfair',
      shape: { menu: 'plain', cards: 'accent', buttons: 'outline', heads: 'big', width: 'wide', pattern: 'lines' } } },
  { slug: 'dark-panel-candy', kind: 'panel', title: 'Пастель', description: 'Мягкая пастельная панель: круглые углы, парящие карточки, точки на фоне и округлый шрифт Comfortaa.',
    data: { ink: '#15121c', rail: '#1a1623', panel: '#211c2c', raised: '#2a2438', hairline: '#3a3350', paper: '#fbf5ff', fog: '#c9bddb', ember: '#ff9ecd', ember2: '#9ad1ff', radius: 'round', font: 'comfortaa',
      shape: { menu: 'filled', cards: 'float', buttons: 'pill', heads: 'accent', pattern: 'dots' } } },
  { slug: 'dark-panel-mono', kind: 'panel', title: 'Монохром', description: 'Строгая серая панель без цвета: мелкий текст, плоские карточки, пункты меню без значков. Всё ради работы.',
    data: { ink: '#0c0c0d', rail: '#101011', panel: '#151517', raised: '#1c1c1f', hairline: '#2a2a2e', paper: '#ededee', fog: '#a3a3a8', ember: '#e4e4e7', radius: 'sharp', font: 'system',
      shape: { menu: 'line', cards: 'flat', buttons: 'square', size: 's', pattern: 'none' } } },
  // settings as tiles («Настройки на страницах» and the tile choices of shared/panelShape.js) — one way each
  { slug: 'dark-panel-mosaic', kind: 'panel', title: 'Мозаика', description: 'Все настройки — плитками в три колонки, включённые светятся бирюзой. Парящие карточки и точки на фоне.',
    data: { ink: '#071214', rail: '#0a181b', panel: '#0e1f23', raised: '#142a2f', hairline: '#21414a', paper: '#e8fbf8', fog: '#9fcfc8', ember: '#2dd4bf', ember2: '#a78bfa', radius: 'round', font: 'montserrat',
      shape: { menu: 'filled', cards: 'float', buttons: 'pill', heads: 'accent', tiles: 'tiles', tileCols: 'c3', tileLook: 'lit', pattern: 'dots' } } },
  { slug: 'dark-panel-console', kind: 'panel', title: 'Пульт', description: 'Переключатели — плотными плитками с жёсткой тенью, как кнопки на пульте; поля остаются строками. Графит и янтарь.',
    data: { ink: '#0d0d0c', rail: '#121211', panel: '#181816', raised: '#22221f', hairline: '#36352f', paper: '#f4f1e8', fog: '#bdb8a8', ember: '#ffb020', radius: 'sharp', font: 'rubik', fontHead: 'oswald',
      shape: { menu: 'line', cards: 'outline', buttons: 'square', heads: 'upper', tiles: 'mixed', tileCols: 'c4', tileLook: 'brutal', tileSize: 'compact', pattern: 'none' } } },
  { slug: 'dark-panel-showcase', kind: 'panel', title: 'Витрина', description: 'Крупные залитые плитки в две колонки, стеклянные карточки, заголовки Lobster с градиентом и мягкое свечение.',
    data: { ink: '#120a18', rail: '#170d20', panel: '#1e1229', raised: '#281937', hairline: '#3f2a55', paper: '#fdf2ff', fog: '#d4b8e0', ember: '#ff6fb5', ember2: '#8b5cf6', radius: 'round', font: 'manrope', fontHead: 'lobster',
      shape: { menu: 'filled', cards: 'glass', buttons: 'gradient', heads: 'gradient', tiles: 'tiles', tileCols: 'c2', tileLook: 'filled', tileSize: 'large', pattern: 'glow' } } },
  { slug: 'dark-panel-garden', kind: 'panel', title: 'Сад', description: 'Плитки с зелёной полосой слева, сколько поместится в ряд. Рукописные заголовки Caveat и косые линии на фоне.',
    data: { ink: '#0b120a', rail: '#0f180d', panel: '#141f12', raised: '#1b2a18', hairline: '#2d4428', paper: '#eef8e8', fog: '#a9c79d', ember: '#7ed957', radius: 'default', font: 'manrope', fontHead: 'caveat',
      shape: { menu: 'filled', cards: 'accent', buttons: 'pill', heads: 'big', tiles: 'tiles', tileLook: 'accent', pattern: 'lines' } } },
  { slug: 'dark-panel-pixel', kind: 'panel', title: 'Пиксель', description: 'Как старая игра: пиксельные заголовки, четыре колонки плиток с жирной рамкой и тенью, красный и голубой, клетка на фоне.',
    data: { ink: '#0b0b14', rail: '#10101c', panel: '#161626', raised: '#1f1f33', hairline: '#33335a', paper: '#f2f2ff', fog: '#b4b4d6', ember: '#ff4d4d', ember2: '#4dd2ff', radius: 'sharp', font: 'rubik', fontHead: 'pixel',
      shape: { nav: 'top', menu: 'filled', cards: 'brutal', buttons: 'brutal', heads: 'upper', tiles: 'tiles', tileCols: 'c4', tileLook: 'brutal', pattern: 'grid' } } }
];

module.exports = { BOT, PANEL };
