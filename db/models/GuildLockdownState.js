const { DataTypes, Model } = require('sequelize');

// The alarm mode of a server (/lockdown, the «Тревожный режим» button, the anti-raid detector): what the bot changed, so that
// «Снять lockdown» puts every channel back exactly as it was. One row per server; a lifted lockdown stays as the last one.
module.exports = (sequelize) => {
  class GuildLockdownState extends Model {}
  GuildLockdownState.init(
    {
      guildId: { type: DataTypes.STRING, primaryKey: true },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      mode: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'lock' }, // lock (nobody writes) | slowmode
      reason: { type: DataTypes.STRING(300), allowNull: true },
      startedBy: { type: DataTypes.STRING, allowNull: true }, // a member, or null when the anti-raid detector started it
      auto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      startedAt: { type: DataTypes.DATE, allowNull: true },
      endsAt: { type: DataTypes.DATE, allowNull: true }, // lifted by itself then (null: by hand)
      liftedAt: { type: DataTypes.DATE, allowNull: true },
      liftedBy: { type: DataTypes.STRING, allowNull: true },
      // [{ id, had: { allow, deny } | null, rate }] — @everyone's overwrite and the slowmode of each changed channel before
      channelsJson: { type: DataTypes.TEXT, allowNull: false, defaultValue: '[]' },
      invitesPaused: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // the bot paused the invites (and resumes them)
      messageJson: { type: DataTypes.TEXT, allowNull: true } // { channelId, messageId } of the alarm message with «Снять lockdown»
    },
    { sequelize, modelName: 'GuildLockdownState', tableName: 'guild_lockdown_state' }
  );
  return GuildLockdownState;
};
