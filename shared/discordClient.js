let client = null;

function setClient(value) { client = value || null; }
function clientReady() { return client ? Boolean(client.isReady?.()) : null; }
function getClient() { return client && (typeof client.isReady !== 'function' || client.isReady()) ? client : null; }

module.exports = { setClient, clientReady, getClient };
