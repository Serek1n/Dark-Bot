// The counter «взяли» of Dark's designs (bot/modules/designs.js noteUse): a design of Dark needs no «Взять», so nobody was written
// down and the counter stayed 0. What is known for sure is who has a theme of Dark on their panel now: they are written down
// once (via free), and the counter of each Dark design becomes the number of people written down for it. Nothing is guessed.
async function has(sequelize, table) {
  const [rows] = await sequelize.query(`SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`);
  return rows.length > 0;
}
async function up({ sequelize }) {
  if (!(await has(sequelize, 'designs')) || !(await has(sequelize, 'design_purchases')) || !(await has(sequelize, 'user_prefs'))) return;
  const now = new Date().toISOString().replace('T', ' ').replace('Z', ' +00:00');
  await sequelize.query(`INSERT OR IGNORE INTO design_purchases (designId, userId, via, price, authorShare, createdAt, updatedAt)
    SELECT p.panelDesignId, p.userId, 'free', 0, 0, ?, ? FROM user_prefs p JOIN designs d ON d.id = p.panelDesignId WHERE d.official = 1`, { replacements: [now, now] });
  await sequelize.query(`UPDATE designs SET installs = (SELECT COUNT(*) FROM design_purchases dp WHERE dp.designId = designs.id) WHERE official = 1`);
}
module.exports = { name: '0071_design_uses', up };
