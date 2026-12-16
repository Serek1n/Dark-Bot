// The AI check of the text of messages (bot/modules/textAi.js): its settings — guild_settings.textAiConfig;
// how a moderator wants member histories shown (bot/modules/memberHistory.js) — user_prefs.historyView;
// where on a picture (or in which frame) the AI saw what it removed (bot/modules/imageLearn.js) — image_mod_events.place.
// The shared verdicts of moderators (bot/modules/verdicts.js) are new tables, made by sync.
async function addColumn(sequelize, table, column, type) {
  const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
  if (!cols.length || cols.some((c) => c.name === column)) return;
  await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
}
async function up({ sequelize }) {
  await addColumn(sequelize, 'guild_settings', 'textAiConfig', "TEXT DEFAULT '{}'");
  await addColumn(sequelize, 'user_prefs', 'historyView', 'TEXT');
  await addColumn(sequelize, 'image_mod_events', 'place', 'VARCHAR(80)');
}
module.exports = { name: '0057_text_ai_verdicts', up };
