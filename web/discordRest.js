const rest = require('../shared/discordRest');

module.exports = { ...rest, createBotApi: () => rest.createBotApi(require('./botBridge').getClient) };
