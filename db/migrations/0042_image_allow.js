// «Allow picture»: pictures a moderator allowed (the AI never removes their copies) live next to the banned ones.
async function up({ sequelize }) {
  // And a banned picture's ORB keypoints (bot/modules/imageKeypoints.js): its cut-out and turned copies are caught too.
  const [cols] = await sequelize.query('PRAGMA table_info(banned_images);');
  if (!cols.length) return;
  const add = async (name, sql) => {
    if (cols.some((c) => c.name === name)) return;
    await sequelize.query(`ALTER TABLE banned_images ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
  };
  await add('kind', "kind VARCHAR(8) NOT NULL DEFAULT 'ban'");
  await add('orb', 'orb TEXT');
}
module.exports = { name: '0042_image_allow', up };
