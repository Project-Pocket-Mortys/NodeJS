'use strict';
const assert = require('node:assert/strict');

// Synthetic teams only for disposable Android rehearsals. No client roster input.
const teams = new Map([1,2,3].map(n=>['AnatomyParkFTUE'+n,
    ['MortyBacterium','MortyMutantFlu'].map((morty_id,i)=>({morty_id,
        custom_morty_name_localisation_id:'DimensionFTUEQuests | label | ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY'+(2*n-1+i)
    }))]));

// RE Online f7b2a96, src/routes/pm.ts lines 1565-1576. Sprite matches are hypotheses.
// The Android 1011 label numbers for E. coli and Bubonic Plague run in reverse order.
const peerTeams = new Map([
    [[1,'MortyFlu',-1]],
    [[2,'MortyDefault',-1],[3,'MortyHobo',-1]],
    [[4,'MortyShadow',0],[6,'MortyBlob',-1],[5,'MortyPale',-1]]
].map((rows,index)=>['AnatomyParkFTUE'+(index+1),party=>{
    const best = Math.max(...party.map(m=>m.level));
    return rows.map(([label,morty_id,offset])=>({morty_id,level:Math.max(1,Math.min(100,best+offset)),
        custom_morty_name_localisation_id:'DimensionFTUEQuests | label | ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY'+label
    }));
}]));

function launcherTeams({checkOnly,preview,requested,peer}) {
    if (peer && requested) throw new Error('Choose only one Park fixture');
    if (peer && (!checkOnly || preview)) return peerTeams;
    if (checkOnly && (requested || peer) && !preview)
        throw new Error('The automated Park rehearsal requires --shop-preview');
    return (checkOnly ? preview : requested) ? teams : null;
}

async function verify(pool,call,reconnect,playerId,rosters=teams) {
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
    for (const [id,roster] of rosters) {
        await call('dimensions/dispense-dimension-ftue-rewards',{dimension_id:6},409);
        await call(path,request(id));
        const {battle_id,battle_type,player,opponent} = await read('battle:start');
        assert.equal(battle_type,'PvCB');
        assert.equal(opponent.type,8);
        const expected = typeof roster==='function' ? roster(player.owned_morties) : roster;
        assert.equal(opponent.owned_morties.length,expected.length);
        for (const [i,member] of expected.entries()) {
            for (const [key,value] of Object.entries(member)) assert.equal(opponent.owned_morties[i][key],value);
        }
        await call(path,request(id),409);
        const move = {battle_id,type:'ITEM',owned_morty_id:player.active_owned_morty};
        for (let i=0;i<expected.length;i++) {
            const outcome = i===expected.length-1 ? 'WIN' : 'CONTINUE';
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
    console.log('Verified three isolated PvCB encounters, custom names, six knockouts and separate first-visit reward');
}
module.exports = {teams,launcherTeams,verify};
