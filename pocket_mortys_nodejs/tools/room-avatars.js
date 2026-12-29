'use strict';
const assert = require('node:assert/strict');

async function verifyAvatars(pool,{session_id,player_id},post,reconnect,moveTo,parkTeams) {
    const call = (path,fields={},status=200)=>post('/session/'+path,{session_id,...fields},status);
    const select = (player_avatar_id,status)=>call('player-avatar/set-active',{player_avatar_id},status);
    const profile = ()=>call('player-details');
    const before = await profile();
    const wallet = p=>[p.coins,p.coupons];
    const imported = 'AvatarRickKarate';
    const migrate = ()=>call('player-avatar/migrate',{player_avatar_ids:[imported]});
    assert.deepEqual(await migrate(),[{player_avatar_id:imported}]);
    await reconnect();
    assert.deepEqual(await migrate(),[{player_avatar_id:imported}]);
    const restored = await profile();
    assert.equal(restored.owned_avatars.filter(a=>a.player_avatar_id===imported).length,1);
    assert.equal(restored.player_avatar_id,before.player_avatar_id);
    assert.deepEqual(wallet(restored),wallet(before));
    await select(imported);
    assert.equal((await profile()).player_avatar_id,imported);
    console.log('Verified single-player avatar import, retry after reconnect and selection');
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
        const world_id = String(dimension_id);
        if (dimension_id!==7) assert.equal((await call('join-room',{world_id})).world_id,world_id);
        const check = async ()=>(await call('dimensions/check-if-dimension-ftue-rewards-dispensed',
            {dimension_id})).hasFTUERewardsBeenDispensed;
        assert.equal(await check(),false);
        assert.equal((await select(avatar,409)).error.code,'PLAYER_AVATAR_NOT_OWNED');
        if (dimension_id===5) await call('battle-custom-battle',{battle_config_id:'AnatomyParkFTUE1'},409);
        if (dimension_id===6) await require('./park-fixture').verify(pool,call,reconnect,player_id,parkTeams);
        if (dimension_id===7) {
            assert.equal((await call('dispense-item',{item_id:items[0]},409)).error.code,'FAILED');
            // Stage the final XP gap only. The battle must actually unlock the quest.
            const [changed] = await pool.execute('UPDATE users SET level=14,xp=10499,xp_lower=9100,xp_upper=10500 '+
                'WHERE player_id=? AND session_id=? AND level=10',[player_id,session_id]);
            assert.equal(changed.affectedRows,1);
            await call('join-room',{world_id},409);
            assert.equal((await call('dispense-item',{item_id:items[0]},409)).error.code,'FAILED');
            const home = await call('join-room',{world_id:'1'});
            const bot = home.bots.reduce((a,b)=>a.owned_morties.length<b.owned_morties.length?a:b);
            const count = bot.owned_morties.length,move_id = 'ItemMrMeeseek';
            await pool.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,?)',[player_id,move_id,count]);
            const read = await reconnect();
            await moveTo(...bot.placement);
            await call('battle-bot',{bot_id:bot.bot_id});
            const {battle_id,player} = await read('battle:start');
            const move = {battle_id,type:'ITEM',move_id,owned_morty_id:player.active_owned_morty};
            let snapshot;
            for (let i=1;i<=count;i++) {
                await call('battle/ready',{battle_id});
                await call('battle/move',move);
                const turn = await read('battle:turn-result');
                assert.equal(turn.battle_id,battle_id);
                assert.equal(turn.outcome,i===count?'WIN':'CONTINUE');
                const award = turn.player_datas.player.player_xp_datas;
                if (i<count) assert.equal(award,undefined);
                else {
                    snapshot = {level:15,xp:10499+award.xp_earned,xp_lower:10500,xp_upper:12000};
                    assert.deepEqual(award.player_datas,[snapshot]);
                }
            }
            await call('battle/move',move,404);
            await reconnect();
            const earned = await profile();
            for (const [key,value] of Object.entries(snapshot)) assert.equal(earned[key],value,key);
            assert.equal((await call('join-room',{world_id:'7'})).world_id,'7');
            assert.equal(await check(),false);
            console.log('Verified trainer level 15 from a bot win and Froopyland eligibility after reconnect');
        }
        for (const item_id of items) {
            assert.deepEqual(await call('dispense-item',{item_id}),{item_id});
            await reconnect();
            assert.deepEqual(await call('dispense-item',{item_id}),{item_id});
            const stocks = (await profile()).owned_items.filter(row=>row.item_id===item_id);
            assert.deepEqual(stocks.map(row=>row.quantity),[1]);
            assert.equal(await check(),false);
        }
        const complete = ()=>call('dimensions/dispense-dimension-ftue-rewards',{dimension_id});
        assert.deepEqual((await complete()).rewards,[{id:avatar,type:'AVATAR',player_avatar_id:avatar,
            amount:1,amount_received:1}]);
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
    console.log('Verified free selection, quest item retries across reconnect, first-visit avatars and persisted balances');
}
module.exports = {verifyAvatars};
