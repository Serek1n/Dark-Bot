async function up({ sequelize }) {
  // Open goals from older versions could have lost a contribution when its author erased their data.
  await sequelize.query(`UPDATE economy_goals AS goal
    SET raised = COALESCE((SELECT SUM(c.amount) FROM economy_goal_contribs c WHERE c.goalId = goal.id), 0)
    WHERE goal.status = 'open'
      AND goal.raised <> COALESCE((SELECT SUM(c.amount) FROM economy_goal_contribs c WHERE c.goalId = goal.id), 0)`);
}

module.exports = { name: '0080_goal_contributions', up };
