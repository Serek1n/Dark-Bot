// Tables that belong to a server through their parent rather than a guildId column.
module.exports = [
  ['Appeal', 'AppealNote', 'appealId'],
  ['EconomyGoal', 'EconomyGoalContrib', 'goalId'],
  ['Giveaway', 'GiveawayEntry', 'giveawayId'],
  ['Playlist', 'PlaylistTrack', 'playlistId'],
  ['Tournament', 'TournamentMatch', 'tournamentId'],
  ['Tournament', 'TournamentEntrant', 'tournamentId'],
  ['LfgGroup', 'LfgMember', 'groupId'],
  ['MeetPoll', 'MeetVote', 'pollId'],
  ['InboundHook', 'InboundReceipt', 'hookId'],
  ['InboundHook', 'InboundThread', 'hookId'],
  ['OutboundHook', 'OutboundDelivery', 'hookId'],
  ['ApiKey', 'ApiKeyOp', 'keyId']
];
