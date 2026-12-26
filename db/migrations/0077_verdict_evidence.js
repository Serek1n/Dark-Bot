async function up({ sequelize }) {
  const columns = await sequelize.getQueryInterface().describeTable('verdicts');
  if (!columns.evidenceDigest) await sequelize.query('ALTER TABLE verdicts ADD COLUMN evidenceDigest VARCHAR(64)');
}

module.exports = { name: '0077_verdict_evidence', up };
