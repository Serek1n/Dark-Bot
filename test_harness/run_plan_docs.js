// The existing plan in docs/plan uses the earlier UPPA-MD format: a header with modification tags,
// no open placeholders once `draft` is gone, at most three heading levels for `general-outlines`,
// every work package names the requirements it closes, and the text itself is in Russian.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const PLAN = path.join(ROOT, 'docs', 'plan');
const TAGS = new Set(['analytics', 'general-outlines', 'pure-project', 'draft']);
const SPEC = /\b(DSC|LAW|OWN|OPS|UI|COL-\d+)\b/;

function header(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split('\n')) { const kv = /^(\w+):\s*(.*)$/.exec(line); if (kv) out[kv[1]] = kv[2].trim(); }
  out.body = text.slice(m[0].length);
  return out;
}

// Prose only: no code blocks, inline code, labels like WP-01, links or file names.
function prose(body) {
  return body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').replace(/\[[A-Z]+[^\]]*\]/g, ' ')
    .replace(/\b[A-Z]{2,}(-[§\d.]+)?\b/g, ' ').replace(/https?:\S+/g, ' ').replace(/\S+\.(md|js|ejs|json|css)\b/g, ' ');
}

function check(name, text) {
  const errors = [];
  const h = header(text);
  if (!h) return [`${name}: нет шапки YAML`];
  for (const key of ['plan_id', 'title', 'modifications', 'version']) if (!h[key]) errors.push(`${name}: в шапке нет ${key}`);
  const tags = ((/^\[(.*)\]$/.exec(h.modifications || '') || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!tags.length) errors.push(`${name}: пустой список modifications`);
  for (const t of tags) if (!TAGS.has(t)) errors.push(`${name}: неизвестная метка ${t}`);
  const body = h.body;
  if (!tags.includes('draft') && /\[(TBD|TBR|OPTION)\b/.test(body)) errors.push(`${name}: без draft остались [TBD]/[TBR]/[OPTION]`);
  if (tags.includes('general-outlines') && /^#{4,}\s/m.test(body)) errors.push(`${name}: general-outlines глубже трёх уровней`);
  const parts = body.split(/^(?=#{2,4}\s)/m);
  for (const part of parts) {
    const head = part.split('\n')[0];
    if (/^#{2,4}\s.*\bWP-\d+/.test(head) && !part.split('\n').some((l) => /Закрывает/.test(l) && SPEC.test(l))) {
      errors.push(`${name}: у «${head.replace(/^#+\s*/, '')}» нет строки «Закрывает:» с метками требований`);
    }
  }
  const p = prose(body);
  const cyr = (p.match(/[А-Яа-яЁё]/g) || []).length; const lat = (p.match(/[A-Za-z]/g) || []).length;
  if (cyr + lat === 0 || cyr / (cyr + lat) < 0.9) errors.push(`${name}: текст не на русском (кириллица ${cyr}, латиница ${lat})`);
  for (const line of p.split('\n')) {
    const words = line.match(/\b[A-Za-z]{3,}\b/g) || [];
    if (words.length >= 4 && !/[А-Яа-яЁё]/.test(line)) errors.push(`${name}: строка на английском: ${line.trim().slice(0, 60)}`);
  }
  return errors;
}

const results = []; let failed = 0;
function test(name, fn) { try { fn(); results.push(`✅ ${name}`); } catch (e) { failed++; results.push(`❌ ${name}\n   ${String(e.message || e).split('\n').slice(0, 6).join(' | ')}`); } }

test('both standards in docs/standards declare version 2.0.0', () => {
  for (const name of ['UPPA-MD', 'UDS-SDP']) {
    const text = fs.readFileSync(path.join(ROOT, 'docs', 'standards', name + '.md'), 'utf8');
    assert(text.length > 1000 && text.split('\n')[0].includes(name), name);
    assert(/^\*\*Version:\*\* 2\.0\.0\s*$/m.test(text), name);
  }
});

test('docs/plan has the control file and the decision ledger', () => {
  for (const f of ['00-PROJECT-CONTROL.md', '99-DECISION-LEDGER.md']) assert(fs.existsSync(path.join(PLAN, f)), f);
});

test('every plan file follows the rules', () => {
  const errors = fs.readdirSync(PLAN).filter((f) => f.endsWith('.md'))
    .flatMap((f) => check(f, fs.readFileSync(path.join(PLAN, f), 'utf8')));
  assert(!errors.length, errors.join('\n'));
});

test('the control file lists every plan file', () => {
  const control = fs.readFileSync(path.join(PLAN, '00-PROJECT-CONTROL.md'), 'utf8');
  for (const f of fs.readdirSync(PLAN).filter((x) => x.endsWith('.md'))) assert(control.includes(f), f);
});

test('the checker catches broken files', () => {
  const ok = '---\nplan_id: P\ntitle: Т\nmodifications: [pure-project]\nversion: 1.0.0\n---\n# Заголовок\n\nОбычный русский текст плана.\n';
  assert.deepStrictEqual(check('ok', ok), []);
  assert(check('a', ok.replace('pure-project', 'final')).some((e) => /неизвестная метка/.test(e)));
  assert(check('b', ok + '\nСрок `[TBD | Владелец | — ]` ещё не известен.\n').some((e) => /без draft/.test(e)));
  assert.deepStrictEqual(check('c', ok.replace('pure-project', 'pure-project, draft') + '\nСрок [TBD | Владелец] пока не известен.\n'), []);
  assert(check('d', ok.replace('pure-project', 'general-outlines') + '\n#### Слишком глубоко\n').some((e) => /глубже/.test(e)));
  assert(check('e', ok + '\n### `WP-01`: Работа\n- Описание работы.\n').some((e) => /Закрывает/.test(e)));
  assert.deepStrictEqual(check('f', ok + '\n### `WP-01`: Работа\n- **Закрывает:** `OWN-§4`, `OPS`.\n'), []);
  assert(check('g', ok + '\nThis whole line is written in plain English words.\n').some((e) => /английском/.test(e)));
  assert(check('h', 'без шапки').some((e) => /шапки/.test(e)));
});

console.log(results.join('\n'));
console.log(failed ? `\n${failed} failed` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
