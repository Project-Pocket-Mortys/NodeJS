'use strict';
const assert = require('node:assert/strict');

// Exercise the production room generator with an isolated account and a recorded UDP position.
async function checkRoom(pool,session,room,post,read,reconnect,neighbor) {
    const {session_id,player_id} = session;
    const call = (path,fields={})=>post('/session/'+path,{session_id,...fields});
    const tiles = [...room.bots,...room.wild_morties].map(m=>m.placement.join(','));
    assert.equal(new Set(tiles).size,tiles.length);
    const original = new Set(room.wild_morties.map(m=>m.wild_morty_id));
    assert.equal(original.size,8);
    assert.equal(room.bots.length,3);
    // An HTTP start without a stream cannot deliver a battle ID. Check both
    // room paths before actually engaging the same opponents below.
    const {bot_id} = room.bots[0];
    const {wild_morty_id} = room.wild_morties[0];
    // Only the disposable starter is present before this account's first capture.
    const [[starter]] = await pool.execute('SELECT id,xp FROM owned_morties WHERE player_id=?',[player_id]);
    const board = async ()=>(await pool.execute('SELECT challenge_id,progress FROM challenge_assignments c '+
        'JOIN users u ON u.id=c.user_id WHERE u.player_id=? ORDER BY challenge_id',[player_id]))[0];
    const prior = await board();
    await pool.execute('UPDATE owned_morties SET xp=xp_upper WHERE id=?',[starter.id]);
    try {
        await post('/session/battle-bot',{session_id,bot_id},409);
        await post('/session/battle-wild-morty',{session_id,wild_morty_id},409);
        assert.deepEqual(await board(),prior);
        neighbor.assertNoBattle();
    } finally {
        await pool.execute('UPDATE owned_morties SET xp=? WHERE id=?',[starter.xp,starter.id]);
    }
    console.log('Verified inconsistent starter XP blocks wild and bot entry without challenge credit');
    await read.disconnect();
    assert.deepEqual(await post('/session/battle-bot',{session_id,bot_id},409),{success:false});
    assert.deepEqual(await post('/session/battle-wild-morty',{session_id,wild_morty_id},409),{success:false});
    const [unseen] = await pool.execute('SELECT battle_id FROM wild_encounters WHERE player_id=?',[player_id]);
    assert.deepEqual(unseen,[]);
    read = await reconnect();
    await call('battle-wild-morty',{wild_morty_id});
    const interrupted = await read('battle:start');
    assert.deepEqual(await neighbor('room:wild-morty-state-changed'),{wild_morty_id,state:'BATTLE'});
    await read.disconnect();
    assert.deepEqual(await neighbor('room:wild-morty-state-changed'),{wild_morty_id,state:'WORLD'});
    neighbor.assertNoBattle();
    const [receipts] = await pool.execute('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',
        [interrupted.battle_id]);
    assert.deepEqual(receipts,[{outcome:'ABANDONED',turn_number:0}]);
    read = await reconnect();
    console.log('Verified disconnected room starts, private wild interruption and public spawn release');

    let captureReward;
    async function resolve(start,capture=false) {
        const {battle_id,player} = start;
        const owned_morty_id = player.active_owned_morty;
        if (capture) {
            // Only the deterministic capture roll is injected. No roster or save edits.
            const [row] = await pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=? AND player_id=?',
                [battle_id,player_id]);
            assert.equal(row.affectedRows,1);
            read = await reconnect();
            const refresh = await call('player-details',{include:['currency']});
            assert.equal(Object.hasOwn(refresh,'owned_morties'),false);
            assert.deepEqual([refresh.coins,refresh.coupons],[player.coins,player.coupons]);
            await call('battle/ready',{battle_id});
        }
        await call('battle/move',{battle_id,owned_morty_id,...(capture?
            {type:'ITEM',move_id:'ItemMortyChip'}:{type:'RUN'})});
        const turn = await read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        assert.equal(turn.outcome,capture?'CAUGHT':'RUN');
        if (capture) {
            captureReward = turn.player_datas.player.rewards[0].owned_morty;
            const {level} = start.opponent.owned_morties[0];
            assert.deepEqual([captureReward.level,captureReward.xp,captureReward.xp_lower,captureReward.xp_upper],
                [level,level**3,level**3,(level+1)**3]);
        }
    }
    for (const bot of room.bots) {
        await call('battle-bot',{bot_id:bot.bot_id});
        const start = await read('battle:start');
        assert.equal(start.battle_type,'PvB');
        assert.equal(start.opponent.bot_id,bot.bot_id);
        assert.deepEqual(start.opponent.owned_morties.map(m=>m.morty_id),bot.owned_morties.map(m=>m.morty_id));
        assert.deepEqual(await read('room:bot-state-changed'),{bot_id:bot.bot_id,state:'BATTLE'});
        await resolve(start);
        assert.deepEqual(await read('room:bot-state-changed'),{bot_id:bot.bot_id,state:'WORLD'});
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
    assert.equal((await neighbor('room:wild-morty-removed')).wild_morty_id,target.wild_morty_id);
    let seen;
    do { seen = await neighbor('room:wild-morty-added'); }
    while (original.has(seen.wild_morty_id));
    assert.deepEqual(seen,replacement);
    neighbor.assertNoBattle();
    console.log('Verified mid-battle SSE replacement and private capture with a same-room observer');
    const rejoined = await call('join-room',{world_id:room.world_id});
    assert.equal(rejoined.wild_morties.length,8);
    assert.ok(!rejoined.wild_morties.some(m=>m.wild_morty_id===target.wild_morty_id));
    const saved = rejoined.wild_morties.find(m=>m.wild_morty_id===replacement.wild_morty_id);
    assert.equal(saved.morty_id,replacement.morty_id);
    assert.deepEqual(saved.placement,replacement.placement);
    assert.ok(rejoined.bots.every(bot=>bot.state==='WORLD'));
    const profile = await call('player-details');
    assert.equal(profile.owned_morties.length,2);
    const restored = await call('player-details',{include:['currency','morties','attacks','decks','items','shiny_potion']});
    assert.deepEqual(restored,profile);
    console.log('Verified currency refresh during battle and full post-capture collection');
    const captured = profile.owned_morties.find(m=>m.morty_id===target.morty_id);
    assert.deepEqual(captured,captureReward);
    const second = {deck_id:1,owned_morty_ids:[captured.owned_morty_id]};
    assert.equal((await call('deck/edit',second)).active_deck_id,1);
    assert.equal((await call('deck/set-active',{deck_id:0})).active_deck_id,0);
    assert.equal((await call('deck/set-active',{deck_id:1})).active_deck_id,1);
    // The captured lead must retain its ready window if the older reserve has no moves.
    const reserve = profile.owned_morties.find(m=>m.owned_morty_id!==captured.owned_morty_id);
    const [[row]] = await pool.execute('SELECT id,attacks_array FROM owned_morties WHERE player_id=? AND owned_morty_id=?',
        [player_id,reserve.owned_morty_id]);
    await call('deck/edit',{deck_id:1,owned_morty_ids:[captured.owned_morty_id,reserve.owned_morty_id]});
    await pool.execute("UPDATE owned_morties SET attacks_array='[]' WHERE id=?",[row.id]);
    try {
        await call('battle-wild-morty',{wild_morty_id:saved.wild_morty_id});
        const active = await read('battle:start');
        assert.equal(active.player.active_owned_morty,captured.owned_morty_id);
        assert.deepEqual(active.player.owned_morties[1].owned_attacks,[]);
        const rejected = await post('/session/deck/set-active',{session_id,deck_id:0},409);
        assert.equal(rejected.error.code,'FAILED');
        const {battle_id} = active;
        await call('battle/ready',{battle_id});
        await post('/session/battle/move',{session_id,battle_id,type:'SWITCH',
            owned_morty_id:captured.owned_morty_id,move_id:reserve.owned_morty_id},409);
        await resolve(active);
        neighbor.assertNoBattle();
    } finally {
        await pool.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[row.attacks_array,row.id]);
    }
    await call('deck/edit',second);
    assert.equal((await call('deck/set-active',{deck_id:0})).active_deck_id,0);
    const after = await call('player-details');
    assert.deepEqual(after.decks.find(d=>d.deck_id===1),second);
    assert.deepEqual(after.owned_morties,profile.owned_morties);
    console.log('Verified private wild reserve rejection, retreat and unchanged saved fighters');
    console.log('Verified captured lead on a second deck, in-battle rejection and restored starter deck');
    assert.equal(profile.owned_items.find(m=>m.item_id==='ItemMortyChip')?.quantity??0,0);
    console.log('Verified all three room bots, eight wild encounters, one forced capture and the replacement spawn');

    // Replenish the spent chip using only synthetic ingredients on this disposable account.
    const items = ['ItemSuperchargedBattery','ItemCircuitBoard','ItemTinCan'];
    for (const item of items) {
        await pool.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,1)',[player_id,item]);
    }
    const recipe = {recipe_id:'RecipeMortyChip'};
    const receipt = await call('recipe/use',recipe);
    assert.deepEqual(receipt.owned_items,[...items.map(item_id=>({item_id,quantity:0})),{item_id:'ItemMortyChip',quantity:1}]);
    assert.deepEqual(receipt.result,{type:3,item_id:'ItemMortyChip',quantity:1,amount:1,amount_received:1});
    const retry = await post('/session/recipe/use',{session_id,...recipe},409);
    assert.equal(retry.error.code,'RECIPE_ITEM_NOT_OWNED');
    const stock = new Map((await call('player-details')).owned_items.map(row=>[row.item_id,row.quantity]));
    assert.equal(stock.get('ItemMortyChip'),1);
    for (const item of items) assert.equal(stock.get(item)??0,0);
    console.log('Verified three-slot chip crafting, exhausted retry and inventory reload');
}
async function checkPickup(auth,room,post,read) {
    const {pickup_id,contents} = room.pickups[0];
    const load = ()=>post('/session/player-details',auth);
    const before = await load();
    const stock = profile=>new Map(profile.owned_items.map(row=>[row.item_id,row.quantity]));
    const items = stock(before);
    let coins = before.coins;
    const collect = code=>post('/session/collect-pickup',{...auth,pickup_id},code);
    const receipt = await collect(200);
    assert.equal(receipt.pickup_id,pickup_id);
    assert.equal(receipt.contents.length,contents.length);
    for (const [index,{type,item_id,amount}] of contents.entries()) {
        const reward = receipt.contents[index];
        if (type==='COIN') {
            coins += amount;
            assert.deepEqual(reward,{type,amount,amount_received:amount,quantity:coins});
        } else {
            const current = items.get(item_id)??0;
            const quantity = Math.min(10,current+amount);
            items.set(item_id,quantity);
            assert.deepEqual(reward,{type,item_id,amount,amount_received:quantity-current,quantity});
        }
    }
    assert.equal((await collect(409)).error.code,'PICKUP_ALREADY_COLLECTED');
    const after = await load();
    assert.equal(after.coins,coins);
    assert.deepEqual(stock(after),items);
    assert.deepEqual(await read('room:pickup-removed'),{pickup_id});
    let added;
    do { added = await read('room:pickup-added'); }
    while (room.pickups.some(row=>row.pickup_id===added.pickup_id));
    const rejoin = await post('/session/join-room',{...auth,world_id:room.world_id});
    assert.equal(rejoin.pickups.length,room.pickups.length);
    assert.deepEqual(rejoin.pickups.find(row=>row.pickup_id===added.pickup_id),added);
    assert.ok(!rejoin.pickups.some(row=>row.pickup_id===pickup_id));
    console.log('Verified pickup receipt, duplicate rejection, balance reload and peer replacement event');
}
module.exports = {checkRoom,checkPickup};
