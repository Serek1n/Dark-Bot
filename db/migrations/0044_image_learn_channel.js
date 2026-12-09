// The AI learning channel of «Картинки (ИИ)»: members post pictures there to teach the AI, and a picture the AI let
// through gets a question too — so the question remembers whether the AI flagged the picture.
async function up({ sequelize }) {
  const [cols] = await sequelize.query('PRAGMA table_info(image_mod_events);');
  if (!cols.length) return;
  for (const [name, sql] of [['flagged', 'flagged TINYINT(1) NOT NULL DEFAULT 1']]) {
    if (cols.some((c) => c.name === name)) continue;
    await sequelize.query(`ALTER TABLE image_mod_events ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  }
}
module.exports = { name: '0044_image_learn_channel', up };
