// CLIP's tokenizer (byte-level BPE with «</w>» at word ends, as openai/CLIP and Hugging Face `tokenizers` do it), for the
// text half of CLIP (bot/modules/imageClipText.js): a server's own picture categories are written as text descriptions.
// Only the merges are shipped (bot/assets/models/clip-merges.txt.gz): CLIP's vocabulary is built from them — the 256
// bytes, the same with «</w>», then each merge in order, then <|startoftext|> and <|endoftext|>. Pure, no dependencies.
// Checked against the original tokenizer (test_harness/run_image_custom.js).

const SOT = 49406;
const EOT = 49407;
const CONTEXT = 77;

/** GPT-2's map of bytes to printable characters (what byte-level BPE works on). */
function bytesToUnicode() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
  const map = new Array(256);
  bs.forEach((b, i) => { map[b] = String.fromCodePoint(cs[i]); });
  return { map, order: bs.map((b) => map[b]) };
}

// the pieces a text is cut into before BPE (the tokenizer's Split pre-tokenizer)
const PIECES = /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;

function create(mergesText) {
  const lines = String(mergesText).split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l && !l.startsWith('#version'));
  const { map, order } = bytesToUnicode();
  const vocab = new Map();
  const add = (t) => { if (!vocab.has(t)) vocab.set(t, vocab.size); };
  order.forEach(add);
  order.forEach((c) => add(`${c}</w>`));
  const ranks = new Map();
  lines.forEach((l, i) => { ranks.set(l, i); add(l.replace(' ', '')); });
  add('<|startoftext|>'); add('<|endoftext|>');
  const cache = new Map();

  function bpe(word) {
    const hit = cache.get(word);
    if (hit) return hit;
    const chars = [...word];
    let parts = chars.slice(0, -1).concat(`${chars[chars.length - 1]}</w>`);
    while (parts.length > 1) {
      let best = -1; let rank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const r = ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (r !== undefined && r < rank) { rank = r; best = i; }
      }
      if (best < 0) break;
      const a = parts[best]; const b = parts[best + 1];
      const next = [];
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && parts[i] === a && parts[i + 1] === b) { next.push(a + b); i++; } else next.push(parts[i]);
      }
      parts = next;
    }
    const ids = parts.map((p) => vocab.get(p) ?? EOT);
    if (cache.size > 5000) cache.clear();
    cache.set(word, ids);
    return ids;
  }

  /** The ids of a text: [<|startoftext|>, …, <|endoftext|>], at most `max` (CLIP reads 77). */
  function encode(text, max = CONTEXT) {
    const norm = String(text || '').normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
    const ids = [SOT];
    for (const m of norm.matchAll(PIECES)) {
      const piece = m[0];
      if (piece === '<|startoftext|>') { ids.push(SOT); continue; }
      if (piece === '<|endoftext|>') { ids.push(EOT); continue; }
      const word = [...Buffer.from(piece, 'utf8')].map((b) => map[b]).join('');
      ids.push(...bpe(word));
    }
    const out = ids.slice(0, max - 1);
    out.push(EOT);
    return out;
  }

  return { encode, size: vocab.size, id: (t) => vocab.get(t) };
}

module.exports = { create, SOT, EOT, CONTEXT };
