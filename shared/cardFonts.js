// The fonts a picture card and a panel theme may use. Manrope is the panel's and the cards' own; the rest are free fonts
// (SIL Open Font License, web/public/fonts/extra/LICENSE-OFL.txt) with Latin and Cyrillic, one weight each, kept in
// web/public/fonts/extra as two files: <key>-latin.woff2 and <key>-cyrillic.woff2. The bot draws with them (bot/modules/
// cardLayout.js registers the files), the panel serves the same files (a theme's font, the constructor's list).
// Only a key of this list is ever stored: a font name typed in never reaches the canvas or the CSS.
const FONTS = {
  manrope: { title: 'Manrope', css: "'Manrope'", weight: 400, builtin: 'CardSans' },
  manropeBold: { title: 'Manrope жирный', css: "'Manrope'", weight: 800, builtin: 'CardSansBold' },
  montserrat: { title: 'Montserrat', css: "'DX Montserrat'", weight: 700 },
  rubik: { title: 'Rubik', css: "'DX Rubik'", weight: 600 },
  unbounded: { title: 'Unbounded — широкий', css: "'DX Unbounded'", weight: 700 },
  oswald: { title: 'Oswald — узкий', css: "'DX Oswald'", weight: 600 },
  russo: { title: 'Russo One — спортивный', css: "'DX Russo'", weight: 400 },
  comfortaa: { title: 'Comfortaa — округлый', css: "'DX Comfortaa'", weight: 700 },
  pixel: { title: 'Press Start 2P — пиксельный', css: "'DX Pixel'", weight: 400 },
  lobster: { title: 'Lobster — рукописный', css: "'DX Lobster'", weight: 400 },
  caveat: { title: 'Caveat — от руки', css: "'DX Caveat'", weight: 700 },
  ptserif: { title: 'PT Serif — с засечками', css: "'DX PTSerif'", weight: 700 },
  playfair: { title: 'Playfair — изящный', css: "'DX Playfair'", weight: 700 },
  mono: { title: 'JetBrains Mono — моноширинный', css: "'DX Mono'", weight: 700 }
};
const KEYS = Object.keys(FONTS);
const isFont = (k) => Object.prototype.hasOwnProperty.call(FONTS, k);
const extra = (k) => isFont(k) && !FONTS[k].builtin;

/** @font-face rules for the panel (the files of this list only): for the fonts asked, or all the extra ones. */
function fontFaceCss(keys = KEYS) {
  return keys.filter(extra).map((k) => {
    const f = FONTS[k]; const fam = f.css;
    return ['latin', 'cyrillic'].map((sub) => `@font-face{font-family:${fam};font-style:normal;font-weight:${f.weight};font-display:swap;src:url("/fonts/extra/${k}-${sub}.woff2") format("woff2");unicode-range:${sub === 'latin' ? 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' : 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'}}`).join('');
  }).join('');
}

module.exports = { FONTS, KEYS, isFont, extra, fontFaceCss };
