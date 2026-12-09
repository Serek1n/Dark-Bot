// «Временные голосовые»: who may create rooms (roles that may not, roles that only may) and rooms as stages.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(guild_settings);');
  if (!cols.length) return;
  for (const [name, sql] of [
    ['tempVoiceDenyRoles', "tempVoiceDenyRoles TEXT DEFAULT '[]'"],
    ['tempVoiceAllowRoles', "tempVoiceAllowRoles TEXT DEFAULT '[]'"],
    ['tempVoiceKind', "tempVoiceKind VARCHAR(255) DEFAULT 'voice'"]
  ]) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE guild_settings ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
module.exports = { name: '0045_temp_voice_roles_stage', up };
