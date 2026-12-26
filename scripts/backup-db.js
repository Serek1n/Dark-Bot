// A consistent copy of the database while the bot keeps running (SQLite "VACUUM INTO"), into data/backups/.
// Used by scripts/update.sh before every switch of version (the 10 newest are kept) and once a day by the bot itself
// (label "daily", the 7 newest are kept). BACKUP_COPY_DIR in .env puts a second copy somewhere else.
//   node scripts/backup-db.js [label]
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');

/**
 * VACUUM INTO `out`: with the native sqlite3 package when it is installed, else with Node's own node:sqlite,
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

function rotate(folder, prefix, current, keep, daily) {
  const pattern = /^\d{4}(?:-\d{2}){5}-\d{3}-([\w.-]+)\.sqlite$/;
  const copies = fs.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => {
      if (!entry.isFile() || entry.name === current || !entry.name.startsWith(prefix)) return false;
      const match = pattern.exec(entry.name.slice(prefix.length));
      return match && (match[1] === 'daily') === daily;
    })
    .map((entry) => entry.name).sort().reverse();
  for (const name of copies.slice(keep - 1)) fs.rmSync(path.join(folder, name), { force: true });
}

async function main() {
  if (!fs.existsSync(dbFile)) { console.log('База ещё не создана — копировать нечего.'); return; }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:T.]/g, '-').slice(0, 23);
  const suffix = `${stamp}-${label}.sqlite`;
  const prefix = path.basename(dbFile) + '--';
  const name = prefix + suffix;
  const out = path.join(dir, name);
  const staging = path.join(dir, '.' + name + '.' + process.pid + '.partial');
  try {
    await vacuumInto(dbFile, staging);
    fs.chmodSync(staging, 0o600);
    fs.linkSync(staging, out);
  } finally { fs.rmSync(staging, { force: true }); }

  const daily = label === 'daily';
  const keep = daily ? KEEP_DAILY : KEEP;
  rotate(dir, prefix, name, keep, daily);
  if (!fs.statSync(out).size) throw new Error('Создана пустая копия базы.');
  console.log(`Копия базы: ${path.relative(root, out)}`);

  const second = String(process.env.BACKUP_COPY_DIR || '').trim();
  if (!second) return;
  const id = require('node:crypto').createHash('sha256').update(dbFile).digest('hex').slice(0, 16);
  const remotePrefix = prefix + id + '--';
  const remoteName = remotePrefix + suffix;
  const destination = path.join(second, remoteName);
  const temp = destination + '.' + process.pid + '.partial';
  try {
    fs.mkdirSync(second, { recursive: true, mode: 0o700 });
    try {
      fs.copyFileSync(out, temp, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(temp, 0o600);
      fs.renameSync(temp, destination);
    } finally { fs.rmSync(temp, { force: true }); }
    rotate(second, remotePrefix, remoteName, keep, daily);
    console.log(`Вторая копия: ${destination}`);
  } catch (err) { console.error('Вторая копия не сделана:', err.message); }
}

main().catch((err) => {
  console.error(err.open ? 'Не удалось открыть базу:' : 'Копия не сделана:', err.message);
  process.exitCode = 1;
});
