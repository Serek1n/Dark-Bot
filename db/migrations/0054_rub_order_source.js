// The payment funnel by the source of the visit (web/middleware/visitSource.js): rub_orders.source.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(rub_orders);');
  if (!cols.length || cols.some((c) => c.name === 'source')) return;
  await sequelize.query('ALTER TABLE rub_orders ADD COLUMN source VARCHAR(48);').catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
module.exports = { name: '0054_rub_order_source', up };
