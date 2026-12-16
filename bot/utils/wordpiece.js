// BERT's WordPiece tokenizer (as in Hugging Face `tokenizers`: BertNormalizer without lowercasing, BertPreTokenizer,
// WordPiece with «##»), for the text model of automod (bot/modules/textAi.js). Pure, no dependencies.
// Checked against the original tokenizer on Russian and English chat messages (test_harness/run_text_ai.js).

const isControl = (ch) => {
  if (ch === '\t' || ch === '\n' || ch === '\r') return false;
  return /\p{Cc}|\p{Cf}/u.test(ch);
};
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\p{Zs}/u.test(ch);
const isPunct = (ch) => {
  const c = ch.codePointAt(0);
  if ((c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126)) return true;
  return /\p{P}/u.test(ch);
};
const isCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x20000 && c <= 0x2a6df) ||
  (c >= 0x2a700 && c <= 0x2b73f) || (c >= 0x2b740 && c <= 0x2b81f) || (c >= 0x2b820 && c <= 0x2ceaf) ||
  (c >= 0xf900 && c <= 0xfaff) || (c >= 0x2f800 && c <= 0x2fa1f);

/** The words and punctuation marks of a text, as BERT splits it before WordPiece. */
function preTokens(text) {
  const out = [];
  let cur = '';
  const flush = () => { if (cur) { out.push(cur); cur = ''; } };
  for (const ch of String(text || '')) {
    const c = ch.codePointAt(0);
    if (c === 0 || c === 0xfffd || isControl(ch)) continue;
    if (isSpace(ch)) { flush(); continue; }
    if (isPunct(ch) || isCjk(c)) { flush(); out.push(ch); continue; }
    cur += ch;
  }
  flush();
  return out;
}

/** A tokenizer from the lines of vocab.txt. */
function create(vocabText, { unk = '[UNK]', cls = '[CLS]', sep = '[SEP]', maxWordChars = 100 } = {}) {
  const vocab = new Map();
  String(vocabText).split('\n').forEach((line, i) => { const t = line.replace(/\r$/, ''); if (t && !vocab.has(t)) vocab.set(t, i); });
  const id = (t) => vocab.get(t);
  const UNK = id(unk); const CLS = id(cls); const SEP = id(sep);

  function word(w) {
    const chars = [...w];
    if (chars.length > maxWordChars) return [UNK];
    const ids = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length; let found = null;
      while (start < end) {
        const piece = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
        const v = id(piece);
        if (v !== undefined) { found = v; break; }
        end--;
      }
      if (found === null) return [UNK];
      ids.push(found);
      start = end;
    }
    return ids;
  }

  /** [CLS] tokens [SEP], at most maxLen ids in all. */
  function encode(text, maxLen = 512) {
    const ids = [];
    for (const w of preTokens(text)) {
      ids.push(...word(w));
      if (ids.length >= maxLen - 2) break;
    }
    return [CLS, ...ids.slice(0, maxLen - 2), SEP];
  }

  return { encode, size: vocab.size, id };
}

module.exports = { create, preTokens };
