async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings)');
  if (cols.length && !cols.some((c) => c.name === 'tempVoiceTriggerAccess')) {
    await sequelize.query("ALTER TABLE guild_settings ADD COLUMN tempVoiceTriggerAccess TEXT DEFAULT '{}'");
  }
}
module.exports = { name: '0073_voice_trigger_access', up };
