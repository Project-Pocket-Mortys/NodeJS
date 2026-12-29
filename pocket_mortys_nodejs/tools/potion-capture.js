'use strict';
const assert=require('node:assert/strict');

// After the paid activation survives login, expire it during a boosted encounter.
module.exports=async function verifyPotionCapture(pool,{session_id,player_id},post,read,battle,before,wild_morty_id) {
    const {battle_id,player,opponent}=battle;
    const chips=p=>p.owned_items.find(i=>i.item_id==='ItemMortyChip')?.quantity ?? 0;
    assert.ok(chips(before)>0);
    const [expired]=await pool.execute('UPDATE shiny_potions p JOIN users u ON u.id=p.user_id '+
        'SET p.expires_at=UTC_TIMESTAMP(6) WHERE u.player_id=? AND p.expires_at>UTC_TIMESTAMP(6)',[player_id]);
    assert.equal(expired.affectedRows,1);
    assert.deepEqual(await read('shiny-potion:shiny-potion-expired'),{});
    const [forced]=await pool.execute("UPDATE wild_encounters SET next_roll=0 WHERE battle_id=? AND player_id=? AND outcome='ACTIVE'",
        [battle_id,player_id]);
    assert.equal(forced.affectedRows,1);
    const move={session_id,battle_id,type:'ITEM',move_id:'ItemMortyChip',owned_morty_id:player.active_owned_morty};
    await post('/session/battle/ready',{session_id,battle_id});
    await post('/session/battle/move',move);
    const turn=await read('battle:turn-result');
    assert.deepEqual([turn.battle_id,turn.outcome],[battle_id,'CAUGHT']);
    const [reward]=turn.player_datas.player.rewards;
    const caught=reward.owned_morty;
    assert.deepEqual([caught.morty_id,caught.variant],[opponent.owned_morties[0].morty_id,'Shiny']);
    await post('/session/battle/move',move,404);
    const after=await post('/session/player-details',{session_id});
    assert.equal(after.play_shiny_potion,null);
    assert.equal(chips(after),chips(before)-1);
    assert.equal(after.owned_morties.length,before.owned_morties.length+1);
    assert.deepEqual(after.owned_morties.filter(m=>m.owned_morty_id===caught.owned_morty_id),[caught]);
    const room=await post('/session/room-details',{session_id});
    assert.ok(!room.wild_morties.some(m=>m.wild_morty_id===wild_morty_id));
    console.log('Verified private potion expiry, retained Shiny capture, single chip debit and profile reload');
};
