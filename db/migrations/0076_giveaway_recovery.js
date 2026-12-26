async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('giveaways');
  for (const [name, type] of [['planKey', 'VARCHAR(255)'], ['retryAt', 'DATETIME'], ['payable', 'TEXT']]) {
    if (!columns[name]) await sequelize.query(`ALTER TABLE giveaways ADD COLUMN ${name} ${type}`);
  }
  await sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS giveaways_plan ON giveaways (guildId, planKey)');
}

module.exports = { name: '0076_giveaway_recovery', up };
