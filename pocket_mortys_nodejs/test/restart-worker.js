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
    for (const mode of ['BOTS','ARENA','RAID','MOVING','DIMENSIONS']) delete process.env['PM_NODE_'+mode];
    process.env.PM_NODE_CHALLENGES = 'rotate-v1';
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
    if (crash!=='reload') world.activeSseConnections.set(player,event=>{
        if (event!=='battle:move-timer-started') return;
        const challenges = require('../lib/challenges');
        const commit = challenges.commit;
        mock.method(challenges,'commit',(db,...args)=>{
            const persist = db.commit.bind(db);
            mock.method(db,'commit',async ()=>{
                // Both the capture and challenge updates have executed. Kill the
                // worker before either private notification can leave the server.
                const [[{completed}]] = await db.query('SELECT COUNT(*) AS completed FROM challenge_assignments '+
                    "WHERE tag IN ('BattleCatchPvWM','UseItemNumber') AND progress=target AND is_daily=1");
                assert.equal(completed,2);
                if (crash==='before') process.exit(71);
                await persist();
                process.exit(72);
            });
            return commit(db,...args);
        });
    });
    process.send(listener.address().port);
});
