'use strict';
const assert = require('node:assert/strict');
const compile = require('../lib/wild-rosters');
const read = require('./peer-dimensions');

function load(args) {
    const index = args.indexOf('--wild-fixture');
    if (index<0) return null;
    if (args.lastIndexOf('--wild-fixture')!==index) throw Error('Specify --wild-fixture only once');
    const repo = args[index+1];
    if (!repo || repo.startsWith('-')) throw Error('--wild-fixture requires a local RE Online checkout');
    const dimensions = read(repo);
    // These proposed weights are confined to the disposable launcher.
    const pickWild = compile(dimensions,[60,28,9,3]);
    return {pickWild,verify:(...inputs)=>verify(dimensions,...inputs)};
}

function verifyRoom(dimensions,id,room) {
    assert.equal(String(room.world_id),id);
    assert.equal(room.wild_morties.length,8);
    const seen = new Set();
    for (const {wild_morty_id,morty_id,division} of room.wild_morties) {
        assert.ok(wild_morty_id && !seen.has(wild_morty_id));
        seen.add(wild_morty_id);
        assert.ok(dimensions[id].pools[division-1]?.includes(morty_id),'Unexpected wild species in world '+id);
    }
}

async function verify(dimensions,pool,session,post,readFrame) {
    const call = (path,fields={})=>post('/session/'+path,{session_id:session.session_id,...fields});
    assert.equal(session.level,30);
    const ids = room=>room.wild_morties.map(m=>m.wild_morty_id);
    let room;
    for (let i=1;i<=7;i++) {
        const world_id = String(i);
        room = await call('join-room',{world_id});
        verifyRoom(dimensions,world_id,room);
        const refreshed = await call('room-details');
        verifyRoom(dimensions,world_id,refreshed);
        assert.deepEqual(ids(refreshed),ids(room));
    }
    const target = room.wild_morties[0];
    const before = await call('player-details');
    const stock = profile=>profile.owned_items.find(m=>m.item_id==='ItemMortyChip')?.quantity ?? 0;
    const chips = stock(before);
    if (!chips) {
        const [changed] = await pool.execute("UPDATE owned_items SET quantity=1 WHERE player_id=? AND item_id='ItemMortyChip' AND quantity=0",
            [session.player_id]);
        if (!changed.affectedRows) await pool.execute("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMortyChip',1)",
            [session.player_id]);
    }
    await call('battle-wild-morty',{wild_morty_id:target.wild_morty_id});
    const {battle_id,player,opponent} = await readFrame('battle:start');
    assert.equal(opponent.owned_morties[0].morty_id,target.morty_id);
    const [write] = await pool.execute("UPDATE wild_encounters SET next_roll=0 WHERE battle_id=? AND player_id=? AND outcome='ACTIVE'",
        [battle_id,session.player_id]);
    assert.equal(write.affectedRows,1);
    await call('battle/ready',{battle_id});
    await call('battle/move',{battle_id,type:'ITEM',move_id:'ItemMortyChip',owned_morty_id:player.active_owned_morty});
    const result = await readFrame('battle:turn-result');
    assert.equal(result.battle_id,battle_id);
    assert.equal(result.outcome,'CAUGHT');
    const saved = await call('room-details');
    verifyRoom(dimensions,'7',saved);
    assert.deepEqual(ids(saved).slice(0,7),ids(room).slice(1));
    assert.ok(!ids(room).includes(ids(saved)[7]));
    const profile = await call('player-details');
    assert.equal(stock(profile),Math.max(chips,1)-1);
    assert.equal(profile.owned_morties.length,before.owned_morties.length+1);
    const reward = result.player_datas.player.rewards[0].owned_morty;
    assert.ok(profile.owned_morties.some(m=>m.owned_morty_id===reward.owned_morty_id && m.morty_id===target.morty_id));
    console.log('Verified all 56 wild slots across seven peer rosters, Froopyland capture and replacement');
}
// Interactive Android journey. Only the launcher's disposable DB receives this trigger.
async function scruffyJourney(pool) {
    await pool.query(`CREATE TRIGGER scruffy_roll BEFORE INSERT ON wild_encounters
        FOR EACH ROW SET NEW.next_roll=IF(JSON_VALUE(NEW.opponent_json,'$.morty_id')='MortyScruffy',0,NEW.next_roll)`);
    let draws=0;
    return ()=>draws++%2 ? 'MortyDefault' : 'MortyScruffy';
}
module.exports = {load,verifyRoom,scruffyJourney};
