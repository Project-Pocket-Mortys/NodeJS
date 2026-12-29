'use strict';
const assert = require('node:assert/strict');
const {stream,until} = require('./stream');
const {randomUUID} = require('node:crypto');

// Shared baseline fixture with owner p, session s and secret one.
module.exports = async function retireSession(t,reason,{env,ready,battle_id,spawn}) {
    const owner = await stream(env,t,'s');
    assert.equal((await ready()).status,200);
    const battle = env.battles.get(battle_id);
    assert.equal(spawn.state,'BATTLE');
    const [[before]] = await env.pool.query("SELECT session_id,room_id FROM users WHERE player_id='q'");
    if (reason==='login') {
        const response = await fetch(env.origin+'/user/login',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({secret:'one',consent_identifier:randomUUID()})});
        assert.equal(response.status,200);
        assert.ok((await response.json()).session_url);
    } else {
        await env.pool.query("UPDATE users SET last_seen=NOW()-INTERVAL 90 SECOND WHERE player_id='p'");
        await env.pool.query("CREATE TRIGGER hold_room BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
        try {
            await env.sweepSessions();
            assert.equal(env.battles.get(battle_id),battle);
            assert.equal(spawn.state,'BATTLE');
            assert.ok(env.world.activeSseConnections.has('p'));
        } finally { await env.pool.query('DROP TRIGGER hold_room'); }
        await env.sweepSessions();
    }
    assert.equal(env.battles.has(battle_id),false);
    assert.equal(battle.state,'ENDED');
    assert.equal(spawn.state,'WORLD');
    await until(()=>!env.world.activeSseConnections.has('p'));
    await owner.done;
    const [[after]] = await env.pool.query("SELECT session_id,room_id FROM users WHERE player_id='q'");
    assert.deepEqual(after,before);
    assert.deepEqual(owner.messages.filter(([name])=>name==='battle:turn-result').map(([,data])=>data.outcome),
        reason==='login' ? [] : ['ABANDONED']);
};
