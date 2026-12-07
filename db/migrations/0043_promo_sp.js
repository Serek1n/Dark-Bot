// Support Pack in «Обмен рекламой»: the market of each category a server shows (fine tuning).
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(promo_plans);');
  if (!cols.length) return;
  for (const [name, sql] of [['modes', 'modes TEXT']]) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE promo_plans ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
module.exports = { name: '0043_promo_sp', up };
