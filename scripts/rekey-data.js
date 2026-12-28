// Смена ключа шифрования (DATA_KEY): всё, что бот хранит в базе зашифрованным (адреса и подписи вебхуков, токен форума
// логов, токены GitHub), перешифровывается новым ключом. Без этого после смены ключа их пришлось бы вводить в панели заново.
//   1. В .env: OLD_DATA_KEY=<прежний ключ>, DATA_KEY=<новый, от 24 символов>. Если DATA_KEY раньше был пуст,
//      прежний ключ — это SESSION_SECRET.
//   2. pm2 stop dark-bot
//   3. node scripts/rekey-data.js            только проверка: сколько значений читается прежним ключом
//      node scripts/rekey-data.js --apply    копия базы и перешифровка (всё или ничего)
//   4. pm2 start dark-bot; строку OLD_DATA_KEY из .env удалить.
// Сами ключи и расшифрованные значения не печатаются.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const path = require('path');
const { spawnSync } = require('child_process');
const { keyOf, seal, open, MIN_SECRET_LENGTH, LEGACY_SECRET_LENGTH } = require('../db/crypto');

const SEALED = /enc:v1:[A-Za-z0-9+/=]+/g; // also inside a JSON text
const q = (name) => `"${String(name).replace(/"/g, '""')}"`;
const canOpen = (v, k) => { try { open(v, k); return true; } catch { return false; } };

/** Goes over every text of every table; `apply` writes. Returns { changed, already, unreadable: ['table.column', …] }. */
async function rekey(sequelize, oldKey, newKey, { apply = false } = {}) {
  const from = keyOf(oldKey); const to = keyOf(newKey);
  const out = { changed: 0, already: 0, unreadable: [] };
  const writes = [];
  return sequelize.transaction({ type: 'IMMEDIATE' }, async (transaction) => {
    const all = async (sql, replacements) => (await sequelize.query(sql, { replacements, transaction }))[0];
    for (const { name: table } of await all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
      for (const { name: column } of await all(`PRAGMA table_info(${q(table)})`)) {
        for (const { id, v } of await all(`SELECT rowid AS id, ${q(column)} AS v FROM ${q(table)} WHERE typeof(${q(column)}) = 'text' AND instr(${q(column)}, 'enc:v1:') > 0`)) {
          const next = v.replace(SEALED, (x) => {
            if (canOpen(x, from)) { out.changed++; return seal(open(x, from), to); }
            if (canOpen(x, to)) out.already++; else out.unreadable.push(`${table}.${column}`);
            return x;
          });
          if (next !== v) writes.push([table, column, id, next]);
        }
      }
    }
    // a value neither key reads: most likely a wrong OLD_DATA_KEY — nothing is written
    if (apply && !out.unreadable.length) for (const [t, c, id, v] of writes) await all(`UPDATE ${q(t)} SET ${q(c)} = ? WHERE rowid = ?`, [v, id]);
    return out;
  });
}

async function main() {
  const apply = process.argv.includes('--apply');
  const oldKey = process.env.OLD_DATA_KEY || ''; const newKey = process.env.DATA_KEY || '';
  if (oldKey.length < LEGACY_SECRET_LENGTH) throw new Error('В .env нет OLD_DATA_KEY (прежний ключ).');
  if (newKey.trim().length < MIN_SECRET_LENGTH) throw new Error('В .env нет нового DATA_KEY или он короче 24 символов.');
  if (oldKey === newKey) throw new Error('OLD_DATA_KEY и DATA_KEY одинаковые: менять нечего.');
  const { sequelize } = require('../db');
  await sequelize.query('PRAGMA busy_timeout = 10000');
  if (apply && spawnSync(process.execPath, [path.join(__dirname, 'backup-db.js'), 'before-rekey'], { stdio: 'inherit' }).status !== 0) throw new Error('Копия базы не сделана, поэтому ключ не меняю.');
  const r = await rekey(sequelize, oldKey, newKey, { apply });
  console.log(`Читается прежним ключом: ${r.changed}, уже новым: ${r.already}, не читается: ${r.unreadable.length}`);
  if (r.unreadable.length) throw new Error(`Не читаются ни одним ключом: ${[...new Set(r.unreadable)].join(', ')}. Ничего не изменено. Проверьте OLD_DATA_KEY; если это старые сломанные значения, очистите их в панели.`);
  console.log(apply ? 'Готово: всё перешифровано новым ключом. Запустите бота и удалите OLD_DATA_KEY из .env.' : 'Это была проверка, база не изменена. Для перешифровки остановите бота и добавьте --apply.');
  await sequelize.close();
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { rekey };
