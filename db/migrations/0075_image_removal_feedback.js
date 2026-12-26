// Existing feedback does not say whether Discord actually accepted the deletion.
async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('image_mod_events');
  if (columns.removed) return;
  await sequelize.query('ALTER TABLE image_mod_events ADD COLUMN removed TINYINT(1)');
}

module.exports = { name: '0075_image_removal_feedback', up };
