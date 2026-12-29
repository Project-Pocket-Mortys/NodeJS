'use strict';
const {activeSseConnections} = require('./world');

// HTTP admission responses omit the battle ID. Resolve the current stream again
// at delivery so a same-session reconnect can take over while SQL is pending.
function canReceiveBattle(player,session) {
    const stream = activeSseConnections.get(String(player));
    return typeof stream==='function' || (stream?.sessionHex===session.replaceAll('-','') &&
        typeof stream.sseSend==='function' && (stream.writable?.() ?? true));
}

module.exports = {canReceiveBattle};
