// «Устройство панели» of a panel theme (bot/modules/designs.js → cleanPanel, panelCss): not the colours but how the panel is
// built — where the menu stands, what cards, buttons and headings look like, the size of the text, the pattern of the page.
// Every choice is a fixed piece of CSS written here; a theme only names the choices, so nothing typed by a person gets in.
// The pieces use only the theme's variables (--ember, --ember-2 the second accent, --panel…), so they follow the dark and the
// light theme by themselves. The page (web/views/partials/head.ejs) and the live form (js/designs.js) use the same pieces.

// rules of a theme must win over the panel's own, which go as deep as «.app-layout .content .card»: an id in :not() does it
const P = 'html:not(#dz-shape)';
const WIDE = '@media (min-width: 1024px)';
const BTN = `${P} .btn:not(.btn-secondary):not(.btn-danger):not(.btn-ghost)`;
const H = `${P} :is(.page-header h1, .content > h1)`;

const OPTIONS = {
  nav: {
    title: 'Меню',
    options: {
      left: { title: 'Слева — как в панели', css: '' },
      right: { title: 'Справа', css: `${WIDE}{${P} .with-nav>.nav-drawer{inset:var(--viewas-h,0px) 0 0 auto}${P} .app-layout.with-nav{padding-left:0;padding-right:244px}${P}.sb-mini .app-layout.with-nav{padding-left:0;padding-right:64px}${P} .with-nav>.nav-drawer .nd-panel{border-right:0;border-left:1px solid var(--hairline)}}` },
      top: { title: 'Сверху — разделы в верхней полосе', css: `${WIDE}{${P} .app-layout.with-nav,${P}.sb-mini .app-layout.with-nav{padding-left:0}${P}:not(.nd-open) .with-nav>.nav-drawer{display:none}${P}.nd-open .with-nav>.nav-drawer{inset:0;width:auto;z-index:80}${P}.nd-open .with-nav>.nav-drawer .nd-backdrop{display:block}${P}.nd-open .with-nav>.nav-drawer .nd-panel{width:min(320px,100vw);right:auto}${P} .app-layout.with-nav .tb-burger{display:inline-grid}${P} .app-layout.with-nav .tb-groups{display:flex}${P} .app-layout.with-nav .topbar .tb-guild{display:flex}${P} .app-layout.with-nav .tb-row{max-width:1440px;justify-content:flex-start}}` }
    }
  },
  menu: {
    title: 'Пункты меню',
    options: {
      default: { title: 'Как в панели', css: '' },
      filled: { title: 'Выбранный — залит акцентом', css: `${P} .nd-nav a.active{background:var(--ember);color:var(--on-ember)}${P} .nd-nav a.active :is(b,svg){color:var(--on-ember)}${P} .tb-group.is-on{background:var(--ember);color:var(--on-ember)}` },
      line: { title: 'Выбранный — полоса сбоку', css: `${P} .nd-nav a.active{background:none;box-shadow:inset 3px 0 0 var(--ember);border-radius:0}${P} .nd-nav a.active b{color:var(--ember)}${P} .tb-group.is-on{background:none;box-shadow:inset 0 -2px 0 var(--ember);border-radius:0}` },
      plain: { title: 'Без значков, только текст', css: `${P} .nd-nav a svg{display:none}${P} .nd-nav a{min-height:30px}` }
    }
  },
  cards: {
    title: 'Карточки',
    options: {
      default: { title: 'Как в панели', css: '' },
      outline: { title: 'Только рамка', css: `${P} .card{background:transparent;box-shadow:none;border:1px solid var(--hairline)}` },
      flat: { title: 'Плоские, без рамки', css: `${P} .card{border-color:transparent;box-shadow:none}` },
      float: { title: 'Парящие, с мягкой тенью', css: `${P} .card{border-color:transparent;box-shadow:0 24px 60px -28px rgba(0,0,0,.7),0 2px 6px rgba(0,0,0,.18)}` },
      glass: { title: 'Стекло', css: `${P} .card{background:color-mix(in srgb,var(--panel) 62%,transparent);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border-color:color-mix(in srgb,var(--paper) 14%,transparent)}` },
      brutal: { title: 'Жирная рамка и жёсткая тень', css: `${P} .card{border:2px solid var(--paper);box-shadow:6px 6px 0 var(--ember)}` },
      accent: { title: 'Цветная полоса сверху', css: `${P} .card{border-top:3px solid var(--ember)}` }
    }
  },
  buttons: {
    title: 'Кнопки',
    options: {
      default: { title: 'Как в панели', css: '' },
      pill: { title: 'Капсулы', css: `${P} .btn{border-radius:999px}` },
      square: { title: 'Прямые углы', css: `${P} .btn{border-radius:0}` },
      outline: { title: 'Контурные', css: `${BTN}{background:transparent;color:var(--ember);box-shadow:inset 0 0 0 1.5px var(--ember)}${BTN}:hover{background:var(--ember-tint)}` },
      gradient: { title: 'Градиент из двух акцентов', css: `${BTN}{background:linear-gradient(135deg,var(--ember),var(--ember-2))}${BTN}:hover{filter:brightness(1.08)}` },
      brutal: { title: 'Жирная рамка и тень', css: `${P} .btn{border:2px solid var(--paper);box-shadow:3px 3px 0 var(--paper)}${P} .btn:active{transform:translate(2px,2px);box-shadow:1px 1px 0 var(--paper)}` },
      caps: { title: 'Заглавными буквами', css: `${P} .btn{text-transform:uppercase;letter-spacing:.08em;font-size:var(--fs-13)}` }
    }
  },
  heads: {
    title: 'Заголовки',
    options: {
      default: { title: 'Как в панели', css: '' },
      upper: { title: 'Заглавными, с разрядкой', css: `${H},${P} .card h2{text-transform:uppercase;letter-spacing:.08em}` },
      big: { title: 'Крупные', css: `${H}{font-size:var(--fs-48);letter-spacing:-.03em;line-height:1.05}${P} .card h2{font-size:var(--fs-18);color:var(--paper)}` },
      gradient: { title: 'Градиент из двух акцентов', css: `${H}{background:linear-gradient(90deg,var(--ember),var(--ember-2));-webkit-background-clip:text;background-clip:text;color:transparent}` },
      accent: { title: 'Цветом акцента', css: `${H},${P} .card h2{color:var(--ember)}` }
    }
  },
  size: {
    title: 'Размер текста',
    options: {
      m: { title: 'Как в панели', css: '' },
      s: { title: 'Мельче — больше помещается', css: '' },
      l: { title: 'Крупнее', css: '' },
      xl: { title: 'Ещё крупнее', css: '' }
    }
  },
  width: {
    title: 'Ширина страниц',
    options: {
      normal: { title: 'Как в панели', css: '' },
      wide: { title: 'На весь экран', css: `${P} .app-layout>.content,${P} .app-layout>.content.layout-form,${P} .app-layout>.content.layout-form.has-wide-card{max-width:1600px}` }
    }
  },
  pattern: {
    title: 'Узор фона',
    options: {
      none: { title: 'Без узора', css: '' },
      grid: { title: 'Клетка', css: `${P} body{background-image:linear-gradient(var(--hairline-soft) 1px,transparent 1px),linear-gradient(90deg,var(--hairline-soft) 1px,transparent 1px);background-size:32px 32px;background-attachment:fixed}` },
      dots: { title: 'Точки', css: `${P} body{background-image:radial-gradient(var(--hairline) 1.2px,transparent 1.6px);background-size:18px 18px;background-attachment:fixed}` },
      lines: { title: 'Косые линии', css: `${P} body{background-image:repeating-linear-gradient(135deg,transparent 0 14px,var(--hairline-soft) 14px 15px);background-attachment:fixed}` },
      glow: { title: 'Свечение двух акцентов', css: `${P} body{background-image:radial-gradient(900px 600px at 0% 0%,color-mix(in srgb,var(--ember) 20%,transparent),transparent 65%),radial-gradient(900px 640px at 100% 100%,color-mix(in srgb,var(--ember-2) 18%,transparent),transparent 65%);background-attachment:fixed}` },
      stripes: { title: 'Полоса акцента сверху', css: `${P} body{background-image:linear-gradient(180deg,color-mix(in srgb,var(--ember) 22%,transparent),transparent 340px);background-repeat:no-repeat}` }
    }
  }
};

// the text sizes of the panel (web/styles/00-tokens.css) scaled — the whole panel reads bigger or smaller
const SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 34, 48];
const SCALE = { s: 0.92, l: 1.1, xl: 1.22 };
for (const [k, s] of Object.entries(SCALE)) OPTIONS.size.options[k].css = `${P}{${SIZES.map((n) => `--fs-${n}:${Math.round(n * s * 10) / 10}px`).join(';')}}`;

const KEYS = Object.keys(OPTIONS);
const DEFAULTS = Object.fromEntries(KEYS.map((k) => [k, Object.keys(OPTIONS[k].options)[0]]));

/** The choices of a theme kept: known keys and known values only, the defaults left out. null when nothing is chosen. */
function clean(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of KEYS) {
    const v = String(raw[k] ?? '');
    if (v && v !== DEFAULTS[k] && Object.prototype.hasOwnProperty.call(OPTIONS[k].options, v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** The CSS of the choices (fixed pieces in a fixed order). */
function css(shape) {
  const s = clean(shape);
  if (!s) return '';
  return KEYS.map((k) => (s[k] ? OPTIONS[k].options[s[k]].css : '')).join('');
}

/** Every piece by key and value — for the live form in the browser. */
const pieces = () => Object.fromEntries(KEYS.map((k) => [k, Object.fromEntries(Object.entries(OPTIONS[k].options).map(([v, o]) => [v, o.css]))]));

module.exports = { OPTIONS, KEYS, DEFAULTS, clean, css, pieces, SCOPE: P };
