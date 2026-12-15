// Prices reworked (2026-12): promotion per day — «Выделение» 100 → 60, «Рекомендации» 200 → 120, «Закрепление» 300 → 200;
// a month of Support Pack for DARK Coins 1500 → 400 (SP+ 3000 → 800). A saved price is changed only when it is still the
// old default (the owner never set his own): a price the owner chose himself stays as it is.
const PROMO = { price_highlight: ['100', '60'], price_featured: ['200', '120'], price_pin: ['300', '200'] };
const SP = { coinMonth: [1500, 400], coinPlusMonth: [3000, 800] };
async function up({ sequelize }) {
  const [tables] = await sequelize.query("SELECT name FROM sqlite_master WHERE type='table' AND name='platform_settings'");
  if (!tables.length) return;
  for (const [key, [was, now]] of Object.entries(PROMO)) {
    await sequelize.query('UPDATE platform_settings SET value = ? WHERE key = ? AND value = ?', { replacements: [now, key, was] });
  }
  const [rows] = await sequelize.query("SELECT value FROM platform_settings WHERE key = 'support_pack'");
  if (!rows.length) return;
  let o; try { o = JSON.parse(rows[0].value || '{}'); } catch { return; }
  let changed = false;
  for (const [k, [was, now]] of Object.entries(SP)) if (Number(o[k]) === was) { o[k] = now; changed = true; }
  if (changed) await sequelize.query("UPDATE platform_settings SET value = ? WHERE key = 'support_pack'", { replacements: [JSON.stringify(o)] });
}
module.exports = { name: '0053_price_rework', up };
