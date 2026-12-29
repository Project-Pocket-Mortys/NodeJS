'use strict';
const assert = require('node:assert/strict');

// Deterministic contract example for disposable databases. No claim about draw probabilities.
function draw(product,slot) {
    if (slot.reward==='ITEM') return {item_id:'ItemPureSerum'};
    const agentPack = product.gacha_id==='GachaMPProduct3';
    const species = {2:agentPack?'MortyAgent':'MortyBirdingMan',3:'MortyChick',4:'MortyRobotChicken'};
    return {morty_id:species[slot.parameters.division_guarantee]??'MortyDrone',level:product.level[0]};
}

async function verify(pool,{session_id,player_id},post) {
    const call = (path,body={},status=200)=>post('/session/'+path,{session_id,...body},status);
    const info = await call('gacha-info');
    const packs = [['GachaMPProduct1',5,1,3],['GachaMPProduct2',15,4,7],['GachaMPProduct3',40,10,10]];
    assert.deepEqual(info.gacha.map(p=>[p.gacha_id,p.cost]),packs.map(p=>p.slice(0,2)));
    assert.ok(info.gacha_promo.image_url.startsWith('http://localhost:8087/'));
    await pool.execute('UPDATE users SET coupons=60 WHERE player_id=?',[player_id]);
    const before = await call('player-details');
    const count = profile=>profile.owned_items.find(i=>i.item_id==='ItemPureSerum')?.quantity??0;
    let quantity = count(before);
    const owned = new Map(before.owned_morties.map(m=>[m.owned_morty_id,m]));
    let balance = before.coupons;
    const agents = [];
    for (const [gacha_id,cost,items,morties] of packs) {
        if (gacha_id==='GachaMPProduct3') {
            // Five Serums fit, but all ten grants must fit in one transaction.
            assert.ok(quantity>0 && quantity+items>10);
            assert.equal((await call('gacha',{gacha_id},409)).error.code,'FAILED');
            const blocked = await call('player-details');
            assert.equal(blocked.coupons,balance);
            assert.equal(count(blocked),quantity);
            assert.deepEqual(new Map(blocked.owned_morties.map(m=>[m.owned_morty_id,m])),owned);
            const lead = blocked.decks.find(d=>d.deck_id===blocked.active_deck_id).owned_morty_ids[0];
            const target = owned.get(lead);
            while (quantity>0) {
                const [injury] = await pool.execute('UPDATE owned_morties SET hp=1 WHERE player_id=? AND owned_morty_id=?',
                    [player_id,lead]);
                assert.equal(injury.affectedRows,1);
                const used = await call('use-item',{owned_morty_id:lead,item_id:'ItemPureSerum'});
                assert.equal(used.effect_value,target.hp_stat-1);
                assert.equal(used.owned_items[0].quantity,--quantity);
                target.hp = target.hp_stat;
            }
        }
        balance -= cost;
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
                assert.equal(reward.added_to_active_deck,false);
                if (m.morty_id==='MortyAgent') agents.push(m.owned_morty_id);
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
    assert.equal(agents.length,4);
    const [target,...donors] = agents;
    const deck = before.decks.find(d=>d.deck_id===before.active_deck_id);
    await call('deck/edit',{deck_id:deck.deck_id,owned_morty_ids:[target]});
    const request = {owned_morty_id:target,absorb_owned_morty_ids:donors};
    const {created,removed} = await call('owned_morties/absorb',request);
    assert.equal(created.morty_id,'MortySpy');
    assert.equal(created.xp,owned.get(target).xp);
    assert.deepEqual(new Set(removed),new Set(agents));
    await call('owned_morties/absorb',request,404);
    const saved = await call('player-details');
    for (const id of agents) owned.delete(id);
    owned.set(created.owned_morty_id,created);
    assert.deepEqual(new Map(saved.owned_morties.map(m=>[m.owned_morty_id,m])),owned);
    assert.deepEqual(saved.decks.find(d=>d.deck_id===deck.deck_id).owned_morty_ids,[created.owned_morty_id]);
    assert.deepEqual([saved.coins,saved.coupons,count(saved)],[before.coins,0,10]);
    await call('deck/edit',{deck_id:deck.deck_id,owned_morty_ids:deck.owned_morty_ids});
    assert.deepEqual((await call('player-details')).decks,before.decks);
    console.log('Verified three packs, full-stack retry, 20 stored grants, Agent evolution and restored deck');
}
module.exports = {draw,verify};
