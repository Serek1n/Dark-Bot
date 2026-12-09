// Support Pack+: its own term on support_packs; the markup of SP+ hosts, the bids of advertisers and the prices of the
// last showcase on promo_plans. (SP-tags have their own new tables, made by sync.)
async function up({ sequelize }) {
  const add = async (table, list) => {
    const [cols] = await sequelize.query(`PRAGMA table_info(${table});`);
    if (!cols.length) return;
    for (const [name, sql] of list) {
      if (cols.some((c) => c.name === name)) continue;
      await sequelize.query(`ALTER TABLE ${table} ADD COLUMN ${sql};`).catch((err) => { if (!/duplicate column/i.test(String(err.message))) throw err; });
    }
  };
  await add('support_packs', [['plusUntil', 'plusUntil DATETIME']]);
  await add('promo_plans', [['markup', 'markup INTEGER NOT NULL DEFAULT 0'], ['bid', 'bid INTEGER'], ['shownPrices', 'shownPrices TEXT']]);
}
module.exports = { name: '0047_support_pack_plus', up };
