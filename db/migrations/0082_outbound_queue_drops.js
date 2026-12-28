async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('outbound_hooks');
  if (!columns.queueDrops) await sequelize.query('ALTER TABLE outbound_hooks ADD COLUMN queueDrops INTEGER NOT NULL DEFAULT 0');
}

module.exports = { name: '0082_outbound_queue_drops', up };
