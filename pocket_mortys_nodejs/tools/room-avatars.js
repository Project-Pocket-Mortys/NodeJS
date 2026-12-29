'use strict';
const assert = require('node:assert/strict');

async function verifyAvatars(pool,{session_id,player_id},post) {
    const call = (path,fields={},status=200)=>post('/session/'+path,{session_id,...fields},status);
    const select = (player_avatar_id,status)=>call('player-avatar/set-active',{player_avatar_id},status);
    const profile = ()=>call('player-details');
    const before = await profile();
    const wallet = p=>[p.coins,p.coupons];
    const free = 'AvatarRickGreaser';
    assert.equal((await select(free,409)).error.code,'PLAYER_AVATAR_NOT_OWNED');
    const bought = await call('player-avatar/buy',{player_avatar_id:free});
    assert.deepEqual(wallet(bought),wallet(before));
    assert.equal(bought.coins_deducted,0);
    let selected = free;
    for (const [dimension_id,avatar,items] of [
        [5,'AvatarFrank',['ItemDragonsTear','ItemDragonsSweat']],
        [6,'AvatarDrXenonBloom',[]],
        [7,'AvatarBethTheDestroyer',['ItemSentientSwitchblade','ItemWristMountedMatterScanner']]
    ]) {
        const room = await call('join-room',{world_id:String(dimension_id)});
        assert.equal(String(room.world_id),String(dimension_id));
        const check = async ()=>(await call('dimensions/check-if-dimension-ftue-rewards-dispensed',
            {dimension_id})).hasFTUERewardsBeenDispensed;
        assert.equal(await check(),false);
        assert.equal((await select(avatar,409)).error.code,'PLAYER_AVATAR_NOT_OWNED');
        if (dimension_id===7) {
            assert.equal((await call('dispense-item',{item_id:items[0]},409)).error.code,'FAILED');
            // A second level fixture on this disposable account, after the shop and event checks.
            const [changed] = await pool.execute('UPDATE users SET level=15,xp=10500,xp_lower=10500,xp_upper=12000 '+
                'WHERE player_id=? AND session_id=? AND level=10',[player_id,session_id]);
            assert.equal(changed.affectedRows,1);
            assert.equal((await profile()).level,15);
        }
        for (const item_id of items) assert.deepEqual(await call('dispense-item',{item_id}),{item_id});
        const complete = ()=>call('dimensions/dispense-dimension-ftue-rewards',{dimension_id});
        assert.deepEqual((await complete()).rewards.map(r=>r.player_avatar_id),[avatar]);
        assert.equal((await profile()).player_avatar_id,selected);
        assert.equal((await select(avatar)).success,true);
        assert.deepEqual((await complete()).rewards,[]);
        assert.equal(await check(),true);
        const saved = await profile();
        assert.equal(saved.player_avatar_id,avatar);
        assert.equal(saved.owned_avatars.filter(a=>a.player_avatar_id===avatar).length,1);
        for (const item of items) assert.equal(saved.owned_items.find(row=>row.item_id===item)?.quantity,1);
        assert.deepEqual(wallet(saved),wallet(before));
        selected = avatar;
    }
    await select(before.player_avatar_id);
    assert.equal((await profile()).player_avatar_id,before.player_avatar_id);
    console.log('Verified free selection, worlds 5 through 7, first-visit avatars, replay and persisted balances');
}
module.exports = {verifyAvatars};
