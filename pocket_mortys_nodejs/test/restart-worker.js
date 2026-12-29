'use strict';
// Child process only. The parent supplies a disposable DB over IPC.
const {once} = require('node:events');
const {mock} = require('node:test');
const {EventEmitter} = require('node:events');
const assert = require('node:assert/strict');
const world = require('../lib/world');
process.once('message',async ({connection,room,player,spawn,crash})=>{
    assert.equal(connection.host,'127.0.0.1');
    assert.equal(connection.database,'shop_test');
    process.env.PM_NODE_GROWTH = 'campaign-v1';
    for (const mode of ['BOTS','ARENA','RAID','MOVING','CHALLENGES','DIMENSIONS']) delete process.env['PM_NODE_'+mode];
    const pool = require('mysql2/promise').createPool(connection);
    const runtime = require('../lib/runtime');
    runtime.android = {pool,port:0,udpHost:'127.0.0.1',install(){}};
    mock.method(require('node:dgram'),'createSocket',()=>Object.assign(new EventEmitter(),{bind(){}}));
    require('../official_game_server');
    const {listener} = runtime.android;
    await once(listener,'listening');
    // Wait for the real startup population before installing a deterministic encounter.
    const delay = require('node:timers/promises').setTimeout;
    for (let i=0;i<200 && !world.SpawnedMorties.has(room);i++) await delay(10);
    assert.ok(world.SpawnedMorties.has(room));
    world.SpawnedMorties.set(room,[{wild_morty_id:spawn,state:'WORLD',morty_id:'MortyScruffy',
        is_shiny:'Shiny',placement:[1,2]}]);
    world.activeSseConnections.set(player,(event,data)=>{
        if (event==='battle:turn-result' && crash==='after' && JSON.parse(data).outcome==='CAUGHT') process.exit(72);
        if (event==='battle:move-timer-started' && crash==='before') {
            const commit = require('../lib/challenges');
            mock.method(commit,'commit',()=>process.exit(71));
        }
    });
    process.send(listener.address().port);
});
