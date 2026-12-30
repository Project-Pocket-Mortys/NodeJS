'use strict';
const assert = require('node:assert/strict');
const {required,coverage} = require('./craft-coverage');
const recipes = require('../lib/recipes.json');

// Use only the pickups actually spawned by this disposable server.
module.exports = async function craftFromRoom(pool,{player_id,session_id},post,moveTo,read,storageFixture=false) {
    const call = (path,fields={},status=200)=>post('/session/'+path,{session_id,...fields},status);
    const profile = ()=>call('player-details');
    const before = await profile();
    const stock = new Map(before.owned_items.map(row=>[row.item_id,row.quantity]));
    const amount = id=>stock.get(id)??0;
    const sequence = ['RecipeSuperchargedBattery','RecipeSerum','RecipeSensationalSerum'];
    const need = required(sequence);
    const {sources} = coverage();
    for (const id of need.keys()) assert.ok(sources.has(id));
    const room = await call('join-room',{world_id:'1'});
    const pickups = new Map(room.pickups.map(p=>[p.pickup_id,p]));
    const seen = new Set(pickups.keys());
    let coins = before.coins, collected = 0;
    async function collect(need,limit) {
        while (need.size) {
            assert.ok(++collected<=limit,'Pickup search exceeded '+limit+' draws for '+[...need.keys()].join(','));
            const pickup = [...pickups.values()].find(p=>p.contents.some(r=>need.has(r.item_id))) ??
                pickups.values().next().value;
            const {pickup_id,placement} = pickup;
            await moveTo(...placement);
            const receipt = await call('collect-pickup',{pickup_id});
            assert.equal(receipt.pickup_id,pickup_id);
            for (const grant of receipt.contents) {
                if (grant.type==='COIN') {
                    coins += grant.amount_received;
                    assert.equal(grant.quantity,coins);
                    continue;
                }
                const {item_id,quantity,amount_received} = grant;
                assert.equal(amount(item_id)+amount_received,quantity);
                stock.set(item_id,quantity);
                if (need.has(item_id)) {
                    const left = need.get(item_id)-amount_received;
                    if (left>0) need.set(item_id,left);
                    else need.delete(item_id);
                }
            }
            assert.deepEqual(await read('room:pickup-removed'),{pickup_id});
            let replacement;
            do { replacement = await read('room:pickup-added'); } while (seen.has(replacement.pickup_id));
            seen.add(replacement.pickup_id);
            pickups.delete(pickup_id);
            pickups.set(replacement.pickup_id,replacement);
        }
    }
    await collect(need,200);
    if (amount('ItemSerum')===10) {
        // Random crates can fill the result stack before the last ingredient drops.
        const deck = before.decks.find(d=>d.deck_id===before.active_deck_id);
        const owned_morty_id = deck.owned_morty_ids[0];
        await pool.execute('UPDATE owned_morties SET hp=1 WHERE player_id=? AND owned_morty_id=?',[player_id,owned_morty_id]);
        const used = await call('use-item',{owned_morty_id,item_id:'ItemSerum'});
        assert.deepEqual(used.owned_items,[{item_id:'ItemSerum',quantity:9}]);
        stock.set('ItemSerum',9);
    }
    for (const recipe_id of sequence) {
        const {ingredients,result} = recipes[recipe_id];
        for (const [id,cost] of Object.entries(ingredients)) stock.set(id,amount(id)-cost);
        stock.set(result.item_id,amount(result.item_id)+result.quantity);
        const crafted = await call('recipe/use',{recipe_id});
        assert.equal(crafted.result.item_id,result.item_id);
        assert.deepEqual(crafted.owned_items,[...Object.keys(ingredients),result.item_id]
            .map(item_id=>({item_id,quantity:amount(item_id)})));
    }
    const item_id = 'ItemSensationalSerum';
    if (!require('../lib/shop-catalog').get(item_id))
        assert.equal((await call('buy-item',{item_id},409)).error.code,'ITEM_NOT_AVAILABLE');
    await call('heal');
    const healed = await profile();
    const id = healed.decks.find(d=>d.deck_id===healed.active_deck_id).owned_morty_ids[0];
    const lead = healed.owned_morties.find(m=>m.owned_morty_id===id);
    const use = status=>call('use-item',{item_id,owned_morty_id:id},status);
    await use(409);
    // Only the injury is staged. No grants, wallet edits or room loot overrides.
    const [injury] = await pool.execute('UPDATE owned_morties SET hp=1 WHERE player_id=? AND owned_morty_id=? AND hp=hp_stat',
        [player_id,id]);
    assert.equal(injury.affectedRows,1);
    const treatment = await use(200);
    assert.equal(treatment.effect_value,Math.min(200,lead.hp_stat-1));
    stock.set(item_id,amount(item_id)-1);
    const after = await profile();
    assert.equal(after.owned_morties.find(m=>m.owned_morty_id===id).hp,1+treatment.effect_value);
    assert.deepEqual([after.coins,after.coupons],[coins,before.coupons]);
    const saved = new Map(after.owned_items.map(row=>[row.item_id,row.quantity]));
    for (const [id,n] of stock) assert.equal(saved.get(id)??0,n,id);
    console.log('Verified Sensational Serum from',collected,'room pickups through three crafts, treatment and reload');

    if (!storageFixture) return;
    const battery = 'ItemBattery';
    const path = 'morty/slots/ftue';
    const deficit = 10-amount(battery);
    if (deficit>0) {
        assert.equal((await call(path,{},409)).error.code,'NOT_ENOUGH_ITEMS');
        await collect(new Map([[battery,deficit]]),collected+500);
    }
    assert.equal(amount(battery),10);
    const expected = Math.min(750,after.morty_slots+100);
    assert.deepEqual(await call(path),{morty_slots:expected});
    assert.equal((await call(path,{},409)).error.code,'ALREADY_COMPLETED_FTUE');
    const expanded = await profile();
    assert.deepEqual([expanded.morty_slots,expanded.coins,expanded.coupons],[expected,coins,before.coupons]);
    stock.set(battery,0);
    const inventory = new Map(expanded.owned_items.map(row=>[row.item_id,row.quantity]));
    for (const [id,n] of stock) assert.equal(inventory.get(id)??0,n,id);
    console.log('Verified Storage Rick exchange, replay and reload after',collected,'total room pickups');
};
