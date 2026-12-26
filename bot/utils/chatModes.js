const MODES = ['all', 'mention', 'some', 'off'];
const EXTERNAL_MODES = ['inherit', ...MODES];

const channelConfig = (cfg, id, parentId) => cfg.channels?.find((c) => c.channelId === id || (parentId && c.channelId === parentId)) || null;
const externalModeOf = (profile) => EXTERNAL_MODES.includes(profile?.replyMode) ? profile.replyMode : 'inherit';
const localModeOf = (cfg, id, parentId) => channelConfig(cfg, id, parentId)?.mode ?? (cfg.mentions === 'off' ? 'off' : 'mention');

function externalModeFor(profile, cfg, id, parentId) {
  if (!profile?.external || profile.channel !== id) return 'off';
  const mode = externalModeOf(profile);
  return mode === 'inherit' ? localModeOf(cfg, id, parentId) : mode;
}

module.exports = { MODES, EXTERNAL_MODES, channelConfig, externalModeOf, localModeOf, externalModeFor };
