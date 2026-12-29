'use strict';
const assert = require('node:assert/strict');

// Synthetic teams only for disposable Android rehearsals. No client roster input.
const teams = new Map([1,2,3].map(n=>['AnatomyParkFTUE'+n,
    ['MortyBacterium','MortyMutantFlu'].map((morty_id,i)=>({morty_id,
        custom_morty_name_localisation_id:'DimensionFTUEQuests | label | ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY'+(2*n-1+i)
    }))]));

function launcherTeams({checkOnly,preview,requested}) {
    if (checkOnly && requested && !preview)
        throw new Error('The automated Park rehearsal requires --shop-preview');
    return (checkOnly ? preview : requested) ? teams : null;
}

async function verify(pool,call,reconnect,playerId) {
    let read = await reconnect();
    const request = battle_config_id=>({battle_config_id});
    const path = 'battle-custom-battle';
    await call(path,{dimension_id:6},400);
    await call(path,request('AnatomyParkFTUE4'),400);
    await call(path,request('AnatomyParkFTUE2'),409);
    await call(path,request('AnatomyParkFTUE1'));
    const interrupted = await read('battle:start');
    await read.disconnect();
    read = await reconnect();
    await call('battle/ready',{battle_id:interrupted.battle_id},404);
    await call(path,request('AnatomyParkFTUE2'),409);
    const before = await call('player-details');
    const item = 'ItemMrMeeseek';
    const [fixture] = await pool.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,6)',[playerId,item]);
    const victories = [];
    for (const [id,team] of teams) {
        await call('dimensions/dispense-dimension-ftue-rewards',{dimension_id:6},409);
        await call(path,request(id));
        const {battle_id,battle_type,player,opponent} = await read('battle:start');
        assert.equal(battle_type,'PvCB');
        assert.equal(opponent.type,8);
        assert.deepEqual(opponent.owned_morties.map(({morty_id,custom_morty_name_localisation_id})=>
            ({morty_id,custom_morty_name_localisation_id})),team);
        await call(path,request(id),409);
        const move = {battle_id,type:'ITEM',owned_morty_id:player.active_owned_morty};
        for (const outcome of ['CONTINUE','WIN']) {
            await call('battle/ready',{battle_id});
            await call('battle/move',{...move,move_id:'ItemMortyChip'},409);
            await call('battle/move',{...move,move_id:item});
            const result = await read('battle:turn-result');
            assert.deepEqual([result.battle_id,result.outcome],[battle_id,outcome]);
        }
        await call('battle/move',{...move,move_id:item},404);
        victories.push(battle_id);
        read = await reconnect();
        const [rows] = await pool.execute('SELECT w.battle_id FROM park_wins w JOIN users u ON w.user_id=u.id '+
            'JOIN wild_encounters e ON e.battle_id=w.battle_id WHERE u.player_id=? AND e.player_id=u.player_id '+
            "AND e.outcome='WIN' ORDER BY w.stage",[playerId]);
        assert.deepEqual(rows.map(row=>row.battle_id),victories);
    }
    const after = await call('player-details');
    for (const key of ['xp','coins','coupons','owned_morties','decks']) assert.deepEqual(after[key],before[key]);
    assert.equal(after.owned_items.find(m=>m.item_id===item)?.quantity??0,0);
    assert.equal((await call('dimensions/check-if-dimension-ftue-rewards-dispensed',{dimension_id:6})).hasFTUERewardsBeenDispensed,false);
    const [removed] = await pool.execute('DELETE FROM owned_items WHERE id=? AND player_id=? AND item_id=? AND quantity=0',
        [fixture.insertId,playerId,item]);
    assert.equal(removed.affectedRows,1);
    console.log('Verified three synthetic PvCB encounters, custom names, six knockouts and separate first-visit reward');
}
module.exports = {teams,launcherTeams,verify};
