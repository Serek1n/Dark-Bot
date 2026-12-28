async function up({ sequelize }) {
  await sequelize.query(`DELETE FROM image_mod_examples WHERE id NOT IN (
    SELECT MIN(id) FROM image_mod_examples GROUP BY guildId, kind, emb
  )`);
  await sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS image_mod_examples_embedding ON image_mod_examples (guildId, kind, emb)');
}

module.exports = { name: '0084_image_examples_unique', up };
