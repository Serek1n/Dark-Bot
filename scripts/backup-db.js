// A consistent copy of the database while the bot keeps running (SQLite "VACUUM INTO"), into data/backups/.
// Used by scripts/update.sh before every switch of version (the 10 newest are kept) and once a day by the bot itself
// (label "daily", the 7 newest are kept). BACKUP_COPY_DIR in .env puts a second copy somewhere else.
//   node scripts/backup-db.js [label]
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');

/**
 * VACUUM INTO `out`: with the native sqlite3 package when it is installed, else with Node's own node:sqlite (Node 22+),
 * so a copy is made even where the native module did not build. Resolves, or rejects with the error.
 */
function vacuumInto(file, out) {
  let sqlite3 = null;
  try { sqlite3 = require('sqlite3'); } catch { /* not built here: node:sqlite below */ }
  if (sqlite3) {
    return new Promise((resolve, reject) => {
      const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (err) => {
        if (err) return reject(Object.assign(err, { open: true }));
        db.configure('busyTimeout', 10000);
        db.run('VACUUM INTO ?', [out], (e) => { db.close(); return e ? reject(e) : resolve('sqlite3'); });
      });
    });
  }
  return new Promise((resolve, reject) => {
    let db;
    try {
      const { DatabaseSync } = require('node:sqlite');
      try { db = new DatabaseSync(file, { readOnly: true }); } catch (err) { return reject(Object.assign(err, { open: true })); }
      db.exec('PRAGMA busy_timeout = 10000');
      db.prepare('VACUUM INTO ?').run(out);
      resolve('node:sqlite');
    } catch (e) { reject(e); } finally { try { db?.close(); } catch { /* closed */ } }
  });
}

const root = path.join(__dirname, '..');
const dbFile = path.resolve(root, process.env.DATABASE_PATH || './data/dark.sqlite');
const dir = path.join(path.dirname(dbFile), 'backups');
const label = String(process.argv[2] || 'manual').replace(/[^\w.-]/g, '_').slice(0, 40);
const KEEP = 10;
const KEEP_DAILY = 7;

if (!fs.existsSync(dbFile)) { console.log('База ещё не создана — копировать нечего.'); process.exit(0); }
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const out = path.join(dir, `${path.basename(dbFile, '.sqlite')}-${stamp}-${label}.sqlite`);
vacuumInto(dbFile, out).then(() => {
  {
    try { fs.chmodSync(out, 0o600); } catch { /* best effort */ }
    // Daily copies and the copies made before an update are counted apart: a week of daily ones must not push out
    // the copy taken right before a version switch (and the other way round).
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite')).sort().reverse();
    const isDaily = (f) => /-daily\.sqlite$/.test(f);
    const old = [...all.filter(isDaily).slice(KEEP_DAILY), ...all.filter((f) => !isDaily(f)).slice(KEEP)];
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    // BACKUP_COPY_DIR: a second place for the copy (another disk, a mounted cloud folder), so a lost disk is not a lost database.
    const second = String(process.env.BACKUP_COPY_DIR || '').trim();
    if (second) {
      try {
        fs.mkdirSync(second, { recursive: true, mode: 0o700 });
        fs.copyFileSync(out, path.join(second, path.basename(out)));
        const there = fs.readdirSync(second).filter((f) => f.endsWith('.sqlite')).sort().reverse();
        for (const f of [...there.filter(isDaily).slice(KEEP_DAILY), ...there.filter((f) => !isDaily(f)).slice(KEEP)]) fs.rmSync(path.join(second, f), { force: true });
        console.log(`Вторая копия: ${path.join(second, path.basename(out))}`);
      } catch (copyErr) { console.error('Вторая копия не сделана:', copyErr.message); }
    }
    console.log(`Копия базы: ${path.relative(root, out)}`);
  }
}, (e) => {
  console.error(e.open ? 'Не удалось открыть базу:' : 'Копия не сделана:', e.message);
  process.exit(1);
});
