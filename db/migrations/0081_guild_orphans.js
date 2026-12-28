const children = require('../guildChildren');

async function up({ sequelize }) {
  const { queryGenerator } = sequelize.getQueryInterface();
  for (const [parent, child, ref] of children) {
    const parents = queryGenerator.quoteTable(sequelize.models[parent].getTableName());
    const entries = queryGenerator.quoteTable(sequelize.models[child].getTableName());
    const reference = queryGenerator.quoteIdentifier(ref);
    await sequelize.query(`DELETE FROM ${entries} WHERE NOT EXISTS (
      SELECT 1 FROM ${parents} WHERE ${parents}."id" = ${entries}.${reference}
    )`);
  }
}

module.exports = { name: '0081_guild_orphans', up };
