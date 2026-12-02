// The buyer's email kept with each ruble order (user_emails is a new table: sequelize.sync() creates it).
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(rub_orders);');
  if (!cols.length || cols.some((c) => c.name === 'email')) return;
  await sequelize.query('ALTER TABLE rub_orders ADD COLUMN email VARCHAR(254);').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0037_buyer_email', up };
