'use strict';
const assert = require('node:assert/strict');

// Exercise the production room generator with an isolated account and a recorded UDP position.
async function checkRoom(pool,session,room,post,read) {
    const {session_id,player_id} = session;
    const call = (path,fields={})=>post('/session/'+path,{session_id,...fields});
    const tiles = [...room.bots,...room.wild_morties].map(m=>m.placement.join(','));
    assert.equal(new Set(tiles).size,tiles.length);
    const original = new Set(room.wild_morties.map(m=>m.wild_morty_id));
    assert.equal(original.size,8);
    assert.equal(room.bots.length,3);
    async function resolve(start,capture=false) {
        const {battle_id,player} = start;
        const owned_morty_id = player.active_owned_morty;
        if (capture) {
            // Only the deterministic capture roll is injected. No roster or save edits.
            const [row] = await pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=? AND player_id=?',
                [battle_id,player_id]);
            assert.equal(row.affectedRows,1);
            await call('battle/ready',{battle_id});
        }
        await call('battle/move',{battle_id,owned_morty_id,...(capture?
            {type:'ITEM',move_id:'ItemMortyChip'}:{type:'RUN'})});
        const turn = await read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        assert.equal(turn.outcome,capture?'CAUGHT':'RUN');
    }
    for (const bot of room.bots) {
        await call('battle-bot',{bot_id:bot.bot_id});
        const start = await read('battle:start');
        assert.equal(start.battle_type,'PvB');
        assert.equal(start.opponent.bot_id,bot.bot_id);
        assert.deepEqual(start.opponent.owned_morties.map(m=>m.morty_id),bot.owned_morties.map(m=>m.morty_id));
        await resolve(start);
    }
    const target = room.wild_morties.at(-1);
    for (const wild of room.wild_morties) {
        await call('battle-wild-morty',{wild_morty_id:wild.wild_morty_id});
        const start = await read('battle:start');
        assert.equal(start.battle_type,'PvWM');
        assert.equal(start.meta.wild_morty_id,wild.wild_morty_id);
        assert.equal(start.opponent.owned_morties[0].morty_id,wild.morty_id);
        await resolve(start,wild===target);
    }
    assert.equal((await read('room:wild-morty-removed')).wild_morty_id,target.wild_morty_id);
    let replacement;
    do { replacement = await read('room:wild-morty-added'); }
    while (original.has(replacement.wild_morty_id));
    assert.ok(replacement.wild_morty_id && !Object.hasOwn(replacement,'is_shiny'));
    const rejoined = await call('join-room',{world_id:room.world_id});
    assert.equal(rejoined.wild_morties.length,8);
    assert.ok(!rejoined.wild_morties.some(m=>m.wild_morty_id===target.wild_morty_id));
    const saved = rejoined.wild_morties.find(m=>m.wild_morty_id===replacement.wild_morty_id);
    assert.equal(saved.morty_id,replacement.morty_id);
    assert.deepEqual(saved.placement,replacement.placement);
    assert.ok(rejoined.bots.every(bot=>bot.state==='WORLD'));
    const profile = await call('player-details');
    assert.equal(profile.owned_morties.length,2);
    assert.ok(profile.owned_morties.some(m=>m.morty_id===target.morty_id));
    assert.equal(profile.owned_items.find(m=>m.item_id==='ItemMortyChip')?.quantity??0,0);
    console.log('Verified all three room bots, eight wild encounters, one forced capture and the replacement spawn');
}
module.exports = {checkRoom};
