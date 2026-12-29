'use strict';
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {fork} = require('node:child_process');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer({growth:true});
const sql = async (query,args=[]) => (await env.pool.execute(query,args))[0];

test('worker exits before commit and before capture delivery preserve one durable chip debit and grant',async t=>{
    const session_id = randomUUID(),room = 'meadow';
    let origin = env.origin;
    async function post(path,fields={}) {
        return fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(5000)});
    }
    assert.equal((await post('/user/register',{username:'Restart',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{player_id:player,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session_id,room]);
    await sql("UPDATE owned_items SET quantity=2 WHERE item_id='ItemMortyChip'");
    const stock = async ()=>(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0].quantity;
    const receipt = async id=>(await sql('SELECT * FROM wild_encounters WHERE battle_id=?',[id]))[0];
    const move = battle_id=>post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'});
    let previous,interrupted;
    const fresh = randomUUID(), foreign = randomUUID();
    for (const crash of ['before','after','reload']) {
        const spawn = randomUUID();
        const worker = fork(require.resolve('./restart-worker'),[],{execArgv:[],silent:true});
        worker.stdout.resume();
        worker.stderr.pipe(process.stderr,{end:false});
        const exit = once(worker,'exit');
        t.after(async ()=>{ if (worker.exitCode===null && !worker.signalCode) worker.kill(); await exit; });
        const port = once(worker,'message',{signal:AbortSignal.timeout(10000)});
        worker.send({connection:env.connection,player,room,spawn,crash});
        const [number] = await Promise.race([port,exit.then(([code])=>{throw Error('Early worker exit '+code);})]);
        origin = 'http://127.0.0.1:'+number;
        if (previous) {
            assert.equal((await move(previous)).status,404);
            assert.equal((await post('/session/battle/ready',{battle_id:previous})).status,404);
        }
        if (crash==='reload') {
            const profile = await (await post('/session/player-details')).json();
            assert.equal(profile.owned_morties.length,2);
            const caught = profile.owned_morties.find(m=>m.morty_id==='MortyScruffy');
            assert.equal(caught.variant,'Shiny');
            assert.deepEqual(profile.decks[0].owned_morty_ids,[owned_morty_id]);
            const row = await receipt(previous);
            assert.equal(row.outcome,'CAUGHT');
            assert.equal(row.turn_number,1);
            const [saved] = await sql('SELECT * FROM owned_morties WHERE id=?',[row.captured_row_id]);
            assert.equal(saved.owned_morty_id,caught.owned_morty_id);
            assert.deepEqual(await require('../lib/growth').read(env.pool,saved),row.growth_json);
            assert.equal(await stock(),1);
            assert.equal((await receipt(interrupted)).outcome,'ABANDONED');
            const active = await sql("SELECT battle_id FROM wild_encounters WHERE outcome='ACTIVE'");
            assert.deepEqual(active.map(r=>r.battle_id).sort(),[fresh,foreign].sort());
            break;
        }
        if (crash==='after') {
            await sql("CREATE TRIGGER reject_cleanup AFTER UPDATE ON wild_encounters FOR EACH ROW "+
                "BEGIN IF NEW.outcome='ABANDONED' THEN SIGNAL SQLSTATE '45000'; END IF; END");
            try {
                assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:spawn})).status,500);
                assert.equal((await receipt(interrupted)).outcome,'ACTIVE');
                assert.equal((await sql('SELECT battle_id FROM wild_encounters WHERE spawn_id=?',[spawn])).length,0);
                assert.equal(await stock(),2);
            } finally { await sql('DROP TRIGGER reject_cleanup'); }
        }
        assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:spawn})).status,200);
        const [{battle_id}] = await sql('SELECT battle_id FROM wild_encounters WHERE spawn_id=?',[spawn]);
        await sql('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
        assert.equal((await post('/session/battle/ready',{battle_id})).status,200);
        await assert.rejects(move(battle_id),{name:'TypeError'});
        assert.equal((await exit)[0],crash==='before'?71:72);
        if (crash==='before') {
            assert.equal(await stock(),2);
            assert.equal((await sql('SELECT id FROM owned_morties')).length,1);
            const row = await receipt(battle_id);
            assert.equal(row.turn_number,0);
            assert.equal(row.captured_row_id,null);
            assert.equal(row.outcome,'ACTIVE');
            interrupted = battle_id;
            for (const [id,owner,age] of [[fresh,player,60],[foreign,randomUUID(),300]]) {
                await sql('INSERT INTO wild_encounters (battle_id,player_id,room_id,spawn_id,opponent_json,'+
                    'growth_json,current_json,next_roll,updated_at) SELECT ?,?,room_id,spawn_id,opponent_json,'+
                    'growth_json,current_json,next_roll,NOW()-INTERVAL ? SECOND FROM wild_encounters WHERE battle_id=?',
                    [id,owner,age,battle_id]);
            }
            await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 4 MINUTE WHERE battle_id=?',[battle_id]);
        }
        previous = battle_id;
    }
});
