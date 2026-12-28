async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('guild_settings');
  for (const column of ['betaEnabled', 'reactionRolesEnabled', 'interactiveEnabled']) {
    if (columns[column]) await sequelize.query(`ALTER TABLE guild_settings DROP COLUMN "${column}"`);
  }
}

module.exports = { name: '0083_retired_settings', up };
