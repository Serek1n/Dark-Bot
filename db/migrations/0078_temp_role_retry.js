async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('temp_roles');
  if (!columns.retryAt) await sequelize.query('ALTER TABLE temp_roles ADD COLUMN retryAt DATETIME');
  await sequelize.query('CREATE INDEX IF NOT EXISTS temp_roles_retry_expiry ON temp_roles (retryAt, expiresAt)');
}

module.exports = { name: '0078_temp_role_retry', up };
