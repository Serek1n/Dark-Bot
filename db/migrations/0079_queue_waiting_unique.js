async function up({ sequelize }) {
  await sequelize.transaction({ type: 'IMMEDIATE' }, async (transaction) => {
    // Keep active calls and the oldest waiting place. Preserve old records as queue history.
    await sequelize.query(`UPDATE queue_entries AS entry SET status = 'left', doneAt = CURRENT_TIMESTAMP
      WHERE entry.status = 'waiting' AND EXISTS (
        SELECT 1 FROM queue_entries AS prior
        WHERE prior.queueId = entry.queueId AND prior.userId = entry.userId
          AND (prior.status = 'called' OR (prior.status = 'waiting' AND prior.id < entry.id))
      )`, { transaction });
    await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS queue_waiting_member
      ON queue_entries (queueId, userId) WHERE status = 'waiting'`, { transaction });
  });
}

module.exports = { name: '0079_queue_waiting_unique', up };
