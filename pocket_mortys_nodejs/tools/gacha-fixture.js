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
    await pool.execute('UPDATE users SET coupons=5 WHERE player_id=?',[player_id]);
    const before = await call('player-details');
    const request = {gacha_id:product.gacha_id};
    const {coupons,result} = await call('gacha',request);
    assert.equal(coupons,0);
    assert.equal((await call('gacha',request,409)).error.code,'INSUFFICIENT_COUPONS');
    const after = await call('player-details');
    const count = profile=>profile.owned_items.find(i=>i.item_id==='ItemPureSerum')?.quantity??0;
    assert.equal(count(after),count(before)+1);
    assert.equal(result[0].quantity,count(after));
    assert.equal(after.coupons,0);
    assert.equal(after.coins,before.coins);
    assert.deepEqual(after.decks,before.decks);
    assert.equal(after.owned_morties.length,before.owned_morties.length+3);
    assert.deepEqual(result.slice(1).map(r=>r.morty_id),['MortyDrone','MortyBirdingMan','MortyBirdingMan']);
    for (const {owned_morty} of result.slice(1)) {
        assert.deepEqual(after.owned_morties.find(m=>m.owned_morty_id===owned_morty.owned_morty_id),owned_morty);
    }
    console.log('Verified fixed coupon pack, three stored Mortys, Serum, exhausted retry and profile reload');
}
module.exports = {draw,verify};
