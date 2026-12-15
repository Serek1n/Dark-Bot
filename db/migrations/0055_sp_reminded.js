// The reminder before Support Pack ends (bot/modules/supportPack.js remindEnding): support_packs.remindedUntil.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(support_packs);');
  if (!cols.length || cols.some((c) => c.name === 'remindedUntil')) return;
  await sequelize.query('ALTER TABLE support_packs ADD COLUMN remindedUntil DATETIME;').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0055_sp_reminded', up };
