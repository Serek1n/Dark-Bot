// Where on a picture the models of «Картинки (ИИ)» look, by its shape (imageClip.js, imageMod.js views).
// - 0: the whole picture (as each model always did: CLIP its middle square, NSFWJS stretched to a square);
// - 1–4: its four corners, 60 % of each side, for a big picture (a small thing on a big screenshot);
// - 'pad': the whole picture with plain fields around it, for an elongated one: CLIP's middle square cuts its sides off
//   (a 590×200 banner: only its middle 34 % was seen);
// - 'strip' (CLIP): squares along a long picture (a banner, a long screenshot, a strip comic), so a thing at one end is seen
//   at a size the model can make out, not squeezed with everything else.
// Indices 0–4 stay as they were (the moderators' «Память примеров» keeps CLIP's numbers of view 0).
const CORNERS_FROM = { clip: 600, nsfw: 300 }; // px of the longer side
const PAD_FROM = 1.25; // sides ratio from which the whole picture is also looked at with fields
// sides ratio from which it is looked at in squares along its length. CLIP only: measured on long pictures with a small
// symbol at one end — 3:1 and 4:1 banners 0 of 24 found before, 19–24 of 24 with the squares; for NSFWJS the squares
// found nothing new on 660 ordinary pictures and added a false one, so it sees a long picture whole and by corners.
const STRIP_FROM = { clip: 1.6, nsfw: Infinity };
const MAX_STRIPS = 6;
const MIN_STRIP = 64; // px: a thinner picture is not cut

const CORNER_NAMES = ['', 'левый верхний угол', 'правый верхний угол', 'левый нижний угол', 'правый нижний угол'];

/** Squares (or, when there are too many, slightly longer pieces) along the long side: [{ r, name }]. Pure. */
function stripsOf(W, H, from) {
  const long = Math.max(W, H); const short = Math.min(W, H);
  if (short < MIN_STRIP || long / short < from) return [];
  let n = Math.ceil((long - short) / (short * 0.75)) + 1; // squares that overlap by a quarter
  let len = short;
  if (n > MAX_STRIPS) { n = MAX_STRIPS; len = Math.min(long, Math.ceil((long / n) * 1.25)); } // longer pieces, still overlapping
  const wide = W >= H;
  const out = [];
  for (let i = 0; i < n; i++) {
    const off = n === 1 ? 0 : Math.round(((long - len) * i) / (n - 1));
    const where = wide ? (i === 0 ? 'левый край' : i === n - 1 ? 'правый край' : `часть ${i + 1} из ${n} слева`) : (i === 0 ? 'верх' : i === n - 1 ? 'низ' : `часть ${i + 1} из ${n} сверху`);
    out.push({ r: wide ? [off, 0, len, short] : [0, off, short, len], name: where });
  }
  return out;
}

/**
 * The regions of a W×H picture for a model ('clip' | 'nsfw'): [{ r: [x, y, w, h], fit: 'model' | 'pad', at, name }].
 * `at`: 0–4 for the whole and the corners (as before), a name for the others. Pure.
 */
function regionsOf(W, H, model = 'clip') {
  const out = [{ r: [0, 0, W, H], fit: 'model', at: 0, name: '' }];
  if (!W || !H) return out;
  if (Math.max(W, H) >= CORNERS_FROM[model]) {
    const w = Math.round(W * 0.6); const h = Math.round(H * 0.6);
    [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h]].forEach(([x, y], i) => out.push({ r: [x, y, w, h], fit: 'model', at: i + 1, name: CORNER_NAMES[i + 1] }));
  }
  const ratio = Math.max(W, H) / Math.min(W, H);
  if (model === 'clip' && ratio >= PAD_FROM) out.push({ r: [0, 0, W, H], fit: 'pad', at: 'вся картинка', name: 'вся картинка' });
  for (const s of stripsOf(W, H, STRIP_FROM[model])) out.push({ r: s.r, fit: model === 'clip' && s.r[2] !== s.r[3] ? 'pad' : 'model', at: s.name, name: s.name });
  return out;
}

/** The words for where a model saw it: a corner by its number, the others by their name. Pure. */
const placeName = (at) => (typeof at === 'string' ? at : CORNER_NAMES[at] || '');

module.exports = { regionsOf, stripsOf, placeName, CORNER_NAMES, PAD_FROM, STRIP_FROM, MAX_STRIPS };
