// The original creator need not be the last editor. Old role actions need a fresh approval.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(custom_commands)');
  if (cols.length && !cols.some((c) => c.name === 'updatedBy')) {
    await sequelize.query('ALTER TABLE custom_commands ADD COLUMN updatedBy VARCHAR(255)');
  }
}
module.exports = { name: '0072_command_editor', up };
