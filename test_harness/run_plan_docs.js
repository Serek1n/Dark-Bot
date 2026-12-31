// Validate the local UPPA-MD v2 plans and UDS-SDP v2 product documentation.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const PLAN = path.join(ROOT, 'docs', 'plan');
const MODES = new Set(['analysis', 'execution', 'hybrid']);
const GRANULARITIES = new Set(['macro', 'detailed']);
const MATURITIES = new Set(['draft', 'frozen']);
const DOCS = path.dirname(PLAN);
const ROADMAPS = ['DEVELOPMENT_ROADMAP.md', 'ROADMAP-4.29.5.md'];
const PRODUCT_DOCS = ['ARCHITECTURE.md', 'MONOLITH.md', 'PROJECT_AUDIT.md'];
const OPEN_TOKEN = /\[(TBD|TBR|OPT)/;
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
  return body.replace(/[*][*]Allocates:[*][*]/g, ' ').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').replace(/\[[A-Z]+[^\]]*\]/g, ' ')
    .replace(/\b[A-Z]{2,}(-[§\d.]+)?\b/g, ' ').replace(/https?:\S+/g, ' ').replace(/\S+\.(md|js|ejs|json|css)\b/g, ' ');
}

function check(name, text) {
  const errors = [];
  const h = header(text);
  if (!h) return [`${name}: нет шапки YAML`];
  for (const key of ['plan_id', 'title', 'doc_role', 'version']) {
    if (!h[key]) errors.push(`${name}: в шапке нет ${key}`);
  }
  for (const [field, values] of [['doc_mode', MODES], ['granularity', GRANULARITIES], ['maturity', MATURITIES]]) {
    if (!values.has(h[field])) errors.push(`${name}: недопустимое значение ${field}`);
  }
  const body = h.body;
  if (h.maturity === 'frozen' && (OPEN_TOKEN.test(body) || body.includes('[DRAFT]'))) {
    errors.push(`${name}: в frozen остались открытые параметры`);
  }
  if (h.granularity === 'macro' && /^#{4,}\s/m.test(body)) errors.push(`${name}: macro глубже трёх уровней`);
  if (h.doc_mode === 'hybrid') {
    for (const label of ['[ANALYSIS]', '[EXECUTION]']) {
      if (!body.split('\n').some((line) => line.startsWith('## ') && line.endsWith(label))) {
        errors.push(`${name}: нет раздела ${label}`);
      }
    }
  }
  const parts = body.split(/^(?=#{2,4}\s)/m);
  for (const part of parts) {
    const head = part.split('\n')[0];
    if (/^#{2,4}\s.*\bWP-\d+/.test(head) && !part.split('\n').some((l) => /^[-*] \*\*Allocates:\*\*/.test(l) && SPEC.test(l))) {
      errors.push(`${name}: у «${head.replace(/^#+\s*/, '')}» нет поля Allocates с метками требований`);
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

test('roadmaps use the UPPA-MD v2 metadata', () => {
  const errors = ROADMAPS.flatMap((f) => check(f, fs.readFileSync(path.join(DOCS, f), 'utf8')));
  assert.deepStrictEqual(errors, []);
});

test('product documents use the UDS-SDP v2 lifecycle and metadata', () => {
  const states = new Set(['DRAFT', 'BASELINE', 'REALIZED', 'VERIFIED', 'ARCHIVED']);
  for (const f of PRODUCT_DOCS) {
    const h = header(fs.readFileSync(path.join(DOCS, f), 'utf8'));
    for (const field of ['doc_id', 'title', 'doc_role', 'revision', 'owner']) assert(h?.[field], `${f}: ${field}`);
    assert.equal(h.product_class, 'DOM-SOFT', f);
    assert(states.has(h.lifecycle_state), f);
    if (h.lifecycle_state !== 'DRAFT') assert(!OPEN_TOKEN.test(h.body), f);
  }
});

test('plan IDs resolve to a heading or a milestone in the macro blueprint', () => {
  const pattern = /\b(?:COL|DEC|GATE|BUF|WP)-\d+\b/g;
  const names = fs.readdirSync(PLAN).filter((f) => f.endsWith('.md'));
  const all = names.map((f) => fs.readFileSync(path.join(PLAN, f), 'utf8')).join('\n');
  const definitionLines = all.split('\n').filter((line) => /^#{2,3} /.test(line) || /\*\*\`GATE-\d+\`\*\*:/.test(line));
  const defined = new Set(definitionLines.flatMap((line) => line.match(pattern) || []));
  const missing = [...new Set(all.match(pattern))].filter((id) => !defined.has(id));
  assert.deepStrictEqual(missing, []);
});

test('architecture requirements and verification cards link to each other', () => {
  const architecture = fs.readFileSync(path.join(DOCS, 'ARCHITECTURE.md'), 'utf8');
  const cards = new Map(architecture.split(/^(?=### )/m).flatMap((card) => {
    const id = /^### \`((?:REQ|VER)-\d+)\`/.exec(card)?.[1];
    return id ? [[id, card]] : [];
  }));
  assert(cards.size > 0);
  for (const [id, card] of cards) {
    const targetPattern = id.startsWith('REQ-') ? /\[(VER-\d+)\]\(#/g : /\[(REQ-\d+)\]\(#/g;
    const targets = [...card.matchAll(targetPattern)].map((match) => match[1]);
    assert(targets.length > 0, id);
    for (const target of targets) assert(cards.get(target)?.includes(`[${id}](#`), `${id} → ${target}`);
  }
});

test('the checker catches broken files', () => {
  const ok = '---\nplan_id: P\ntitle: Т\ndoc_role: macro-blueprint\ndoc_mode: execution\n'
    + 'granularity: macro\nmaturity: frozen\nversion: 1.0.0\n---\n# Заголовок\n\nОбычный русский текст плана.\n';
  assert.deepStrictEqual(check('ok', ok), []);
  assert(check('a', ok.replace('execution\n', 'final\n')).some((e) => /doc_mode/.test(e)));
  const placeholder = '\nСрок `[TBD | Владелец | 2027-01-15]` ещё не известен.\n';
  assert(check('b', ok + placeholder).some((e) => /frozen/.test(e)));
  assert.deepStrictEqual(check('c', ok.replace('frozen', 'draft') + placeholder), []);
  assert(check('d', ok + '\n#### Слишком глубоко\n').some((e) => /глубже/.test(e)));
  const work = '\n### `WP-01`: Работа\n';
  assert(check('e', ok + work).some((e) => /Allocates/.test(e)));
  assert.deepStrictEqual(check('f', ok + work + '- **Allocates:** `OWN-§4`, `OPS`.\n'), []);
  assert(check('g', ok + '\nThis whole line is written in plain English words.\n').some((e) => /английском/.test(e)));
  assert(check('h', 'без шапки').some((e) => /шапки/.test(e)));
  assert(check('i', ok.replace('doc_mode: execution', 'doc_mode: hybrid')).some((e) => /ANALYSIS/.test(e)));
});

console.log(results.join('\n'));
console.log(failed ? `\n${failed} failed` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
