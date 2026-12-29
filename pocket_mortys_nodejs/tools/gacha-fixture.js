'use strict';
const assert = require('node:assert/strict');

// Deterministic contract example for disposable databases. No claim about draw probabilities.
function draw(product,slot) {
    if (slot.reward==='ITEM') return {item_id:'ItemPureSerum'};
    const species = {2:'MortyBirdingMan',3:'MortyChick',4:'MortyRobotChicken'};
    return {morty_id:species[slot.parameters.division_guarantee]??'MortyDrone',level:product.level[0]};
}

async function verify(pool,{session_id,player_id},post) {
    const call = (path,body={},status=200)=>post('/session/'+path,{session_id,...body},status);
    const info = await call('gacha-info');
    const product = info.gacha.find(p=>p.gacha_id==='GachaMPProduct1');
    assert.equal(product.cost,5);
    assert.ok(info.gacha_promo.image_url.startsWith('http://localhost:8087/'));
    await pool.execute('UPDATE users SET coupons=20 WHERE player_id=?',[player_id]);
    const before = await call('player-details');
    const count = profile=>profile.owned_items.find(i=>i.item_id==='ItemPureSerum')?.quantity??0;
    let quantity = count(before);
    const owned = new Map(before.owned_morties.map(m=>[m.owned_morty_id,m]));
    for (const [gacha_id,balance,items,morties] of [[product.gacha_id,15,1,3],['GachaMPProduct2',0,4,7]]) {
        const {coupons,result} = await call('gacha',{gacha_id});
        assert.equal(coupons,balance);
        assert.equal(result.length,items+morties);
        const initial = quantity;
        const size = owned.size;
        for (const reward of result) {
            assert.equal(reward.amount,1);
            assert.equal(reward.amount_received,1);
            if (reward.type==='ITEM') {
                assert.equal(reward.item_id,'ItemPureSerum');
                assert.equal(reward.quantity,quantity+1);
                quantity = reward.quantity;
            } else {
                assert.equal(reward.type,'MORTY');
                const m = reward.owned_morty;
                assert.equal(m.morty_id,reward.morty_id);
                assert.ok(m.owned_morty_id && !owned.has(m.owned_morty_id));
                owned.set(m.owned_morty_id,m);
            }
        }
        assert.equal(quantity,initial+items);
        assert.equal(owned.size,size+morties);
        if (!balance) assert.equal((await call('gacha',{gacha_id},409)).error.code,'INSUFFICIENT_COUPONS');
        const after = await call('player-details');
        assert.equal(count(after),quantity);
        assert.equal(after.coupons,balance);
        assert.equal(after.coins,before.coins);
        assert.deepEqual(after.decks,before.decks);
        assert.equal(after.owned_morties.length,owned.size);
        assert.deepEqual(new Map(after.owned_morties.map(m=>[m.owned_morty_id,m])),owned);
    }
    console.log('Verified two packs, ten distinct grants, five Serum, exhausted retry and profile reloads');
}
module.exports = {draw,verify};
